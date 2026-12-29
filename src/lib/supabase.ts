import "server-only";
import { createClient as connect, type SupabaseClient } from "@supabase/supabase-js";

export type Db = SupabaseClient;

// Kept in memory on the server only. Nothing about the session reaches the browser.
const auth = { persistSession: false, autoRefreshToken: false };
// On globalThis because Next can load this file more than once, and two sign-ins at the same time cancel each other's link.
const shared = globalThis as { coachSession?: Promise<Db> | null };

/** Signs in as the app's one account. The secret key is used for this and nothing else. */
async function signIn(): Promise<Db> {
  const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, GARMIN_USER_EMAIL } = process.env;
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !SUPABASE_SECRET_KEY || !GARMIN_USER_EMAIL) {
    throw new Error("Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY and GARMIN_USER_EMAIL in .env.local.");
  }
  // A one-time link that is used here straight away and never emailed. It also creates the account on a fresh database.
  const admin = connect(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth });
  const link = await admin.auth.admin.generateLink({ type: "magiclink", email: GARMIN_USER_EMAIL.trim() });
  if (link.error) throw new Error(`Could not open your account: ${link.error.message}`);

  const db = connect(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, { auth });
  const { error } = await db.auth.verifyOtp({ token_hash: link.data.properties.hashed_token, type: "magiclink" });
  if (error) throw new Error(`Could not open your account: ${error.message}`);
  return db;
}

/** Another copy of the app may have replaced the link in between, so one failure isn't final. */
async function signInPatiently(tries = 3): Promise<Db> {
  try {
    return await signIn();
  } catch (error) {
    if (tries <= 1) throw error;
    await new Promise((resolve) => setTimeout(resolve, 200 + Math.random() * 400));
    return signInPatiently(tries - 1);
  }
}

/** A client acting as the one account, so row level security still applies to every query. */
export async function createClient(): Promise<Db> {
  const current = (shared.coachSession ??= signInPatiently());
  try {
    const db = await current;
    // Also renews the session when it is about to run out.
    if ((await db.auth.getSession()).data.session) return db;
  } catch (error) {
    if (shared.coachSession === current) shared.coachSession = null;
    throw error;
  }
  if (shared.coachSession === current) shared.coachSession = signInPatiently();
  return shared.coachSession!;
}
