import { convertToModelMessages, createIdGenerator, createUIMessageStream, createUIMessageStreamResponse, toUIMessageStream, type UIMessageStreamWriter } from "ai";
import { z } from "zod";
import { friendlyError, hasApiKey } from "@/lib/ai";
import { appendMessage, ensureChat, loadMessages } from "@/lib/chats";
import { createCoach, prepare, withPast, type CoachMessage } from "@/lib/coach";
import { dreamLater } from "@/lib/dream";
import { indexMessages } from "@/lib/episodes";
import { renderIndex } from "@/lib/files";
import { saveMissedNotes } from "@/lib/missed-notes";
import { loadPicture } from "@/lib/picture";
import { buildGoalList, buildJournal, sharesTrainingWithAi } from "@/lib/progress";
import { createClient } from "@/lib/supabase";
import { todayIn } from "@/lib/today";

const HISTORY_LIMIT = 40;

const bodySchema = z.object({
  id: z.uuid(),
  messageId: z.string().min(1).max(100),
  text: z.string().trim().min(1).max(4000),
  timeZone: z.string().max(60),
});

const textOf = (m: CoachMessage) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
/** The exchange before the newest message. "Yes, do that" can only be searched for together with it. */
function turnBefore(messages: CoachMessage[]) {
  const coach = messages.findLastIndex((m) => m.role === "assistant");
  const person = messages.slice(0, Math.max(coach, 0)).findLast((m) => m.role === "user");
  return person ? [{ person: textOf(person), coach: textOf(messages[coach]) }] : [];
}

// Error bodies are plain text because the chat UI shows them as they are.
const fail = (status: number, message: string) => new Response(message, { status });

export async function POST(request: Request) {
  if (!hasApiKey()) {
    return fail(503, "Add your Gemini key to GOOGLE_GENERATIVE_AI_API_KEY in .env.local, then try again.");
  }

  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return fail(400, "That message can't be sent. Keep it under 4,000 characters.");
  const { id: chatId, messageId, text, timeZone } = body.data;

  try {
    const db = await createClient();
    await ensureChat(db, chatId, text);
    await appendMessage(db, chatId, { id: messageId, role: "user", parts: [{ type: "text", text }] });
    const today = todayIn(timeZone);
    const history = await loadMessages(db, chatId, HISTORY_LIMIT);
    // The cut-off can land mid-exchange; a conversation has to open with the user.
    const messages = history.slice(history.findIndex((m) => m.role === "user"));
    // The plan, training, workouts and related past conversations come first, so most answers need no lookup.
    const [found, picture, goals, journal] = await Promise.all([
      prepare(db, today, text, chatId, turnBefore(messages)),
      loadPicture(db, today),
      buildGoalList(db, today),
      buildJournal(db),
    ]);
    let screen: UIMessageStreamWriter<CoachMessage> | undefined;
    const coach = createCoach(db, chatId, {
      ...found,
      today,
      goals,
      journal,
      memoryIndex: renderIndex(picture.memories, picture.files),
      // The opening and signals come from Garmin, so the sharing switch covers them too.
      opening: sharesTrainingWithAi() ? picture.opening : "(not shared)",
      signals: sharesTrainingWithAi() ? picture.signals : "(not shared, so don't highlight anything)",
      watts: sharesTrainingWithAi() ? picture.watts : "(not shared)",
    }, (seconds) => screen?.write({ type: "data-wait", data: { seconds }, transient: true }));
    const modelMessages = withPast(await convertToModelMessages(messages, { tools: coach.tools, ignoreIncompleteToolCalls: true }), found.recalled);

    let failed = false;
    const onError = (error: unknown) => {
      failed = true;
      return friendlyError(error);
    };
    const stream = createUIMessageStream<CoachMessage>({
      onError,
      execute: async ({ writer }) => {
        screen = writer;
        const result = await coach.stream({ messages: modelMessages });
        // Finish and save the reply even if the browser disconnects.
        void result.consumeStream();
        writer.merge(toUIMessageStream<typeof coach.tools, CoachMessage>({
          stream: result.stream,
          tools: coach.tools,
          originalMessages: messages,
          generateMessageId: createIdGenerator({ prefix: "msg", size: 16 }),
          onError,
          onEnd: async ({ responseMessage }) => {
            // A cut-off reply isn't kept, so "Try again" answers the question afresh.
            if (failed) return;
            const hasContent = responseMessage.parts.some((p) => p.type === "text" || p.type.startsWith("tool-"));
            if (!hasContent) return;
            await appendMessage(db, chatId, responseMessage).catch((error) => console.error(error));
            // Not waited for, so the reply is finished straight away.
            void indexMessages(db).catch((error) => console.error("Could not index the conversation", error));
            dreamLater(db, today);
            void saveMissedNotes(db, chatId, text, messages.findLast((m) => m.role === "assistant"), responseMessage);
          },
        }));
      },
    });
    return createUIMessageStreamResponse({ stream });
  } catch (error) {
    return fail(500, friendlyError(error));
  }
}
