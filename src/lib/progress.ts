import "server-only";
import { GarminError, hasGarmin, readActivityFile, syncGarmin } from "./garmin";
import type { Profile } from "./health";
import { shortId } from "./ids";
import type { Db } from "./supabase";
import { addDays, bestPower, estimateFtp, summarise, weekdayOf, weeklyTotals, type Activity } from "./training";

export type Goal = { id: string; title: string; detail: string; target_date: string | null; status: "active" | "done" | "dropped" };
export type JournalEntry = { id: string; activity_id: number | null; observation: string; advice: string; created_at: string };

const GOAL_FIELDS = "id, title, detail, target_date, status";
const JOURNAL_FIELDS = "id, activity_id, observation, advice, created_at";
const ACTIVITY_FIELDS =
  "id, type, local_date, duration_s, distance_m, elevation_m, avg_hr, max_hr, avg_power, norm_power, cadence, tss, intensity, load, best_5s, best_1min, best_5min, best_20min, hr_zone_s, power_zone_s, quarters";

/** Training numbers reach the AI provider only if the owner has opted in. */
export const sharesTrainingWithAi = () => process.env.SHARE_TRAINING_WITH_AI === "yes";

export async function saveGoal(db: Db, input: Pick<Goal, "title" | "detail"> & { target_date?: string }) {
  const { data, error } = await db.from("goals").insert(input).select(GOAL_FIELDS).single<Goal>();
  if (error) throw new Error(`Could not save the goal: ${error.message}`);
  return data;
}

export async function updateGoal(db: Db, id: string, input: Partial<Omit<Goal, "id">>) {
  const { data, error } = await db
    .from("goals")
    .update({ ...input, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select(GOAL_FIELDS)
    .maybeSingle<Goal>();
  if (error) throw new Error(`Could not update the goal: ${error.message}`);
  if (!data) throw new Error("No goal has that id. Use an id from the goals list.");
  return data;
}

export async function listGoals(db: Db) {
  const { data, error } = await db
    .from("goals")
    .select(GOAL_FIELDS)
    .eq("status", "active")
    .order("target_date", { ascending: true, nullsFirst: false });
  if (error) throw new Error(`Could not load goals: ${error.message}`);
  return data as Goal[];
}

/** The average speed a distance and a target time ask for, so the coach never has to work it out or ask. */
export function targetPace(text: string) {
  const time = /\b(?:sub|under|below|in)[- ]?(?:(\d{1,2}):([0-5]\d)(?::[0-5]\d)?|(\d{1,2}(?:\.\d+)?)\s*(?:hours|hrs?|h)\b)(?!\s*(?:a|per|every) (?:week|day))/i.exec(text);
  const distance = /(\d+(?:\.\d+)?)\s*km?\b/i.exec(text);
  const km = distance ? Number(distance[1]) : /half[- ]marathon/i.test(text) ? 21.1 : /marathon/i.test(text) ? 42.2 : null;
  if (!time || !km) return "";
  // "20:00" for a short race is minutes, "4:00" for a marathon is hours.
  const minutes = time[3] ? Number(time[3]) * 60 : Number(time[1]) * 60 + Number(time[2]);
  const real = !time[3] && km / (minutes / 60) < 3 ? minutes / 60 : minutes;
  const speed = km / (real / 60), per = Math.round((real * 60) / km);
  return speed < 3 || speed > 60 ? "" : ` (That is ${speed.toFixed(1)} km/h on average, or ${Math.floor(per / 60)}:${String(per % 60).padStart(2, "0")} per km.)`;
}

export async function buildGoalList(db: Db, today: string) {
  const goals = await listGoals(db);
  if (goals.length === 0) return "(none yet)";
  return goals
    .map((g) => {
      const days = g.target_date ? Math.round((Date.parse(g.target_date) - Date.parse(today)) / 86400_000) : null;
      const when = days === null ? "no date" : `${weekdayOf(g.target_date!)} ${g.target_date}, ${days >= 0 ? `in ${days} days${days >= 14 ? ` (${(days / 7).toFixed(1).replace(".0", "")} weeks)` : ""}` : `${-days} days ago`}`;
      return `- [${shortId(g.id)}] ${g.title} (${when})\n  ${g.detail}${targetPace(`${g.title}. ${g.detail}`)}`;
    })
    .join("\n");
}

export async function buildJournal(db: Db) {
  // Entries quote training numbers, so the same switch covers them.
  if (!sharesTrainingWithAi()) return "(not shared)";
  const { data, error } = await db.from("journal_entries").select(JOURNAL_FIELDS).order("created_at", { ascending: false }).limit(6);
  if (error) throw new Error(`Could not load the journal: ${error.message}`);
  if (data.length === 0) return "(empty)";
  return (data as JournalEntry[])
    .map((e) => `- ${e.created_at.slice(0, 10)}: noticed: ${e.observation} | advised: ${e.advice}`)
    .join("\n");
}

export async function writeJournal(db: Db, input: { activity_id?: number; observation: string; advice: string }) {
  const { data, error } = await db.from("journal_entries").insert(input).select(JOURNAL_FIELDS).single<JournalEntry>();
  if (error) throw new Error(`Could not write to the journal: ${error.message}`);
  return data;
}

/** Fetches anything new first. A Garmin outage shouldn't block an answer from the data already here. */
async function freshen(db: Db, today: string): Promise<string | undefined> {
  if (!hasGarmin()) return undefined;
  try {
    await syncGarmin(db, { today });
  } catch (error) {
    console.error("Garmin sync failed", error);
    return error instanceof GarminError ? error.message : "The latest activities could not be fetched.";
  }
}

export async function loadActivities(db: Db, from: string, to: string) {
  const { data, error } = await db
    .from("activities")
    .select(ACTIVITY_FIELDS)
    .gte("local_date", from)
    .lte("local_date", to)
    .order("started_at", { ascending: false });
  if (error) throw new Error(`Could not load activities: ${error.message}`);
  return data as Activity[];
}

/** Reads the activity's file and keeps what was worked out, so it is only downloaded once. */
async function loadActivityFile(db: Db, id: number) {
  const file = await readActivityFile(id);
  const { error } = await db.from("activities").update(file).eq("id", id);
  if (error) console.error("Could not keep the activity's shape", error);
  return file;
}

/** The outline of one activity. Null when it can't be read, undefined when there is no such activity. */
export async function loadProfile(db: Db, id: number): Promise<Profile | null | undefined> {
  const { data, error } = await db.from("activities").select("profile").eq("id", id).maybeSingle<{ profile: Profile | null }>();
  if (error) throw new Error(`Could not load the activity: ${error.message}`);
  if (!data) return undefined;
  if (data.profile || !hasGarmin()) return data.profile;
  return (await loadActivityFile(db, id)).profile;
}

export async function trainingOverview(db: Db, today: string) {
  const warning = await freshen(db, today);
  const activities = await loadActivities(db, addDays(today, -90), today);
  return {
    warning,
    weeks: weeklyTotals(activities, today),
    cycling_best_power: bestPower(activities, today),
    ftp_estimate: estimateFtp(activities, today),
    recent: activities.slice(0, 12).map(summarise),
  };
}

/** Fetches how an activity went from start to finish, the first time it is needed. */
export async function addQuarters(db: Db, activity: Activity) {
  if (activity.quarters || !hasGarmin()) return;
  try {
    activity.quarters = (await loadActivityFile(db, activity.id)).quarters;
  } catch (cause) {
    console.error("Could not read the activity file", cause); // A review still works without the split.
  }
}

