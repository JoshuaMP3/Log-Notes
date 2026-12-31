// Where title details come from: TMDB, IGDB, AniList and Open Library. Each gives back the same shape, ready for the catalog.

const TMDB_KEY = Deno.env.get("TMDB_API_KEY");
const TMDB_TOKEN = Deno.env.get("TMDB_READ_TOKEN");
const TWITCH_ID = Deno.env.get("TWITCH_CLIENT_ID");
const TWITCH_SECRET = Deno.env.get("TWITCH_CLIENT_SECRET");

/* These sites drop a connection now and then, so one that fails is tried twice more. */
async function reach(url: string | URL, options?: RequestInit): Promise<Response> {
  for (let tries = 1; ; tries++) {
    try { return await fetch(url, options); }
    catch (e) { if (tries === 3 || options?.signal?.aborted) throw e; await new Promise((r) => setTimeout(r, tries * 1500)); }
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

/* The next episode to come out. date: a day, such as "2027-01-09", or the exact moment for anime. */
export type NextEpisode = { season?: number; episode: number; date: string };
export type Found = {
  title: string; creator: string | null; year: number | null; releaseDate: string | null;
  genres: string[]; series: string | null; order?: number | null; total: number | null; unit: string;
  hoursMain?: number | null; hoursFull?: number | null; lengthSource?: string | null;
  seasons?: number[] | null; aired?: number; ended?: boolean;   // TV only: see airing()
  next?: NextEpisode | null;   // TV and anime
  source: string; sourceId: string; coverUrl: string | null;
};
const half = (h: number) => Math.round(h * 2) / 2;
const isoDay = (y?: number | null, m?: number | null, d?: number | null) =>
  y && m && d ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;

/* ---------- movies and TV shows: TMDB ---------- */
export async function tmdb(path: string, params: Record<string, string> = {}) {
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
export async function movieById(id: number): Promise<Found> {
  const d = await tmdb(`/movie/${id}`, { append_to_response: "credits" });
  const directors = (d.credits?.crew ?? []).filter((c: any) => c.job === "Director").map((c: any) => c.name);
  return {
    ...movieTitle(d), creator: directors.slice(0, 2).join(" and ") || null,
    genres: (d.genres ?? []).slice(0, 3).map((g: any) => g.name),
    series: d.belongs_to_collection?.name?.replace(/ Collection$/, "") ?? null,
    total: d.runtime || null, lengthSource: d.runtime ? "TMDB runtime" : null,
  };
}
/* What a search already tells: enough to show a movie, but not who directed it or how long it is. */
export function movieTitle(m: any): Found {
  return {
    title: m.title, creator: null, year: m.release_date ? Number(m.release_date.slice(0, 4)) : null, releaseDate: m.release_date || "TBA",
    genres: [], series: null, total: null, unit: "minutes", source: "TMDB", sourceId: String(m.id),
    coverUrl: m.poster_path ? "https://image.tmdb.org/t/p/w780" + m.poster_path : null,
  };
}

/* Anime is left out: AniList has it, under Anime, and one show shouldn't be in the catalog twice. */
const isAnime = (s: any) => s.original_language === "ja" && (s.genre_ids ?? []).includes(16);
export async function showSearch(q: string): Promise<any[]> {
  if (!TMDB_KEY && !TMDB_TOKEN) throw new Error("TMDB key missing");
  return ((await tmdb("/search/tv", { query: q, include_adult: "false" })).results ?? []).filter((s: any) => !isAnime(s));
}
export async function showById(id: number): Promise<Found> {
  const d = await tmdb(`/tv/${id}`), a = airing(d);
  return {
    ...showTitle(d), ...a, creator: (d.created_by ?? []).slice(0, 2).map((c: any) => c.name).join(" and ") || null,
    genres: (d.genres ?? []).slice(0, 3).map((g: any) => g.name),
    total: a.seasons ? sum(a.seasons) : null, lengthSource: a.seasons ? "TMDB episodes" : null,
  };
}
export function showTitle(s: any): Found {
  return {
    title: s.name, creator: null, year: s.first_air_date ? Number(s.first_air_date.slice(0, 4)) : null, releaseDate: s.first_air_date || "TBA",
    genres: [], series: null, total: null, unit: "episodes", source: "TMDB", sourceId: String(s.id),
    coverUrl: s.poster_path ? "https://image.tmdb.org/t/p/w780" + s.poster_path : null,
  };
}
/* How many episodes each season has, how many are out, whether the show is over, and when the next one is out. Specials (season 0) don't count,
   and neither does a season that hasn't started. The same function is in refresh-catalog, which keeps shows up to date. */
const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);
export function airing(d: any): { seasons: number[] | null; aired: number; ended: boolean; next: NextEpisode | null } {
  const ended = d.status === "Ended" || d.status === "Canceled", today = new Date().toISOString().slice(0, 10);
  const last = d.last_episode_to_air?.season_number > 0 ? d.last_episode_to_air : null;
  const list = (d.seasons ?? []).filter((s: any) => s.season_number > 0 && s.episode_count > 0).sort((a: any, b: any) => a.season_number - b.season_number);
  const out = list.filter((s: any) => last && s.season_number <= last.season_number || !last && (ended || s.air_date && s.air_date <= today));
  const seasons = out.map((s: any) => s.episode_count), now = out.at(-1);
  const waiting = !ended && last && last.season_number === now?.season_number ? Math.max(0, now.episode_count - last.episode_number) : 0;   // listed, not out yet
  const n = d.next_episode_to_air, next = !ended && n?.season_number > 0 && n.air_date ? { season: n.season_number, episode: n.episode_number, date: n.air_date } : null;
  return { seasons: seasons.length ? seasons : null, aired: sum(seasons) - waiting, ended, next };
}

/* ---------- games: IGDB ---------- */
let igdbToken = "";
export async function igdb(endpoint: string, body: string) {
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
const GAME_FIELDS = "fields name,alternative_names.name,first_release_date,genres.name,involved_companies.developer,involved_companies.company.name,cover.image_id,franchises.name,collections.name,version_parent,game_type.type,total_rating_count,hypes;";
/* Two ways at once: IGDB's own search, which wants whole words, and the best-rated games with the typed text in their name. */
export async function gameSearch(q: string): Promise<any[]> {
  const safe = q.replace(/["\\]/g, " ").trim();
  const [bySearch, byName] = await Promise.allSettled([
    igdb("games", `search "${safe}"; ${GAME_FIELDS} limit 30;`),
    igdb("games", `${GAME_FIELDS} where name ~ *"${safe}"* & total_rating_count != null; sort total_rating_count desc; limit 20;`),
  ]);
  if (bySearch.status === "rejected" && byName.status === "rejected") throw bySearch.reason;
  const all = [bySearch, byName].flatMap((r) => r.status === "fulfilled" ? r.value as any[] : []);
  return [...new Map(all.map((g) => [g.id, g])).values()].filter((g) => !g.version_parent);
}
export async function gameById(id: number): Promise<Found | null> {
  const [games, times] = await Promise.all([
    igdb("games", `${GAME_FIELDS} where id = ${id};`),
    igdb("game_time_to_beats", `fields normally,completely,count; where game_id = ${id};`).catch(() => []),   // optional
  ]);
  if (!games[0]) return null;
  const tt = times[0];
  return {
    ...gameTitle(games[0]),
    hoursMain: tt?.normally ? half(tt.normally / 3600) : null, hoursFull: tt?.completely ? half(tt.completely / 3600) : null,
    lengthSource: tt?.count ? `IGDB (${tt.count} players)` : null,
  };
}
export function gameTitle(g: any): Found {
  const companies = g.involved_companies ?? [];
  const devs = companies.filter((c: any) => c.developer).map((c: any) => c.company?.name).filter(Boolean);
  const y = g.first_release_date ? new Date(g.first_release_date * 1000) : null;
  return {
    title: g.name, creator: (devs.length ? devs : companies.map((c: any) => c.company?.name).filter(Boolean)).slice(0, 2).join(", ") || null,
    year: y ? y.getUTCFullYear() : null, releaseDate: y ? y.toISOString().slice(0, 10) : "TBA",
    genres: (g.genres ?? []).slice(0, 3).map((x: any) => x.name),
    series: g.franchises?.[0]?.name ?? g.collections?.[0]?.name ?? null, total: 100, unit: "%",
    source: "IGDB", sourceId: String(g.id),
    coverUrl: g.cover?.image_id ? `https://images.igdb.com/igdb/image/upload/t_cover_big_2x/${g.cover.image_id}.jpg` : null,
  };
}

/* ---------- anime and manga: AniList (no key needed) ---------- */
export type AniType = "ANIME" | "MANGA";
export const ANI_FIELDS = `id title { english romaji } startDate { year month day } episodes nextAiringEpisode { episode airingAt } chapters genres
    studios(isMain: true) { nodes { name } } staff(perPage: 12) { edges { role node { name { full } } } }
    coverImage { extraLarge large medium }`;
export async function ani(query: string, variables: Record<string, unknown>): Promise<any> {
  const r = await reach("https://graphql.anilist.co", {
    method: "POST", headers: { "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (r.status === 404) return null;
  check(r, "AniList");
  return (await r.json())?.data ?? null;
}
/* AniList often knows only the year or the month of something new. The date is then still to be announced, and the year is kept. */
function stillToCome(sd: any): boolean {
  const now = new Date(), y = now.getUTCFullYear();
  return sd.year > y || sd.year === y && sd.month > now.getUTCMonth() + 1;
}
export function aniTitle(m: any, type: AniType): Found {
  const story = (m.staff?.edges ?? []).filter((e: any) => /^(story\b|art( \(.*)?$|original (story|creator|work))/i.test(e.role))   // not letterers, translators or assistants
    .map((e: any) => String(e.node?.name?.full ?? "").replace(/\s+/g, " ").trim()).filter(Boolean);
  const sd = m.startDate ?? {}, soon = m.nextAiringEpisode;
  return {
    title: String(m.title?.english || m.title?.romaji || "").trim(),
    creator: type === "ANIME" ? (m.studios?.nodes ?? []).map((s: any) => s.name).slice(0, 2).join(", ") || null : [...new Set(story)].slice(0, 2).join(", ") || null,
    year: sd.year ?? null, releaseDate: isoDay(sd.year, sd.month, sd.day) ?? (!sd.year || stillToCome(sd) ? "TBA" : null),
    genres: (m.genres ?? []).slice(0, 3), series: null,
    total: type === "ANIME" ? m.episodes ?? null : m.chapters ?? null, unit: type === "ANIME" ? "episodes" : "chapters",
    next: soon ? { episode: soon.episode, date: new Date(soon.airingAt * 1000).toISOString() } : null,
    source: "AniList", sourceId: String(m.id), coverUrl: m.coverImage?.extraLarge || m.coverImage?.large || null,
  };
}

/* ---------- books: Open Library (no key needed) ---------- */
export const BOOK_FIELDS = "key,title,author_name,first_publish_year,cover_i,subject,number_of_pages_median,series_key,series_name,series_position";
export async function openLibrary(params: Record<string, string>, signal?: AbortSignal): Promise<any[]> {
  const u = new URL("https://openlibrary.org/search.json");
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  const r = await reach(u, { headers: { accept: "application/json", "User-Agent": "LogNotes/1.0" }, signal });
  check(r, "Open Library");
  return (await r.json())?.docs ?? [];
}
export async function openLibraryWork(id: string): Promise<any> {
  const r = await reach(`https://openlibrary.org/works/${id}.json`, { headers: { accept: "application/json", "User-Agent": "LogNotes/1.0" }, signal: AbortSignal.timeout(9000) });
  check(r, "Open Library");
  return r.json();
}
/* A place in a series, such as "3" or "2.5". A box set's "1-3" isn't one. */
export const placeIn = (x: unknown): number | null => /^\d{1,3}(\.\d+)?$/.test(String(x ?? "").trim()) ? Number(x) : null;
export const coverLink = (id: unknown): string | null => id ? `https://covers.openlibrary.org/b/id/${id}-L.jpg` : null;
/* Pages are the middle of what its editions have, so someone's own copy can be longer or shorter. */
export function bookTitle(d: any): Found {
  return {
    title: d.title, creator: [...new Set(d.author_name ?? [])].slice(0, 2).join(", ") || null,
    year: d.first_publish_year ?? null, releaseDate: null,
    genres: (d.subject ?? []).filter((s: string) => s.length < 25).slice(0, 3),
    series: d.series_name?.[0] ?? null, order: placeIn(d.series_position?.[0]),
    total: d.number_of_pages_median || null, unit: "pages", source: "Open Library", sourceId: String(d.key || "").replace("/works/", ""),
    coverUrl: coverLink(d.cover_i),
  };
}
