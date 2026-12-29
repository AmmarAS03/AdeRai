// What the coach says first. Written by code from real data, so it is instant, free and never invented.
import type { Day } from "./plan";
import type { Signal } from "./plan-rules";
import { addDays, sportOf, weekdayOf, type Activity } from "./training";

/** Words like [this](#hrv) open the numbers behind them. */
const link = (text: string, key: string) => `[${plain(text)}](#${key})`;
const plain = (text: string) => text.replace(/[[\]()*_`<>#\\]/g, "").trim();

const SIGNALS: Record<Signal, string> = {
  sleep: link("you slept short", "sleep"),
  hrv: link("your HRV is low", "hrv"),
  "resting-hr": link("your resting heart rate is up", "resting-hr"),
  feel: "you said you’re tired",
};
const VERBS: Record<string, string> = { cycling: "rode", running: "ran", swimming: "swam", strength: "lifted" };

const and = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const sentence = (text: string) => `${text.replace(/[a-z]/i, (c) => c.toUpperCase())}.`;

function whenDone(date: string, today: string) {
  return date === today ? "today" : date === addDays(today, -1) ? "yesterday" : `on ${weekdayOf(date)}`;
}

export function buildOpening(input: { today: string; goals: { title: string; target_date: string | null }[]; day: Day; last: Activity | null; hasNotes: boolean }) {
  const { today, day, last } = input;
  const goal = input.goals.find((g) => g.target_date && g.target_date >= today) ?? input.goals[0];
  if (!goal && !last && !input.hasNotes && !day.session) {
    return "We haven’t talked yet. What are you training for, and when is it? Tell me about your week, your equipment and anything that hurts, and I’ll remember it.";
  }
  const said: string[] = [];

  if (goal?.target_date && goal.target_date >= today) {
    const days = Math.round((Date.parse(goal.target_date) - Date.parse(today)) / 86400_000);
    said.push(`${link(goal.title, "goal")} is ${days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`}.`);
  }

  const recent = last && last.local_date >= addDays(today, -3) ? last : null;
  const facts = [];
  if (recent) {
    const amount = recent.distance_m && recent.distance_m >= 1000 ? ` ${Math.round(recent.distance_m / 1000)} km` : ` for ${Math.round(recent.duration_s / 60)} minutes`;
    facts.push(`you ${link(`${VERBS[sportOf(recent.type)] ?? "trained"}${amount}`, "last-ride")} ${whenDone(recent.local_date, today)}`);
  }
  const signals = [...new Set(day.readiness?.signals ?? [])].map((s) => SIGNALS[s]);
  facts.push(...signals);
  if (facts.length) said.push(sentence(and(facts)));

  const { session, planned } = day;
  if (session && planned && session !== planned) {
    said.push(`So I changed today’s ${plain(planned.title).toLowerCase()} to ${link(session.sport === "rest" ? "a rest day" : session.title.toLowerCase(), "plan")}.`);
  } else if (session) {
    said.push(session.sport === "rest" ? `Today is ${link("a rest day", "plan")}.` : `Today’s session is ${link(`${session.title}, ${session.minutes} minutes`, "plan")}.`);
  } else {
    said.push("There’s no plan for today yet. You can make one in the calendar.");
  }

  const hard = recent && recent.duration_s >= 2 * 3600;
  said.push(!goal ? "What are you training for?" : !day.recovery?.feel && (hard || signals.length) ? "How do your legs feel?" : "What do you need today?");
  return said.join(" ");
}
