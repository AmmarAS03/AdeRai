import { z } from "zod";
import { GarminError } from "@/lib/garmin";
import { loadProfile } from "@/lib/progress";
import { createClient } from "@/lib/supabase";

/** The outline of one activity, for the 3D view. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = z.coerce.number().int().positive().safe().safeParse((await params).id);
  if (!id.success) return Response.json({ error: "No such activity." }, { status: 404 });
  try {
    const profile = await loadProfile(await createClient(), id.data);
    if (profile === undefined) return Response.json({ error: "No such activity." }, { status: 404 });
    return Response.json({ profile });
  } catch (error) {
    console.error("Could not load the activity's shape", error);
    return Response.json({ error: error instanceof GarminError ? error.message : "Couldn’t load the shape of this activity." }, { status: 502 });
  }
}
