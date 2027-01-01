// lookup: finds titles for the Log It window, tells what a title is about, or matches a batch of titles for an import.
//   {search, media}    -> {titles}, up to 8 that match what's typed so far, best match first: see suggest.ts
//   {about}            -> {details}, what a catalog title is about, by its id: see about.ts
//   {watch, country}   -> {watch}, where a movie or show in the catalog can be watched in that country: see watch.ts
//   {services}         -> {countries, services}, the services a country has
//   {posters}          -> {posters}, other posters for a movie or show in the catalog, by its id: see posters.ts
//   {sourceId, media}  -> {found, existingId}, everything about the movie, show or game that was picked
//   {query, media}     -> {found, existingId} for the best match. Only for pages opened before the drop-down came in.
//   {items, media}     -> {results}, one for each item: see batch.ts. Not for guests, who can't add titles to the catalog.
// A title that's already in the shared catalog carries its id, so the website links to it instead of adding a copy.
// Movies and TV shows come from TMDB, games from IGDB, anime and manga from AniList, books from Open Library.
// Signed-in users only (the function checks the Supabase sign-in token).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { aboutTitle } from "./about.ts";
import { matchBatch } from "./batch.ts";
import { postersOf } from "./posters.ts";
import { Busy, type Found, gameById, movieById, showById } from "./sources.ts";
import { suggest } from "./suggest.ts";
import { servicesIn, watchTitle } from "./watch.ts";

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
  const media = String(body.media ?? ""), text = (v: unknown) => String(v ?? "").trim().slice(0, 200);
  try {
    if (body.about != null) return json({ details: await aboutTitle(db, text(body.about)) });
    if (body.watch != null) return json({ watch: await watchTitle(db, text(body.watch), text(body.country)) });
    if (body.services != null) return json(await servicesIn(text(body.services)));
    if (body.posters != null) return json({ posters: await postersOf(db, text(body.posters)) });
    if (body.search != null) {
      const q = text(body.search), titles = q.length < 2 ? [] : await suggest(q, media), ids = await catalogIds(media, titles);
      return json({ titles: titles.map((t) => ({ ...t, id: ids.get(t.sourceId) ?? null })) });
    }
    let found: Found | null = null, id = text(body.sourceId);
    if (!id) {
      const q = text(body.query);
      if (!q) return json({ error: "Type a title first." }, 400);
      found = (await suggest(q, media))[0] ?? null;
      id = found?.sourceId ?? "";
    }
    if (/^\d+$/.test(id) && media === "Movie") found = await movieById(Number(id));
    if (/^\d+$/.test(id) && media === "TV Series") found = await showById(Number(id));
    if (/^\d+$/.test(id) && media === "Video Game") found = await gameById(Number(id));
    if (!found) return json({ found: null });
    return json({ found, existingId: (await catalogIds(media, [found])).get(found.sourceId) ?? null });
  } catch (e) {
    if (e instanceof Busy && body.search != null) return json({ wait: e.seconds });
    return json({ error: String((e as Error).message || e) }, 502);
  }
});
async function catalogIds(media: string, titles: Found[]): Promise<Map<string, string>> {
  if (!titles.length) return new Map();
  const { data, error } = await db.from("titles").select("id,source_id").eq("media_type", media)
    .eq("source", titles[0].source).in("source_id", titles.map((t) => t.sourceId));
  if (error) throw error;
  return new Map(data!.map((r) => [r.source_id, r.id]));
}
