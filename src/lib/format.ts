import type { Activity } from "./training";
import { sportOf } from "./training";

const formatter = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", ...options });
  return (date: string) => format.format(new Date(date));
};
export const shortDate = formatter({ day: "numeric", month: "short" });
export const weekdayDate = formatter({ weekday: "short", day: "numeric", month: "short" });
export const weekdayShort = formatter({ weekday: "short" });
export const weekdayLong = formatter({ weekday: "long" });
export const longDate = formatter({ weekday: "long", day: "numeric", month: "long" });
export const monthName = formatter({ month: "long", year: "numeric" });

export const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export function duration(seconds: number) {
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}
export const describeActivity = (a: Activity) =>
  [capitalise(sportOf(a.type) === "other" ? a.type.replaceAll("_", " ") : sportOf(a.type)), a.distance_m && `${(a.distance_m / 1000).toFixed(1)} km`, duration(a.duration_s), a.avg_power && `${a.avg_power} W average`]
    .filter(Boolean)
    .join(", ");
/** A few words for a calendar cell. */
export const briefActivity = (a: Activity) =>
  `${{ cycling: "Ride", running: "Run", swimming: "Swim", strength: "Strength", other: capitalise(a.type.replaceAll("_", " ")) }[sportOf(a.type)]} ${a.distance_m && a.distance_m >= 1000 ? `${Math.round(a.distance_m / 1000)} km` : duration(a.duration_s)}`;
export function daysUntil(date: string, today: string) {
  const days = Math.round((Date.parse(date) - Date.parse(today)) / 86400_000);
  return days === 0 ? "Today" : days === 1 ? "Tomorrow" : days > 0 ? `${days} days` : days === -1 ? "Yesterday" : `${-days} days ago`;
}
