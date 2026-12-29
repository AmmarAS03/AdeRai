import { getToolName, type ToolUIPart } from "ai";
import type { CoachMessage } from "@/lib/coach";

type CoachToolPart = Extract<CoachMessage["parts"][number], ToolUIPart>;

/** One line per tool call, so it's always visible what the coach read, saved or changed. */
export function ToolNote({ part }: { part: CoachToolPart }) {
  if (part.state === "output-error") {
    return <p className="text-base font-bold text-danger">{FAILED[getToolName(part) as keyof typeof FAILED]}</p>;
  }
  const done = part.state === "output-available";
  return (
    <p className={`text-base text-muted ${done ? "" : "motion-safe:animate-pulse"}`}>{describe(part)}</p>
  );
}

const FAILED = {
  recall: "Couldn't read its notes",
  remember: "Couldn't save that note",
  correct_memory: "Couldn't update that note",
  mark_healed: "Couldn't update that note",
  delete_memory: "Couldn't forget that",
  save_goal: "Couldn't save the goal",
  log_workout: "Couldn't log the workout",
  change_plan: "Couldn't change your calendar",
  write_journal: "Couldn't write to the coaching journal",
};

function describe(part: CoachToolPart) {
  const done = part.state === "output-available";
  switch (part.type) {
    case "tool-recall":
      if (!done) return "Searching its memory…";
      return "notes" in part.output ? `Searched its memory (${part.output.notes.length + part.output.conversations.length} found)` : part.output.id.endsWith(".md") ? `Opened ${part.output.id}` : "Looked back at a past conversation";
    case "tool-remember":
      return done ? `Remembered in ${part.output.path}: ${part.output.title}` : "Saving a note…";
    case "tool-correct_memory":
      return done ? `Updated in ${part.output.path}: ${part.output.title}` : "Updating a note…";
    case "tool-mark_healed":
      return done ? `Kept as history: ${part.output.title}` : "Updating a note…";
    case "tool-delete_memory":
      return done ? `Forgot ${part.output.deleted}` : "Forgetting…";
    case "tool-save_goal":
      return done ? `Goal ${part.input.id ? "updated" : "saved"}: ${part.output.title}${part.output.target_date ? `, ${part.output.target_date}` : ""}` : "Saving a goal…";
    case "tool-log_workout":
      return done ? `Logged: ${part.output.title}, ${part.output.sets} sets on ${part.output.performed_on}` : "Logging your workout…";
    case "tool-change_plan":
      if (!done) return "Changing your calendar…";
      return [
        part.output.changed.length && `Plan changed: ${part.output.changed.map((s) => `${s.weekday} ${s.date} is now ${s.title}`).join(", ")}`,
        part.output.added.length && `Added to your calendar: ${part.output.added.map((d) => `${d.title}, ${d.date}`).join("; ")}`,
      ].filter(Boolean).join(". ");
    case "tool-write_journal":
      return done ? "Added to the coaching journal" : "Writing in the coaching journal…";
  }
}
