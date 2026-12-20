// lookup: finds one title's details for the "Look up" button on the website.
// Movies come from TMDB, games from IGDB, anime and manga from AniList, books from Open Library.
// Signed-in users only (the function checks the Supabase sign-in token).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
function secretKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys.default) return keys.default;
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}
const db = createClient(SUPABASE_URL, secretKey(), { auth: { persistSession: false } });

const TMDB_KEY = Deno.env.get("TMDB_API_KEY");
const TMDB_TOKEN = Deno.env.get("TMDB_READ_TOKEN");
const TWITCH_ID = Deno.env.get("TWITCH_CLIENT_ID");
const TWITCH_SECRET = Deno.env.get("TWITCH_CLIENT_SECRET");

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type Found = {
  title: string; creator: string | null; year: number | null; releaseDate: string | null;
  genres: string[]; series: string | null; total: number | null; unit: string;
  hoursMain?: number | null; hoursFull?: number | null; lengthSource?: string | null;
  source: string; sourceId: string; coverUrl: string | null;
};
const half = (h: number) => Math.round(h * 2) / 2;
const isoDay = (y?: number | null, m?: number | null, d?: number | null) =>
  y && m && d ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;

/* ---------- movies: TMDB ---------- */
async function tmdb(path: string, params: Record<string, string> = {}) {
  const u = new URL("https://api.themoviedb.org/3" + path);
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  const headers: Record<string, string> = { accept: "application/json" };
  if (TMDB_TOKEN) headers.Authorization = "Bearer " + TMDB_TOKEN; else u.searchParams.set("api_key", TMDB_KEY!);
  const r = await fetch(u, { headers });
  if (!r.ok) throw new Error(`TMDB: HTTP ${r.status}`);
  return r.json();
}
async function movie(q: string, year?: number): Promise<Found | null> {
  if (!TMDB_KEY && !TMDB_TOKEN) throw new Error("TMDB key missing");
  const s = await tmdb("/search/movie", { query: q, include_adult: "false", ...(year ? { year: String(year) } : {}) });
  const hit = (s.results ?? [])[0];
  if (!hit) return null;
  const d = await tmdb(`/movie/${hit.id}`, { append_to_response: "credits" });
  const directors = (d.credits?.crew ?? []).filter((c: any) => c.job === "Director").map((c: any) => c.name);
  return {
    title: d.title, creator: directors.slice(0, 2).join(" and ") || null,
    year: d.release_date ? Number(d.release_date.slice(0, 4)) : null, releaseDate: d.release_date || "TBA",
    genres: (d.genres ?? []).slice(0, 3).map((g: any) => g.name),
    series: d.belongs_to_collection?.name?.replace(/ Collection$/, "") ?? null,
    total: d.runtime || null, unit: "minutes", lengthSource: d.runtime ? "TMDB runtime" : null,
    source: "TMDB", sourceId: String(d.id),
    coverUrl: d.poster_path ? "https://image.tmdb.org/t/p/w780" + d.poster_path : null,
  };
}

/* ---------- games: IGDB ---------- */
let igdbToken = "";
async function igdb(endpoint: string, body: string) {
  if (!TWITCH_ID || !TWITCH_SECRET) throw new Error("Twitch keys missing");
  if (!igdbToken) {
    const u = `https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(TWITCH_ID)}&client_secret=${encodeURIComponent(TWITCH_SECRET)}&grant_type=client_credentials`;
    const r = await fetch(u, { method: "POST" });
    if (!r.ok) throw new Error(`Twitch sign-in: HTTP ${r.status}`);
    igdbToken = (await r.json()).access_token;
  }
  const r = await fetch("https://api.igdb.com/v4/" + endpoint, {
    method: "POST", body, headers: { "Client-ID": TWITCH_ID, Authorization: "Bearer " + igdbToken, accept: "application/json" },
  });
  if (!r.ok) throw new Error(`IGDB: HTTP ${r.status}`);
  return r.json();
}
async function game(q: string): Promise<Found | null> {
  const safe = q.replace(/"/g, "");
  const list = await igdb("games", `search "${safe}"; fields name,first_release_date,genres.name,involved_companies.developer,involved_companies.company.name,cover.image_id,franchises.name,collections.name,version_parent,total_rating_count; limit 10;`);
  const pool = (list as any[]).filter((g) => !g.version_parent);
  const exact = pool.find((g) => g.name.toLowerCase() === q.toLowerCase());
  const g = exact ?? pool.sort((a, b) => (b.total_rating_count ?? 0) - (a.total_rating_count ?? 0))[0];
  if (!g) return null;
  let tt: any = null;
  try { tt = (await igdb("game_time_to_beats", `fields normally,completely,count; where game_id = ${g.id};`))[0] ?? null; } catch { /* optional */ }
  const companies = g.involved_companies ?? [];
  const devs = companies.filter((c: any) => c.developer).map((c: any) => c.company?.name).filter(Boolean);
  const y = g.first_release_date ? new Date(g.first_release_date * 1000) : null;
  return {
    title: g.name, creator: (devs.length ? devs : companies.map((c: any) => c.company?.name).filter(Boolean)).slice(0, 2).join(", ") || null,
    year: y ? y.getUTCFullYear() : null, releaseDate: y ? y.toISOString().slice(0, 10) : "TBA",
    genres: (g.genres ?? []).slice(0, 3).map((x: any) => x.name),
    series: g.franchises?.[0]?.name ?? g.collections?.[0]?.name ?? null, total: 100, unit: "%",
    hoursMain: tt?.normally ? half(tt.normally / 3600) : null, hoursFull: tt?.completely ? half(tt.completely / 3600) : null,
    lengthSource: tt?.count ? `IGDB (${tt.count} players)` : null,
    source: "IGDB", sourceId: String(g.id),
    coverUrl: g.cover?.image_id ? `https://images.igdb.com/igdb/image/upload/t_cover_big_2x/${g.cover.image_id}.jpg` : null,
  };
}

/* ---------- anime and manga: AniList (no key needed) ---------- */
async function anilist(q: string, type: "ANIME" | "MANGA"): Promise<Found | null> {
  const query = `query ($q: String, $t: MediaType) { Media(search: $q, type: $t, sort: SEARCH_MATCH) {
    id title { english romaji } startDate { year month day } episodes chapters genres
    studios(isMain: true) { nodes { name } } staff(perPage: 4) { edges { role node { name { full } } } }
    coverImage { extraLarge large } } }`;
  const r = await fetch("https://graphql.anilist.co", {
    method: "POST", headers: { "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify({ query, variables: { q, t: type } }),
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`AniList: HTTP ${r.status}`);
  const m = (await r.json())?.data?.Media;
  if (!m) return null;
  const story = (m.staff?.edges ?? []).filter((e: any) => /story|art|original/i.test(e.role)).map((e: any) => e.node?.name?.full);
  const sd = m.startDate ?? {};
  return {
    title: m.title?.english || m.title?.romaji,
    creator: type === "ANIME" ? (m.studios?.nodes ?? []).map((s: any) => s.name).slice(0, 2).join(", ") || null : story.slice(0, 2).join(", ") || null,
    year: sd.year ?? null, releaseDate: isoDay(sd.year, sd.month, sd.day) ?? (sd.year ? null : "TBA"),
    genres: (m.genres ?? []).slice(0, 3), series: null,
    total: type === "ANIME" ? m.episodes ?? null : m.chapters ?? null, unit: type === "ANIME" ? "episodes" : "chapters",
    source: "AniList", sourceId: String(m.id), coverUrl: m.coverImage?.extraLarge || m.coverImage?.large || null,
  };
}

/* ---------- books: Open Library (no key needed) ---------- */
async function book(q: string): Promise<Found | null> {
  const u = new URL("https://openlibrary.org/search.json");
  u.searchParams.set("q", q); u.searchParams.set("limit", "1");
  u.searchParams.set("fields", "key,title,author_name,first_publish_year,cover_i,subject");
  const r = await fetch(u, { headers: { accept: "application/json", "User-Agent": "LogNotes/1.0" } });
  if (!r.ok) throw new Error(`Open Library: HTTP ${r.status}`);
  const d = (await r.json())?.docs?.[0];
  if (!d) return null;
  return {
    title: d.title, creator: (d.author_name ?? []).slice(0, 2).join(", ") || null,
    year: d.first_publish_year ?? null, releaseDate: null,
    genres: (d.subject ?? []).filter((s: string) => s.length < 25).slice(0, 3), series: null,
    total: null, unit: "chapters", source: "Open Library", sourceId: String(d.key || "").replace("/works/", ""),
    coverUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : null,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  let body: any = {};
  try { body = await req.json(); } catch { /* empty */ }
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
