// Pure rules for the clean-up of notes. The model proposes changes; only the ones that pass here are saved.
import { describePath, isFilePath, isHealth, isStandard, type MemoryFile } from "./files";
import type { Memory } from "./memory";

export type Proposal = { action: "merge" | "rewrite" | "add" | "retire" | "move"; ids: string[]; path: string; file_description: string; title: string; content: string; quote: string; reason: string };
export type Write = { path: string; title: string; content: string; past_since: string | null; replaces: string[] };
export type Dream = { files: MemoryFile[]; writes: Write[]; moves: { id: string; path: string }[]; retire: { id: string; reason: string }[]; notes: string[] };

const MAX_ADDED = 8;
const MAX_RETIRED = 5;

/** `said` is everything the person wrote in the conversations being read. A new note must quote it. */
export function checkDream(proposals: Proposal[], memories: Memory[], said: string): Dream {
  const known = new Map(memories.map((m) => [m.id, m]));
  const used = new Set<string>();
  const titles = new Set(memories.map((m) => squash(m.title)));
  const dream: Dream = { files: [], writes: [], moves: [], retire: [], notes: [] };
  let added = 0;
  const needFile = (path: string, description: string) => {
    if (!isStandard(path) && !dream.files.some((f) => f.path === path)) dream.files.push({ path, description: describePath(path, description) });
  };

  for (const p of proposals) {
    const ids = [...new Set(p.ids)];
    const sources = ids.flatMap((id) => known.get(id) ?? []);
    // An unknown note, or one already changed in this clean-up, makes the whole proposal unsafe.
    if (sources.length !== ids.length || ids.some((id) => used.has(id))) continue;
    const health = sources.some((m) => isHealth(m.path));
    const title = p.title.trim();

    if (p.action === "retire") {
      // Injuries are never set aside by a clean-up. Only the person can say one has gone.
      if (ids.length !== 1 || health || dream.retire.length >= MAX_RETIRED) continue;
      dream.retire.push({ id: ids[0], reason: p.reason.slice(0, 300) });
      dream.notes.push(`Set aside “${sources[0].title}”`);
    } else if (p.action === "move") {
      // Moving changes no words, so splitting a long file can't lose anything.
      if (!isFilePath(p.path) || (health && !isHealth(p.path))) continue;
      const moving = sources.filter((m) => m.path !== p.path);
      if (!moving.length) continue;
      needFile(p.path, p.file_description);
      dream.moves.push(...moving.map((m) => ({ id: m.id, path: p.path })));
      dream.notes.push(`Moved ${moving.length === 1 ? `“${moving[0].title}”` : `${moving.length} notes`} to ${p.path}`);
    } else {
      if (!title || !p.content.trim()) continue;
      const wanted = { merge: ids.length > 1, rewrite: ids.length === 1, add: ids.length === 0 }[p.action];
      if (!wanted) continue;
      if (p.action === "add" && (!isFilePath(p.path) || !quotes(said, p.quote) || titles.has(squash(title)) || ++added > MAX_ADDED)) continue;
      // Health notes stay in health files, and a healed injury is never blended with a current one.
      if (health && (sources.some((m) => !isHealth(m.path)) || new Set(sources.map((m) => m.past_since === null)).size > 1)) continue;
      const path = isFilePath(p.path) && (!sources.length || isHealth(p.path) === health) ? p.path : sources[0].path;
      const healed = sources.map((m) => m.past_since).filter((d) => d !== null).sort();
      needFile(path, p.file_description);
      titles.add(squash(title));
      dream.writes.push({ path, title, content: p.content.trim(), past_since: healed.at(-1) ?? null, replaces: ids });
      dream.notes.push(p.action === "merge" ? `Merged ${ids.length} notes into “${title}”` : p.action === "rewrite" ? `Updated “${title}”` : `Learned “${title}”`);
    }
    ids.forEach((id) => used.add(id));
  }
  return dream;
}

const MAX_MISSED = 3;
const quotes = (said: string, quote: string) => squash(quote) !== "" && ` ${squash(said)} `.includes(` ${squash(quote)} `);
const squash = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Facts found after a reply are kept only when they quote what the person really said and aren't noted yet. */
export function newNotes(facts: { quote: string; path: string; title: string; content: string }[], message: string, memories: Pick<Memory, "title">[]) {
  const titles = new Set(memories.map((m) => squash(m.title)));
  return facts
    .filter((f) => {
      const title = squash(f.title);
      if (!title || !f.content.trim() || !quotes(message, f.quote) || titles.has(title)) return false;
      titles.add(title);
      return true;
    })
    .slice(0, MAX_MISSED)
    .map((f) => ({ path: f.path, title: f.title.trim(), content: f.content.trim() }));
}
