// Pure calculations. The coach explains these numbers and the dashboard will show them, so both always agree.

export type Activity = {
  id: number;
  type: string;
  local_date: string;
  duration_s: number;
  distance_m: number | null;
  elevation_m: number | null;
  avg_hr: number | null;
  max_hr: number | null;
  avg_power: number | null;
  norm_power: number | null;
  cadence: number | null;
  tss: number | null;
  intensity: number | null;
  load: number | null;
  best_5s: number | null;
  best_1min: number | null;
  best_5min: number | null;
  best_20min: number | null;
  hr_zone_s: number[];
  power_zone_s: number[];
  quarters: Quarter[] | null;
};

export type RecordPoint = { timestamp?: Date; power?: number; heartRate?: number; cadence?: number; enhancedAltitude?: number; altitude?: number };
export type Quarter = { avg_power: number | null; avg_hr: number | null; avg_cadence: number | null };

const DAY = 86400_000;
export const weekdayOf = (date: string) => new Date(date).toLocaleDateString("en", { weekday: "long", timeZone: "UTC" });
export const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);

export function sportOf(type: string) {
  if (/cycl|bik|ride|bmx|cyclocross/.test(type)) return "cycling";
  if (/run/.test(type)) return "running";
  if (/swim/.test(type)) return "swimming";
  if (/strength|hiit|cardio|crossfit|hyrox/.test(type)) return "strength";
  return "other";
}

const mean = (values: (number | null | undefined)[]) => {
  const known = values.filter((v): v is number => typeof v === "number");
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
};
const round = (value: number | null, digits = 0) => (value === null ? null : Number(value.toFixed(digits)));
const highest = (values: (number | null)[]) => {
  const known = values.filter((v): v is number => v !== null);
  return known.length ? Math.max(...known) : null;
};

/** Quarters by recorded points, so time spent stopped with the device paused doesn't count. */
export function splitIntoQuarters(records: RecordPoint[]): Quarter[] {
  if (records.length < 40) return [];
  const size = records.length / 4;
  return [0, 1, 2, 3].map((q) => {
    const part = records.slice(Math.round(q * size), Math.round((q + 1) * size));
    return {
      avg_power: round(mean(part.map((r) => r.power))),
      avg_hr: round(mean(part.map((r) => r.heartRate))),
      // Zero cadence is coasting, which would hide how fast the legs were turning.
      avg_cadence: round(mean(part.map((r) => r.cadence || null))),
    };
  });
}

/** What the coach is allowed to see about one activity: no name, time of day or place. */
export function summarise(a: Activity) {
  return {
    activity_id: a.id,
    date: a.local_date,
    sport: sportOf(a.type),
    type: a.type,
    minutes: Math.round(a.duration_s / 60),
    km: a.distance_m ? round(a.distance_m / 1000, 1) : null,
    climbing_m: a.elevation_m,
    avg_hr: a.avg_hr,
    max_hr: a.max_hr,
    avg_power_w: a.avg_power,
    normalised_power_w: a.norm_power,
    cadence_rpm: a.cadence,
    training_load: round(a.load),
    // Worked out from the FTP saved in Garmin, so it means nothing when that is wrong.
    tss: ftpLooksLow(a) ? null : round(a.tss),
  };
}

const totals = (list: Activity[]) => ({
  sessions: list.length,
  hours: round(list.reduce((s, a) => s + a.duration_s, 0) / 3600, 1),
  km: round(list.reduce((s, a) => s + (a.distance_m ?? 0), 0) / 1000),
  training_load: round(list.reduce((s, a) => s + (a.load ?? 0), 0)),
});

/** Rolling 7-day blocks ending today, so the current one is never a misleading part-week. */
export function weeklyTotals(activities: Activity[], today: string, weeks = 5) {
  return Array.from({ length: weeks }, (_, i) => {
    const to = addDays(today, -7 * i);
    const from = addDays(to, -6);
    const inWeek = activities.filter((a) => a.local_date >= from && a.local_date <= to);
    const bySport = Map.groupBy(inWeek, (a) => sportOf(a.type));
    return { from, to, ...totals(inWeek), by_sport: Object.fromEntries([...bySport].map(([k, v]) => [k, totals(v)])) };
  });
}

const bests = (list: Activity[]) => ({
  best_5s_w: highest(list.map((a) => a.best_5s)),
  best_1min_w: highest(list.map((a) => a.best_1min)),
  best_5min_w: highest(list.map((a) => a.best_5min)),
  best_20min_w: highest(list.map((a) => a.best_20min)),
});

export function bestPower(activities: Activity[], today: string) {
  const rides = activities.filter((a) => sportOf(a.type) === "cycling" && a.local_date <= today);
  const split = addDays(today, -27);
  return {
    last_4_weeks: bests(rides.filter((a) => a.local_date >= split)),
    previous_8_weeks: bests(rides.filter((a) => a.local_date < split && a.local_date >= addDays(split, -56))),
  };
}

/** One activity against the same sport in the 28 days before it. */
export function compareWithPrevious(activity: Activity, all: Activity[]) {
  const sport = sportOf(activity.type);
  const from = addDays(activity.local_date, -28);
  const previous = all.filter(
    (a) => a.id !== activity.id && sportOf(a.type) === sport && a.local_date >= from && a.local_date <= activity.local_date,
  );
  if (previous.length === 0) return { sessions: 0 };
  return {
    sessions: previous.length,
    average_minutes: round(mean(previous.map((a) => a.duration_s / 60))),
    average_km: round(mean(previous.map((a) => (a.distance_m ? a.distance_m / 1000 : null))), 1),
    longest_km: round(highest(previous.map((a) => (a.distance_m ? a.distance_m / 1000 : null))), 1),
    longest_minutes: round(highest(previous.map((a) => a.duration_s / 60))),
    average_hr: round(mean(previous.map((a) => a.avg_hr))),
    average_normalised_power_w: round(mean(previous.map((a) => a.norm_power))),
    average_training_load: round(mean(previous.map((a) => a.load))),
    ...bests(previous),
  };
}

/**
 * Intensity is normalised power divided by FTP. Nobody holds 90% of their true FTP for over two hours,
 * so a value like that means the FTP saved in Garmin is too low, which distorts power zones and TSS.
 */
export const ftpLooksLow = (a: Activity) => (a.intensity ?? 0) > 0.9 && a.duration_s > 2 * 3600;

export function review(activity: Activity, all: Activity[]) {
  return {
    activity: {
      ...summarise(activity),
      ...bests([activity]),
      minutes_in_hr_zones: activity.hr_zone_s.map((s) => Math.round(s / 60)),
      minutes_in_power_zones: ftpLooksLow(activity) ? [] : activity.power_zone_s.map((s) => Math.round(s / 60)),
      ftp_setting_looks_low: ftpLooksLow(activity),
      quarters: activity.quarters ?? [],
    },
    same_sport_previous_28_days: compareWithPrevious(activity, all),
    load_7_days_up_to_this: totals(
      all.filter((a) => a.local_date > addDays(activity.local_date, -7) && a.local_date <= activity.local_date),
    ),
  };
}

export const FTP_WINDOW = 42;

/**
 * Estimates FTP from real rides in the six weeks up to a date: 95% of the best 20 minutes, or the
 * average power of a ride of an hour or more if that is higher. Normalised power isn't used, because
 * stop-start rides push it above what anyone could hold. Without an all-out effort this runs low.
 */
export function estimateFtp(activities: Activity[], date: string) {
  const from = addDays(date, 1 - FTP_WINDOW);
  const rides = activities.filter((a) => sportOf(a.type) === "cycling" && a.local_date >= from && a.local_date <= date);
  const candidates = rides.flatMap((a) => [
    ...(a.best_20min ? [{ watts: Math.round(a.best_20min * 0.95), date: a.local_date, basis: "20min" as const }] : []),
    ...(a.avg_power && a.duration_s >= 3600 ? [{ watts: a.avg_power, date: a.local_date, basis: "long_ride" as const }] : []),
  ]);
  if (candidates.length === 0) return null;
  const best = candidates.reduce((a, b) => (b.watts > a.watts ? b : a));
  const best5min = highest(rides.map((a) => a.best_5min));
  // An FTP under about 80% of 5-minute power usually means no long effort was all-out.
  return { ...best, probably_low: best5min !== null && best.watts < best5min * 0.8 };
}

/** One estimate a week, oldest first. Null where there was no power data in the six weeks before. */
export function ftpHistory(activities: Activity[], today: string, weeks = 26) {
  return Array.from({ length: weeks }, (_, i) => addDays(today, -7 * (weeks - 1 - i))).map((date) => ({
    date,
    watts: estimateFtp(activities, date)?.watts ?? null,
  }));
}

/** The FTP Garmin is set to, worked back from the newest ride, because the key can't read the setting. */
export function garminFtp(activities: Activity[]) {
  const ride = activities
    .filter((a) => sportOf(a.type) === "cycling" && a.norm_power && a.intensity)
    .reduce<Activity | null>((newest, a) => (!newest || a.local_date > newest.local_date ? a : newest), null);
  return ride ? Math.round(ride.norm_power! / ride.intensity!) : null;
}
