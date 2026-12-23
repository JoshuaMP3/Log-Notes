// lookup: finds one title's details for the "Look up" button on the website, or matches a batch of titles for an import.
//   {query, media}  -> {found, existingId}
//   {items, media}  -> {results}, one for each item: see batch.ts. Not for guests, who can't add titles to the catalog.
// Movies come from TMDB, games from IGDB, anime and manga from AniList, books from Open Library.
// Signed-in users only (the function checks the Supabase sign-in token).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { matchBatch } from "./batch.ts";
import { anilist, book, Busy, game, movie } from "./sources.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
function secretKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys.default) return keys.default;
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}
const db = createClient(SUPABASE_URL, secretKey(), { auth: { persistSession: false } });

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

/* Supabase has already checked the token's signature by the time this runs. */
function isMember(req: Request): boolean {
  try {
    const part = (req.headers.get("Authorization") ?? "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const who = JSON.parse(atob(part));
    return who.role === "authenticated" && !who.is_anonymous;
  } catch { return false; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  let body: any = {};
  try { body = await req.json(); } catch { /* empty */ }
  if (Array.isArray(body.items)) {
    if (!isMember(req)) return json({ error: "Importing needs an account." }, 403);
    try {
      return json({ results: await matchBatch(db, String(body.media ?? ""), body.items) });
    } catch (e) {
      if (e instanceof Busy) return json({ wait: e.seconds });   // the website pauses, then sends the same batch again
      return json({ error: String((e as Error).message || e) }, 502);
    }
  }
  const q = String(body.query ?? "").trim().slice(0, 200), media = String(body.media ?? "");
  if (!q) return json({ error: "Type a title first." }, 400);
  try {
    const found = media === "Movie" ? await movie(q)
      : media === "Video Game" ? await game(q)
      : media === "Anime" ? await anilist(q, "ANIME")
      : media === "Manga" ? await anilist(q, "MANGA")
      : media === "Book" ? await book(q)
      : null;
    if (!found) return json({ found: null });
    // Already in the shared catalog? Then the website links to it instead of adding a copy.
    const { data } = await db.from("titles").select("id").eq("media_type", media)
      .eq("source", found.source).eq("source_id", found.sourceId).limit(1);
    return json({ found, existingId: data?.[0]?.id ?? null });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 502);
  }
});
