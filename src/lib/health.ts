// Pure calculations on daily readings. No reading is ever filled in: a missing one stays missing.
import type { RecordPoint } from "./training";

export type HealthDay = {
  date: string;
  steps: number | null;
  stress: number | null;
  intensity_minutes: number | null;
  body_battery_high: number | null;
  body_battery_wake: number | null;
  body_battery_now: number | null;
  hr_low: number | null;
  hr_high: number | null;
  heart_rate: [number, number][];
  body_battery: [number, number][];
};
export type Range = { low: number; high: number };
/** "none" means the file was read and had nothing to draw, so it isn't downloaded again. */
export type Profile = { kind: "height" | "power" | "heart_rate" | "none"; values: number[] };

const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/** Averages readings into half hours, skipping any half hour without one. */
export function halfHours(readings: [number, number][]): [number, number][] {
  const slots = Map.groupBy(readings, ([hour]) => Math.floor(hour * 2) / 2);
  return [...slots].sort(([a], [b]) => a - b).map(([hour, list]) => [hour, Math.round(average(list.map(([, v]) => v)))]);
}

const MIN_DAYS = 7;

/** Where eight days in ten fall. Null until there are enough days to call anything usual. */
export function usualRange(values: (number | null)[], digits = 0): Range | null {
  const known = values.filter((v): v is number => v !== null).sort((a, b) => a - b);
  if (known.length < MIN_DAYS) return null;
  const at = (share: number) => {
    const position = share * (known.length - 1);
    const i = Math.floor(position);
    return known[i] + (known[Math.min(i + 1, known.length - 1)] - known[i]) * (position - i);
  };
  return { low: Number(at(0.1).toFixed(digits)), high: Number(at(0.9).toFixed(digits)) };
}

export type Place = "below" | "inside" | "above";
export const place = (value: number, range: Range): Place => (value < range.low ? "below" : value > range.high ? "above" : "inside");

const PROFILE_POINTS = 84;

/** The outline of an activity: height above its lowest point, or power or heart rate when it was flat or indoors. */
export function activityProfile(records: RecordPoint[]): Profile {
  const outline = (read: (r: RecordPoint) => number | undefined) => {
    const values = records.map(read).filter((v): v is number => typeof v === "number");
    if (values.length < PROFILE_POINTS) return null;
    const size = values.length / PROFILE_POINTS;
    return Array.from({ length: PROFILE_POINTS }, (_, i) => average(values.slice(Math.floor(i * size), Math.floor((i + 1) * size))));
  };
  const height = outline((r) => r.enhancedAltitude ?? r.altitude);
  if (height && Math.max(...height) - Math.min(...height) >= 5) {
    const lowest = Math.min(...height);
    return { kind: "height", values: height.map((v) => Math.round(v - lowest)) };
  }
  const power = outline((r) => r.power);
  if (power && Math.max(...power) > 0) return { kind: "power", values: power.map(Math.round) };
  const heart = outline((r) => r.heartRate);
  return heart ? { kind: "heart_rate", values: heart.map(Math.round) } : { kind: "none", values: [] };
}
