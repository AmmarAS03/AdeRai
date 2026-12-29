import type { Metadata } from "next";
import Link from "next/link";
import { Blocks, type Session } from "@/components/blocks";
import { UsualBars } from "@/components/usual-bars";
import { briefActivity, describeActivity, duration, shortDate, weekdayDate } from "@/lib/format";
import { loadMeasures } from "@/lib/picture";
import { loadDays } from "@/lib/plan";
import { listGoals } from "@/lib/progress";
import { createClient } from "@/lib/supabase";
import { getToday } from "@/lib/today";
import { getWorkouts, type Workout } from "@/lib/workouts";

export const metadata: Metadata = { title: "Dashboard" };

function describeSets(workout: Workout) {
  return [...Map.groupBy(workout.workout_sets, (s) => s.exercise)]
    .map(([exercise, sets]) => `${exercise} ${sets.map((s) => [s.reps ?? `${s.duration_seconds} s`, s.weight_kg && `at ${s.weight_kg} kg`].filter(Boolean).join(" ")).join(", ")}`)
    .join("; ");
}

export default async function DashboardPage() {
  const db = await createClient();
  const today = await getToday();
  const [{ measures, bars, activities }, [day], goals, workouts] = await Promise.all([
    loadMeasures(db, today), loadDays(db, [today], today), listGoals(db), getWorkouts(db, { limit: 12 }),
  ]);

  const sessions: Session[] = [
    ...activities.slice(0, 12).map((a) => {
      const far = a.distance_m && a.distance_m >= 1000;
      return { date: a.local_date, id: `a${a.id}`, activityId: a.id, when: `${weekdayDate(a.local_date)}, ${duration(a.duration_s)}`, title: briefActivity(a), value: far ? `${Math.round(a.distance_m! / 1000)}` : `${Math.round(a.duration_s / 60)}`, unit: far ? "km" : "min", text: `${describeActivity(a)}${a.avg_hr ? `, ${a.avg_hr} bpm` : ""}.` };
    }),
    ...workouts.map((w) => {
      const exercises = [...Map.groupBy(w.workout_sets, (s) => s.exercise)];
      return {
        date: w.performed_on, id: w.id, when: `${weekdayDate(w.performed_on)}, logged in chat`, title: w.title, value: `${w.workout_sets.length}`, unit: w.workout_sets.length === 1 ? "set" : "sets", text: `${describeSets(w)}.`,
        shape: { kind: "bars" as const, floor: 0, bars: exercises.map(([name, sets]) => ({ label: name, name, value: sets.length, text: `${sets.length} ${sets.length === 1 ? "set" : "sets"}` })) },
      };
    }),
  ].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12);

  const event = [...day.goals, ...day.events][0];
  const { session } = day;
  const headline = event ? event.title : !session ? "Nothing planned today" : session.sport === "rest" ? "Rest today" : `${session.title}, ${session.minutes} min`;

  return (
    <main className="flex-1 pb-14">
      <Blocks headline={headline} measures={measures} sessions={sessions}>
        <UsualBars bars={bars} />
      </Blocks>
      <section className="gutter pt-10" aria-labelledby="goals">
        <h2 id="goals" className="big mb-3 text-[44px]">Goals</h2>
        {goals.length === 0 && <p>No goals yet. <Link href="/" className="font-bold underline underline-offset-4 hover:text-accent">Tell your coach</Link> what you’re training for.</p>}
        <ul>
          {goals.map((goal) => {
            const days = goal.target_date && Math.round((Date.parse(goal.target_date) - Date.parse(today)) / 86400_000);
            return (
              <li key={goal.id} className="grid grid-cols-[5.5rem_1fr] items-center gap-4 border-t-2 border-ink py-3 sm:grid-cols-[8rem_1fr]">
                <span className="big text-[56px]">{typeof days === "number" ? Math.max(0, days) : "–"}</span>
                <span>
                  <strong className="block text-lg font-bold">{goal.title}</strong>
                  {typeof days === "number" ? (days < 0 ? `Was on ${shortDate(goal.target_date!)}. ` : `${days === 1 ? "day" : "days"}, ${shortDate(goal.target_date!)}. `) : "No date. "}
                  <span className="text-muted">{goal.detail}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}
