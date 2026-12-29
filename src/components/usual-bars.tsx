import type { UsualBar } from "@/lib/measures";

/** Today against the person's own usual range: a rail, a thick band for usual, and a marker for today. */
export function UsualBars({ bars }: { bars: UsualBar[] }) {
  return (
    <section className="gutter pt-10" aria-labelledby="usual">
      <h2 id="usual" className="big text-[44px]">Against your usual</h2>
      <p className="mt-2 mb-5 max-w-prose">The thick band is where eight in ten of your last 28 days fall. The blue marker is today.</p>
      <ul className="grid gap-x-12 gap-y-7 rounded-block bg-tile p-5 sm:grid-cols-2 sm:p-7 lg:grid-cols-3">
        {bars.map((b) => {
          const at = (v: number) => `${Math.max(0, Math.min(100, ((v - b.min) / (b.max - b.min)) * 100))}%`;
          const outside = b.place === "below" || b.place === "above";
          return (
            <li key={b.key}>
              <p className="flex items-baseline justify-between gap-3"><span>{b.name}</span><strong className="text-xl font-bold">{b.value}</strong></p>
              <div aria-hidden className="relative my-2.5 h-5">
                <span className="absolute inset-x-0 top-[9px] h-0.5 bg-line" />
                {b.range && <span className="absolute top-1.5 h-2 rounded-full bg-ink" style={{ left: at(b.range.low), width: `max(4px, calc(${at(b.range.high)} - ${at(b.range.low)}))` }} />}
                {!Number.isNaN(b.amount) && <span className="absolute top-0 h-5 w-1.5 -translate-x-1/2 rounded-full bg-accent ring-2 ring-tile" style={{ left: at(b.amount) }} />}
              </div>
              <p className={outside ? "font-bold text-accent" : "text-muted"}>{b.caption}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
