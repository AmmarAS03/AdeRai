import type { Metadata } from "next";
import { z } from "zod";
import { CalendarBoard } from "@/components/calendar-board";
import { loadDays, upcomingEvents } from "@/lib/plan";
import { listGoals } from "@/lib/progress";
import { createClient } from "@/lib/supabase";
import { getToday } from "@/lib/today";
import { addDays } from "@/lib/training";

export const metadata: Metadata = { title: "Calendar" };

const SHOWN = 28;
const monday = (date: string) => addDays(date, -((new Date(date).getUTCDay() + 6) % 7));

/** Four weeks at a time. The first screen is last week, this week and the next two. */
export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ day?: string | string[] }> }) {
  const db = await createClient();
  const today = await getToday();
  const asked = z.iso.date().safeParse((await searchParams).day);
  const selected = asked.success ? asked.data : today;
  const base = addDays(monday(today), -7);
  const start = addDays(base, SHOWN * Math.floor((Date.parse(selected) - Date.parse(base)) / 86400_000 / SHOWN));

  const [days, goals, events] = await Promise.all([
    loadDays(db, Array.from({ length: SHOWN }, (_, i) => addDays(start, i)), today),
    listGoals(db),
    upcomingEvents(db, today),
  ]);
  const ahead = [...goals.flatMap((g) => (g.target_date && g.target_date >= today ? [{ id: g.id, title: g.title, date: g.target_date }] : [])), ...events]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 4);

  return <CalendarBoard key={start} days={days} today={today} selected={selected} ahead={ahead} />;
}
