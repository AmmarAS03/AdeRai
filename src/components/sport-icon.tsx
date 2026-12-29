const NAMES = { cycling: "Cycling", strength: "Strength", running: "Running", swimming: "Swimming", mobility: "Mobility", other: "Other activity" };
export type IconSport = keyof typeof NAMES;

const SHAPES: Record<IconSport, React.ReactNode> = {
  cycling: <><circle cx="5.5" cy="17" r="3.8" /><circle cx="18.5" cy="17" r="3.8" /><circle cx="15" cy="4.5" r="1.2" /><path d="M12 17v-3.5l-3-3 4-3 2.2 3H18" /></>,
  strength: <path d="M7 6v12M17 6v12M3.5 9v6M20.5 9v6M7 12h10" />,
  running: <><circle cx="15.5" cy="4.2" r="1.5" /><path d="M6 10.5l3.5-3 4 1.2-2.5 5.3 3.5 2.5-1 5M11 14l-1.8 3.5H4.5M13.5 8.7l2.3 3H19" /></>,
  swimming: <><circle cx="17.5" cy="8" r="1.8" /><path d="M3 14l5-3-2-3.5 5-2 4 6.5M3 18.5c1.5 0 1.5 1 3 1s1.5-1 3-1 1.5 1 3 1 1.5-1 3-1 1.5 1 3 1 1.5-1 3-1" /></>,
  mobility: <><circle cx="12" cy="4.2" r="1.6" /><path d="M4.5 9h15M12 9v5.5M12 14.5L7.5 21M12 14.5l4.5 6.5" /></>,
  other: <path d="M3 12h4l3-7 4 14 3-7h4" />,
};

export const sportName = (sport: IconSport) => NAMES[sport];

/** Decorative: the name is always given in text or in the button's label. */
export function SportIcon({ sport, className = "" }: { sport: IconSport; className?: string }) {
  return <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`}>{SHAPES[sport]}</svg>;
}
