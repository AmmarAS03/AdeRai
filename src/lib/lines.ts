// What the coach reads from its tools, as short lines. Empty values are left out, so nothing is spent on them.
import { isAlwaysOpen } from "./files";
import { shortId } from "./ids";
import type { searchMemory } from "./memory";
import { addDays, weekdayOf } from "./training";

const day = (date: string) => `${weekdayOf(date).slice(0, 3)} ${date}`;

export function noteLine(m: { id: string; title: string; content: string; past_since: string | null }) {
  // Many notes repeat their title as the first words.
  const text = m.content.toLowerCase().startsWith(m.title.toLowerCase()) ? m.content : `${m.title}: ${m.content}`;
  return `- [${shortId(m.id)}] ${m.past_since ? `HEALED ${m.past_since}. ` : ""}${text}`;
}

export function searchLines({ notes, conversations }: Awaited<ReturnType<typeof searchMemory>>) {
  const known = notes.filter((n) => isAlwaysOpen(n.path)), fresh = notes.filter((n) => !isAlwaysOpen(n.path));
  return [
    fresh.length ? `Notes:\n${fresh.map((n) => `${noteLine(n)} (${n.path})`).join("\n")}` : "",
    known.length ? `Also relevant, already in your index: ${known.map((n) => n.title).join("; ")}` : "",
    conversations.length ? `Past conversations:\n${conversations.map((c) => `- ${c.date} [${shortId(c.session_id)}] ${c.said_by}: ${c.text}`).join("\n")}` : "",
  ].filter(Boolean).join("\n") || "Nothing found, in the notes or in past conversations.";
}

/** Every date the coach may need, by week, so it never works out a weekday itself. */
export function dateTable(today: string) {
  const monday = addDays(today, -((new Date(today).getUTCDay() + 6) % 7));
  return ["This week", "Next week", "The week after"].map((name, w) => `${name}: ${Array.from({ length: 7 }, (_, i) => addDays(monday, w * 7 + i)).filter((d) => d >= today).map(day).join(", ")}`).join("\n");
}
