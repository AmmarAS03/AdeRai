import "server-only";
import { embedText } from "./ai";
import { lastWords, readSession } from "./episodes";
import { forgetTopic } from "./forget";
import { describePath, isAlwaysOpen, isFilePath, isHealth, isStandard, renderFile, renderIndex, type MemoryFile } from "./files";
import { fullId } from "./ids";
import { loadExchanges, rank, showExchange } from "./recall";
import type { Db } from "./supabase";

export type MemoryCategory = "health" | "goal" | "preference" | "schedule" | "equipment" | "other";

/** One note: a line in one memory file. The category follows from the file. */
export type Memory = {
  id: string;
  path: string;
  category: MemoryCategory;
  title: string;
  content: string;
  updated_at: string;
  past_since: string | null;
};

type NoteInput = { path: string; file_description?: string; title: string; content: string };
const FIELDS = "id, path, category, title, content, updated_at, past_since";
const INDEX_LIMIT = 100;

async function ensureFile(db: Db, path: string, description?: string) {
  if (!isFilePath(path)) throw new Error("Use one of the standard files, or a name one folder down such as projects/crit-race.md.");
  if (isStandard(path)) return; // The database adds these itself.
  const { error } = await db.from("memory_files").upsert({ path, description: describePath(path, description) }, { onConflict: "user_id,path", ignoreDuplicates: true });
  if (error) throw new Error(`Could not create the file: ${error.message}`);
}

export async function saveMemory(db: Db, chatId: string, { path, file_description, title, content }: NoteInput) {
  await ensureFile(db, path, file_description);
  const embedding = await embedText(`${title}\n${content}`);
  const { data, error } = await db
    .from("memories")
    .insert({ path, title, content, embedding, source_chat_id: chatId })
    .select(FIELDS)
    .single<Memory>();
  if (error) throw new Error(`Could not save the memory: ${error.message}`);
  return data;
}

export async function updateMemory(db: Db, id: string, { path, file_description, title, content }: Omit<NoteInput, "path"> & { path?: string }) {
  const { data: current } = await db.from("memories").select("path").eq("id", id).maybeSingle<{ path: string }>();
  // A health note stays in a health file, whatever file the coach names.
  const target = path && !(current && isHealth(current.path) && !isHealth(path)) ? path : undefined;
  if (target) await ensureFile(db, target, file_description);
  const embedding = await embedText(`${title}\n${content}`);
  const { data, error } = await db
    .from("memories")
    .update({ ...(target && { path: target }), title, content, embedding, past_since: null, updated_at: new Date().toISOString() })
    .eq("id", id)
    .is("retired_at", null)
    .select(FIELDS)
    .maybeSingle<Memory>();
  if (error) throw new Error(`Could not update the memory: ${error.message}`);
  if (!data) throw new Error("No memory has that id. Use an id from the memory index.");
  return data;
}

/** Forgets completely, everywhere. The answer doesn't name it, because answers are kept. */
export async function deleteMemory(db: Db, chatId: string, { reason, about, id }: { reason: "they_asked" | "note_was_wrong"; about: string; id?: string }) {
  if (reason === "they_asked") await forgetTopic(db, chatId, `${await lastWords(db, chatId)}\n(The coach understood that they ask it to forget what they told it about: ${about})`, { noteId: id });
  else {
    if (!id) throw new Error("Give the id of the note that was wrong.");
    const { error } = await db.from("memories").delete().eq("id", id);
    if (error) throw new Error(`Could not delete the memory: ${error.message}`);
  }
  return { deleted: reason === "they_asked" ? "what you asked" : "a wrong note" };
}

/** Keeps a healed injury as history, so the coach can ease the person back in and watch for it returning. */
export async function markMemoryPast(db: Db, id: string, pastSince: string, title: string, content: string) {
  const embedding = await embedText(`${title}\n${content}`);
  const { data, error } = await db
    .from("memories")
    .update({ past_since: pastSince, title, content, embedding, updated_at: new Date().toISOString() })
    .eq("id", id)
    .is("retired_at", null)
    .select(FIELDS)
    .maybeSingle<Memory>();
  if (error) throw new Error(`Could not update the memory: ${error.message}`);
  if (!data) throw new Error("No memory has that id. Use an id from the memory index.");
  return data;
}

/** Searches the notes and past conversations together. */
export async function searchMemory(db: Db, query: string, { chatId, share }: { chatId: string; share: boolean }) {
  const embedding = await embedText(query);
  const [notes, conversations] = await Promise.all([
    db.rpc("search_memories", { p_query: query, p_embedding: embedding }),
    loadExchanges(db, chatId, share),
  ]);
  if (notes.error) throw new Error(`Could not search memories: ${notes.error.message}`);
  return {
    notes: (notes.data as (Memory & { score: number })[]).map(({ id, path, title, content, past_since }) => ({ id, path, title, content, past_since })),
    // Oldest first, so the newest statement comes last.
    conversations: rank(query, embedding, conversations).slice(0, 8).sort((a, b) => (a.date < b.date ? -1 : 1)).map((e) => ({ session_id: e.session_id, date: e.date, said_by: "both", text: showExchange(e) })),
  };
}

/** Opens a whole memory file by path, or a past conversation by id. */
export async function fetchMemory(db: Db, id: string, share: boolean): Promise<{ id: string; content: string }> {
  if (/^[0-9a-f-]{4,36}$/i.test(id)) return { id, content: await readSession(db, await fullId(db, "chats", id), share) };
  const [memories, files] = await Promise.all([listMemories(db), listFiles(db)]);
  const path = id.replace(/^\/?(memories\/)?/, "");
  if (path === "memory.md") return { id: path, content: renderIndex(memories, files) };
  const notes = memories.filter((m) => m.path === path);
  if (!notes.length && !isStandard(path)) throw new Error("There is no file with that name. Use a path from the memory index.");
  return { id: path, content: renderFile(path, describePath(path, files.find((f) => f.path === path)?.description), notes) };
}

export async function listFiles(db: Db): Promise<MemoryFile[]> {
  const { data, error } = await db.from("memory_files").select("path, description").order("path");
  if (error) throw new Error(`Could not load the memory files: ${error.message}`);
  return data;
}

/** Every current note, files that are always open first, then newest first. Notes a clean-up replaced are left out. */
export async function listMemories(db: Db): Promise<Memory[]> {
  const { data, error } = await db.from("memories").select(FIELDS).is("retired_at", null).order("updated_at", { ascending: false });
  if (error) throw new Error(`Could not load memories: ${error.message}`);
  const all = data as Memory[];
  return [...all.filter((m) => isAlwaysOpen(m.path)), ...all.filter((m) => !isAlwaysOpen(m.path)).slice(0, INDEX_LIMIT)];
}
