"use client";

import { Chat as Conversation, useChat } from "@ai-sdk/react";
import { DefaultChatTransport, isStaticToolUIPart } from "ai";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { CoachMessage } from "@/lib/coach";
import type { Evidence, EvidenceKey } from "@/lib/picture";
import { EvidencePanel } from "./evidence-panel";
import { ToolNote } from "./tool-note";

type AllEvidence = Partial<Record<EvidenceKey, Evidence>>;

// The server keeps the record, so only the newest user message is sent.
const transport = new DefaultChatTransport<CoachMessage>({
  api: "/api/chat",
  prepareSendMessagesRequest({ id, messages }) {
    const last = messages.findLast((m) => m.role === "user")!;
    const text = last.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return { body: { id, messageId: last.id, text, timeZone } };
  },
});

// Lives as long as the app is open: it survives a visit to the calendar, and a reload starts afresh.
let talk: { conversation: Conversation<CoachMessage>; opening?: string } | null = null;
let onReply = () => {};
/** Until when the coach is waiting for Gemini's free limit. Kept here so it survives a visit to the calendar. */
let waitingUntil = 0;
let onWait = () => {};
const current = () => (talk ??= { conversation: new Conversation<CoachMessage>({
    id: crypto.randomUUID(),
    transport,
    onFinish: () => onReply(),
    onData: (part) => {
      if (part.type !== "data-wait") return;
      waitingUntil = Date.now() + part.data.seconds * 1000;
      onWait();
    },
  }),
});

const firstLink = (text: string) => text.match(/\]\(#([a-z-]+)\)/)?.[1] as EvidenceKey | undefined;

/** The coach's words. Links like #hrv become buttons that show the numbers; any other link is only text. */
function Words({ text, evidence, open, onOpen }: { text: string; evidence: AllEvidence; open?: EvidenceKey; onOpen: (key: EvidenceKey, pressed: boolean) => void }) {
  return (
    <div className="reply">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a({ href, children }) {
            const key = href?.slice(1) as EvidenceKey;
            if (!href?.startsWith("#") || !evidence[key]) return <>{children}</>;
            return (
              <button
                type="button"
                aria-pressed={open === key}
                onClick={() => onOpen(key, true)}
                onPointerEnter={(e) => e.pointerType === "mouse" && onOpen(key, false)}
                className="rounded-block bg-card px-2 py-0.5 text-left font-bold hover:bg-accent hover:text-white aria-pressed:bg-accent aria-pressed:text-white"
              >
                {children}
              </button>
            );
          },
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

/** Counts down while the server waits, then goes back to "Thinking…". */
function Waiting() {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const tick = () => setLeft(Math.max(0, Math.ceil((waitingUntil - Date.now()) / 1000)));
    tick();
    onWait = tick;
    const timer = setInterval(tick, 500);
    return () => { clearInterval(timer); onWait = () => {}; };
  }, []);
  if (!left) return null;
  return (
    <div className="rounded-block bg-card p-4 text-base">
      <p>You’ve reached Gemini’s free limit for this minute. Your message is safe, and the coach will continue by itself.</p>
      <p aria-live="off" className="mt-1 font-bold tabular-nums">Continuing in {left} s</p>
    </div>
  );
}

export function Chat({ opening, evidence }: { opening: string; evidence: AllEvidence }) {
  const router = useRouter();
  const [input, setInput] = useState("");
  const [first, setFirst] = useState(() => current().opening);
  const [chosen, setChosen] = useState<EvidenceKey>();
  const [sheet, setSheet] = useState(false);
  const { messages, sendMessage, regenerate, status, error } = useChat<CoachMessage>({ chat: current().conversation });
  const busy = status === "submitted" || status === "streaming";

  // The opening follows the latest sync until the person answers it, then stays as it was.
  const said = first ?? opening;
  const open = chosen && evidence[chosen] ? chosen : (firstLink(said) ?? (Object.keys(evidence)[0] as EvidenceKey | undefined));
  const shown = open && evidence[open];

  useEffect(() => {
    onReply = () => router.refresh(); // The plan, goals or notes behind the highlighted words may have changed.
    return () => { onReply = () => {}; };
  }, [router]);

  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would treat as a cleanup function.
    if (messages.length) { end.current?.scrollIntoView({ block: "end" }); }
  }, [messages, status]);

  function send(text: string) {
    if (!text.trim() || busy) return;
    if (!first) {
      current().opening = opening;
      setFirst(opening);
    }
    void sendMessage({ text: text.trim() });
    setInput("");
  }
  function show(key: EvidenceKey, pressed: boolean) {
    setChosen(key);
    if (pressed) setSheet(true);
  }
  const words = { evidence, open, onOpen: show };

  return (
    <main className="flex flex-1 lg:grid lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <h1 className="sr-only">Chat with your coach</h1>
      <div className="gutter flex min-w-0 flex-1 flex-col">
        <div className="flex max-w-[34em] flex-1 flex-col justify-center gap-6 py-8 text-[clamp(19px,1.7vw,23px)] leading-relaxed" aria-live="polite">
          <Words text={said} {...words} />

          {messages.map((message) =>
            message.role === "user" ? (
              <p key={message.id} className="ml-auto w-fit max-w-[85%] rounded-block bg-ink px-5 py-3 font-semibold wrap-anywhere whitespace-pre-wrap text-white">
                {message.parts.map((part) => (part.type === "text" ? part.text : ""))}
              </p>
            ) : (
              <div key={message.id} className="space-y-3 wrap-anywhere">
                {message.parts.map((part, i) => {
                  if (part.type === "text") return <Words key={i} text={part.text} {...words} />;
                  return isStaticToolUIPart(part) ? <ToolNote key={i} part={part} /> : null;
                })}
              </div>
            ),
          )}

          {status === "submitted" && <p className="text-base text-muted">Thinking…</p>}
          {busy && <Waiting />}
          {error && (
            <div role="alert" className="rounded-block bg-card p-4 text-base">
              <p>{error.message}</p>
              <button onClick={() => void regenerate()} className="mt-1 min-h-11 font-bold underline underline-offset-4 hover:text-accent">Try again</button>
            </div>
          )}
          <div ref={end} className="scroll-mb-32" />
        </div>

        <form onSubmit={(e) => { e.preventDefault(); send(input); }} className="sticky bottom-0 flex items-end gap-[3px] bg-paper pt-2 pb-5">
          <textarea
            aria-label="Message your coach"
            name="message"
            placeholder="Talk to your coach"
            rows={1}
            maxLength={4000}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send(input);
              }
            }}
            className="field field-sizing-content max-h-44 min-h-15 min-w-0 flex-1 resize-none px-5 py-4 text-lg"
          />
          <button disabled={busy || !input.trim()} className="btn min-h-15 px-7">Send</button>
        </form>
      </div>

      {shown && <EvidencePanel key={open} evidence={shown} sheet={sheet} onClose={() => setSheet(false)} />}
    </main>
  );
}
