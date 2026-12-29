import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";
import { hasHardEfforts, isIndoor, wattGuide, wattTargets, withTrueIntensity } from "../src/lib/effort.ts";

// Next resolves "./files" to files.ts; Node needs to be told.
registerHooks({ resolve: (name, context, next) => next(/^\.\/[\w-]+$/.test(name) && context.parentURL?.includes("/src/lib/") ? `${name}.ts` : name, context) });
const { newNotes } = await import("../src/lib/dream-rules.ts");

const ride = (title, detail = "", intensity = "moderate") => ({ sport: "cycling", title, detail, intensity });
const ftp = { watts: 200, probably_low: false };

test("hard efforts are recognised in the ways a coach writes them", () => {
  for (const detail of ["Outdoor endurance ride with 3x1-minute hard efforts.", "4x30-second hard power bursts. Plus light core work (planks 3x45s).", "5 x 3 min at 110% FTP", "Include three hard one-minute intervals", "Ride easy, then 6 × 1 min all-out", "Tempo with a few hard efforts"]) {
    assert.equal(hasHardEfforts(ride("Ride", detail)), true, detail);
  }
  for (const detail of ["Short spin with 2x15-second power jumps to activate the legs.", "Easy spin with a few 10-second leg speed bursts.", "Steady riding. No hard efforts today.", "3 x 10 min just below FTP", "Easy recovery ride.", "Core work: planks 3x45s"]) {
    assert.equal(hasHardEfforts(ride("Ride", detail)), false, detail);
  }
});

test("a label is only ever raised, and only for rides and runs", () => {
  assert.equal(withTrueIntensity(ride("Ride", "3x1 min hard")).intensity, "hard");
  assert.equal(withTrueIntensity(ride("Steady", "Easy.", "hard")).intensity, "hard");
  const lift = { sport: "strength", title: "Full body", detail: "Squats, 3 x 40 s hard", intensity: "moderate" };
  assert.equal(withTrueIntensity(lift), lift);
});

test("watts fit the length of the effort and are left out when unknown", () => {
  assert.match(wattTargets(ride("Openers", "4x30-second hard bursts", "hard"), ftp), /easy parts 100 to 130 W; 30 s efforts 260 to 300 W\. .*FTP of 200 W\.$/);
  assert.match(wattTargets(ride("VO2", "5 x 3 min hard", "hard"), ftp), /3 min efforts 210 to 230 W/);
  assert.match(wattTargets(ride("Spin", "Relaxed.", "easy"), { ...ftp, probably_low: true }), /whole ride 100 to 130 W\. .*may be low/);
  assert.match(wattTargets(ride("Activation", "2x15-second jumps", "easy"), ftp), /15 s efforts by feel/);
  assert.equal(wattTargets(ride("Spin", "Hold 120 W.", "easy"), ftp), null, "already has a target");
  assert.equal(wattTargets(ride("Spin"), null), null);
  assert.match(wattGuide(ftp), /Easy riding 100 to 130 W\..*under 1 min 260 to 300 W/);
  assert.match(wattGuide(null), /no watt targets/);
  assert.equal(isIndoor(ride("Easy spin", "On the Kickr Snap")), true);
  assert.equal(isIndoor(ride("Outdoor easy spin")), false);
});

test("a missed note must quote the person and be new", () => {
  const fact = (quote, title) => ({ quote, path: "equipment.md", title, content: "Detail." });
  const kept = newNotes([fact("I have home weights", "Weights"), fact("I own a rower", "Rower"), fact("home weights", "weights"), fact("have", "Kickr snap trainer"), fact("", "Empty")], "Hi, I have home-weights.", [{ title: "Kickr Snap trainer" }]);
  assert.deepEqual(kept.map((n) => n.title), ["Weights"]);
});
