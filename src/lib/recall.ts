import "server-only";
import { embedText } from "./ai";
import type { Db } from "./supabase";
import { weekdayOf } from "./training";

// Finds past exchanges: what the person said together with what the coach replied. Ranked here, not in the database.
type Row = { seq: number; chat_id: string; role: "user" | "assistant"; said_at: string; text: string; hidden: boolean; embedding: string | number[] | null };
export type Exchange = { session_id: string; date: string; person: string; coach: string; vectors: number[][] };

const PAGE = 1000;
const SHOWN = 5;
/** Of those, the most that can come from a month the message names. */
const FROM_MONTH = 4;
const PERSON_CHARS = 500;
const COACH_CHARS = 400;
const STOP = new Set("a an and any are as at be been but by can could did do does for from get give go had has have how i if in is it its just me my of off on or our out should so some that the their them then there they this to up was we were what when where which who why will with would you your coach tell told said say remember remind".split(" "));

export async function loadExchanges(db: Db, skipChat: string, share: boolean): Promise<Exchange[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from("episodes").select("seq, chat_id, role, said_at, text, hidden, embedding").neq("chat_id", skipChat).eq("hidden", false).order("seq").range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read past conversations: ${error.message}`);
    rows.push(...(data as Row[]));
    if (data.length < PAGE) break;
  }
  const groups: Row[][] = [];
  for (const chat of Map.groupBy(rows, (r) => r.chat_id).values()) {
    for (const r of chat) {
      if (r.role === "user" || !groups.length || groups.at(-1)![0].chat_id !== r.chat_id) groups.push([r]);
      else groups.at(-1)!.push(r);
    }
  }
  return groups.flatMap((g) => {
    const textOf = (role: Row["role"]) => g.filter((r) => r.role === role && r.text).map((r) => r.text).join("\n");
    const seen = g.filter((r) => share || r.role === "user");
    const person = textOf("user"), coach = share ? textOf("assistant") : "";
    if (!person && !coach) return [];
    const vectors = seen.flatMap((r) => (r.embedding ? [typeof r.embedding === "string" ? (JSON.parse(r.embedding) as number[]) : r.embedding] : []));
    return [{ session_id: g[0].chat_id, date: g[0].said_at.slice(0, 10), person, coach, vectors }];
  });
}

const words = (text: string) => (text.toLowerCase().match(/[a-z]+|\d+(?:[.:]\d+)?/g) ?? []).filter((w) => !STOP.has(w)).map((w) => (w.length > 4 ? w.replace(/(?:ing|ed|es|s)$/, "") : w.replace(/s$/, "")));
const cosine = (a: number[], b: number[]) => {
  let dot = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; }
  return dot / (Math.sqrt(x * y) || 1);
};

/** Best matches first: position by meaning and position by shared words count equally. */
export function rank(query: string, embedding: string | null, all: Exchange[]): Exchange[] {
  const q = embedding ? (JSON.parse(embedding) as number[]) : null;
  const bags = all.map((e) => new Set(words(`${e.person} ${e.coach}`)));
  const asked = [...new Set(words(query))];
  const rarity = new Map(asked.map((w) => [w, Math.log(1 + all.length / (1 + bags.filter((b) => b.has(w)).length))]));
  const meaning = all.map((e) => (q ? Math.max(0, ...e.vectors.map((v) => cosine(q, v))) : 0));
  const keyword = bags.map((b) => asked.reduce((sum, w) => sum + (b.has(w) ? rarity.get(w)! : 0), 0));
  const score = all.map(() => 0);
  for (const list of [meaning, keyword]) {
    [...list.keys()].filter((i) => list[i] > 0).sort((a, b) => list[b] - list[a] || (all[a].date < all[b].date ? 1 : -1)).forEach((i, place) => { score[i] += 1 / (20 + place); });
  }
  return [...all.keys()].filter((i) => score[i] > 0).sort((a, b) => score[b] - score[a]).map((i) => all[i]);
}

const short = (text: string, limit: number) => { const one = text.replace(/\s+/g, " ").trim(); return one.length > limit ? `${one.slice(0, limit)}…` : one; };
export const showExchange = (e: Exchange) => `- ${weekdayOf(e.date).slice(0, 3)} ${e.date}${e.person ? ` | person: ${short(e.person, PERSON_CHARS)}` : ""}${e.coach ? ` | coach (you) replied: ${short(e.coach, COACH_CHARS)}` : ""}`;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** The month a message asks about, as YYYY-MM: "back in April", "last month". The latest one that isn't in the future. */
export function monthIn(message: string, today: string): string | null {
  const [year, month] = today.split("-").map(Number);
  const asDate = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;
  if (/\blast month\b/i.test(message)) return month === 1 ? asDate(year - 1, 12) : asDate(year, month - 1);
  const found = message.match(new RegExp(`\\b(?:in|during|since|through|of|early|late|mid|last|around|from)[ -](${MONTHS.join("|")})\\b(?: (20\\d\\d))?`, "i"));
  if (!found) return null;
  const named = MONTHS.findIndex((m) => m.toLowerCase() === found[1].toLowerCase()) + 1;
  return asDate(found[2] ? Number(found[2]) : named > month ? year - 1 : year, named);
}

/** The past exchanges closest to a message, oldest first so the newest statement comes last. */
export async function recall(db: Db, message: string, skipChat: string, share: boolean, today: string): Promise<string> {
  const [embedding, all] = await Promise.all([embedText(message), loadExchanges(db, skipChat, share)]);
  const ranked = rank(message, embedding, all);
  const month = monthIn(message, today);
  const first = month ? ranked.filter((e) => e.date.startsWith(month)).slice(0, FROM_MONTH) : [];
  const best = [...first, ...ranked.filter((e) => !first.includes(e))].slice(0, SHOWN);
  return best.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).map(showExchange).join("\n") || "(nothing related was found)";
}
