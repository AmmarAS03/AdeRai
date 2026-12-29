// Short ids for the coach. A 36-character id costs about 25 tokens every time it is shown.
import type { Db } from "./supabase";

const LENGTH = 5;
export const shortId = (id: string) => id.slice(0, LENGTH);

/** The full id behind a short one. Refuses when it could mean two things, so nothing wrong is ever changed. */
export async function fullId(db: Db, table: "memories" | "goals" | "chats", given: string) {
  const hex = given.trim().toLowerCase().replaceAll("-", "");
  if (!/^[0-9a-f]{4,32}$/.test(hex)) throw new Error(`"${given}" is not an id. Copy one exactly as shown.`);
  const pad = (fill: string) => hex.padEnd(32, fill).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  let query = db.from(table).select("id, title").gte("id", pad("0")).lte("id", pad("f")).limit(3);
  if (table === "memories") query = query.is("retired_at", null);
  const { data, error } = await query;
  if (error) throw new Error(`Could not look up the id: ${error.message}`);
  if (!data.length) throw new Error(`Nothing has the id ${given}. Copy one exactly as shown.`);
  if (data.length > 1) throw new Error(`More than one has that id. Use one of these: ${data.map((d) => `${d.id} (${d.title})`).join(", ")}`);
  return data[0].id as string;
}
