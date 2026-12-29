import "server-only";
import { duration, shortDate, weekdayShort } from "./format";
import { recentDream } from "./dream";
import type { HealthDay } from "./health";
import { buildMeasures, type Measure, type MeasureKey, type RecoveryDay } from "./measures";
import { wattGuide } from "./effort";
import { listFiles, listMemories } from "./memory";
import { buildOpening } from "./opening";
import { loadDays } from "./plan";
import { listGoals, loadActivities } from "./progress";
import type { Db } from "./supabase";
import { addDays, estimateFtp, sportOf, type Activity } from "./training";

export type EvidenceKey = MeasureKey | "last-ride" | "plan" | "goal" | "memory";
export type Evidence = { title: string; value: string; text: string; bars: { label: string; text: string; share: number | null; hot: boolean }[]; list: string[] };

const HEALTH_FIELDS = "date, steps, stress, intensity_minutes, body_battery_high, body_battery_wake, body_battery_now, hr_low, hr_high, heart_rate, body_battery";
const RECOVERY_FIELDS = "date, sleep_h, hrv, hrv_low, resting_hr, resting_hr_week, reported_sleep_h, feel";

/** The measures shown on the dashboard, from what has been synced. */
export async function loadMeasures(db: Db, today: string) {
  const from = addDays(today, -34);
  const [health, recovery, activities] = await Promise.all([
    db.from("daily_health").select(HEALTH_FIELDS).gte("date", from).lte("date", today),
    db.from("recovery").select(RECOVERY_FIELDS).gte("date", from).lte("date", today),
    // Twelve weekly FTP estimates, each looking back six weeks.
    loadActivities(db, addDays(today, -12 * 7 - 42), today),
  ]);
  const error = health.error ?? recovery.error;
  if (error) throw new Error(`Could not load your readings: ${error.message}`);
  return { ...buildMeasures({ health: health.data as HealthDay[], recovery: recovery.data as RecoveryDay[], activities, today }), activities };
}

function scale(items: { label: string; text: string; value: number | null }[], floor = 0, hot = items.length - 1): Evidence["bars"] {
  const top = Math.max(...items.map((i) => i.value ?? 0));
  return items.map(({ label, text, value }, i) => ({ label, text, share: value === null ? null : top > floor ? Math.max(0, (value - floor) / (top - floor)) : 0, hot: i === hot }));
}

function fromMeasure(m: Measure): Evidence {
  const base = { title: m.name, value: m.unit && m.value !== "–" ? `${m.value} ${m.unit}` : m.value, text: m.text, list: [] };
  if (m.shape.kind === "bars") return { ...base, bars: scale(m.shape.bars, m.shape.floor) };
  const { readings, low } = m.shape;
  const slots = Array.from({ length: 12 }, (_, i) => {
    const inside = readings.filter(([hour]) => hour >= i * 2 && hour < i * 2 + 2).map(([, v]) => v);
    const value = inside.length ? inside.reduce((a, b) => a + b, 0) / inside.length : null;
    return { label: i % 3 ? "" : `${String(i * 2).padStart(2, "0")}:00`, value, text: value === null ? "No reading" : `${Math.round(value)}` };
  });
  return { ...base, bars: scale(slots, low, slots.findLastIndex((s) => s.value !== null)) };
}

function lastRide(activities: Activity[]): Evidence | null {
  const last = activities[0];
  if (!last) return null;
  const sport = sportOf(last.type);
  const base = {
    title: `${{ cycling: "Ride", running: "Run", swimming: "Swim", strength: "Strength", other: "Activity" }[sport]}, ${weekdayShort(last.local_date)} ${shortDate(last.local_date)}`,
    value: last.distance_m && last.distance_m >= 1000 ? `${Math.round(last.distance_m / 1000)} km` : duration(last.duration_s),
    list: [],
  };
  const facts = [duration(last.duration_s), last.avg_power && `${last.avg_power} W average`, last.avg_hr && `${last.avg_hr} bpm average`].filter(Boolean).join(", ");
  const quarters = last.quarters?.filter((q) => q.avg_power !== null) ?? [];
  if (quarters.length === 4) {
    return { ...base, text: `${facts}. Below is your power in each quarter.`, bars: scale(quarters.map((q, i) => ({ label: ["First", "Second", "Third", "Last"][i], value: q.avg_power, text: `${q.avg_power} W` }))) };
  }
  const recent = activities.slice(0, 7).reverse();
  return { ...base, text: `${facts}. Below is the time of your last ${recent.length} activities.`, bars: scale(recent.map((a) => ({ label: weekdayShort(a.local_date), value: a.duration_s, text: duration(a.duration_s) }))) };
}

/** What a reading outside the usual range means, so the coach can't guess the direction wrong. */
const MEANING: Partial<Record<EvidenceKey, { below: string; above: string }>> = {
  sleep: { below: "slept less than usual", above: "slept longer than usual, which is good" },
  hrv: { below: "lower than usual, a sign of fatigue", above: "higher than usual, which is usually good" },
  "resting-hr": { below: "lower than usual, which is usually good", above: "higher than usual, a sign of fatigue" },
  stress: { below: "lower than usual, which is good", above: "higher than usual" },
  steps: { below: "fewer than usual", above: "more than usual" },
  intensity: { below: "fewer than usual", above: "more than usual" },
};

/** Everything a conversation opens with: the coach's first words, and the numbers behind any highlighted word. */
export async function loadPicture(db: Db, today: string) {
  const [{ measures, bars, activities }, days, goals, memories, files, dream] = await Promise.all([
    loadMeasures(db, today),
    loadDays(db, Array.from({ length: 7 }, (_, i) => addDays(today, i)), today),
    listGoals(db),
    listMemories(db),
    listFiles(db),
    recentDream(db),
  ]);
  const evidence: Partial<Record<EvidenceKey, Evidence>> = Object.fromEntries(measures.filter((m) => m.value !== "–").map((m) => [m.key, fromMeasure(m)]));

  const ride = lastRide(activities);
  if (ride) evidence["last-ride"] = ride;

  const { session } = days[0];
  if (days.some((d) => d.session)) {
    evidence.plan = {
      title: "The next seven days",
      value: !session ? "Free" : session.sport === "rest" ? "Rest" : `${session.minutes} min`,
      text: session ? `Today: ${session.title}. ${session.detail}${days[0].watts ? ` ${days[0].watts}` : ""}` : "Nothing planned today.",
      bars: scale(days.map((d) => ({ label: weekdayShort(d.date), value: d.session?.minutes ?? null, text: d.session?.title ?? "Nothing planned" })), 0, 0),
      list: [],
    };
  }

  const dated = goals.filter((g) => g.target_date && g.target_date >= today);
  const goal = dated[0] ?? goals[0];
  if (goal) {
    const left = (date: string) => Math.round((Date.parse(date) - Date.parse(today)) / 86400_000);
    const count = goal.target_date ? left(goal.target_date) : null;
    evidence.goal = {
      title: goal.title, text: goal.detail, bars: [],
      value: count === null ? "Ongoing" : count === 0 ? "Today" : count < 0 ? "Past" : `${count} ${count === 1 ? "day" : "days"}`,
      list: goals.filter((g) => g !== goal).map((g) => (g.target_date ? `${g.title}, ${shortDate(g.target_date)}` : g.title)),
    };
  }
  if (memories.length) {
    evidence.memory = { title: "What I remember", value: `${memories.length}`, text: dream.length ? `Tidied since we last talked: ${dream.join(". ")}.` : "Notes I’ve kept from our conversations.", bars: [], list: memories.map((m) => (`${m.path}: ${m.title}${m.past_since ? " (healed)" : ""}`)) };
  }

  const opening = buildOpening({ today, goals, day: days[0], last: activities[0] ?? null, hasNotes: memories.length > 0 });
  // For Gemini: which readings stand out, in words. The figures stay here.
  const places = new Map(bars.map((b) => [b.key as EvidenceKey, b.place && (b.place === "inside" ? "normal for them" : MEANING[b.key]?.[b.place])]));
  const signals = (Object.keys(evidence) as EvidenceKey[]).map((key) => `- #${key}: ${places.get(key) ?? evidence[key]!.title}`).join("\n") || "(nothing yet)";
  return { evidence, opening, signals, memories, files, watts: wattGuide(estimateFtp(activities, today)) };
}
