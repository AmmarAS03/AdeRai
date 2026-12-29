import "server-only";
import type { Db } from "./supabase";

export type WorkoutSet = {
  exercise: string;
  reps: number | null;
  weight_kg: number | null;
  duration_seconds: number | null;
};
export type Workout = {
  id: string;
  performed_on: string;
  title: string;
  notes: string | null;
  workout_sets: WorkoutSet[];
};

export async function logWorkout(
  db: Db,
  input: { performed_on: string; title: string; notes?: string; sets: Partial<WorkoutSet>[] },
) {
  const { data, error } = await db.rpc("log_workout", {
    p_performed_on: input.performed_on,
    p_title: input.title,
    p_notes: input.notes ?? null,
    p_sets: input.sets,
  });
  if (error) throw new Error(`Could not log the workout: ${error.message}`);
  return { id: data as string, performed_on: input.performed_on, title: input.title, sets: input.sets.length };
}

export async function getWorkouts(db: Db, filter: { exercise?: string; since?: string; limit?: number } = {}) {
  let query = db
    .from("workouts")
    // An inner join drops workouts that have no matching set.
    .select("id, performed_on, title, notes, workout_sets!inner(exercise, reps, weight_kg, duration_seconds)")
    .order("performed_on", { ascending: false })
    .order("created_at", { ascending: false })
    .order("position", { referencedTable: "workout_sets" })
    .limit(filter.limit ?? 10);
  if (filter.exercise) {
    const literal = filter.exercise.toLowerCase().replace(/[\\%_]/g, "\\$&");
    query = query.ilike("workout_sets.exercise", `%${literal}%`);
  }
  if (filter.since) query = query.gte("performed_on", filter.since);
  const { data, error } = await query;
  if (error) throw new Error(`Could not load workouts: ${error.message}`);
  return data as Workout[];
}
