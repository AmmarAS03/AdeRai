import "server-only";
import { Decoder, Stream } from "@garmin/fitsdk";
import { unzipSync } from "fflate";
import type { Db } from "./supabase";
import { activityProfile, halfHours, type Profile } from "./health";
import { addDays, splitIntoQuarters, type Quarter, type RecordPoint } from "./training";

const BASE = process.env.GARMIN_BASE_URL || "https://personal.connectapi.garmin.com";
const PAGE = 99;
const SYNC_EVERY_MS = 15 * 60_000;

export const hasGarmin = () => Boolean(process.env.GARMIN_API_KEY);

// Access tokens last 24 hours; renewed a little early.
let token: { value: string; expires: number } | null = null;

async function accessToken() {
  if (token && token.expires > Date.now()) return token.value;
  const response = await fetch(`${BASE}/personalapitoken-service/personal-api/personal-api-key/token`, {
    method: "POST",
    headers: { Authorization: `ApiKey ${process.env.GARMIN_API_KEY}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new GarminError(response.status);
  token = { value: (await response.text()).trim(), expires: Date.now() + 23 * 3600_000 };
  return token.value;
}

export class GarminError extends Error {
  constructor(status: number) {
    super(
      status === 401 || status === 403
        ? "Garmin rejected the key. It may have expired; create a new one and update GARMIN_API_KEY."
        : status === 429
          ? "Garmin is limiting requests. Try again in a few minutes."
          : `Garmin is not responding properly (${status}). Try again later.`,
    );
  }
}

async function garmin(path: string) {
  const response = await fetch(BASE + path, {
    headers: { Authorization: `Bearer ${await accessToken()}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 401) token = null;
  if (!response.ok) throw new GarminError(response.status);
  return response;
}

type GarminActivity = Record<string, unknown> & {
  activityId: number;
  activityName?: string;
  activityType: { typeKey: string };
  startTimeLocal: string;
  startTimeGMT: string;
};

/** Copies only the listed fields, so positions, place names and owner details never reach the database. */
function toRow(a: GarminActivity) {
  const n = (key: string) => (typeof a[key] === "number" ? (a[key] as number) : null);
  const int = (key: string) => (n(key) === null ? null : Math.round(n(key)!));
  const zones = (prefix: string) => {
    const seconds = [1, 2, 3, 4, 5, 6, 7].map((z) => int(`${prefix}_${z}`) ?? 0);
    while (seconds.at(-1) === 0) seconds.pop();
    return seconds;
  };
  return {
    id: a.activityId,
    name: a.activityName ?? null,
    type: a.activityType.typeKey,
    started_at: `${a.startTimeGMT.replace(" ", "T")}Z`,
    local_date: a.startTimeLocal.slice(0, 10),
    duration_s: int("duration") ?? 0,
    moving_s: int("movingDuration"),
    distance_m: int("distance"),
    elevation_m: int("elevationGain"),
    avg_hr: int("averageHR"),
    max_hr: int("maxHR"),
    avg_power: int("avgPower"),
    norm_power: int("normPower"),
    cadence: int("averageBikingCadenceInRevPerMinute"),
    tss: n("trainingStressScore"),
    intensity: n("intensityFactor"),
    load: n("activityTrainingLoad"),
    best_5s: int("maxAvgPower_5"),
    best_1min: int("maxAvgPower_60"),
    best_5min: int("maxAvgPower_300"),
    best_20min: int("maxAvgPower_1200"),
    hr_zone_s: zones("hrTimeInZone"),
    power_zone_s: zones("powerTimeInZone"),
    synced_at: new Date().toISOString(),
  };
}

async function getJson(path: string) {
  const response = await garmin(path);
  return response.status === 204 ? null : await response.json();
}

type Reading = [number, number | null];

/** Everything the app keeps about one day: recovery for the plan, and daily figures for the dashboard. */
async function loadDay(date: string, detailed: boolean) {
  const [day, night, heart, battery] = await Promise.all([
    getJson(`/usersummary-service/usersummary/daily?calendarDate=${date}`),
    getJson(`/hrv-service/hrv/${date}`),
    detailed ? getJson(`/wellness-service/wellness/dailyHeartRate?date=${date}`).catch(() => null) : null,
    detailed ? getJson(`/wellness-service/wellness/bodyBattery/reports/daily?startDate=${date}&endDate=${date}`).catch(() => null) : null,
  ]);
  const number = (value: unknown) => (typeof value === "number" ? value : null);
  // Garmin uses negative numbers for "couldn't measure".
  const whole = (value: unknown) => (typeof value === "number" && value >= 0 ? Math.round(value) : null);

  // The daily total includes naps and can be a stray hour when the watch was off, so it only counts
  // alongside a recorded night, and never as more than that night's length.
  const nightHours = (Date.parse(`${night?.sleepEndTimestampGMT}Z`) - Date.parse(`${night?.sleepStartTimestampGMT}Z`)) / 3600_000;
  const total = number(day?.sleepingSeconds);
  const sleep = nightHours > 0 ? Math.min(nightHours, total ? total / 3600 : nightHours) : null;

  // Garmin's day starts at local midnight, so hours since then are local hours.
  const hours = (list: Reading[] | undefined, start: string) =>
    (list ?? []).flatMap(([at, value]): [number, number][] => (value === null || value < 0 ? [] : [[Number(((at - Date.parse(`${start}Z`)) / 3600_000).toFixed(2)), value]]));
  const report = battery?.[0];
  const moderate = whole(day?.moderateIntensityMinutes);
  const vigorous = whole(day?.vigorousIntensityMinutes);
  return {
    recovery: {
      date,
      sleep_h: sleep === null ? null : Number(sleep.toFixed(1)),
      hrv: whole(night?.hrvSummary?.lastNightAvg),
      hrv_low: whole(night?.hrvSummary?.baseline?.lowUpper),
      resting_hr: whole(day?.restingHeartRate),
      resting_hr_week: whole(day?.lastSevenDaysAvgRestingHeartRate),
    },
    health: {
      date,
      steps: whole(day?.totalSteps),
      stress: whole(day?.averageStressLevel),
      intensity_minutes: moderate === null && vigorous === null ? null : (moderate ?? 0) + 2 * (vigorous ?? 0),
      body_battery_high: whole(day?.bodyBatteryHighestValue),
      body_battery_wake: whole(day?.bodyBatteryAtWakeTime),
      body_battery_now: whole(day?.bodyBatteryMostRecentValue),
      hr_low: whole(day?.minHeartRate),
      hr_high: whole(day?.maxHeartRate),
      heart_rate: halfHours(hours(heart?.heartRateValues, heart?.startTimestampGMT)),
      body_battery: hours(report?.bodyBatteryValuesArray, report?.startTimestampGMT),
    },
  };
}

const HISTORY_DAYS = 35; // Enough for a usual range over the last 28 days.
const RECENT_DAYS = 3; // Late uploads can still change these.
const AT_ONCE = 2; // Garmin starts refusing when asked for much more.

/**
 * Newest days first, saved as they arrive. If Garmin stops answering, the missing days are fetched next time.
 * Activities still sync either way, so this returns a message instead of failing.
 */
async function syncDays(db: Db, today: string): Promise<string | undefined> {
  try {
    const all = Array.from({ length: HISTORY_DAYS }, (_, i) => addDays(today, -i));
    const { data, error } = await db.from("daily_health").select("date").gte("date", all.at(-1)!);
    if (error) throw new Error(error.message);
    const known = new Set(data.map((d) => d.date));
    const dates = all.filter((date, i) => i < RECENT_DAYS || !known.has(date));
    for (let i = 0; i < dates.length; i += AT_ONCE) {
      const days = await Promise.all(dates.slice(i, i + AT_ONCE).map((date) => loadDay(date, date >= all[1])));
      // Only Garmin's columns are written, so what the person reported stays.
      const saved = [
        await db.from("recovery").upsert(days.map((d) => d.recovery), { onConflict: "user_id,date" }),
        await db.from("daily_health").upsert(days.map((d) => d.health), { onConflict: "user_id,date" }),
      ];
      for (const { error } of saved) if (error) throw new Error(error.message);
    }
  } catch (error) {
    console.error("Could not sync daily figures", error);
    return error instanceof GarminError ? error.message : "Some daily figures could not be fetched.";
  }
}

type SyncResult = { synced: boolean; imported: number; lastSyncedAt: string; error?: string };
let running: Promise<SyncResult> | null = null;

/** Two screens opening together share one sync. */
export function syncGarmin(db: Db, options: { today: string; force?: boolean }) {
  return (running ??= sync(db, options).finally(() => { running = null; }));
}

/** Imports everything the first time, then only recent activities. Safe to call often. */
async function sync(db: Db, { today, force = false }: { today: string; force?: boolean }): Promise<SyncResult> {
  const { data: state } = await db.from("garmin_sync").select("last_synced_at").maybeSingle();
  const last = state ? Date.parse(state.last_synced_at) : null;
  if (last && !force && Date.now() - last < SYNC_EVERY_MS) return { synced: false, imported: 0, lastSyncedAt: state!.last_synced_at as string };

  // Looks back a week, so late uploads and edited activities are picked up.
  const since = last ? `&startDate=${new Date(last - 7 * 86400_000).toISOString().slice(0, 10)}` : "";
  const startedAt = new Date().toISOString();
  const problem = await syncDays(db, today); // First, because today's readings matter most.
  let imported = 0;
  for (let start = 0; ; start += PAGE) {
    const response = await garmin(`/activitylist-service/activities/search/activities?start=${start}&limit=${PAGE}${since}`);
    const page = (await response.json()) as GarminActivity[];
    if (page.length > 0) {
      const { error } = await db.from("activities").upsert(page.map(toRow), { onConflict: "user_id,id" });
      if (error) throw new Error(`Could not save activities: ${error.message}`);
      imported += page.length;
    }
    if (page.length < PAGE) break;
  }
  // Recorded only after every page is in, so an interrupted import starts over instead of leaving a gap.
  const { error } = await db.from("garmin_sync").upsert({ last_synced_at: startedAt }, { onConflict: "user_id" });
  if (error) throw new Error(`Could not record the sync: ${error.message}`);
  return { synced: true, imported, lastSyncedAt: startedAt, ...(problem && { error: problem }) };
}

export type ActivityFile = { quarters: Quarter[]; profile: Profile };

/** Downloads the original file once, for how the activity changed from start to finish and its shape. */
export async function readActivityFile(activityId: number): Promise<ActivityFile> {
  const response = await garmin(`/download-service/files/activity/${activityId}`);
  const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
  const fit = Object.entries(files).find(([name]) => name.toLowerCase().endsWith(".fit"))?.[1];
  if (!fit) return { quarters: [], profile: { kind: "none", values: [] } };
  const { messages } = new Decoder(Stream.fromByteArray(fit)).read();
  const records = (messages.recordMesgs ?? []) as RecordPoint[];
  return { quarters: splitIntoQuarters(records), profile: activityProfile(records) };
}
