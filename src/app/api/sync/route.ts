import { after } from "next/server";
import { dreamIfDue } from "@/lib/dream";
import { indexMessages } from "@/lib/episodes";
import { GarminError, hasGarmin, syncGarmin } from "@/lib/garmin";
import { createClient } from "@/lib/supabase";
import { getToday } from "@/lib/today";

/** Called when the app opens: fetches anything new from Garmin, then tidies the notes in the background. */
export async function POST(request: Request) {
  try {
    const db = await createClient();
    const today = await getToday();
    after(async () => {
      await indexMessages(db).catch((error) => console.error("Could not index past conversations", error));
      await dreamIfDue(db, today);
    });
    if (!hasGarmin()) return Response.json({ connected: false });
    const force = new URL(request.url).searchParams.has("force");
    return Response.json({ connected: true, ...(await syncGarmin(db, { today, force })) });
  } catch (error) {
    console.error("Garmin sync failed", error);
    const message = error instanceof GarminError ? error.message : "Garmin sync failed. Try again.";
    return Response.json({ connected: true, error: message }, { status: 502 });
  }
}
