import "server-only";
import { recall } from "./recall";
import { loadDays, type Day } from "./plan";
import { addQuarters, loadActivities, sharesTrainingWithAi, trainingOverview } from "./progress";
import type { Db } from "./supabase";
import { addDays, sportOf, weekdayOf } from "./training";
import { getWorkouts, type WorkoutSet } from "./workouts";

/** What code looks up before the coach answers, so it rarely needs a second request. */
export const USE = { plan: true, notes: true, recall: true, training: true, workouts: true };
export type Gathered = { plan?: string; later?: string; recalled?: string; training?: string; logged?: string };

const PAST_DAYS = 7;
const DAYS_AHEAD = 14;

export async function gather(db: Db, today: string, message: string, chatId: string, earlier: { person: string; coach: string }[] = []): Promise<Gathered> {
  // "Yes, do that" says nothing on its own, so the turn before it helps the search.
  const last = earlier.at(-1);
  const about = last ? `${last.person}\n${last.coach.slice(0, 400)}\n${message}` : message;
  const [plan, recalled, training, logged] = await Promise.all([
    USE.plan ? planText(db, today) : undefined,
    USE.recall ? recall(db, about, chatId, sharesTrainingWithAi(), today) : undefined,
    USE.training && sharesTrainingWithAi() ? trainingText(db, today) : undefined,
    USE.workouts ? workoutsText(db, today) : undefined,
  ]);
  return { ...plan, recalled, training, logged };
}

/** A past day the app eased, judged against what was planned. */
function easedResult(d: Day) {
  const same = d.activities.filter((a) => sportOf(a.type) === d.planned!.sport);
  if (!same.length) return d.outcome!.text;
  return `Did ${Math.round(same.reduce((sum, a) => sum + a.duration_s, 0) / 60)} of ${d.planned!.minutes} min`;
}

/** The plan as one line a day, from a week ago to the end of the week two weeks from now. */
export async function planText(db: Db, today: string) {
  const end = addDays(today, DAYS_AHEAD);
  const toSunday = (7 - new Date(end).getUTCDay()) % 7;
  const dates = Array.from({ length: PAST_DAYS + DAYS_AHEAD + toSunday + 1 }, (_, i) => addDays(today, i - PAST_DAYS));
  const [days, events] = await Promise.all([
    loadDays(db, dates, today),
    db.from("calendar_events").select("date, title").gt("date", dates.at(-1)!).order("date").limit(10),
  ]);
  if (events.error) throw new Error(`Could not load dates: ${events.error.message}`);
  const share = sharesTrainingWithAi();
  const planned = days.some((d) => d.planned);
  return {
    plan: planned || days.some((d) => d.events.length || d.goals.length) ? days.filter((d) => d.date >= today || d.planned || d.events.length || d.goals.length).map((d) => dayLine(d, today, share)).join("\n") : "(no plan yet)",
    later: events.data.map((e) => `${weekdayOf(e.date).slice(0, 3)} ${e.date}: ${e.title}`).join("; "),
  };
}

function dayLine(d: Day, today: string, share: boolean) {
  const near = d.date === today ? " TODAY" : d.date === addDays(today, 1) ? " TOMORROW" : d.date === addDays(today, -1) ? " YESTERDAY" : "";
  const eased = share && d.session !== d.planned && d.planned;
  const past = d.date < today;
  // On a day gone by, what was planned matters more than the easier version the app offered.
  const s = share && !past ? d.session : d.planned;
  const parts = [
    s ? (s.sport === "rest" ? `${s.title}. ${s.detail}` : `${s.title} (${s.sport}, ${s.minutes} min, ${s.intensity}). ${s.detail}`) : "nothing planned",
    eased && past && `recovery was ${d.readiness?.level}, so the app offered "${d.session!.title}", ${d.session!.minutes} min`,
    eased && !past && `eased by the app because recovery is ${d.readiness?.level}; the original was "${eased.title}", ${eased.minutes} min, ${eased.intensity}`,
    share && d.watts && `watt targets: ${d.watts}`,
    [...d.goals, ...d.events].length > 0 && `important: ${[...d.goals, ...d.events].map((e) => e.title).join(", ")}`,
    share && !eased && d.readiness && d.date >= addDays(today, -1) && `recovery ${d.readiness.level}`,
    share && d.outcome && `result: ${eased && past ? easedResult(d) : d.outcome.text}`,
  ].filter(Boolean);
  return `${weekdayOf(d.date).slice(0, 3)} ${d.date}${near}: ${parts.join(" | ")}`;
}

const amount = (a: { sessions: number; hours: number | null; km: number | null; training_load: number | null }) => `${a.sessions} sessions, ${a.hours} h, ${a.km} km, load ${a.training_load}`;
const shown = (pairs: [string, unknown, string?][]) => pairs.flatMap(([name, v, unit]) => (v === null || v === undefined || v === "" ? [] : [`${name ? `${name} ` : ""}${v}${unit ?? ""}`])).join(", ");

/** Garmin in brief: five weeks, the last activities, and the newest one in detail. */
export async function trainingText(db: Db, today: string) {
  const t = await trainingOverview(db, today);
  if (!t.recent.length) return "(no recorded activities)";
  const best = (b: typeof t.cycling_best_power.last_4_weeks) => shown([["5 s", b.best_5s_w, " W"], ["1 min", b.best_1min_w, " W"], ["5 min", b.best_5min_w, " W"], ["20 min", b.best_20min_w, " W"]]) || "none";
  const lastWeek = await loadActivities(db, addDays(today, -PAST_DAYS), today);
  if (lastWeek.length) await addQuarters(db, lastWeek[0]); // The newest is the one they are likely to ask about.
  const lately = new Map(lastWeek.map((a) => [a.id, a.quarters ?? []]));
  const quarters = (id: number) => (lately.get(id) ?? []).map((q) => shown([["", q.avg_power, " W"], ["", q.avg_hr, " bpm"], ["", q.avg_cadence, " rpm"]])).join("; ");
  return [
    t.warning && `Warning: ${t.warning}`,
    "Seven-day blocks, newest first:",
    ...t.weeks.map((w) => `- ${w.from} to ${w.to}: ${amount(w)}${Object.keys(w.by_sport).length > 1 ? ` (${Object.entries(w.by_sport).map(([sport, s]) => `${sport} ${s.sessions}x, ${s.hours} h, ${s.km} km`).join("; ")})` : ""}`),
    "Activities, newest first:",
    ...t.recent.slice(0, 8).map((a) => `- ${weekdayOf(a.date).slice(0, 3)} ${a.date} ${a.type.replaceAll("_", " ")} [${a.activity_id}]: ${shown([["", a.minutes, " min"], ["", a.km, " km"], ["climbing", a.climbing_m, " m"], ["heart rate average", a.avg_hr], ["highest", a.max_hr], ["power average", a.avg_power_w, " W"], ["normalised", a.normalised_power_w, " W"], ["load", a.training_load]])}${quarters(a.activity_id) ? ` | by quarter: ${quarters(a.activity_id)}` : ""}`),
    t.ftp_estimate ? `Best cycling power, last 4 weeks: ${best(t.cycling_best_power.last_4_weeks)}. The 8 weeks before: ${best(t.cycling_best_power.previous_8_weeks)}.` : "",
  ].filter(Boolean).join("\n");
}

const EXERCISE_WINDOW = 120;
const TIMES_SHOWN = 5;

/** Typed-in workouts by exercise, oldest to newest, so progress can be read across. */
export async function workoutsText(db: Db, today: string) {
  const workouts = await getWorkouts(db, { since: addDays(today, -EXERCISE_WINDOW), limit: 200 });
  const byExercise = new Map<string, { date: string; sets: WorkoutSet[] }[]>();
  for (const w of workouts) for (const [name, sets] of Map.groupBy(w.workout_sets, (s) => s.exercise.toLowerCase())) byExercise.set(name, [...(byExercise.get(name) ?? []), { date: w.performed_on, sets }]);
  return [...byExercise].map(([name, times]) => `- ${name}${times.length > TIMES_SHOWN ? ` (last ${TIMES_SHOWN} of ${times.length} times)` : ""}: ${times.slice(0, TIMES_SHOWN).reverse().map((t) => `${t.date} ${setsText(t.sets)}`).join("; ")}`).join("\n") || "(none logged)";
}

function setsText(sets: WorkoutSet[]) {
  const load = (s: WorkoutSet) => (s.weight_kg ? ` at ${s.weight_kg} kg` : "");
  const work = (s: WorkoutSet) => (s.duration_seconds ? `${s.duration_seconds} s` : `${s.reps ?? "?"}`);
  return [...Map.groupBy(sets, load)].map(([kg, same]) => `${same.map(work).join("/")}${kg}`).join(" + ");
}
