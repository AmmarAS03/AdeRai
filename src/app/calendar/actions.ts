"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { friendlyError, hasApiKey } from "@/lib/ai";
import { addEvent } from "@/lib/plan";
import { FEELS } from "@/lib/plan-rules";
import { createPlan, PlanError } from "@/lib/planner";
import { createClient } from "@/lib/supabase";
import { getToday } from "@/lib/today";

export type ActionState = { error?: string };

export async function makePlan(): Promise<ActionState> {
  const db = await createClient();
  if (!hasApiKey()) return { error: "Add your Gemini key to GOOGLE_GENERATIVE_AI_API_KEY in .env.local, then try again." };
  try {
    await createPlan(db, await getToday());
  } catch (error) {
    return { error: error instanceof PlanError ? error.message : friendlyError(error) };
  }
  refresh();
  return {};
}

const checkIn = z.object({
  // An empty box means "use Garmin's number".
  sleep: z.string().transform((v) => (v.trim() ? Number(v) : null)).pipe(z.number().min(0).max(24).nullable()),
  feel: z.enum(FEELS).nullable(),
});

export async function saveCheckIn(_previous: ActionState, form: FormData): Promise<ActionState> {
  const db = await createClient();
  const parsed = checkIn.safeParse({ sleep: String(form.get("sleep") ?? ""), feel: form.get("feel") || null });
  if (!parsed.success) return { error: "Enter sleep as hours between 0 and 24." };
  const { error } = await db
    .from("recovery")
    .upsert({ date: await getToday(), reported_sleep_h: parsed.data.sleep, feel: parsed.data.feel }, { onConflict: "user_id,date" });
  if (error) return { error: "Couldn't save that. Try again." };
  refresh();
  return {};
}

export async function chooseSession(_previous: ActionState, form: FormData): Promise<ActionState> {
  const db = await createClient();
  const { error } = await db.from("plan_sessions").update({ keep_original: form.get("keep") === "yes" }).eq("date", await getToday());
  if (error) return { error: "Couldn't change the session. Try again." };
  refresh();
  return {};
}

const newDate = z.object({
  date: z.iso.date("Choose a date."),
  title: z.string().trim().min(1, "Say what the date is for.").max(120),
  kind: z.enum(["race", "travel", "other"]),
});

export async function addDate(_previous: ActionState, form: FormData): Promise<ActionState> {
  const db = await createClient();
  const parsed = newDate.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    await addEvent(db, parsed.data);
  } catch (error) {
    console.error(error);
    return { error: "Couldn't add the date. Try again." };
  }
  refresh();
  return {};
}

export async function removeDate(_previous: ActionState, form: FormData): Promise<ActionState> {
  const db = await createClient();
  const { error } = await db.from("calendar_events").delete().eq("id", String(form.get("id")));
  if (error) return { error: "Couldn't remove the date. Try again." };
  refresh();
  return {};
}
