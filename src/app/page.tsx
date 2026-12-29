import { Chat } from "@/components/chat";
import { loadPicture } from "@/lib/picture";
import { createClient } from "@/lib/supabase";
import { getToday } from "@/lib/today";

/** Always opens clean. What was said before is in the coach's notes, not on the screen. */
export default async function ChatPage() {
  const { opening, evidence } = await loadPicture(await createClient(), await getToday());
  return <Chat opening={opening} evidence={evidence} />;
}
