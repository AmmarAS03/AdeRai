import assert from "node:assert/strict";
import { test } from "node:test";
import { review, bestPower, compareWithPrevious, ftpLooksLow, splitIntoQuarters, sportOf, weeklyTotals } from "../src/lib/training.ts";

const make = (id, local_date, over = {}) => ({
  id, local_date, type: "cycling", duration_s: 3600, distance_m: 30000, elevation_m: 0, avg_hr: 140, norm_power: 200, load: 50,
  best_5s: null, best_1min: null, best_5min: null, best_20min: null, hr_zone_s: [], power_zone_s: [], quarters: null, ...over,
});

test("weeks are 7-day blocks with no gap or overlap", () => {
  const list = [make(1, "2026-12-28"), make(2, "2026-12-22"), make(3, "2026-12-21"), make(4, "2026-12-15"), make(5, "2026-12-14")];
  const weeks = weeklyTotals(list, "2026-12-28", 3);
  assert.deepEqual(weeks.map((w) => w.sessions), [2, 2, 1]);
  assert.deepEqual([weeks[0].from, weeks[0].to, weeks[1].to], ["2026-12-22", "2026-12-28", "2026-12-21"]);
  assert.equal(weeks[0].by_sport.cycling.km, 60);
});

test("a comparison excludes the activity itself, other sports, later days and older weeks", () => {
  const ride = make(1, "2026-12-28", { distance_m: 120000 });
  const all = [ride, make(2, "2026-12-20"), make(3, "2026-11-30", { distance_m: 50000 }), make(4, "2026-11-29", { distance_m: 90000 }),
    make(5, "2026-12-21", { type: "running" }), make(6, "2026-12-29", { distance_m: 99000 })];
  const result = compareWithPrevious(ride, all);
  assert.equal(result.sessions, 2);
  assert.equal(result.longest_km, 50);
  assert.equal(result.average_km, 40);
  assert.deepEqual(compareWithPrevious(ride, [ride]), { sessions: 0 });
});

test("best power separates the last four weeks from the eight before", () => {
  const list = [make(1, "2026-12-28", { best_5s: 700 }), make(2, "2026-12-01", { best_5s: 800 }), make(3, "2026-11-30", { best_5s: 900 }), make(4, "2026-10-05", { best_5s: 990 })];
  const power = bestPower(list, "2026-12-28");
  assert.equal(power.last_4_weeks.best_5s_w, 800);
  assert.equal(power.previous_8_weeks.best_5s_w, 900);
  assert.equal(power.last_4_weeks.best_1min_w, null);
});

test("quarters ignore coasting for cadence and cope with missing sensors", () => {
  const records = Array.from({ length: 80 }, (_, i) => ({ power: i < 40 ? 200 : 100, cadence: i % 2 ? 90 : 0 }));
  const quarters = splitIntoQuarters(records);
  assert.deepEqual(quarters.map((q) => q.avg_power), [200, 200, 100, 100]);
  assert.deepEqual(quarters[0], { avg_power: 200, avg_hr: null, avg_cadence: 90 });
  assert.deepEqual(splitIntoQuarters([]), []);
});

test("a long ride at an impossible intensity points to a wrong FTP setting", () => {
  assert.equal(ftpLooksLow(make(1, "2026-12-28", { duration_s: 24900, intensity: 0.94 })), true);
  assert.equal(ftpLooksLow(make(1, "2026-12-28", { duration_s: 3000, intensity: 1.02 })), false);
  assert.equal(ftpLooksLow(make(1, "2026-12-28", { duration_s: 24900 })), false);
});

test("scores based on a wrong FTP are withheld", () => {
  const ride = make(1, "2026-12-28", { duration_s: 24900, intensity: 0.94, tss: 614, power_zone_s: [600] });
  assert.equal(review(ride, [ride]).activity.tss, null);
  assert.deepEqual(review(ride, [ride]).activity.minutes_in_power_zones, []);
  assert.equal(review({ ...ride, intensity: 0.7 }, []).activity.tss, 614);
});

test("Garmin types map to sports", () => {
  assert.deepEqual(["virtual_ride", "road_biking", "treadmill_running", "lap_swimming", "strength_training", "yoga"].map(sportOf),
    ["cycling", "cycling", "running", "swimming", "strength", "other"]);
});
