import "server-only";
import type { CoachMessage } from "./coach";
import type { Db } from "./supabase";

/** The most recent messages, oldest first. */
export async function loadMessages(db: Db, chatId: string, limit: number): Promise<CoachMessage[]> {
  const { data, error } = await db
    .from("messages")
    .select("id, role, parts")
    .eq("chat_id", chatId)
    .order("seq", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Could not load messages: ${error.message}`);
  return (data as CoachMessage[]).reverse();
}

/** Adds a message to the permanent record. Saving the same id twice (a retry) is a no-op. */
export async function appendMessage(db: Db, chatId: string, message: Pick<CoachMessage, "id" | "role" | "parts">) {
  const { error } = await db
    .from("messages")
    .upsert(
      { chat_id: chatId, id: message.id, role: message.role, parts: message.parts },
      { onConflict: "chat_id,id", ignoreDuplicates: true },
    );
  if (error) throw new Error(`Could not save the message: ${error.message}`);
}

export async function ensureChat(db: Db, id: string, firstMessage: string) {
  const title = firstMessage.replace(/\s+/g, " ").trim().slice(0, 60);
  const { error } = await db.from("chats").upsert({ id, title }, { onConflict: "id", ignoreDuplicates: true });
  if (error) throw new Error(`Could not create the chat: ${error.message}`);
}
