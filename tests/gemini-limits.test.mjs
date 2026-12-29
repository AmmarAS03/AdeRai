import assert from "node:assert/strict";
import { test } from "node:test";
import { dailyResetText, pause, readLimit } from "../src/lib/gemini-limits.ts";

test("the kind of limit and the wait come from Google's answer", () => {
  assert.deepEqual(readLimit('{"quotaId":"GenerateRequestsPerMinutePerProjectPerModel-FreeTier"},{"retryDelay": "34s"}'), { per: "minute", seconds: 35 });
  assert.deepEqual(readLimit("Please retry in 7.4s."), { per: "minute", seconds: 9 });
  assert.deepEqual(readLimit("unreadable"), { per: "minute", seconds: 61 });
  assert.deepEqual(readLimit('"retryDelay": "900s"'), { per: "minute", seconds: 65 });
  assert.deepEqual(readLimit('{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"},{"retryDelay": "34s"}'), { per: "day" });
});

test("the daily reset is given in local time, in winter and summer", () => {
  assert.equal(dailyResetText(new Date("2026-12-30T01:00:00Z"), "Australia/Brisbane"), "today at 6 PM");
  assert.equal(dailyResetText(new Date("2026-12-30T09:00:00Z"), "Australia/Brisbane"), "tomorrow at 6 PM");
  assert.equal(dailyResetText(new Date("2026-07-01T01:00:00Z"), "Australia/Brisbane"), "today at 5 PM");
});

test("a cancelled wait stops at once", async () => {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 10);
  await assert.rejects(pause(30, stop.signal));
});
