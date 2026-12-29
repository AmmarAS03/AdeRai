import assert from "node:assert/strict";
import { test } from "node:test";
import { adjust, hardPairs, outcome, planProblems, readiness } from "../src/lib/plan-rules.ts";
import { estimateFtp, ftpHistory, garminFtp } from "../src/lib/training.ts";

const none = { sleep_h: null, hrv: null, hrv_low: null, resting_hr: null, resting_hr_week: null, reported_sleep_h: null, feel: null };
const hard = { date: "2027-01-02", sport: "cycling", title: "Sprints", detail: "6 x 15 s", minutes: 60, intensity: "hard" };
const ride = (id, local_date, over = {}) => ({ id, local_date, type: "cycling", duration_s: 3600, avg_power: null, norm_power: null, best_5min: null, best_20min: null, intensity: null, ...over });

test("missing data is unknown, not good or bad", () => {
  assert.equal(readiness(null), null);
  assert.equal(readiness(none), null);
  assert.equal(adjust(hard, null), null);
});

test("recovery signals add up, and reported sleep beats Garmin's", () => {
  assert.equal(readiness({ ...none, sleep_h: 8 }).level, "good");
  assert.equal(readiness({ ...none, sleep_h: 6 }).level, "reduced");
  assert.equal(readiness({ ...none, sleep_h: 4 }).level, "low");
  assert.equal(readiness({ ...none, sleep_h: 4, reported_sleep_h: 8 }).level, "good");
  assert.equal(readiness({ ...none, sleep_h: 8, hrv: 40, hrv_low: 47, feel: "tired" }).level, "low");
  assert.equal(readiness({ ...none, sleep_h: 6, feel: "fresh" }).level, "good");
  assert.equal(readiness({ ...none, resting_hr: 65, resting_hr_week: 60 }).level, "reduced");
});

test("the worse the recovery, the bigger the change", () => {
  const at = (r, s = hard) => adjust(s, readiness({ ...none, ...r }));
  assert.equal(at({ sleep_h: 8 }), null);
  assert.deepEqual([at({ sleep_h: 6 }).intensity, at({ sleep_h: 6 }).minutes], ["easy", 45]);
  assert.equal(at({ sleep_h: 4 }).title, "Easy spin instead");
  assert.equal(at({ sleep_h: 4, feel: "tired" }).sport, "rest");
  assert.equal(at({ sleep_h: 6 }, { ...hard, intensity: "easy" }), null);
  assert.equal(at({ sleep_h: 4 }, { ...hard, intensity: "easy", minutes: 30 }), null, "a short easy session can stay");
  assert.equal(at({ sleep_h: 6 }, { ...hard, sport: "strength" }).sport, "strength");
});

test("results compare the plan with what happened, and today stays open", () => {
  const on = (done, today = "2027-01-03", s = hard) => outcome(s, done, "2027-01-02", today)?.mark;
  assert.equal(on([{ sport: "cycling", minutes: 58 }]), "done");
  assert.equal(on([{ sport: "cycling", minutes: 20 }]), "partly");
  assert.equal(on([{ sport: "cycling", minutes: 180 }]), "changed");
  assert.equal(on([{ sport: "running", minutes: 60 }]), "changed");
  assert.equal(on([]), "missed");
  assert.equal(on([], "2027-01-02"), undefined);
  assert.equal(on([], "2027-01-01"), undefined);
  assert.equal(on([{ sport: "strength", minutes: null }], "2027-01-03", { ...hard, sport: "strength" }), "done");
  const rest = { ...hard, sport: "rest", minutes: 0, intensity: "rest" };
  assert.equal(on([], "2027-01-03", rest), "rested");
  assert.equal(on([{ sport: "cycling", minutes: 60 }], "2027-01-03", rest), "changed");
});

test("unsafe plans are caught", () => {
  const dates = ["2027-01-05", "2027-01-06", "2027-01-07"];
  const plan = (...levels) => levels.map((intensity, i) => ({ ...hard, date: dates[i], intensity, sport: intensity === "rest" ? "rest" : "cycling" }));
  assert.deepEqual(planProblems(plan("hard", "rest", "hard"), dates, []), []);
  assert.match(planProblems(plan("rest", "hard", "hard"), dates, []).join(), /two hard days/);
  assert.match(planProblems(plan("rest", "hard", "hard"), dates, ["2027-01-07"]).join(), /day before a race/);
  assert.match(planProblems(plan("easy", "easy", "hard"), dates, []).join(), /rest day/);
  assert.match(planProblems(plan("rest", "easy"), dates, []).join(), /exactly one session/);
});

test("back-to-back hard days are found across a month end, and gaps don't count", () => {
  const on = (...dates) => dates.map((date) => ({ date, intensity: "hard" }));
  assert.deepEqual(hardPairs(on("2027-01-01", "2026-12-31", "2027-01-03")), ["2026-12-31"]);
  assert.deepEqual(hardPairs(on("2027-01-01", "2027-01-03")), []);
});

test("FTP comes from the best recent effort and says when it is probably low", () => {
  const rides = [ride(1, "2026-12-20", { best_20min: 200, best_5min: 220 }), ride(2, "2026-12-10", { avg_power: 180, norm_power: 260 }), ride(3, "2026-10-01", { best_20min: 300 })];
  assert.deepEqual(estimateFtp(rides, "2026-12-28"), { watts: 190, date: "2026-12-20", basis: "20min", probably_low: false });
  assert.equal(estimateFtp([ride(1, "2026-12-20", { best_20min: 160, best_5min: 250 })], "2026-12-28").probably_low, true);
  assert.equal(estimateFtp([ride(1, "2026-12-20", { avg_power: 300, duration_s: 900 })], "2026-12-28"), null, "a short ride's power isn't an FTP");
  assert.equal(estimateFtp([], "2026-12-28"), null);
  const history = ftpHistory(rides, "2026-12-28", 4);
  assert.deepEqual(history.map((h) => h.watts), [null, 180, 190, 190], "a week without data is a gap");
  assert.equal(garminFtp([ride(1, "2026-12-20", { norm_power: 175, intensity: 1 }), ride(2, "2026-12-01", { norm_power: 200, intensity: 0.5 })]), 175);
});
