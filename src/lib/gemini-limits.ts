// Gemini's free plan allows a number of requests a minute and a day. This reads which one was reached.

export type Limit = { per: "minute"; seconds: number } | { per: "day" };

const LONGEST_WAIT_S = 65;

/** Reads the body of a 429 answer. Without a hint from Google, a full minute is always long enough. */
export function readLimit(body: string): Limit {
  if (/PerDay/i.test(body)) return { per: "day" };
  const asked = Number(/"retryDelay":\s*"(\d+(?:\.\d+)?)s"/.exec(body)?.[1] ?? /retry in (\d+(?:\.\d+)?)s/i.exec(body)?.[1] ?? 60);
  return { per: "minute", seconds: Math.min(Math.ceil(asked) + 1, LONGEST_WAIT_S) };
}

/** Daily limits start again at midnight in California. Said in the clock of whoever reads it. */
export function dailyResetText(now: Date, timeZone?: string): string {
  const [h, m, s] = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Los_Angeles", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(now).split(":").map(Number);
  const reset = new Date(now.getTime() + (86_400 - h * 3600 - m * 60 - s) * 1000);
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(reset).replace(":00", "").replace(/\s/g, " ");
  return `${day(reset) === day(now) ? "today" : "tomorrow"} at ${time}`;
}

/** Waits, unless the request is cancelled first. */
export function pause(seconds: number, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal!.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, seconds * 1000);
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, { once: true });
  });
}
