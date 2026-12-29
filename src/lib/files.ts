// Pure rules for memory files: where notes live, and how the coach sees them.
import { shortId } from "./ids";
import type { Memory } from "./memory";

/** The files everyone starts with. The database describes them in the same words. */
export const STANDARD_FILES = {
  "profile.md": "Who they are as an athlete: experience, level, where they train, work and life around it",
  "health.md": "Injuries, pain, cramps and conditions, and what helped",
  "equipment.md": "Bikes, trainer, weights and other kit they own or lack",
  "schedule.md": "Days and times they can or cannot train",
  "preferences/training.md": "How they like to train",
  "preferences/communication.md": "How they want the coach to talk to them",
} as const;
export const STANDARD_PATHS = Object.keys(STANDARD_FILES) as [keyof typeof STANDARD_FILES, ...(keyof typeof STANDARD_FILES)[]];

export type MemoryFile = { path: string; description: string };

const MAX_NOTES = 25;
const MAX_CHARS = 5000;

export const isStandard = (path: string) => path in STANDARD_FILES;
export const isHealth = (path: string) => path === "health.md" || path.startsWith("health/");
/** A standard file, or a file one folder down, such as projects/crit-race.md. */
export const isFilePath = (path: string) => path.length <= 80 && (isStandard(path) || /^[a-z0-9-]+\/[a-z0-9-]+\.md$/.test(path));
/** Short, and needed whatever the question is, so the coach never has to remember to open them. */
export const isAlwaysOpen = (path: string) => isHealth(path) || path === "profile.md" || path === "preferences/communication.md";
export const isTooLong = (notes: Pick<Memory, "title" | "content">[]) => notes.length > MAX_NOTES || notes.reduce((sum, n) => sum + n.title.length + n.content.length, 0) > MAX_CHARS;

export const describePath = (path: string, given = "") =>
  STANDARD_FILES[path as keyof typeof STANDARD_FILES] ?? (given.trim().slice(0, 200) || `Notes about ${path.replace(/^.*\/|\.md$/g, "").replaceAll("-", " ")}`);

export function groupByFile<T extends Pick<Memory, "path">>(memories: T[]) {
  const files = new Map<string, T[]>();
  for (const m of memories) files.set(m.path, [...(files.get(m.path) ?? []), m]);
  return files;
}

/** One file, with the ids needed to change its notes. */
export function renderFile(path: string, description: string, notes: Memory[]) {
  return `# ${path}\n${description}\n\n${notes.map(whole).join("\n") || "(empty)"}`;
}

const line = (m: Memory) => `- [${shortId(m.id)}] ${m.past_since ? `HEALED ${m.past_since}. ` : ""}${m.title}`;
/** The whole note on one line. Many notes repeat their title as the first words. */
const whole = (m: Memory) => (m.content.toLowerCase().startsWith(m.title.toLowerCase()) ? `- [${shortId(m.id)}] ${m.past_since ? `HEALED ${m.past_since}. ` : ""}${m.content}` : `${line(m)}: ${m.content}`);

/** memory.md: every file and what is in it, loaded into every request. */
/** Small enough to show whole, so the coach never has to open a file. */
const SHOW_ALL_CHARS = 8000;

export function renderIndex(memories: Memory[], files: MemoryFile[]) {
  const all = memories.reduce((sum, m) => sum + m.title.length + m.content.length, 0) <= SHOW_ALL_CHARS;
  const notes = groupByFile(memories);
  const known = new Map(files.map((f) => [f.path, f.description]));
  const paths = [...STANDARD_PATHS, ...[...notes.keys()].filter((p) => !isStandard(p)).sort()];
  return paths
    .flatMap((path) => {
      const inside = notes.get(path) ?? [];
      // An empty file says nothing, and the rules already name the standard ones.
      if (!inside.length) return [];
      const full = all || isAlwaysOpen(path);
      return [[`${path}${isStandard(path) ? "" : ` (${describePath(path, known.get(path))})`}${full ? "" : ": titles only"}`, ...inside.map(full ? whole : line)].join("\n")];
    })
    .join("\n") || "(no notes yet)";
}
