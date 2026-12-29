import "server-only";
import { embedText } from "./ai";
import type { Db } from "./supabase";

// Only what is needed here. The coach's own message type depends on this file.
type Part = { type: string; text?: string; state?: string; input?: unknown };
type Raw = { seq: number; chat_id: string; role: "user" | "assistant"; parts: Part[]; created_at: string };
export type Episode = { session_id: string; said_at: string; role: "user" | "assistant"; text: string };

const SESSION_CHARS = 8000;
const MAX_TEXT = 4000;

const textOf = (parts: Part[]) => parts.flatMap((p) => (p.type === "text" && p.text ? [p.text] : [])).join("\n").trim();
/** Whether the coach forgot something in this message because it was asked to. */
export const forgets = (m: { parts: Part[] }) => m.parts.some((p) => p.type === "tool-delete_memory" && p.state === "output-available" && (p.input as { reason?: string } | undefined)?.reason !== "note_was_wrong");

// On globalThis because Next can load this file more than once.
const shared = globalThis as { coachIndexing?: Promise<void> | null };

/** Makes new messages searchable. The record itself is only read. */
export function indexMessages(db: Db): Promise<void> {
  // Queued rather than shared, so a caller always gets everything said before it asked.
  const run = (shared.coachIndexing ?? Promise.resolve()).catch(() => {}).then(() => index(db));
  shared.coachIndexing = run;
  return run;
}

async function index(db: Db) {
  const { data, error } = await db.rpc("unindexed_messages");
  if (error) throw new Error(`Could not read new messages: ${error.message}`);
  const messages = data as Raw[];
  for (let i = 0; i < messages.length; i += 5) {
    const rows = await Promise.all(
      messages.slice(i, i + 5).map(async (m) => {
        // Asking to forget something says it once more. That exchange is hidden until forget.ts has cleaned it.
        const hidden = forgets(m);
        const text = hidden ? "" : textOf(m.parts).slice(0, MAX_TEXT);
        return { seq: m.seq, chat_id: m.chat_id, role: m.role, said_at: m.created_at, text, hidden, embedding: text ? await embedText(text) : null };
      }),
    );
    const saved = await db.from("episodes").upsert(rows, { onConflict: "seq", ignoreDuplicates: true });
    if (saved.error) throw new Error(`Could not index messages: ${saved.error.message}`);
  }
  for (const m of messages.filter(forgets)) {
    const { data: asked } = await db.from("episodes").select("seq").eq("chat_id", m.chat_id).eq("role", "user").lt("seq", m.seq).order("seq", { ascending: false }).limit(1).maybeSingle();
    if (!asked) continue;
    const { error: failed } = await db.from("episodes").update({ hidden: true, text: "", embedding: null }).eq("seq", asked.seq);
    if (failed) throw new Error(`Could not hide a forgotten message: ${failed.message}`);
  }
}

/** Past conversations that match. Without sharing, only the person's own words, because replies can quote training numbers. */
export async function searchEpisodes(db: Db, query: string, embedding: string | null, skipChat: string, share: boolean): Promise<Episode[]> {
  const { data, error } = await db.rpc("search_episodes", { p_query: query, p_embedding: embedding, p_skip_chat: skipChat, p_person_only: !share });
  if (error) throw new Error(`Could not search past conversations: ${error.message}`);
  return data as Episode[];
}

/** One past conversation, without anything the person asked to forget. */
export async function readSession(db: Db, id: string, share: boolean) {
  await indexMessages(db);
  const [messages, texts] = await Promise.all([db.from("messages").select("seq, role, parts, created_at").eq("chat_id", id).order("seq").limit(100), keptTexts(db, { chatId: id })]);
  if (messages.error) throw new Error(`Could not open the conversation: ${messages.error.message}`);
  const lines = (messages.data as Raw[])
    .filter((m) => texts.get(m.seq) && (share || m.role === "user"))
    .flatMap((m) => {
      const tools = m.parts.flatMap((p) => (p.type.startsWith("tool-") ? [p.type.slice(5)] : []));
      const text = texts.get(m.seq);
      return [`${m.created_at.slice(0, 10)} ${m.role === "user" ? "person" : "coach"}${tools.length ? ` (used ${tools.join(", ")})` : ""}: ${text}`];
    });
  if (lines.length === 0) throw new Error("There is no conversation with that id.");
  const whole = lines.join("\n");
  return whole.length > SESSION_CHARS ? `${whole.slice(0, SESSION_CHARS)}\n(cut off here)` : whole;
}

/** What may still be read of each message, by its number. Anything forgotten has been taken out, so never read the raw record instead. */
export async function keptTexts(db: Db, { chatId, after = 0 }: { chatId?: string; after?: number }): Promise<Map<number, string>> {
  let query = db.from("episodes").select("seq, text").eq("hidden", false).gt("seq", after).order("seq").limit(1000);
  if (chatId) query = query.eq("chat_id", chatId);
  const { data, error } = await query;
  if (error) throw new Error(`Could not check what was forgotten: ${error.message}`);
  return new Map(data.map((e) => [e.seq as number, e.text as string]));
}

/** What the person wrote last, in their own words. */
export async function lastWords(db: Db, chatId: string): Promise<string> {
  const { data, error } = await db.from("messages").select("parts").eq("chat_id", chatId).eq("role", "user").order("seq", { ascending: false }).limit(1).maybeSingle<Pick<Raw, "parts">>();
  if (error) throw new Error(`Could not read the conversation: ${error.message}`);
  return data ? textOf(data.parts) : "";
}

/** The newest message by the person and the reply to it, as they were written. */
export async function lastExchange(db: Db, chatId: string) {
  const { data, error } = await db.from("messages").select("seq, chat_id, role, parts, created_at").eq("chat_id", chatId).order("seq", { ascending: false }).limit(2);
  if (error) throw new Error(`Could not read the conversation: ${error.message}`);
  return (data as Raw[]).reverse().map((m) => ({ seq: m.seq, chat_id: m.chat_id, role: m.role, said_at: m.created_at, text: textOf(m.parts).slice(0, MAX_TEXT) }));
}
