// Pure rules for the plan: how recovered someone is, what that changes today, and how a day went.

export const SPORTS = ["cycling", "strength", "running", "mobility", "rest"] as const;
export const INTENSITIES = ["rest", "easy", "moderate", "hard"] as const;
export const FEELS = ["fresh", "ok", "tired", "worn_out"] as const;

export type Session = {
  date: string;
  sport: (typeof SPORTS)[number];
  title: string;
  detail: string;
  minutes: number;
  intensity: (typeof INTENSITIES)[number];
};
export type Recovery = {
  sleep_h: number | null;
  hrv: number | null;
  hrv_low: number | null;
  resting_hr: number | null;
  resting_hr_week: number | null;
  reported_sleep_h: number | null;
  feel: (typeof FEELS)[number] | null;
};
export type Readiness = { level: "good" | "reduced" | "low"; score: number; reasons: string[]; signals: Signal[] };
export type Signal = "sleep" | "hrv" | "resting-hr" | "feel";

/** Null when nothing is known, so a missing watch reading is never taken as good or bad recovery. */
export function readiness(r: Recovery | null | undefined): Readiness | null {
  if (!r) return null;
  const sleep = r.reported_sleep_h ?? r.sleep_h;
  if (sleep === null && r.hrv === null && r.resting_hr === null && r.feel === null) return null;

  let score = 0;
  const reasons: string[] = [];
  const signals: Signal[] = [];
  const add = (points: number, signal: Signal, reason: string) => {
    score += points;
    signals.push(signal);
    reasons.push(reason);
  };
  if (sleep !== null && sleep < 5) add(2, "sleep", `only ${sleep.toFixed(1)} hours of sleep`);
  else if (sleep !== null && sleep < 6.5) add(1, "sleep", `${sleep.toFixed(1)} hours of sleep`);
  if (r.hrv !== null && r.hrv_low !== null && r.hrv < r.hrv_low) add(1, "hrv", "overnight HRV lower than usual for you");
  if (r.resting_hr !== null && r.resting_hr_week !== null && r.resting_hr - r.resting_hr_week >= 5) add(1, "resting-hr", "resting heart rate above your weekly average");
  if (r.feel === "worn_out") add(2, "feel", "you feel worn out");
  if (r.feel === "tired") add(1, "feel", "you feel tired");
  if (r.feel === "fresh") score = Math.max(0, score - 1);
  return { level: score >= 2 ? "low" : score === 1 ? "reduced" : "good", score, reasons, signals };
}

/** The easier version of a session, or null when it can stay as planned. */
export function adjust(session: Session, ready: Readiness | null): Session | null {
  if (!ready || ready.level === "good" || session.intensity === "rest") return null;
  const { date, sport, minutes, intensity } = session;

  if (ready.level === "reduced") {
    if (intensity !== "hard") return null;
    const shorter = Math.max(20, Math.round((minutes * 0.75) / 5) * 5);
    return sport === "strength"
      ? { date, sport, minutes: shorter, intensity: "moderate", title: `Lighter: ${session.title}`.slice(0, 120), detail: "Same exercises with one set fewer each. Stop every set with 3 to 4 reps left." }
      : { date, sport, minutes: shorter, intensity: "easy", title: sport === "cycling" ? "Steady ride instead" : "Easy session instead", detail: "Keep it comfortable enough to talk in full sentences. No hard efforts today." };
  }

  if (ready.score >= 3) return { date, sport: "rest", minutes: 0, intensity: "rest", title: "Rest instead", detail: "Take the day off. A short walk is fine if you want to move." };
  if (intensity === "easy" && minutes <= 40) return null;
  return sport === "cycling"
    ? { date, sport, minutes: 30, intensity: "easy", title: "Easy spin instead", detail: "Very light gear, relaxed cadence. Stop early if your legs feel heavy." }
    : { date, sport: "mobility", minutes: 20, intensity: "easy", title: "Mobility instead", detail: "Gentle hip, ankle, back and shoulder movement. Nothing that feels like training." };
}

export type Done = { sport: string; minutes: number | null };
export type Outcome = { mark: "done" | "partly" | "changed" | "missed" | "rested"; text: string };

/** Compares what was planned with what happened. Null while the day can still go either way. */
export function outcome(session: Session, done: Done[], date: string, today: string): Outcome | null {
  if (date > today) return null;
  if (session.sport === "rest") {
    if (done.length) return { mark: "changed", text: "Trained on a rest day" };
    return date < today ? { mark: "rested", text: "Rested as planned" } : null;
  }
  // Watches have no single type for mobility work, so anything recorded counts.
  const same = done.filter((d) => session.sport === "mobility" || d.sport === session.sport);
  if (same.length === 0) {
    if (done.length) return { mark: "changed", text: `Did ${[...new Set(done.map((d) => d.sport))].join(" and ")} instead` };
    return date < today ? { mark: "missed", text: "Nothing recorded" } : null;
  }
  // Typed-in workouts have no duration, so they count as complete.
  if (same.some((d) => d.minutes === null)) return { mark: "done", text: "Done" };
  const minutes = same.reduce((sum, d) => sum + d.minutes!, 0);
  const amounts = `${minutes} of ${session.minutes} min`;
  if (minutes < session.minutes * 0.7) return { mark: "partly", text: `Shorter than planned: ${amounts}` };
  if (minutes > session.minutes * 1.4 && minutes - session.minutes > 20) return { mark: "changed", text: `Much longer than planned: ${amounts}` };
  return { mark: "done", text: `Done: ${amounts}` };
}

/** The first date of each pair of hard days in a row, ignoring gaps in the plan. */
export function hardPairs(sessions: Pick<Session, "date" | "intensity">[]) {
  const hard = new Set(sessions.filter((s) => s.intensity === "hard").map((s) => s.date));
  return [...hard].filter((d) => hard.has(new Date(Date.parse(d) + 86400_000).toISOString().slice(0, 10))).sort();
}

/** Problems worth sending back to the model. An empty list means the plan can be saved. */
export function planProblems(sessions: Session[], dates: string[], races: string[]) {
  const problems: string[] = [];
  const byDate = new Map(sessions.map((s) => [s.date, s]));
  if (sessions.length !== dates.length || dates.some((d) => !byDate.has(d))) {
    return [`Give exactly one session for each of these dates: ${dates.join(", ")}.`];
  }
  dates.forEach((date, i) => {
    const session = byDate.get(date)!;
    const next = dates[i + 1];
    if (session.intensity !== "hard") return;
    if (next && byDate.get(next)!.intensity === "hard" && !races.includes(next)) problems.push(`${date} and ${next} are both hard. Never plan two hard days in a row.`);
    if (next && races.includes(next)) problems.push(`${date} is the day before a race, so it can't be hard.`);
  });
  if (!sessions.some((s) => s.sport === "rest")) problems.push("Include at least one full rest day.");
  return problems;
}
