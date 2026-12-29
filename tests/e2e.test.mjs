// Runs the built app against local Supabase, with a fake Gemini server.
// Usage: supabase start && npm test
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { after, before, test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { startFakeGarmin } from "./fake-garmin.mjs";
import { startFakeGemini } from "./fake-gemini.mjs";

// The app has one account and no sign-in, so each person here gets their own copy of it.
const emailFor = (name) => `e2e-${name}-${randomUUID()}@example.test`;
const PEOPLE = {
  ana: { port: 3100, email: emailFor("ana") },
  ben: { port: 3102, email: emailFor("ben") },
  owner: { port: 3103, email: emailFor("owner"), garmin: "fake-garmin-key" },
};
const APP = "http://127.0.0.1:3100";
const APP_PRIVATE = "http://127.0.0.1:3101"; // the owner's account with sharing switched off, as it is by default
const env = Object.fromEntries(
  execFileSync("supabase", ["status", "-o", "env"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
    .split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replaceAll('"', "")]),
);
assert.match(env.API_URL, /127\.0\.0\.1|localhost/, "tests only run against local Supabase");
const KEY = env.PUBLISHABLE_KEY ?? env.ANON_KEY;
const database = `supabase_db_${readFileSync("supabase/config.toml", "utf8").match(/^project_id = "(.+)"/m)[1]}`;
const admin = createClient(env.API_URL, env.SECRET_KEY ?? env.SERVICE_ROLE_KEY, { auth: { persistSession: false } });

/** What the coach was told before its latest answer: its instructions, and the message with what was found for it. */
const told = () => JSON.stringify(gemini.requests.at(-1).systemInstruction);
const sentWith = () => JSON.stringify(gemini.requests.at(-1).contents.at(-1));

let gemini, garmin, ana, ben, owner;
const apps = [];
const userIds = [];

async function open(name) {
  const { port, email } = PEOPLE[name];
  const home = `http://127.0.0.1:${port}`;
  // A direct connection as the same person, to look at what the app stored.
  const db = createClient(env.API_URL, KEY, { auth: { persistSession: false } });
  const { data, error } = await db.auth.signUp({ email, password: "test-password-1" });
  assert.ifError(error);
  userIds.push(data.user.id);
  const say = async (text, id = randomUUID(), messageId = randomUUID(), timeZone = "Asia/Jakarta", app = home) => {
    const res = await fetch(`${app}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, messageId, text, timeZone }),
    });
    return { status: res.status, body: await res.text(), id, messageId };
  };
  /** Submits a form the way a browser without JavaScript would, so real pages and server actions are tested. */
  const submit = async (path, button, fields = {}) => {
    const html = await (await page(path)).text();
    const form = html.match(/<form[\s\S]*?<\/form>/g).find((f) => f.includes(`>${button}</button>`));
    assert.ok(form, `${path} has a "${button}" button`);
    const data = new FormData();
    for (const [input] of form.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) {
      const attribute = (name) => (input.match(new RegExp(` ${name}="([^"]*)"`))?.[1] ?? "").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
      data.append(attribute("name"), attribute("value"));
    }
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    const res = await fetch(home + path, { method: "POST", headers: { origin: home }, body: data });
    return (await res.text()).replaceAll("<!-- -->", "");
  };
  const page = (path) => fetch(home + path, { redirect: "manual" });
  const sync = (app = home) => fetch(`${app}/api/sync?force`, { method: "POST" }).then((r) => r.json());
  return { id: data.user.id, db, say, page, sync, submit };
}

before(async () => {
  gemini = await startFakeGemini(3199);
  garmin = await startFakeGarmin(3197);
  [ana, ben, owner] = await Promise.all(["ana", "ben", "owner"].map(open));
  const copies = [...Object.values(PEOPLE).map((p) => ({ ...p, share: "yes" })), { ...PEOPLE.owner, port: 3101, share: "" }];
  for (const { port, email, garmin: key = "", share } of copies) apps.push(spawn("node_modules/.bin/next", ["start", "-p", `${port}`, "-H", "127.0.0.1"], {
    // Every key is set here, because the app would otherwise read the real ones from .env.local.
    env: { ...process.env, SHARE_TRAINING_WITH_AI: share, GARMIN_API_KEY: key, GARMIN_USER_EMAIL: email, GARMIN_BASE_URL: "http://127.0.0.1:3197", CHAT_MODEL: "gemini-3.5-flash-lite", SUPABASE_URL: env.API_URL, SUPABASE_PUBLISHABLE_KEY: KEY, SUPABASE_SECRET_KEY: env.SECRET_KEY ?? env.SERVICE_ROLE_KEY, GOOGLE_GENERATIVE_AI_API_KEY: "fake", GEMINI_BASE_URL: "http://127.0.0.1:3199/v1beta" },
    stdio: process.env.DEBUG ? "inherit" : "ignore",
  }));
  await Promise.all(copies.map(async ({ port }) => {
    for (let i = 0; !(await fetch(`http://127.0.0.1:${port}/`).then((r) => r.ok, () => false)); i++) {
      assert.ok(i < 100, `the app on ${port} did not start`);
      await new Promise((r) => setTimeout(r, 200));
    }
  }));
});

after(async () => {
  apps.forEach((app) => app.kill());
  gemini?.close();
  garmin?.close();
  await Promise.all(userIds.map((id) => admin.auth.admin.deleteUser(id)));
});

const askAs = (headers, path = "/", method = "GET") => new Promise((resolve, reject) => {
  // fetch() doesn't allow choosing the Host header.
  request(APP + path, { method, headers }, (res) => { res.resume(); resolve(res.statusCode); }).on("error", reject).end();
});

test("the app opens without signing in, but only for this computer", async () => {
  assert.equal(await askAs({}), 200);
  assert.equal(await askAs({ host: "192.168.1.20:3100" }), 403, "another device on the network");
  assert.equal(await askAs({ host: "evil.example" }), 403, "a website pointed at this computer");
  assert.equal(await askAs({ origin: "https://evil.example" }, "/api/sync", "POST"), 403, "a request from another website");
  assert.equal(await askAs({ origin: "null" }, "/api/chat", "POST"), 403);
  for (const gone of ["/login", "/workouts", `/chat/${randomUUID()}`]) assert.equal((await ana.page(gone)).status, 404, gone);
});

test("many screens can open at once on a copy that has just started", async () => {
  const pages = await Promise.all(Array.from({ length: 6 }, (_, i) => owner.page(["/", "/dashboard", "/calendar"][i % 3])));
  assert.deepEqual(pages.map((p) => p.status), Array(6).fill(200));
});

test("a first visit says so, and no key or session reaches the browser", async () => {
  const html = await (await ben.page("/")).text();
  assert.match(html, /We haven’t talked yet/);
  assert.doesNotMatch(html, /access_token|eyJ|sb_secret/);
  assert.doesNotMatch((await ben.page("/")).headers.get("set-cookie") ?? "", /sb-/);
});

test("a memory saved in one chat reaches the next chat, then is updated and deleted", async () => {
  const first = await ana.say("my knee hurts");
  assert.match(first.body, /tool-output-available/);
  let { data } = await ana.db.from("memories").select("*");
  assert.equal(data.length, 1);
  assert.equal(data[0].source_chat_id, first.id);
  assert.ok(data[0].embedding, "the embedding was stored");

  await ana.say("hello"); // a different chat
  const prompt = JSON.stringify(gemini.requests.at(-1).systemInstruction);
  assert.match(prompt, /Left knee hurts on deep squats/);
  assert.match(prompt, /Left knee pain below parallel/, "health notes are included in full");

  await ana.say("my knee is better");
  ({ data } = await ana.db.from("memories").select("title, content"));
  assert.deepEqual(data, [{ title: "Left knee recovered", content: "Knee pain has gone." }]);
  await ana.say("forget my knee");
  ({ data } = await ana.db.from("memories").select("title"));
  assert.deepEqual(data, []);
});

test("search finds by keyword without an embedding, and ignores unrelated text", async () => {
  await ben.db.from("memories").insert({ category: "schedule", title: "Trains on Mondays", content: "Free after work." });
  const search = async (q) => (await ben.db.rpc("search_memories", { p_query: q })).data.map((m) => m.title);
  assert.deepEqual(await search("which days training monday"), ["Trains on Mondays"]);
  assert.deepEqual(await search("allergies"), []);
  assert.deepEqual(await search("???"), []);
});

test("workouts are logged on the user's local date, set by set, and shown", async () => {
  await ana.say("I squatted", undefined, undefined, "Pacific/Kiritimati");
  const { data } = await ana.db.from("workouts").select("performed_on, workout_sets(exercise, reps, weight_kg)");
  const expected = new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Kiritimati" }).format(new Date());
  assert.equal(data[0].performed_on, expected);
  assert.equal(data[0].workout_sets.length, 3);
  assert.deepEqual(data[0].workout_sets[0], { exercise: "squat", reps: 5, weight_kg: 80 });
  await ana.say("squat progress");
  assert.match(told(), /- squat: \d{4}-\d\d-\d\d 5\/5\/5 at 80 kg/);
  assert.match(await (await ana.page("/dashboard")).text(), /Leg day/);
});

test("a workout with an invalid set is not half-saved", async () => {
  const { error } = await ben.db.rpc("log_workout", {
    p_performed_on: "2026-12-28", p_title: "Bad", p_notes: null, p_sets: [{ exercise: "row", reps: 5 }, { exercise: "row" }],
  });
  assert.ok(error);
  assert.deepEqual((await ben.db.from("workouts").select("id")).data, []);
});

test("a conversation is replayed to the coach, opens clean next time, and a retry doesn't duplicate a message", async () => {
  gemini.state.failNext = 400;
  const failed = await ana.say("hello again");
  assert.match(failed.body, /Check the API key/);
  await ana.say("hello again", failed.id, failed.messageId);
  await ana.say("and once more", failed.id);
  const { data } = await ana.db.from("messages").select("role").eq("chat_id", failed.id).order("seq");
  assert.deepEqual(data.map((m) => m.role), ["user", "assistant", "user", "assistant"]);
  assert.equal(gemini.requests.at(-1).contents.length, 3);
  assert.doesNotMatch(await (await ana.page("/")).text(), /and once more/, "old messages are not shown");
});

test("a reply cut off by Gemini is explained, not saved, and can be retried", async () => {
  gemini.state.cutOffNext = true;
  const cut = await ana.say("hello");
  assert.match(cut.body, /Half a rep/);
  assert.match(cut.body, /Gemini is overloaded/);
  await ana.say("hello", cut.id, cut.messageId);
  assert.equal(gemini.requests.at(-1).contents.at(-1).role, "user");
  const { data } = await ana.db.from("messages").select("role, parts").eq("chat_id", cut.id).order("seq");
  assert.deepEqual(data.map((m) => m.role), ["user", "assistant"]);
  assert.doesNotMatch(JSON.stringify(data), /Half a rep/);
});

test("at the limit per minute the reply waits and carries on, without doing anything twice", async () => {
  const count = async () => (await ben.db.from("workouts").select("id", { count: "exact", head: true })).count;
  const before = await count();
  gemini.state.limits = [null, "Minute"]; // The workout is logged first, then the limit is reached.
  const { body, id } = await ben.say("I squatted");
  assert.match(body, /"type":"data-wait","data":{"seconds":2}/, "the screen can count down");
  assert.match(body, /Done\./);
  assert.doesNotMatch(body, /"type":"error"/);
  assert.equal(await count(), before + 1, "logged once");
  const { data } = await ben.db.from("messages").select("role, parts").eq("chat_id", id).order("seq");
  assert.deepEqual(data.map((m) => m.role), ["user", "assistant"]);
  assert.doesNotMatch(JSON.stringify(data), /data-wait/, "the notice isn't saved");
});

test("at the limit per day the reply says when it starts again", async () => {
  gemini.state.limits = ["Day", "Day", "Day"];
  const { body } = await ben.say("hello");
  assert.match(body, /free requests for the day\. They start again (today|tomorrow) at \d/);
  assert.doesNotMatch(body, /data-wait/, "waiting a minute wouldn't help");
  gemini.state.limits = [];
});

test("tool calls are replayed with the signature Gemini requires", async () => {
  const chat = await ben.say("I squatted");
  await ben.say("hello", chat.id);
  const parts = gemini.requests.at(-1).contents.flatMap((c) => c.parts);
  assert.equal(parts.find((p) => p.functionCall)?.thoughtSignature, "c2lnbmF0dXJl");
});

test("a healed injury is kept as history", async () => {
  await ben.say("my knee hurts");
  await ben.say("knee healed");
  const { data } = await ben.db.from("memories").select("title, past_since").eq("category", "health");
  assert.equal(data.length, 1);
  assert.ok(data[0].past_since);
  await ben.say("hello");
  assert.match(JSON.stringify(gemini.requests.at(-1).systemInstruction), /HEALED/);
});

test("goals reach every later chat with the days left", async () => {
  await ana.say("I want to race");
  await ana.say("hello");
  await ana.say("I fly on the 20th");
  const { data } = await ana.db.from("goals").select("target_date").eq("title", "Team relay").single();
  assert.equal(data.target_date, null, "a travel date is not the event date");
  assert.match(JSON.stringify(gemini.requests.at(-1).systemInstruction), /Race the spring criterium \(Wednesday 2099-03-04, in \d+ days \([\d.]+ weeks\)\)/);
});

test("without a Garmin key, nothing is loaded", async () => {
  assert.deepEqual(await ana.sync(), { connected: false });
  assert.deepEqual((await ana.db.from("activities").select("id")).data, []);
});

test("the full history is imported across pages, and syncing again adds nothing", async () => {
  const first = await owner.sync();
  assert.equal(first.imported, garmin.activities.length);
  assert.ok(first.imported > 99, "the fake has more than one page");
  await owner.sync();
  const { count } = await owner.db.from("activities").select("*", { count: "exact", head: true });
  assert.equal(count, garmin.activities.length);
  const { data } = await owner.db.from("activities").select("*").limit(1);
  assert.doesNotMatch(JSON.stringify(data), /12\.3456|Secret Street|Owner Name/, "positions and owner details are not stored");
});

test("a ride review has the comparison and the fade, but no name, place or time of day", async () => {
  await owner.say("review my ride");
  const sent = JSON.stringify(gemini.requests.at(-1));
  assert.match(sent, /Seven-day blocks/);
  assert.match(sent, /by quarter: 200 W[^\n]*140 W/, "quarters come from the FIT file");
  assert.doesNotMatch(sent, /Home Suburb|Secret Street|12\.3456|Owner Name|startTime/);
  const downloads = garmin.state.downloads;
  await owner.say("review my ride");
  assert.equal(garmin.state.downloads, downloads, "the file is only downloaded once");
});

test("daily readings are stored without guessing, and an activity's shape is downloaded once", async () => {
  const { data } = await owner.db.from("daily_health").select("*").order("date", { ascending: false });
  assert.equal(data.length, 35);
  assert.deepEqual([data[0].steps, data[0].stress, data[0].intensity_minutes, data[0].body_battery_now], [9999, 31, 20, 55]);
  assert.deepEqual(data[0].heart_rate, [[0, 55], [1, 74]], "half hours are averaged and gaps stay gaps");
  assert.deepEqual(data[0].body_battery, [[0, 31], [6, 76], [9, 55]]);
  const downloads = garmin.state.downloads;
  for (let i = 0; i < 2; i++) {
    const { profile } = await (await owner.page("/api/activities/1001")).json();
    assert.equal(profile.kind, "power");
    assert.equal(profile.values.length, 84);
  }
  assert.equal(garmin.state.downloads, downloads + 1);
});

test("journal entries come back in the next chat", async () => {
  await owner.say("note that");
  await owner.say("hello");
  assert.match(JSON.stringify(gemini.requests.at(-1).systemInstruction), /Power faded late.*Eat earlier/);
});

test("with sharing off, the model gets no training tools, numbers or journal", async () => {
  assert.equal((await owner.sync(APP_PRIVATE)).connected, true, "syncing to the local database still works");
  await owner.say("hello", undefined, undefined, undefined, APP_PRIVATE);
  const request = JSON.stringify(gemini.requests.at(-1));
  assert.doesNotMatch(request, /"name":"write_journal"|Power faded|Seven-day blocks/);
  assert.match(request, /"name":"save_goal"/);
  assert.doesNotMatch(request, /100 km|usual range"/, "the opening isn't shared either");
  await owner.say("review my ride", undefined, undefined, undefined, APP_PRIVATE);
  assert.doesNotMatch(JSON.stringify(gemini.requests.slice(-2)), /Seven-day blocks|normalised/, "even if the model tries anyway");
});

const localToday = () => new Intl.DateTimeFormat("en-CA").format(new Date());
const text = async (person, path) => (await (await person.page(path)).text()).replaceAll("<!-- -->", "");

test("the dashboard shows goals, FTP, weekly hours and activities, and works with nothing in it", async () => {
  await owner.say("I want to race");
  const full = await text(owner, "/dashboard");
  assert.match(full, /Race the spring criterium/);
  assert.match(full, /170<span[^>]*>W/, "average power of the hour-long rides");
  assert.match(full, /Ride 100 km/);
  assert.match(full, /Against your usual[\s\S]*Inside your usual 47 to 61/, "HRV, from Garmin's lower limit to the top of the last 28 days");
  assert.match(full, /You woke at 76\. This is from 09:00/);
  const empty = await text(ben, "/dashboard");
  assert.match(empty, /No goals yet/);
  assert.match(empty, /Nothing recorded yet/);
});

test("a plan is written, an unsafe one is sent back, and sleep figures stay private", async () => {
  await owner.db.from("activities").delete().gte("local_date", localToday());
  gemini.state.unsafePlans = 1;
  await owner.submit("/calendar", "Make a plan");
  const { data } = await owner.db.from("plan_sessions").select("date, intensity").order("date");
  assert.equal(data.length, 14);
  assert.deepEqual(data.slice(0, 2).map((s) => s.intensity), ["hard", "rest"]);
  const request = JSON.stringify(gemini.requests.at(-1));
  assert.match(request, /two hard days in a row/, "the broken rule was explained");
  assert.match(request, /<recovery_today>good/);
  assert.doesNotMatch(request, /sleep_h|"hrv|resting_hr|Home Suburb/);
});

test("a plan that stays unsafe is refused, and the old one is kept", async () => {
  const before = (await owner.db.from("plan_sessions").select("*").order("date")).data;
  gemini.state.unsafePlans = 3;
  assert.match(await owner.submit("/calendar", "Update plan"), /Nothing was changed/);
  assert.deepEqual((await owner.db.from("plan_sessions").select("*").order("date")).data, before);
});

test("a bad night makes today's hard session easier, and the original can be kept", async () => {
  await owner.db.from("plan_sessions").update({ intensity: "hard", sport: "cycling", title: "Sprint intervals", minutes: 60 }).eq("date", localToday());
  assert.doesNotMatch(await text(owner, "/calendar"), /Changed from/);

  garmin.state.sleepHours = 4.2;
  assert.equal((await owner.sync()).synced, true);
  const changed = await text(owner, "/calendar");
  assert.match(changed, /Changed from Sprint intervals<\/strong> because of only 4\.2 hours of sleep/);
  assert.match(changed, /Easy spin instead<\/h2>/);

  assert.match(await text(owner, "/"), /you slept short/i, "the coach opens with it");
  await owner.say("hello", undefined, undefined, Intl.DateTimeFormat().resolvedOptions().timeZone);
  const told = JSON.stringify(gemini.requests.at(-1));
  assert.match(told, /You slept short|you slept short/);
  assert.doesNotMatch(told, /4\.2|4 h 12|61 ms/, "Gemini hears that sleep was short, not the figures");

  await owner.submit("/calendar", "Keep the original session");
  assert.match(await text(owner, "/calendar"), /You kept the original/);
  await owner.submit("/calendar", "Use the easier session");
  assert.match(await text(owner, "/calendar"), /Changed from Sprint intervals/);

  await owner.submit("/calendar", "Save", { sleep: "8", feel: "ok" });
  await owner.sync();
  assert.doesNotMatch(await text(owner, "/calendar"), /Changed from/, "a correction survives the next sync");
  assert.match(await owner.submit("/calendar", "Save", { sleep: "30", feel: "" }), /between 0 and 24/);
});

test("the coach reads and changes the plan, but not the past", async () => {
  await owner.say("what is my plan", undefined, undefined, Intl.DateTimeFormat().resolvedOptions().timeZone);
  assert.match(told(), /TODAY: Sprint intervals/);
  await owner.say("swap today", undefined, undefined, Intl.DateTimeFormat().resolvedOptions().timeZone);
  assert.match(await text(owner, "/calendar"), /Dumbbell session/);
  assert.match((await owner.say("two hard days", undefined, undefined, Intl.DateTimeFormat().resolvedOptions().timeZone)).body, /would both be hard/);
  assert.doesNotMatch(await text(owner, "/calendar"), /Too much/);
  assert.match((await owner.say("change yesterday")).body, /Past days can/);
  await owner.say("what is my plan", undefined, undefined, undefined, APP_PRIVATE);
  assert.doesNotMatch(told(), /\| (recovery|result)/, "results need sharing");
});

test("hard efforts are marked hard whatever the coach says, and indoor rides get watts", async () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  await owner.db.from("activities").insert({ id: 987654, type: "cycling", started_at: new Date().toISOString(), local_date: localToday(), duration_s: 1800, best_20min: 400 });
  const said = await owner.say("mislabelled", undefined, undefined, zone);
  assert.match(said.body, /"intensity":"hard"/);
  assert.match(JSON.stringify(gemini.requests.at(-1).contents), /30 s efforts 495 to 570 W/, "the coach is given the app's figures");
  assert.equal((await owner.db.from("plan_sessions").select("intensity").eq("date", localToday()).single()).data.intensity, "hard");
  assert.match(await text(owner, "/calendar"), /estimated FTP of 380 W/);

  await owner.db.from("activities").delete().eq("id", 987654);
  // A session saved with the wrong label before this check existed is corrected when it is read.
  await owner.db.from("plan_sessions").update({ intensity: "moderate" }).eq("date", localToday());
  await owner.say("what is my plan", undefined, undefined, zone);
  assert.match(told(), /Indoor openers \(cycling, 60 min, hard\)\. After your long ride: 4x30-second hard power bursts/);
  const hidden = await owner.say("mislabelled", undefined, undefined, zone, APP_PRIVATE);
  assert.doesNotMatch(hidden.body, /watt_targets|FTP/, "watts need sharing");
});

test("a fact the coach forgot to save is saved after the reply, but only if the person said it", async () => {
  const titles = async () => (await ben.db.from("memories").select("title").eq("category", "equipment")).data.map((m) => m.title);
  let sent = "";
  gemini.state.facts = (prompt) => {
    sent = prompt;
    return [
      { quote: "I have home weights", path: "equipment.md", title: "Weights at home", content: "Has weights at home." },
      { quote: "I own a rowing machine", path: "equipment.md", title: "Rowing machine", content: "Never said." },
    ];
  };
  const wait = async (done) => { for (let i = 0; i < 50 && !(await done()); i++) await new Promise((r) => setTimeout(r, 100)); };
  await ben.say("Mix in strength. I have home weights!");
  await wait(async () => (await titles()).length);
  assert.deepEqual(await titles(), ["Weights at home"]);
  sent = "";
  await ben.say("As I said, I have home weights");
  await wait(() => sent);
  await new Promise((r) => setTimeout(r, 300));
  assert.match(sent, /Weights at home/, "the check sees what is already noted");
  assert.deepEqual(await titles(), ["Weights at home"], "not saved twice");
  sent = "";
  await ben.say("what is a tempo ride?");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(sent, "", "a general question isn't checked");
  gemini.state.facts = () => [];
});

test("important dates can be added and removed", async () => {
  await ben.submit("/calendar?day=2027-02-20", "Add date", { date: "2027-02-20", title: "Fly to Portugal", kind: "travel" });
  assert.match(await text(ben, "/calendar?day=2027-02-20"), /Fly to Portugal/);
  await ben.submit("/calendar?day=2027-02-20", "Remove");
  assert.deepEqual((await ben.db.from("calendar_events").select("id")).data, []);
  assert.equal((await ben.page("/calendar?day=nonsense")).status, 200);
});

test("a Garmin outage is reported, and reviews still work from saved data", async () => {
  garmin.state.fail = 429;
  assert.match((await owner.sync()).error, /limiting requests/);
  await owner.db.from("garmin_sync").update({ last_synced_at: "2020-01-01" }).neq("last_synced_at", "1999-01-01");
  await owner.say("review my ride");
  assert.match(told(), /limiting requests.*Seven-day blocks/);
  garmin.state.fail = 0;
});

test("people can't see or touch each other's data", async () => {
  const chat = await ana.say("my knee hurts");
  await ana.say("my flight");
  await ana.db.from("plan_sessions").insert({ date: "2026-01-01", sport: "rest", title: "Rest", detail: "Rest.", minutes: 0, intensity: "rest" });
  await ana.db.from("recovery").insert({ date: "2026-01-01", sleep_h: 7 });
  await ana.db.from("daily_health").insert({ date: "2026-01-01", steps: 7 });
  await ana.db.from("dreams").insert({ last_seq: 0 });
  for (const table of ["chats", "messages", "memories", "workouts", "workout_sets", "goals", "calendar_events", "plan_sessions", "recovery", "daily_health", "dreams", "memory_files", "episodes", "memory_documents"]) {
    const { data: rows } = await ana.db.from(table).select("*");
    assert.ok(rows.length > 0, `${table} has rows for Ana`);
    const { data: seen } = await ben.db.from(table).select("*").in("user_id", [rows[0].user_id]);
    assert.deepEqual(seen, [], `${table} is hidden from Ben`);
  }
  assert.notEqual((await ben.say("hello", chat.id)).status, 200, "Ben can't write into Ana's chat");
  const anonymous = createClient(env.API_URL, KEY);
  assert.ok((await anonymous.from("memories").select("*")).error);
});

test("a quiet conversation is dreamt about once: notes are merged, injuries kept, nothing forgotten comes back", async () => {
  const note = async (category, title) => (await ana.db.from("memories").insert({ category, title, content: `${title}, in full.` }).select("id").single()).data.id;
  const [first, second, past, knee, bike] = [await note("equipment", "Owns a barbell"), await note("equipment", "Has a barbell at home"), await note("schedule", "Away in November"), await note("health", "Sore wrist"), await note("equipment", "Rides a Bianchi")];
  const messages = async () => (await ana.db.from("messages").select("id, parts").order("seq")).data;
  const raw = await messages();
  let asked = 0, prompt = "";
  gemini.state.dream = (sent) => {
    asked++;
    prompt = sent;
    return [
      { action: "merge", ids: [first, second], path: "equipment.md", file_description: "", quote: "", title: "Barbell at home", content: "Owns a barbell and trains at home.", reason: "Same fact" },
      { action: "retire", ids: [past], path: "schedule.md", file_description: "", quote: "", title: "", content: "", reason: "November has passed" },
      { action: "retire", ids: [knee], path: "health.md", file_description: "", quote: "", title: "", content: "", reason: "Not mentioned lately" },
      { action: "move", ids: [bike], path: "equipment/bikes.md", file_description: "Bikes and their set-up", quote: "", title: "", content: "", reason: "Split" },
      { action: "add", ids: [], path: "profile.md", file_description: "", quote: "rides for the national team", title: "National team", content: "Never said.", reason: "" },
      { action: "rewrite", ids: [randomUUID()], path: "profile.md", file_description: "", quote: "", title: "Made up", content: "Not a real note.", reason: "" },
    ];
  };
  await ana.sync();
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(asked, 0, "not while the conversation may still be going");

  // Not even the app's own keys can edit the record, so the clock is moved from inside the database.
  execFileSync("docker", ["exec", database, "psql", "-U", "postgres", "-c", `update public.messages set created_at = created_at - interval '1 hour' where user_id = '${ana.id}'`]);
  await ana.sync();
  const dreams = async () => (await ana.db.from("dreams").select("notes").gt("last_seq", 0)).data;
  for (let i = 0; i < 50 && !(await dreams()).length; i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual((await dreams())[0].notes, ["Merged 2 notes into “Barbell at home”", "Set aside “Away in November”", "Moved “Rides a Bianchi” to equipment/bikes.md"]);
  assert.match(prompt, /person: my knee hurts/);
  assert.doesNotMatch(prompt, /forget my knee/, "what was forgotten isn't read again");

  await ana.say("hello");
  const system = JSON.stringify(gemini.requests.at(-1).systemInstruction);
  assert.match(system, /Barbell at home/);
  assert.match(system, /equipment\/bikes\.md \(Bikes and their set-up\).*Rides a Bianchi/);
  assert.match(system, /Sore wrist/, "an injury is never set aside");
  assert.doesNotMatch(system, /Has a barbell at home|Away in November|Made up|National team/);
  assert.deepEqual((await messages()).slice(0, raw.length), raw, "the raw record is untouched");
  assert.match(await text(ana, "/"), /Merged 2 notes/, "the person can see what changed");
  await ana.sync();
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(asked, 1, "the same conversation isn't read twice");

  const { data: merged } = await ana.db.from("memories").select("id").eq("title", "Barbell at home").single();
  await ana.db.from("memories").delete().eq("id", merged.id);
  assert.deepEqual((await ana.db.from("memories").select("id").in("id", [first, second])).data, [], "forgetting a merged note forgets its sources");
});

test("notes live in files the coach can open, and the index writes itself", async () => {
  await ana.say("tried for the race: one gel");
  await ana.say("hello");
  assert.match(told(), /One gel 20 minutes before worked/, "a small set of notes is shown whole");
  assert.doesNotMatch(JSON.stringify(gemini.requests.at(-1)), /"name":"recall"/, "so nothing needs opening");
  await ana.db.from("memories").insert(Array.from({ length: 12 }, (_, i) => ({ path: "projects/long.md", title: `Long ${i}`, content: "word ".repeat(180) })));
  const file = (await ana.say("open: projects/crit-race.md")).body;
  assert.match(file, /The criterium and what works for it/);
  assert.match(file, /One gel 20 minutes before worked/);
  assert.match((await ana.say("bad file name")).body, /memory index, or a new name/);
  assert.match((await ana.say("open: nothing/here.md")).body, /no file with that name/);

  const { data } = await ana.db.from("memory_documents").select("path, content");
  const index = data.find((d) => d.path === "memory.md").content;
  assert.match(index, /- projects\/crit-race\.md \(1\): The criterium/);
  assert.match(data.find((d) => d.path === "projects/crit-race.md").content, /\*\*Gels before the start\*\* One gel/);

  // The rule about injuries holds in the database too, whoever asks.
  const { data: wrist } = await ana.db.from("memories").select("id").eq("title", "Sore wrist").single();
  assert.match((await ana.db.from("memories").update({ path: "profile.md" }).eq("id", wrist.id)).error.message, /health file/);
});

test("past conversations can be searched and opened, until something is forgotten", async () => {
  const until = async (done) => { for (let i = 0; i < 60; i++) { if (await done()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail("took too long"); };
  const indexed = async () => (await ben.db.rpc("unindexed_messages")).data.length === 0;
  const old = await ben.say("My saddle height is 742 millimetres");
  await until(indexed);
  const chat = await ben.say("what was my saddle height?");
  assert.match(sentWith(), /person: My saddle height is 742 millimetres/);
  const { data: kept } = await ben.db.from("messages").select("parts").eq("chat_id", chat.id).order("seq").limit(1).single();
  assert.doesNotMatch(JSON.stringify(kept), /742/, "what was found isn't saved as if they said it");
  assert.match((await ana.say(`open: ${old.id}`)).body, /Nothing has the id/, "someone else's conversation");

  const hurt = await ben.say("my knee hurts on deep squats, the left one");
  await until(indexed);
  await ben.say("left squats?");
  assert.match(sentWith(), /the left one/);
  await ben.say("forget my knee");
  await until(indexed);
  const { data: left } = await ben.db.from("episodes").select("text").ilike("text", "%the left one%");
  assert.deepEqual(left, [], "no searchable copy is left");
  assert.deepEqual((await ben.db.from("episodes").select("text").eq("chat_id", hurt.id).ilike("text", "%knee%")).data, []);
  await ben.say("left squats?");
  assert.doesNotMatch(sentWith() + told(), /the left one|below parallel/);
  await ben.say("what was my saddle height?");
  assert.match(sentWith(), /742/, "other memories stay");
  const before = (await ben.db.from("memories").select("id")).data.length;
  await ben.say("don't mention the weather, and remove Thursday");
  await until(() => gemini.state.forgetting.at(-1).includes("remove Thursday"));
  assert.equal((await ben.db.from("memories").select("id")).data.length, before, "a request that isn't about forgetting erases nothing");
});

test("with sharing off, past replies stay out of the search", async () => {
  await owner.say("hello");
  for (let i = 0; i < 60 && (await owner.db.rpc("unindexed_messages")).data.length; i++) await new Promise((r) => setTimeout(r, 100));
  await owner.say("Hello from the fake coach");
  assert.match(sentWith(), /coach \(you\) replied: Hello/);
  await owner.say("Hello from the fake coach", undefined, undefined, undefined, APP_PRIVATE);
  assert.match(sentWith(), /person: hello/i);
  assert.doesNotMatch(sentWith(), /coach \(you\) replied/);
});

test("the raw message record can't be edited", async () => {
  const { error } = await ana.db.from("messages").update({ parts: [] }).neq("id", "");
  assert.ok(error);
});

test("bad input is rejected", async () => {
  assert.equal((await ana.say("   ")).status, 400);
  assert.equal((await ana.say("x".repeat(4001))).status, 400);
  assert.equal((await ana.page("/api/activities/not-an-id")).status, 404);
  assert.equal((await ana.page("/api/activities/1000")).status, 404, "someone else's activity");
});
