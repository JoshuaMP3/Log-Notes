// Where title details come from: TMDB, IGDB, AniList and Open Library. Each gives back the same shape, ready for the catalog.

const TMDB_KEY = Deno.env.get("TMDB_API_KEY");
const TMDB_TOKEN = Deno.env.get("TMDB_READ_TOKEN");
const TWITCH_ID = Deno.env.get("TWITCH_CLIENT_ID");
const TWITCH_SECRET = Deno.env.get("TWITCH_CLIENT_SECRET");

/* These sites drop a connection now and then, so one that fails is tried twice more. */
async function reach(url: string | URL, options?: RequestInit): Promise<Response> {
  for (let tries = 1; ; tries++) {
    try { return await fetch(url, options); }
    catch (e) { if (tries === 3) throw e; await new Promise((r) => setTimeout(r, tries * 1500)); }
  }
}
/* The site asked us to slow down. */
export class Busy extends Error {
  seconds: number;
  constructor(seconds: number) { super("Too many requests. Try again in a minute."); this.seconds = seconds; }
}
function check(r: Response, site: string) {
  if (r.status === 429) throw new Busy(Math.min(90, Number(r.headers.get("Retry-After")) || 30));
  if (!r.ok) throw new Error(`${site}: HTTP ${r.status}`);
}

export type Found = {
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
  const r = await reach(u, { headers });
  check(r, "TMDB");
  return r.json();
}
export async function movieSearch(q: string, year?: number | null): Promise<any[]> {
  if (!TMDB_KEY && !TMDB_TOKEN) throw new Error("TMDB key missing");
  return (await tmdb("/search/movie", { query: q, include_adult: "false", ...(year ? { year: String(year) } : {}) })).results ?? [];
}
export async function movie(q: string): Promise<Found | null> {
  const hit = (await movieSearch(q))[0];
  return hit ? movieById(hit.id) : null;
}
export async function movieById(id: number): Promise<Found> {
  const d = await tmdb(`/movie/${id}`, { append_to_response: "credits" });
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
    const r = await reach(u, { method: "POST" });
    if (!r.ok) throw new Error(`Twitch sign-in: HTTP ${r.status}`);
    igdbToken = (await r.json()).access_token;
  }
  const r = await reach("https://api.igdb.com/v4/" + endpoint, {
    method: "POST", body, headers: { "Client-ID": TWITCH_ID, Authorization: "Bearer " + igdbToken, accept: "application/json" },
  });
  if (!r.ok) throw new Error(`IGDB: HTTP ${r.status}`);
  return r.json();
}
export async function game(q: string): Promise<Found | null> {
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
export type AniType = "ANIME" | "MANGA";
export const ANI_FIELDS = `id title { english romaji } startDate { year month day } episodes chapters genres
    studios(isMain: true) { nodes { name } } staff(perPage: 12) { edges { role node { name { full } } } }
    coverImage { extraLarge large }`;
export async function ani(query: string, variables: Record<string, unknown>): Promise<any> {
  const r = await reach("https://graphql.anilist.co", {
    method: "POST", headers: { "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (r.status === 404) return null;
  check(r, "AniList");
  return (await r.json())?.data ?? null;
}
export async function anilist(q: string, type: AniType): Promise<Found | null> {
  const m = (await ani(`query ($q: String, $t: MediaType) { Media(search: $q, type: $t, sort: SEARCH_MATCH) { ${ANI_FIELDS} } }`, { q, t: type }))?.Media;
  return m ? aniTitle(m, type) : null;
}
export function aniTitle(m: any, type: AniType): Found {
  const story = (m.staff?.edges ?? []).filter((e: any) => /^(story\b|art( \(.*)?$|original (story|creator|work))/i.test(e.role))   // not letterers, translators or assistants
    .map((e: any) => String(e.node?.name?.full ?? "").replace(/\s+/g, " ").trim()).filter(Boolean);
  const sd = m.startDate ?? {};
  return {
    title: m.title?.english || m.title?.romaji,
    creator: type === "ANIME" ? (m.studios?.nodes ?? []).map((s: any) => s.name).slice(0, 2).join(", ") || null : [...new Set(story)].slice(0, 2).join(", ") || null,
    year: sd.year ?? null, releaseDate: isoDay(sd.year, sd.month, sd.day) ?? (sd.year ? null : "TBA"),
    genres: (m.genres ?? []).slice(0, 3), series: null,
    total: type === "ANIME" ? m.episodes ?? null : m.chapters ?? null, unit: type === "ANIME" ? "episodes" : "chapters",
    source: "AniList", sourceId: String(m.id), coverUrl: m.coverImage?.extraLarge || m.coverImage?.large || null,
  };
}

/* ---------- books: Open Library (no key needed) ---------- */
export const BOOK_FIELDS = "key,title,author_name,first_publish_year,cover_i,subject";
export async function openLibrary(params: Record<string, string>): Promise<any[]> {
  const u = new URL("https://openlibrary.org/search.json");
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await reach(u, { headers: { accept: "application/json", "User-Agent": "LogNotes/1.0" } });
  check(r, "Open Library");
  return (await r.json())?.docs ?? [];
}
export async function book(q: string): Promise<Found | null> {
  const d = (await openLibrary({ q, limit: "1", fields: BOOK_FIELDS }))[0];
  return d ? bookTitle(d) : null;
}
export function bookTitle(d: any): Found {
  return {
    title: d.title, creator: [...new Set(d.author_name ?? [])].slice(0, 2).join(", ") || null,
    year: d.first_publish_year ?? null, releaseDate: null,
    genres: (d.subject ?? []).filter((s: string) => s.length < 25).slice(0, 3), series: null,
    total: null, unit: "chapters", source: "Open Library", sourceId: String(d.key || "").replace("/works/", ""),
    coverUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : null,
  };
}
