import "server-only";
import { createGoogle } from "@ai-sdk/google";
import { embed, RetryError } from "ai";
import { dailyResetText, pause, readLimit } from "./gemini-limits";

// The only file that knows which AI provider is in use.
const connect = (onWait?: (seconds: number) => void) => createGoogle({
  /**
   * When the limit per minute is reached, waits here and sends the same request again.
   * Starting the whole reply over instead could save a note or workout twice.
   */
  fetch: async (url, init) => {
    const response = await fetch(url, init);
    if (response.status !== 429) return response;
    const limit = readLimit(await response.clone().text());
    if (limit.per === "day") return response;
    onWait?.(limit.seconds);
    await pause(limit.seconds, init?.signal);
    return fetch(url, init);
  },
  // Only set by the end-to-end test, which runs against a fake Gemini server.
  baseURL: process.env.GEMINI_BASE_URL || undefined,
});

const google = connect();
const CHAT_MODEL = process.env.CHAT_MODEL || "gemini-3.5-flash-lite";
export const chatModel = google(CHAT_MODEL);
/** The same model, but it says when it has to wait for Gemini's free limit. */
export const chatModelThatTells = (onWait: (seconds: number) => void) => connect(onWait)(CHAT_MODEL);

/** Must match the vector(768) column. Changing the model means re-embedding every memory. */
const EMBEDDING_SIZE = 768;

/** Returns null on failure: keyword search still works, so a failed embedding shouldn't lose a memory. */
export async function embedText(value: string): Promise<string | null> {
  try {
    const { embedding } = await embed({
      model: google.embedding("gemini-embedding-2"),
      value,
      providerOptions: { google: { outputDimensionality: EMBEDDING_SIZE } },
    });
    return JSON.stringify(embedding);
  } catch (error) {
    console.error("Embedding failed; falling back to keyword search", error);
    return null;
  }
}

export function hasApiKey() {
  return Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY);
}

export function friendlyError(error: unknown): string {
  console.error("Chat failed", error);
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  // Failures before and during a reply are different error classes, but both carry a status code.
  const { statusCode: status, responseBody } = (cause ?? {}) as { statusCode?: number; responseBody?: string };
  if (status) {
    if (status >= 500) return "Gemini is overloaded right now. Wait a moment, then try again.";
    if (status === 429 && readLimit(responseBody ?? "").per === "day") return `You've used all of Gemini's free requests for the day. They start again ${dailyResetText(new Date())}. Nothing is charged.`;
    if (status === 429) return "Gemini's free limit was reached. Wait a minute, then try again.";
    if (status === 404) return "Gemini doesn't recognise this model. Set CHAT_MODEL in .env.local to a current one.";
    if ([400, 401, 403].includes(status)) {
      return "Gemini rejected the request. Check the API key in .env.local; the terminal has the details.";
    }
  }
  return "Something went wrong while replying. Try again.";
}
