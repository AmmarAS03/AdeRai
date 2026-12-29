import "server-only";
import { isIndoor, wattTargets, withTrueIntensity } from "./effort";
import { listGoals, loadActivities } from "./progress";
import { adjust, hardPairs, outcome, readiness, type Done, type Outcome, type Readiness, type Recovery, type Session } from "./plan-rules";
import type { Db } from "./supabase";
import { addDays, estimateFtp, FTP_WINDOW, sportOf, weekdayOf, type Activity } from "./training";
import { getWorkouts, type Workout } from "./workouts";

export type CalendarEvent = { id: string; date: string; title: string; kind: "race" | "travel" | "other" };
export type PlannedSession = Session & { keep_original: boolean };
export type Day = {
  date: string;
  events: CalendarEvent[];
  goals: { id: string; title: string }[];
  recovery: Recovery | null;
  readiness: Readiness | null;
  planned: PlannedSession | null;
  /** The easier version recovery calls for, whether or not the person accepted it. */
  suggestion: Session | null;
  /** What to actually do: the suggestion, unless they kept the original. */
  session: Session | null;
  /** Power targets for an indoor ride, worked out here so they are never missing or invented. */
  watts: string | null;
  activities: Activity[];
  workouts: Workout[];
  outcome: Outcome | null;
};

const SESSION_FIELDS = "date, sport, title, detail, minutes, intensity, keep_original";
const RECOVERY_FIELDS = "date, sleep_h, hrv, hrv_low, resting_hr, resting_hr_week, reported_sleep_h, feel";

export async function loadDays(db: Db, dates: string[], today: string): Promise<Day[]> {
  const from = dates[0];
  const to = dates.at(-1)!;
  const [events, sessions, recovery, goals, activities, workouts] = await Promise.all([
    db.from("calendar_events").select("id, date, title, kind").gte("date", from).lte("date", to).order("created_at"),
    db.from("plan_sessions").select(SESSION_FIELDS).gte("date", from).lte("date", to),
    db.from("recovery").select(RECOVERY_FIELDS).gte("date", from).lte("date", to),
    listGoals(db),
    loadActivities(db, from, to),
    getWorkouts(db, { since: from, limit: 200 }),
  ]);
  const error = events.error ?? sessions.error ?? recovery.error;
  if (error) throw new Error(`Could not load the calendar: ${error.message}`);

  // Also corrects sessions saved before their efforts were checked.
  const plan = (sessions.data as PlannedSession[]).map(withTrueIntensity);
  const indoors = plan.some((s) => s.date >= today && isIndoor(s));
  const ftp = indoors ? estimateFtp(await loadActivities(db, addDays(today, 1 - FTP_WINDOW), today), today) : null;

  return dates.map((date) => {
    const dayEvents = (events.data as CalendarEvent[]).filter((e) => e.date === date);
    const dayGoals = goals.filter((g) => g.target_date === date);
    const planned = plan.find((s) => s.date === date) ?? null;
    const dayRecovery = (recovery.data as (Recovery & { date: string })[]).find((r) => r.date === date) ?? null;
    const ready = readiness(dayRecovery);
    const raceDay = dayGoals.length > 0 || dayEvents.some((e) => e.kind === "race");
    const suggestion = planned && !raceDay ? adjust(planned, ready) : null;
    const session = suggestion && !planned!.keep_original ? suggestion : planned;
    const dayActivities = activities.filter((a) => a.local_date === date);
    const dayWorkouts = workouts.filter((w) => w.performed_on === date);
    const done: Done[] = [
      ...dayActivities.map((a) => ({ sport: sportOf(a.type), minutes: Math.round(a.duration_s / 60) })),
      ...dayWorkouts.map(() => ({ sport: "strength", minutes: null })),
    ];
    return {
      date,
      events: dayEvents,
      goals: dayGoals,
      recovery: dayRecovery,
      readiness: ready,
      planned,
      suggestion,
      session,
      watts: session && planned && date >= today && isIndoor(planned) ? wattTargets(session, ftp) : null,
      activities: dayActivities,
      workouts: dayWorkouts,
      outcome: session && outcome(session, done, date, today),
    };
  });
}

/** A changed day starts fresh, so an earlier "keep the original" doesn't carry over to it. */
export async function savePlan(db: Db, sessions: Session[]) {
  // The coach sometimes carries a chat link like [this](#hrv) into a session.
  const rows = sessions.map((s) => ({ ...s, detail: s.detail.replace(/\[([^\]]+)\]\(#[\w-]+\)/g, "$1"), keep_original: false, updated_at: new Date().toISOString() }));
  const { error } = await db.from("plan_sessions").upsert(rows, { onConflict: "user_id,date" });
  if (error) throw new Error(`Could not save the plan: ${error.message}`);
}

/** Changes a few days at the coach's request. The rule against back-to-back hard days holds here too. */
export async function changePlan(db: Db, proposed: Session[], today: string) {
  const sessions = proposed.map(withTrueIntensity);
  const dates = sessions.map((s) => s.date).sort();
  if (dates[0] < today) throw new Error("Past days can't be changed.");
  if (new Set(dates).size !== dates.length) throw new Error("Give each date only once.");
  const { data, error } = await db.from("plan_sessions").select("date, sport, title, detail, intensity").gte("date", addDays(dates[0], -1)).lte("date", addDays(dates.at(-1)!, 1));
  if (error) throw new Error(`Could not load the plan: ${error.message}`);
  const current = (data as Pick<Session, "date" | "sport" | "title" | "detail" | "intensity">[]).map(withTrueIntensity);
  const kept = current.filter((s) => !dates.includes(s.date));
  const existing = hardPairs(current);
  const added = hardPairs([...kept, ...sessions]).filter((d) => !existing.includes(d));
  if (added.length) throw new Error(`Nothing was changed: ${added[0]} and the day after would both be hard. Any ride or run with hard efforts of 20 seconds or more counts as hard.`);
  await savePlan(db, sessions);
  return { changed: sessions.map((s) => ({ date: s.date, weekday: weekdayOf(s.date), title: s.title, intensity: s.intensity })) };
}

export async function addEvent(db: Db, input: Omit<CalendarEvent, "id">) {
  const { data, error } = await db.from("calendar_events").insert(input).select("id, date, title, kind").single<CalendarEvent>();
  if (error) throw new Error(`Could not add the date: ${error.message}`);
  return data;
}

export async function upcomingEvents(db: Db, today: string) {
  const { data, error } = await db.from("calendar_events").select("id, date, title, kind").gte("date", today).order("date").limit(20);
  if (error) throw new Error(`Could not load dates: ${error.message}`);
  return data as CalendarEvent[];
}

/** For the coach: the verdict on recovery, never the sleep, HRV or heart rate readings behind it. */
export function describeDay(day: Day) {
  return {
    date: day.date,
    weekday: weekdayOf(day.date),
    important_dates: [...day.goals, ...day.events].map((e) => e.title),
    recovery: day.readiness?.level ?? "unknown",
    session: day.session,
    watt_targets: day.watts ?? undefined,
    changed_from: day.session !== day.planned ? `${day.planned?.title}, ${day.planned?.minutes} min` : undefined,
    result: day.outcome?.text,
  };
}
