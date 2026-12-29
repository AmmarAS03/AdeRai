import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Next resolves "./training" to training.ts; Node needs to be told.
registerHooks({ resolve: (name, context, next) => next(/^\.\/[\w-]+$/.test(name) && context.parentURL?.includes("/src/lib/") ? `${name}.ts` : name, context) });
const { activityProfile, halfHours, place, usualRange } = await import("../src/lib/health.ts");
const { buildMeasures } = await import("../src/lib/measures.ts");
const { buildOpening } = await import("../src/lib/opening.ts");
const { checkDream } = await import("../src/lib/dream-rules.ts");
const { isFilePath, isTooLong, renderIndex } = await import("../src/lib/files.ts");
const { readiness } = await import("../src/lib/plan-rules.ts");
const { addDays } = await import("../src/lib/training.ts");

const TODAY = "2026-12-29";
const none = { sleep_h: null, hrv: null, hrv_low: null, resting_hr: null, resting_hr_week: null, reported_sleep_h: null, feel: null };

test("a usual range needs a week of readings and ignores odd days", () => {
  assert.equal(usualRange([50, 51, 52, null, null, 53, 54, 55]), null);
  assert.deepEqual(usualRange([10, 50, 51, 52, 53, 54, 55, 56, 57, 58, 200]), { low: 50, high: 58 });
  assert.deepEqual([40, 50, 58, 59].map((v) => place(v, { low: 50, high: 58 })), ["below", "inside", "inside", "above"]);
});

test("half hours are averaged and missing ones stay missing", () => {
  assert.deepEqual(halfHours([[0.1, 50], [0.4, 60], [2, 70]]), [[0, 55], [2, 70]]);
});

test("a ride is drawn by height, an indoor one by power, and an empty one not at all", () => {
  const records = (make) => Array.from({ length: 840 }, (_, i) => make(i));
  const hill = activityProfile(records((i) => ({ enhancedAltitude: 100 + i / 10, power: 200 })));
  assert.equal(hill.kind, "height");
  assert.equal(hill.values[0], 0, "height is above the lowest point, not above sea level");
  assert.equal(hill.values.length, 84);
  assert.equal(activityProfile(records(() => ({ enhancedAltitude: 0, power: 200 }))).kind, "power");
  assert.equal(activityProfile(records(() => ({ heartRate: 120 }))).kind, "heart_rate");
  assert.deepEqual(activityProfile([]), { kind: "none", values: [] });
});

const history = (over = {}) => ({
  recovery: Array.from({ length: 29 }, (_, i) => ({ ...none, date: addDays(TODAY, -i), sleep_h: 7 + (i % 3) / 2, hrv: 50 + (i % 10), hrv_low: 47, resting_hr: 56 + (i % 4), ...(i === 0 ? over : {}) })),
  health: Array.from({ length: 29 }, (_, i) => ({ date: addDays(TODAY, -i), steps: i ? 7000 + (i % 5) * 500 : 900, stress: 25 + (i % 6), intensity_minutes: 30 + (i % 5), body_battery_high: 80, body_battery_wake: 76, body_battery_now: 55, hr_low: 47, hr_high: 126, heart_rate: [[0, 50], [8, 74]], body_battery: [[0, 31], [6, 76], [8, 55]] })),
  activities: [], today: TODAY,
});

test("bars say whether today is below, inside or above usual, and don't judge a day that isn't over", () => {
  const bars = Object.fromEntries(buildMeasures(history({ hrv: 43, resting_hr: 66 })).bars.map((b) => [b.key, b]));
  assert.equal(bars.hrv.caption, "Below your usual 47 to 58");
  assert.match(bars["resting-hr"].caption, /^Above your usual/);
  assert.match(bars.sleep.caption, /^Inside your usual 7 h 00 to 8 h 00$/);
  assert.match(bars.steps.caption, /^So far\. A usual day is/);
  for (const b of Object.values(bars)) assert.ok(b.min <= b.amount && b.amount <= b.max, b.key);
});

test("with no data at all, nothing is made up", () => {
  const { measures, bars } = buildMeasures({ health: [], recovery: [], activities: [], today: TODAY });
  assert.deepEqual(measures.filter((m) => m.key !== "training").map((m) => m.value), Array(9).fill("–"));
  assert.ok(bars.every((b) => b.caption === "Nothing recorded yet"));
  assert.doesNotMatch(JSON.stringify(measures), /NaN|Infinity|undefined/);
});

const day = (over = {}) => ({ date: TODAY, events: [], goals: [], recovery: null, readiness: null, planned: null, suggestion: null, session: null, activities: [], workouts: [], outcome: null, ...over });
const ride = { id: 1, type: "cycling", local_date: "2026-12-28", duration_s: 24900, distance_m: 120000 };
const sprints = { date: TODAY, sport: "cycling", title: "Sprints", detail: "", minutes: 50, intensity: "hard" };

test("the coach opens with what matters today, and with no figures from recovery", () => {
  const ready = readiness({ ...none, sleep_h: 7, hrv: 40, hrv_low: 47, resting_hr: 65, resting_hr_week: 60 });
  const text = buildOpening({ today: TODAY, goals: [{ title: "Spring [crit]", target_date: "2027-01-07" }], day: day({ planned: sprints, session: { ...sprints, sport: "rest", title: "Rest instead" }, readiness: ready }), last: ride, hasNotes: true });
  assert.equal(text, "[Spring crit](#goal) is in 9 days. You [rode 120 km](#last-ride) yesterday, [your HRV is low](#hrv) and [your resting heart rate is up](#resting-hr). So I changed today’s sprints to [a rest day](#plan). How do your legs feel?");
});

test("the opening fits a first visit, a missing goal and an old ride", () => {
  const open = (over) => buildOpening({ today: TODAY, goals: [], day: day(), last: null, hasNotes: false, ...over });
  assert.match(open({}), /^We haven’t talked yet/);
  assert.match(open({ last: ride }), /What are you training for\?$/);
  assert.doesNotMatch(open({ last: { ...ride, local_date: "2026-12-20" } }), /120/);
  assert.match(open({ goals: [{ title: "Race", target_date: TODAY }] }), /is today\./);
});

test("a clean-up can't touch what it shouldn't", () => {
  const memory = (id, path = "profile.md", past_since = null) => ({ id, path, title: `Note ${id}`, content: "x", updated_at: TODAY, past_since });
  const notes = [memory("a"), memory("b"), memory("knee", "health.md"), memory("old-knee", "health.md", "2026-01-01")];
  const propose = (action, ids, over = {}) => ({ action, ids, path: "profile.md", file_description: "", title: "New", content: "New content", quote: "", reason: "why", ...over });
  const run = (...list) => checkDream(list, notes, "I ride a Bianchi, and I live in Hobart.");
  assert.deepEqual(run(propose("merge", ["a", "b"])).writes[0].replaces, ["a", "b"]);
  assert.equal(run(propose("merge", ["a", "b"]), propose("retire", ["a"])).retire.length, 0, "one change per note");
  assert.equal(run(propose("retire", ["knee"])).retire.length, 0);
  assert.equal(run(propose("merge", ["knee", "old-knee"])).writes.length, 0, "a healed injury isn't blended with a current one");
  assert.equal(run(propose("merge", ["a", "knee"])).writes.length, 0);
  assert.equal(run(propose("rewrite", ["knee"], { path: "profile.md" })).writes[0].path, "health.md");
  assert.equal(run(propose("rewrite", ["old-knee"])).writes[0].past_since, "2026-01-01");
  assert.equal(run(propose("rewrite", ["nope"]), propose("merge", ["a"]), propose("add", ["a"])).writes.length, 0);

  const said = { quote: "I ride a Bianchi" };
  assert.equal(run(propose("add", [], said)).writes.length, 1);
  assert.equal(run(propose("add", [])).writes.length, 0, "a new note must quote the person");
  assert.equal(run(propose("add", [], { quote: "I ride a Trek" })).writes.length, 0);
  assert.equal(run(propose("add", [], { ...said, title: "note A" })).writes.length, 0, "already known");
  assert.equal(run(propose("add", [], { ...said, path: "/etc/passwd" })).writes.length, 0);
  assert.equal(run(...Array.from({ length: 12 }, (_, i) => propose("add", [], { ...said, title: `T${i}` }))).writes.length, 8);

  assert.deepEqual(run(propose("move", ["a", "b"], { path: "equipment/bikes.md", file_description: "Bikes" })), { files: [{ path: "equipment/bikes.md", description: "Bikes" }], writes: [], moves: [{ id: "a", path: "equipment/bikes.md" }, { id: "b", path: "equipment/bikes.md" }], retire: [], notes: ["Moved 2 notes to equipment/bikes.md"] });
  assert.equal(run(propose("move", ["knee"])).moves.length, 0, "an injury can't leave the health files");
  assert.equal(run(propose("move", ["knee"], { path: "health/knee.md" })).moves.length, 1);
  assert.equal(run(propose("move", ["a"])).moves.length, 0, "already there");
});

test("the index shows every note while there are few, then only names those outside health and profile", () => {
  const note = (path, title) => ({ id: title, path, title, content: `${title} in full`, updated_at: TODAY, past_since: null });
  const notes = [note("health.md", "Knee"), note("equipment.md", "Trainer"), note("projects/crit.md", "Gels")], files = [{ path: "projects/crit.md", description: "The race" }];
  const small = renderIndex(notes, files);
  assert.match(small, /Knee in full[\s\S]*Trainer in full[\s\S]*projects\/crit\.md \(The race\)\n.*Gels in full/);
  assert.doesNotMatch(small, /titles only|schedule\.md/, "empty files are left out");
  const index = renderIndex([...notes, { ...note("projects/crit.md", "Long"), content: "x".repeat(8000) }], files);
  assert.match(index, /Knee in full/);
  assert.match(index, /equipment\.md: titles only\n- \[Train\] Trainer/);
  assert.doesNotMatch(index, /Trainer in full|Gels in full/);
  assert.deepEqual(["profile.md", "projects/a-b.md", "random.md", "memory.md", "a/b/c.md", "../x.md", "projects/x.txt"].map(isFilePath), [true, true, false, false, false, false, false]);
  assert.equal(isTooLong(Array(26).fill(note("a", "b"))), true);
});
