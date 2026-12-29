// Pure rules about how hard a session really is, and what that means in watts. The model describes a session; code judges it.
import type { Session } from "./plan-rules";

const INTERVAL = /(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*\d+(?:\.\d+)?)?[\s-]*(seconds?|secs?|s|minutes?|mins?)\b/gi;
const HARD_WORD = /\b(hard|sprints?|sprinting|max|maximal|maximum|all[- ]out|vo2\w*|anaerobic|jumps?|surges?|attacks?|accelerations?|bursts?|above (?:ftp|threshold)|power intervals?)\b|\b1[0-9]{2}\s*%/i;
const HARD_PHRASE = /\b(?:hard|all[- ]out|max|maximal|vo2\w*|anaerobic)\s+(?:[\w-]+\s+)?(?:efforts?|intervals?|repeats?|reps|accelerations?|sprints?|surges?|attacks?)\b/i;
const NEGATED = /\b(?:no|not|without|avoid|never|nothing)\b[^.;,\n]*/gi;
const OFF_THE_BIKE = /\b(?:core|planks?|dead ?bugs?|squats?|press|rows?|lunges?|deadlifts?)\b/i;
const SHORT_SECONDS = /\b(?:[1-9]|1\d)[\s-]*(?:s|secs?|seconds?)\b/i;
/** Efforts shorter than this only wake the legs up, such as the short jumps the day before a race. */
const OPENER_LIMIT = 20;

type Described = Pick<Session, "sport" | "title" | "detail" | "intensity">;

const sentences = (s: Pick<Session, "title" | "detail">) => `${s.title}\n${s.detail}`.split(/[.;]\s|\n/).map((t) => t.replace(NEGATED, ""));
const lengths = (text: string) => [...text.matchAll(INTERVAL)].map(([, , n, unit]) => Number(n) * (/^m/i.test(unit) ? 60 : 1));

/** The lengths in seconds of the efforts described as hard. */
const hardLengths = (s: Pick<Session, "title" | "detail">) => sentences(s).flatMap((t) => (HARD_WORD.test(t) ? lengths(t) : []));

export function hasHardEfforts(s: Pick<Session, "title" | "detail">) {
  return hardLengths(s).some((n) => n >= OPENER_LIMIT) || sentences(s).some((t) => HARD_PHRASE.test(t) && lengths(t).length === 0 && !SHORT_SECONDS.test(t));
}

/** Raises a ride or run with hard efforts to "hard", so a bad night eases it. Never lowers anything. */
export function withTrueIntensity<T extends Described>(s: T): T {
  const mild = s.intensity === "easy" || s.intensity === "moderate";
  return mild && (s.sport === "cycling" || s.sport === "running") && hasHardEfforts(s) ? { ...s, intensity: "hard" } : s;
}

export const isIndoor = (s: Pick<Session, "title" | "detail">) => /\b(indoors?|trainer|turbo|kickr|zwift|rollers)\b/i.test(`${s.title} ${s.detail}`);

const EASY = [0.5, 0.65];
const STEADY = [0.76, 0.88];
const effortRange = (seconds: number) => (seconds < 60 ? [1.3, 1.5] : seconds <= 150 ? [1.15, 1.3] : seconds <= 480 ? [1.05, 1.15] : [0.95, 1]);
const spoken = (seconds: number) => (seconds < 60 ? `${seconds} s` : `${Number((seconds / 60).toFixed(1))} min`);

type Ftp = { watts: number; probably_low: boolean };
const rangeFor = (ftp: Ftp) => ([low, high]: number[]) => `${Math.round((low * ftp.watts) / 5) * 5} to ${Math.round((high * ftp.watts) / 5) * 5} W`;

/** The same targets as a short table for the coach, so a question about watts gets the app's figures. */
export function wattGuide(ftp: Ftp | null) {
  if (!ftp) return "(no power data, so there are no watt targets)";
  const range = rangeFor(ftp);
  return `Estimated FTP ${ftp.watts} W${ftp.probably_low ? ", which may be low" : ""}. Easy riding ${range(EASY)}. Moderate, steady ${range(STEADY)}. Hard efforts: under 1 min ${range(effortRange(30))}; 1 to 2.5 min ${range(effortRange(60))}; 3 to 8 min ${range(effortRange(300))}; longer ${range(effortRange(600))}.`;
}

/** Targets for an indoor ride, from the estimated FTP. Null when there is nothing to add. */
export function wattTargets(s: Described, ftp: Ftp | null): string | null {
  if (!ftp || s.sport !== "cycling" || s.intensity === "rest" || /\d\s*(?:w|watts)\b/i.test(s.detail)) return null;
  const range = rangeFor(ftp);
  const parts = [];
  if (s.intensity === "moderate") parts.push(`main part ${range(STEADY)}`, `warm-up and easy parts ${range(EASY)}`);
  else parts.push(`${s.intensity === "hard" ? "easy parts" : "whole ride"} ${range(EASY)}`);

  const marked = hardLengths(s);
  const all = marked.length || s.intensity !== "hard" ? marked : sentences(s).flatMap((t) => (OFF_THE_BIKE.test(t) ? [] : lengths(t)));
  const efforts = [...new Set(all)].slice(0, 3);
  for (const n of efforts) parts.push(n < OPENER_LIMIT ? `${spoken(n)} efforts by feel, they are too short for a target` : `${spoken(n)} efforts ${range(effortRange(n))}`);
  if (s.intensity === "hard" && efforts.length === 0) parts.push(`hard parts above ${ftp.watts} W`);
  return `Watts: ${parts.join("; ")}. Worked out from your estimated FTP of ${ftp.watts} W${ftp.probably_low ? ", which may be low" : ""}.`;
}
