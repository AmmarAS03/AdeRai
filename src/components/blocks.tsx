"use client";

import { useEffect, useRef, useState } from "react";
import type { Profile } from "@/lib/health";
import type { Measure, MeasureKey, Shape } from "@/lib/measures";
import { createWorld, sceneFor, sceneForProfile, type Scene } from "./world";

export type Session = { id: string; when: string; title: string; value: string; unit: string; text: string; activityId?: number; shape?: Shape };
type View = { name: string; value: string; unit: string; text: string };

const DRAWN = { height: "The blue line is the height of your route.", power: "The blue line is your power from start to finish.", heart_rate: "The blue line is your heart rate from start to finish.", none: "This activity has no shape to draw." };

const tile = "rounded-block bg-tile px-4 pt-3.5 pb-3 text-left transition-transform hover:bg-card active:translate-y-0.5 aria-pressed:bg-accent aria-pressed:text-white";

function Value({ value, unit }: { value: string; unit: string }) {
  return <>{value}{unit && value !== "–" && <span className="ml-1 text-[0.5em] tracking-normal">{unit}</span>}</>;
}

/** The big number, the 3D object, and the buttons that decide what both of them show. */
export function Blocks({ headline, measures, sessions, children }: { headline: string; measures: Measure[]; sessions: Session[]; children: React.ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const world = useRef<ReturnType<typeof createWorld>>(null);
  const [chosen, setChosen] = useState<MeasureKey | string>("body-battery");
  const [profiles, setProfiles] = useState<Record<string, Profile | string>>({});

  const measure = measures.find((m) => m.key === chosen);
  const session = sessions.find((s) => s.id === chosen);
  const profile = session && profiles[session.id];
  const view: View = measure ?? (session ? { name: session.title, value: session.value, unit: session.unit, text: session.text } : measures[0]);
  const drawn = !session || session.shape ? "" : !profile ? "Loading its shape…" : typeof profile === "string" ? profile : DRAWN[profile.kind];
  const shape = measure?.shape ?? session?.shape;

  useEffect(() => {
    const made = createWorld(canvas.current!);
    world.current = made;
    return () => made.stop();
  }, []);

  useEffect(() => {
    let scene: Scene | null = null;
    if (shape) scene = sceneFor(shape);
    else if (profile && typeof profile !== "string" && profile.values.length) scene = sceneForProfile(profile);
    if (scene) world.current?.show(scene);
  }, [shape, profile]);

  function choose(id: string) {
    setChosen(id);
    const activity = sessions.find((s) => s.id === id)?.activityId;
    if (!activity || (profiles[id] && typeof profiles[id] !== "string")) return;
    setProfiles((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id))); // Clears an earlier failure.
    fetch(`/api/activities/${activity}`)
      .then((r) => r.json() as Promise<{ profile?: Profile | null; error?: string }>)
      .then((r) => r.profile ?? r.error ?? "This activity has no shape to draw.", () => "Couldn’t load the shape of this activity.")
      .then((result) => setProfiles((all) => ({ ...all, [id]: result })));
  }

  return (
    <>
      <div className="gutter pointer-events-none relative z-1 flex flex-wrap items-start justify-between gap-x-10 gap-y-3 pt-6">
        <div>
          <p className="big text-[clamp(104px,17vw,220px)]"><Value value={view.value} unit={view.unit} /></p>
          <p className="mt-3 text-[22px] font-bold">{view.name}</p>
        </div>
        <div className="max-w-88">
          <h1 className="big text-[clamp(42px,4.6vw,62px)] leading-none text-balance">{headline}</h1>
          <p className="mt-3" aria-live="polite">{view.text} {drawn}</p>
        </div>
      </div>
      <canvas
        ref={canvas}
        tabIndex={0}
        role="img"
        aria-label={`${view.name} as 3D blocks. ${view.text} Drag, or use the arrow keys, to turn.`}
        className="block h-[clamp(300px,42vw,520px)] w-full cursor-grab touch-pan-y active:cursor-grabbing sm:-mt-[clamp(20px,11vw,150px)]"
      />

      <div className="gutter">
        {shape?.kind === "bars" && (
          <details className="mb-2 w-fit text-[15px]">
            <summary className="flex min-h-11 cursor-pointer items-center font-bold underline underline-offset-4 hover:text-accent">Show the numbers</summary>
            <table className="mb-3">
              <caption className="sr-only">{view.name}</caption>
              <tbody>{shape.bars.map((b) => <tr key={b.name}><th scope="row" className="py-1 pr-8 text-left font-medium">{b.name}</th><td className="text-right font-bold">{b.text}</td></tr>)}</tbody>
            </table>
          </details>
        )}
        <div role="group" aria-label="Choose what the blocks show" className="grid grid-cols-2 gap-[3px] sm:grid-cols-3 lg:grid-cols-5">
          {measures.map((m) => (
            <button key={m.key} type="button" aria-pressed={chosen === m.key} onClick={() => choose(m.key)} className={`${tile} min-h-24`}>
              {m.name}<span className="big mt-2 block text-[40px]"><Value value={m.value} unit={m.unit} /></span>
            </button>
          ))}
        </div>
      </div>

      {children}

      <section className="gutter pt-10" aria-labelledby="done">
        <h2 id="done" className="big mb-4 text-[44px]">Rides and lifts</h2>
        {sessions.length === 0 ? <p>Nothing here yet. Rides arrive from Garmin, and you can tell your coach about a workout in chat.</p> : (
          <div className="grid gap-[3px] sm:grid-cols-2 lg:grid-cols-4">
            {sessions.map((s) => (
              <button key={s.id} type="button" aria-pressed={chosen === s.id} onClick={() => { choose(s.id); canvas.current?.scrollIntoView({ block: "center" }); }} className={`${tile} min-h-22`}>
                {s.when}<span className="big mt-2 block text-[34px]">{s.title}</span>
              </button>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
