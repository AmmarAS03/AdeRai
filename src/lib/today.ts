import "server-only";
import { cookies } from "next/headers";

/** Today's date where the user is, so "I trained today" lands on the right day. */
export function todayIn(timeZone?: string) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/** For pages and form actions. The browser keeps the cookie up to date; see time-zone.tsx. */
export async function getToday() {
  const zone = (await cookies()).get("tz")?.value;
  return todayIn(zone ? decodeURIComponent(zone) : undefined);
}
