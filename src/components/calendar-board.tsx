"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { addDate, chooseSession, makePlan, removeDate, saveCheckIn } from "@/app/calendar/actions";
import { briefActivity, capitalise, daysUntil, describeActivity, longDate, shortDate } from "@/lib/format";
import type { Day } from "@/lib/plan";
import { addDays, sportOf } from "@/lib/training";
import { ActionForm } from "./action-form";
import { SportIcon, sportName, type IconSport } from "./sport-icon";

const FEELS = { fresh: "Fresh", ok: "Okay", tired: "Tired", worn_out: "Worn out" };
const VERDICTS = { good: "Recovered", reduced: "Partly recovered", low: "Not recovered" };
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const LOOKS = {
  date: { "--pad": "#101113", "--pad-ink": "#fff" },
  hard: { "--pad": "#1f33ff", "--pad-ink": "#fff" },
  done: { "--pad": "#fff" },
  planned: { "--pad": "#b7c0ff" },
  none: {},
} as Record<string, React.CSSProperties>;
const LEGEND = [["done", "Done"], ["planned", "Planned"], ["hard", "Hard"], ["date", "Important date"]];

const minutesDone = (day: Day) => day.activities.reduce((sum, a) => sum + a.duration_s / 60, 0) || (day.workouts.length ? 45 : 0);
const lights = (minutes: number) => (minutes <= 0 ? 0 : [30, 50, 75, 160].filter((limit) => minutes > limit).length + 1);

/** What they did, or what is planned when nothing is recorded yet.. */
function sportsOf(day: Day, today: string): IconSport[] {
  const did: IconSport[] = [...day.activities.map((a) => sportOf(a.type)), ...day.workouts.map(() => "strength" as const)];
  if (did.length) return [...new Set(did)];
  const { session } = day;
  return session && session.sport !== "rest" && day.date >= today ? [session.sport] : [];
}

/** What one day comes down to: its name, how it is coloured and how long it is. */
function summarise(day: Day, today: string) {
  const { session } = day;
  const dates = [...day.goals, ...day.events];
  const did = [...day.activities.map(briefActivity), ...day.workouts.map((w) => w.title)];
  const training = session && session.sport !== "rest" ? session : null;
  const name = dates[0]?.title ?? (did.length ? did.join(" and ") : session ? session.title : day.date < today ? "Nothing recorded" : "Nothing planned");
  const look = dates.length ? "date" : did.length ? "done" : !training || day.date < today ? "none" : training.intensity === "hard" ? "hard" : "planned";
  const minutes = did.length ? minutesDone(day) : day.date < today ? 0 : (training?.minutes ?? 0);
  return { name, look, minutes, missed: day.outcome?.mark === "missed", label: [longDate(day.date), ...dates.map((d) => d.title), ...did, session && `Plan: ${session.title}`, day.outcome?.text].filter(Boolean).join(". ") };
}

export function CalendarBoard({ days, today, selected, ahead }: { days: Day[]; today: string; selected: string; ahead: { id: string; title: string; date: string }[] }) {
  const [chosen, setChosen] = useState(selected);
  const [playing, setPlaying] = useState(false);
  const index = Math.max(0, days.findIndex((d) => d.date === chosen));
  const day = days[index];
  const hasPlan = days.some((d) => d.planned && d.date >= today);
  const shownSports = [...new Set(days.flatMap((d) => sportsOf(d, today)))];
  const lastPlanned = days.findLastIndex((d) => d.planned);

  function go(date: string) {
    setChosen(date);
    history.replaceState(null, "", `/calendar?day=${date}`);
  }

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      if (index >= lastPlanned) setPlaying(false);
      else setChosen(days[index + 1].date);
    }, 800);
    return () => clearTimeout(timer);
  }, [playing, index, lastPlanned, days]);

  return (
    <main className="gutter mx-auto w-full max-w-[1400px] flex-1 space-y-6 pt-4 pb-14">
      <Display day={day} today={today} ahead={ahead} />

      <div className="grid gap-x-8 gap-y-8 lg:grid-cols-[minmax(0,2.1fr)_minmax(0,1fr)]">
        <section aria-label="Four weeks">
          <div className="flex items-center gap-1 pb-2">
            <h2 className="big mr-auto text-[32px]">{shortDate(days[0].date)} to {shortDate(days.at(-1)!.date)}</h2>
            <PageLink href={`/calendar?day=${addDays(days[0].date, -28)}`}>Earlier</PageLink>
            <PageLink href="/calendar" onClick={() => setChosen(today)}>Today</PageLink>
            <PageLink href={`/calendar?day=${addDays(days[0].date, 28)}`}>Later</PageLink>
          </div>
          <div aria-hidden className="grid grid-cols-7 gap-1.5 pb-1.5 text-[15px] font-bold sm:gap-2.5">{WEEKDAYS.map((d) => <span key={d} className="pl-1">{d}</span>)}</div>
          <ol className="grid grid-cols-7 gap-x-1.5 gap-y-3 sm:gap-x-2.5 sm:gap-y-4">
            {days.map((d) => {
              const { look, minutes, missed, label } = summarise(d, today);
              const lit = lights(minutes);
              const sports = sportsOf(d, today);
              return (
                <li key={d.date}>
                  <button
                    type="button"
                    aria-label={label}
                    aria-pressed={d === day}
                    aria-current={d.date === today ? "date" : undefined}
                    onClick={() => { setPlaying(false); go(d.date); }}
                    style={LOOKS[look]}
                    className="pad flex h-[clamp(78px,8.4vw,108px)] w-full flex-col justify-between p-1.5 text-left sm:p-2.5"
                  >
                    <span className="flex items-start justify-between">
                      <span className="big text-[clamp(24px,2.9vw,38px)]">{Number(d.date.slice(8))}</span>
                      {d.date === today && <span className="text-xs font-bold max-sm:hidden">Today</span>}
                      {missed && <span className="text-xs font-bold max-sm:hidden">Missed</span>}
                    </span>
                    {d.date === today && <span className="text-[11px] font-bold sm:hidden">Today</span>}
                    <span className="flex items-end justify-between gap-1.5 max-sm:flex-col max-sm:items-stretch max-sm:gap-1">
                      <span className="flex min-w-0 flex-1 gap-[3px] pb-0.5 max-sm:pb-0">{lit > 0 && [1, 2, 3, 4, 5].map((n) => <i key={n} className={`h-2 max-w-2 flex-1 rounded-full bg-current max-sm:h-1.5 ${n > lit ? "opacity-20" : ""}`} />)}</span>
                      {sports.length > 0 && <span className="flex justify-end gap-1">{sports.slice(0, 2).map((s) => <SportIcon key={s} sport={s} className="size-4 sm:size-[clamp(18px,1.9vw,24px)]" />)}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-1.5 text-[15px]">
            {LEGEND.map(([look, name]) => <li key={look} className="flex items-center gap-2"><i aria-hidden className="size-4 rounded-[3px] bg-(--pad)" style={LOOKS[look]} />{name}</li>)}
            <li>More lights, longer session</li>
            {shownSports.map((s) => <li key={s} className="flex items-center gap-1.5"><SportIcon sport={s} className="size-5" />{sportName(s)}</li>)}
          </ul>
        </section>

        <div className="space-y-7">
          <DayDetail key={day.date} day={day} today={today} />
          <section aria-labelledby="plan">
            <h2 id="plan" className="big text-[32px]">Training plan</h2>
            <p className="mt-2 mb-3 text-muted">{hasPlan ? "Updating rewrites the next two weeks from what you actually did. For a small change, ask your coach." : "Your coach writes the next two weeks from your goals, dates, notes and recent training."}</p>
            <div className="flex flex-wrap gap-1.5">
              <ActionForm action={makePlan} label={hasPlan ? "Update plan" : "Make a plan"} busyLabel="Writing your plan…" className="contents" />
              {hasPlan && <button type="button" className="btn light" onClick={() => { if (!playing) setChosen(days.find((d) => d.date >= today)!.date); setPlaying(!playing); }}>{playing ? "Stop" : "Play the plan"}</button>}
            </div>
          </section>
          <section aria-labelledby="add">
            <h2 id="add" className="big text-[32px]">Add a date</h2>
            <ActionForm key={chosen} action={addDate} label="Add date" busyLabel="Adding…" look="light" className="mt-3 grid grid-cols-2 gap-2">
              <label className="col-span-2 grid gap-1">What is it?<input name="title" required maxLength={120} autoComplete="off" className="field" /></label>
              <label className="grid gap-1">Date<input type="date" name="date" required defaultValue={chosen} className="field w-full min-w-0" /></label>
              <label className="grid gap-1">Type<select name="kind" defaultValue="other" className="field w-full"><option value="race">Race</option><option value="travel">Travel</option><option value="other">Other</option></select></label>
            </ActionForm>
          </section>
        </div>
      </div>
    </main>
  );
}

function PageLink(props: React.ComponentProps<typeof Link>) {
  return <Link scroll={false} {...props} className="flex min-h-11 items-center rounded-block px-3 font-bold hover:bg-tile" />;
}

/** The black screen on top: the chosen day, and how long until the dates that matter. */
function Display({ day, today, ahead }: { day: Day; today: string; ahead: { id: string; title: string; date: string }[] }) {
  const { session, planned, readiness, suggestion } = day;
  const { name } = summarise(day, today);
  const shown = session && session.sport !== "rest" && day.date >= today ? `${capitalise(session.sport)}, ${session.minutes} min, ${session.intensity}` : null;
  return (
    <section aria-live="polite" aria-labelledby="day" className="flex flex-wrap items-center gap-x-12 gap-y-5 rounded-lg bg-ink p-[clamp(18px,2.6vw,34px)] text-white">
      <div className="min-w-0 flex-[1.3_1_340px]">
        <p className="text-lg font-semibold">{longDate(day.date)}, {daysUntil(day.date, today).toLowerCase()}</p>
        <h1 id="day" className="my-2 font-dot text-[clamp(34px,5vw,66px)] leading-[0.95] font-black tracking-tight wrap-anywhere">{name}</h1>
        <p className="font-bold text-glow">{day.outcome?.text ?? shown ?? " "}</p>
      </div>
      <p className="min-h-[3lh] flex-[1_1_260px]">
        {session !== planned ? <><strong>Changed from {planned!.title}</strong> because of {readiness!.reasons.join(" and ")}.</>
          : suggestion ? `You kept the original, but you may not be recovered: ${readiness!.reasons.join(" and ")}.`
          : readiness ? `${VERDICTS[readiness.level]}${readiness.reasons.length ? `: ${readiness.reasons.join(", ")}` : ""}.`
          : day.date === today ? "No sleep data for last night yet." : ""}
      </p>
      {ahead.length > 0 && (
        <ul className="flex-[0_1_290px]">
          {ahead.map((a) => {
            const days = Math.round((Date.parse(a.date) - Date.parse(today)) / 86400_000);
            return <li key={a.id} className="flex items-baseline gap-3.5"><span className="min-w-14 font-dot text-[32px] font-black text-glow">{days}</span>{days === 1 ? "day" : "days"} to {a.title}</li>;
          })}
        </ul>
      )}
    </section>
  );
}

function DayDetail({ day, today }: { day: Day; today: string }) {
  const { session, planned, suggestion, recovery } = day;
  const isToday = day.date === today;
  const changed = session !== planned;
  const did = [...day.activities.map((a) => ({ id: String(a.id), text: describeActivity(a) })), ...day.workouts.map((w) => ({ id: w.id, text: `${w.title}, ${w.workout_sets.length} sets` }))];
  if (!session && !did.length && !day.events.length && !isToday) return null;

  return (
    <section aria-label="Details for this day" className="space-y-5 rounded-block bg-tile p-5">
      {session && (
        <div>
          <h2 className="text-lg font-bold">{session.title}</h2>
          <p className="mt-1 whitespace-pre-line">{session.detail}</p>
          {day.watts && <p className="mt-2 font-bold">{day.watts}</p>}
          {isToday && suggestion && (
            <ActionForm action={chooseSession} label={changed ? "Keep the original session" : "Use the easier session"} busyLabel="Changing…" className="mt-3">
              <input type="hidden" name="keep" value={changed ? "yes" : "no"} />
            </ActionForm>
          )}
        </div>
      )}
      {day.events.map((e) => (
        <div key={e.id} className="flex items-center justify-between gap-3">
          <p className="font-bold">{e.title}</p>
          <ActionForm action={removeDate} label="Remove" busyLabel="Removing…" look="link"><input type="hidden" name="id" value={e.id} /></ActionForm>
        </div>
      ))}
      {did.length > 0 && (
        <div>
          <h2 className="text-lg font-bold">What you did</h2>
          <ul>{did.map((d) => <li key={d.id}>{d.text}</li>)}</ul>
        </div>
      )}
      {isToday && (
        <div>
          <h2 className="mb-2 text-lg font-bold">This morning</h2>
          <ActionForm key={`${recovery?.reported_sleep_h}-${recovery?.feel}`} action={saveCheckIn} label="Save" busyLabel="Saving…" className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1">Hours slept
              <input name="sleep" type="number" min={0} max={24} step={0.1} inputMode="decimal" autoComplete="off" defaultValue={recovery?.reported_sleep_h ?? ""} placeholder={recovery?.sleep_h != null ? `${recovery.sleep_h} (Garmin)` : ""} className="field w-34" />
            </label>
            <label className="grid gap-1">How you feel
              <select name="feel" defaultValue={recovery?.feel ?? ""} className="field">
                <option value="">Not set</option>
                {Object.entries(FEELS).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
              </select>
            </label>
          </ActionForm>
        </div>
      )}
    </section>
  );
}
