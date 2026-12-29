// Turns stored readings into what the dashboard, the chat's side panel and the usual-range bars show.
import { shortDate, weekdayShort } from "./format";
import { place, usualRange, type HealthDay, type Place, type Range } from "./health";
import type { Recovery } from "./plan-rules";
import { addDays, estimateFtp, ftpHistory, garminFtp, weeklyTotals, type Activity } from "./training";

export type Bar = { label: string; name: string; value: number | null; text: string };
export type Shape =
  /** `floor` is the value drawn as height zero. */
  | { kind: "bars"; bars: Bar[]; floor: number }
  | { kind: "day"; readings: [number, number][]; low: number; high: number };
export type MeasureKey = "body-battery" | "sleep" | "hrv" | "resting-hr" | "heart-rate" | "stress" | "steps" | "intensity" | "training" | "ftp";
export type Measure = { key: MeasureKey; name: string; value: string; unit: string; text: string; shape: Shape };
export type UsualBar = { key: MeasureKey; name: string; value: string; amount: number; range: Range | null; min: number; max: number; place: Place | null; caption: string };

export type RecoveryDay = Recovery & { date: string };

const DAYS = 7;
const USUAL_DAYS = 28;
export const number = (value: number) => Math.round(value).toLocaleString("en-AU");
export function hoursText(hours: number) {
  const minutes = Math.round(hours * 60);
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}

const clock = (hour: number) => `${String(Math.floor(hour)).padStart(2, "0")}:${String(Math.floor((hour % 1) * 60)).padStart(2, "0")}`;
const list = (range: Range, show: (v: number) => string) => `${show(range.low)} to ${show(range.high)}`;
function usualText(p: Place | null, range: Range | null, show: (v: number) => string) {
  if (!range || !p) return "Still learning what is usual for you.";
  return { below: "Below your usual ", inside: "Inside your usual ", above: "Above your usual " }[p] + `${list(range, show)}.`;
}

export function buildMeasures(input: { health: HealthDay[]; recovery: RecoveryDay[]; activities: Activity[]; today: string }) {
  const { activities, today } = input;
  const health = new Map(input.health.map((d) => [d.date, d]));
  const recovery = new Map(input.recovery.map((d) => [d.date, d]));
  const week = Array.from({ length: DAYS }, (_, i) => addDays(today, i - DAYS + 1));
  const before = Array.from({ length: USUAL_DAYS }, (_, i) => addDays(today, i - USUAL_DAYS));

  const series = {
    sleep: (d: string) => recovery.get(d)?.reported_sleep_h ?? recovery.get(d)?.sleep_h ?? null,
    hrv: (d: string) => recovery.get(d)?.hrv ?? null,
    "resting-hr": (d: string) => recovery.get(d)?.resting_hr ?? null,
    stress: (d: string) => health.get(d)?.stress ?? null,
    steps: (d: string) => health.get(d)?.steps ?? null,
    intensity: (d: string) => health.get(d)?.intensity_minutes ?? null,
  };
  type Daily = keyof typeof series;
  const usual = Object.fromEntries(
    (Object.keys(series) as Daily[]).map((key) => {
      const range = usualRange(before.map(series[key]), key === "sleep" ? 1 : 0);
      // The plan treats HRV under Garmin's own limit as low, so the bar has to agree with it.
      const limit = key === "hrv" ? recovery.get(today)?.hrv_low : null;
      return [key, range && limit ? { low: Math.min(limit, range.high), high: range.high } : range];
    }),
  ) as Record<Daily, Range | null>;

  const daily = (key: Daily, show: (v: number) => string, fromZero = false): Shape => {
    const bars = week.map((d) => {
      const value = series[key](d);
      return { label: weekdayShort(d), name: d === today ? "Today" : `${weekdayShort(d)} ${shortDate(d)}`, value, text: value === null ? "No reading" : show(value) };
    });
    const values = bars.flatMap((b) => b.value ?? []);
    const spread = Math.max(...values) - Math.min(...values);
    return { kind: "bars", bars, floor: fromZero || !values.length ? 0 : Math.max(0, Math.min(...values) - Math.max(spread * 0.4, 1)) };
  };
  const where = (key: Daily): Place | null => {
    const value = series[key](today);
    return value === null || !usual[key] ? null : place(value, usual[key]);
  };
  const missing = "No reading yet today.";
  const average = (key: Daily) => {
    const values = week.flatMap((d) => series[key](d) ?? []);
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  };

  const sleep = series.sleep(today);
  const hrv = series.hrv(today);
  const resting = series["resting-hr"](today);
  const stress = series.stress(today);
  const steps = series.steps(today);
  const intensity = series.intensity(today);
  const now = health.get(today);
  const battery = now?.body_battery_now ?? null;
  const heart = now?.heart_rate ?? [];
  const ftp = estimateFtp(activities, today);
  const setting = garminFtp(activities);
  const ftpWeeks = ftpHistory(activities, today, 12);
  const firstFtp = ftpWeeks.find((w) => w.watts !== null);
  const weeks = weeklyTotals(activities, today, DAYS).reverse();

  const batteryShape: Shape =
    now && now.body_battery.length > 1
      ? { kind: "day", readings: now.body_battery, low: 0, high: 100 }
      : { kind: "bars", floor: 0, bars: week.map((d) => ({ label: weekdayShort(d), name: d === today ? "Today" : `${weekdayShort(d)} ${shortDate(d)}`, value: health.get(d)?.body_battery_high ?? null, text: health.get(d)?.body_battery_high?.toString() ?? "No reading" })) };

  const measures: Measure[] = [
    {
      key: "body-battery", name: "Body Battery", value: battery === null ? "–" : `${battery}`, unit: "", shape: batteryShape,
      text: battery === null ? missing : `${now!.body_battery_wake === null ? "" : `You woke at ${now!.body_battery_wake}. `}${now!.body_battery.length ? `This is from ${clock(now!.body_battery.at(-1)![0])}` : "This is your latest reading"}, out of 100.`,
    },
    {
      key: "sleep", name: "Sleep", value: sleep === null ? "–" : hoursText(sleep), unit: "", shape: daily("sleep", hoursText, true),
      text: sleep === null ? "No sleep recorded for last night." : usualText(where("sleep"), usual.sleep, hoursText),
    },
    { key: "hrv", name: "HRV", value: hrv === null ? "–" : `${hrv}`, unit: "ms", shape: daily("hrv", (v) => `${v} ms`), text: hrv === null ? "No HRV recorded for last night." : usualText(where("hrv"), usual.hrv, number) },
    { key: "resting-hr", name: "Resting heart rate", value: resting === null ? "–" : `${resting}`, unit: "bpm", shape: daily("resting-hr", (v) => `${v} bpm`), text: resting === null ? missing : usualText(where("resting-hr"), usual["resting-hr"], number) },
    {
      key: "heart-rate", name: "Heart rate", value: heart.length ? `${heart.at(-1)![1]}` : "–", unit: "bpm",
      shape: { kind: "day", readings: heart, low: Math.max(0, (now?.hr_low ?? 40) - 12), high: Math.max(...heart.map(([, v]) => v), 100) },
      text: heart.length ? `Your average around ${clock(heart.at(-1)![0])}. Lowest ${now?.hr_low}, highest ${now?.hr_high} today.` : missing,
    },
    { key: "stress", name: "Stress", value: stress === null ? "–" : `${stress}`, unit: "", shape: daily("stress", number, true), text: stress === null ? missing : `Today’s average, out of 100. ${usualText(where("stress"), usual.stress, number)}` },
    { key: "steps", name: "Steps", value: steps === null ? "–" : number(steps), unit: "", shape: daily("steps", number, true), text: steps === null ? missing : `So far today. ${usual.steps ? `A usual day is ${list(usual.steps, number)}.` : usualText(null, null, number)}` },
    {
      key: "intensity", name: "Intensity minutes", value: intensity === null ? "–" : `${intensity}`, unit: "min", shape: daily("intensity", (v) => `${v} min`, true),
      text: intensity === null ? missing : `So far today. ${number((average("intensity") ?? 0) * week.filter((d) => series.intensity(d) !== null).length)} over the last seven days. Vigorous minutes count twice.`,
    },
    {
      key: "training", name: "Training, 7 days", value: `${weeks.at(-1)!.hours}`, unit: "h",
      shape: { kind: "bars", floor: 0, bars: weeks.map((w) => ({ label: shortDate(w.to), name: `${shortDate(w.from)} to ${shortDate(w.to)}`, value: w.hours, text: `${w.hours} h` })) },
      text: `${weeks.at(-1)!.sessions} ${weeks.at(-1)!.sessions === 1 ? "activity" : "activities"} and ${weeks.at(-1)!.km} km. The seven days before had ${weeks.at(-2)!.hours} h.`,
    },
    {
      key: "ftp", name: "Estimated FTP", value: ftp ? `${ftp.watts}` : "–", unit: "W",
      shape: { kind: "bars", floor: ftp ? Math.max(0, Math.min(...ftpWeeks.flatMap((w) => w.watts ?? [])) - 30) : 0, bars: ftpWeeks.map((w) => ({ label: shortDate(w.date), name: `Week to ${shortDate(w.date)}`, value: w.watts, text: w.watts === null ? "No power data" : `${w.watts} W` })) },
      text: !ftp ? "Needs a ride with a power meter or smart trainer in the last six weeks."
        : `${ftp.basis === "20min" ? "95% of your best 20 minutes" : "Your best average over an hour or more"}, on ${shortDate(ftp.date)}.${firstFtp && firstFtp.watts !== ftp.watts ? ` ${ftp.watts > firstFtp.watts! ? "Up" : "Down"} ${Math.abs(ftp.watts - firstFtp.watts!)} W since ${shortDate(firstFtp.date)}.` : ""}${ftp.probably_low ? " An all-out 20 minutes would probably raise it." : ""}${setting && Math.abs(setting - ftp.watts) / ftp.watts > 0.05 ? ` Garmin is using about ${setting} W, so its training zones may be off.` : ""}`,
    },
  ];

  const bar = (key: Daily, show: (v: number) => string, inRange: (v: number) => string, soFar = false): UsualBar => {
    const amount = series[key](today);
    const range = usual[key];
    const values = [...before, today].flatMap((d) => series[key](d) ?? []);
    const lowest = Math.min(...values, range?.low ?? Infinity);
    const highest = Math.max(...values, range?.high ?? -Infinity);
    const margin = Math.max((highest - lowest) * 0.12, 1);
    const measure = measures.find((m) => m.key === key)!;
    // Steps and intensity minutes only grow, so "below" says nothing until the day is over.
    const p = amount === null || !range ? null : place(amount, range);
    const settled = soFar && p === "below" ? null : p;
    return {
      key, name: measure.name, value: amount === null ? "No reading" : show(amount), amount: amount ?? NaN, range, place: settled,
      min: values.length ? Math.max(0, lowest - margin) : 0, max: values.length ? highest + margin : 1,
      caption: amount === null ? (range ? `Usual is ${list(range, inRange)}` : "Nothing recorded yet") : !range ? "Still learning your usual" : settled === null ? `So far. A usual day is ${list(range, inRange)}` : usualText(p, range, inRange).slice(0, -1),
    };
  };
  const bars = [
    bar("sleep", hoursText, hoursText),
    bar("hrv", (v) => `${number(v)} ms`, number),
    bar("resting-hr", (v) => `${number(v)} bpm`, number),
    bar("stress", number, number),
    bar("steps", number, number, true),
    bar("intensity", (v) => `${number(v)} min`, number, true),
  ];
  return { measures, bars };
}
