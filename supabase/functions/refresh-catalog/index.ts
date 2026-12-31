// refresh-catalog: keeps the Log Notes catalog stocked, the way the sheet's Covers script did.
//
// Each run:
//   1. adds popular, top-rated and upcoming movies from TMDB (needs TMDB_API_KEY or TMDB_READ_TOKEN)
//   2. adds popular and top-rated TV shows from TMDB, and asks which of the shows it has got new episodes and when the next one is out
//   3. adds popular and upcoming games from IGDB (needs TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET)
//   4. re-checks release dates for titles that aren't out yet (those from AniList in step 5)
//   5. asks how popular the catalog's titles are right now, for the Browse page. AniList says in the same answer when the next episode of an anime is out
//   6. deletes descriptions that are five months old, because TMDB lets its data be kept for six, and month-old answers about where to watch
// A part whose keys are missing is skipped, not failed. Every run is logged in catalog_sync_runs.
//
// Only the scheduled job can start it: it must send the x-cron-token header that matches
// the token kept in Vault (checked by the catalog_token_ok database function).

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
function adminKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    const k = keys.default ?? Object.values(keys)[0];
    if (k) return k as string;
  } catch { /* fall through to the legacy key */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}
const db = createClient(SUPABASE_URL, adminKey(), { auth: { persistSession: false } });

const TMDB_KEY = Deno.env.get("TMDB_API_KEY");
const TMDB_TOKEN = Deno.env.get("TMDB_READ_TOKEN");
const TWITCH_ID = Deno.env.get("TWITCH_CLIENT_ID");
const TWITCH_SECRET = Deno.env.get("TWITCH_CLIENT_SECRET");

type Row = Record<string, unknown>;
type Thresholds = Record<string, { short_up_to: number; medium_up_to: number }>;

const today = () => new Date().toISOString().slice(0, 10);
const half = (n: number) => Math.round(n * 2) / 2;
const simple = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

function lengthOf(media: string, amount: number | null, t: Thresholds): string | null {
  const th = t[media];
  if (!th || amount == null || !(amount > 0)) return null;
  return amount <= th.short_up_to ? "Short" : amount <= th.medium_up_to ? "Medium" : "Long";
}

async function inBatches<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn)));
  return out;
}

/* Titles already in the catalog, so nothing is added twice (by source id, or by name and year). */
async function existing(media: string, source: string, ids: string[], names: string[]) {
  const have = new Set<string>(), named = new Set<string>();
  if (ids.length) {
    const { data, error } = await db.from("titles").select("source_id").eq("media_type", media).eq("source", source).in("source_id", ids);
    if (error) throw error;
    data!.forEach((r) => have.add(String(r.source_id)));
  }
  if (names.length) {
    const { data, error } = await db.from("titles").select("title,year").eq("media_type", media).in("title", names);
    if (error) throw error;
    data!.forEach((r) => named.add(simple(r.title) + "|" + (r.year ?? "")));
  }
  return { has: (id: string, name: string, year: unknown) => have.has(id) || named.has(simple(name) + "|" + (year ?? "")) };
}

async function insertRows(rows: Row[]): Promise<number> {
  if (!rows.length) return 0;
  const { data, error } = await db.from("titles")
    .upsert(rows, { onConflict: "media_type,source,source_id", ignoreDuplicates: true }).select("id");
  if (error) throw error;
  return data?.length ?? 0;
}

/* ---------- TMDB (movies and TV shows) ---------- */
async function tmdb(path: string, params: Record<string, string | number> = {}) {
  const u = new URL("https://api.themoviedb.org/3" + path);
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, String(v)));
  const headers: Record<string, string> = { accept: "application/json" };
  if (TMDB_TOKEN) headers.Authorization = "Bearer " + TMDB_TOKEN;
  else u.searchParams.set("api_key", TMDB_KEY!);
  const r = await fetch(u, { headers });
  if (!r.ok) throw new Error(`TMDB ${path}: HTTP ${r.status}`);
  return r.json();
}
function movieRow(d: any, t: Thresholds): Row {
  const directors = (d.credits?.crew ?? []).filter((c: any) => c.job === "Director").map((c: any) => c.name);
  const runtime = d.runtime || null;
  return {
    title: d.title, media_type: "Movie",
    creator: directors.slice(0, 2).join(" and ") || null,
    year: d.release_date ? Number(d.release_date.slice(0, 4)) : null,
    release_date: d.release_date || "TBA",
    genres: (d.genres ?? []).slice(0, 3).map((g: any) => g.name),
    series: d.belongs_to_collection?.name?.replace(/ Collection$/, "") ?? null,
    total: runtime, unit: "minutes", length: lengthOf("Movie", runtime, t),
    length_source: runtime ? "TMDB runtime" : null,
    source: "TMDB", source_id: String(d.id),
    cover_url: d.poster_path ? "https://image.tmdb.org/t/p/w780" + d.poster_path : null,
  };
}
async function addMovies(page: number, maxNew: number, t: Thresholds): Promise<number> {
  const lists = await Promise.all([
    tmdb("/movie/popular", { page }), tmdb("/movie/top_rated", { page }),
    tmdb("/movie/upcoming", { page: 1 }), tmdb("/movie/now_playing", { page: 1 }),
  ]);
  const seen = new Map<string, any>();
  lists.flatMap((l) => l.results ?? []).forEach((m: any) => { if (!m.adult) seen.set(String(m.id), m); });
  const all = [...seen.values()];
  const ex = await existing("Movie", "TMDB", [...seen.keys()], all.map((m) => m.title));
  const fresh = all.filter((m) => !ex.has(String(m.id), m.title, m.release_date ? Number(m.release_date.slice(0, 4)) : null)).slice(0, maxNew);
  const details = await inBatches(fresh, 8, (m) => tmdb(`/movie/${m.id}`, { append_to_response: "credits" }).catch(() => null));
  return insertRows(details.filter(Boolean).map((d) => movieRow(d, t)));
}

/* How many episodes each season has, how many are out, whether the show is over, and when the next one is out. Specials (season 0) don't count,
   and neither does a season that hasn't started. The same function is in lookup/sources.ts. */
const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);
type NextEpisode = { season?: number; episode: number; date: string };
function airing(d: any): { seasons: number[] | null; aired: number; ended: boolean; next: NextEpisode | null } {
  const ended = d.status === "Ended" || d.status === "Canceled", today = new Date().toISOString().slice(0, 10);
  const last = d.last_episode_to_air?.season_number > 0 ? d.last_episode_to_air : null;
  const list = (d.seasons ?? []).filter((s: any) => s.season_number > 0 && s.episode_count > 0).sort((a: any, b: any) => a.season_number - b.season_number);
  const out = list.filter((s: any) => last && s.season_number <= last.season_number || !last && (ended || s.air_date && s.air_date <= today));
  const seasons = out.map((s: any) => s.episode_count), now = out.at(-1);
  const waiting = !ended && last && last.season_number === now?.season_number ? Math.max(0, now.episode_count - last.episode_number) : 0;   // listed, not out yet
  const n = d.next_episode_to_air, next = !ended && n?.season_number > 0 && n.air_date ? { season: n.season_number, episode: n.episode_number, date: n.air_date } : null;
  return { seasons: seasons.length ? seasons : null, aired: sum(seasons) - waiting, ended, next };
}

function showRow(d: any, t: Thresholds): Row {
  const { next, ...a } = airing(d), total = a.seasons ? sum(a.seasons) : null;
  return {
    title: d.name, media_type: "TV Series",
    creator: (d.created_by ?? []).slice(0, 2).map((c: any) => c.name).join(" and ") || null,
    year: d.first_air_date ? Number(d.first_air_date.slice(0, 4)) : null,
    release_date: d.first_air_date || "TBA",
    genres: (d.genres ?? []).slice(0, 3).map((g: any) => g.name),
    total, unit: "episodes", length: lengthOf("TV Series", total, t), length_source: total ? "TMDB episodes" : null,
    ...a, next_episode: next, checked_at: new Date().toISOString(),
    source: "TMDB", source_id: String(d.id),
    cover_url: d.poster_path ? "https://image.tmdb.org/t/p/w780" + d.poster_path : null,
  };
}
/* Not stocked: talk shows, news, soaps and shows few people know. Anime is left out because AniList has it, under Anime. */
const SKIP = new Set([10767, 10763, 10766]);
const wanted = (s: any) => (s.vote_count ?? 0) >= 50 && !(s.genre_ids ?? []).some((g: number) => SKIP.has(g) || g === 16 && s.original_language === "ja");
async function addShows(page: number, maxNew: number, t: Thresholds): Promise<number> {
  const lists = await Promise.all([tmdb("/tv/popular", { page }), tmdb("/tv/top_rated", { page }), tmdb("/tv/on_the_air", { page: 1 })]);
  const seen = new Map<string, any>();
  lists.flatMap((l) => l.results ?? []).forEach((s: any) => { if (!s.adult && wanted(s)) seen.set(String(s.id), s); });
  const all = [...seen.values()];
  const ex = await existing("TV Series", "TMDB", [...seen.keys()], all.map((s) => s.name));
  const fresh = all.filter((s) => !ex.has(String(s.id), s.name, s.first_air_date ? Number(s.first_air_date.slice(0, 4)) : null)).slice(0, maxNew);
  const details = await inBatches(fresh, 8, (s) => tmdb(`/tv/${s.id}`).catch(() => null));
  return insertRows(details.filter(Boolean).map((d) => showRow(d, t)));
}
/* The database picks the shows: running ones that someone has in their log come first. */
async function refreshShows(most: number): Promise<number> {
  const { data, error } = await db.rpc("shows_to_check", { most });
  if (error) throw error;
  const next: Record<string, NextEpisode | null> = {};
  const changed = await inBatches(data as { id: string; source_id: string }[], 8, async (r) => {
    const d = await tmdb(`/tv/${r.source_id}`).catch(() => null);
    if (!d) return false;
    const a = airing(d);
    next[r.id] = a.next;
    const { data: saved, error: e } = await db.rpc("save_show", { show_id: r.id, new_seasons: a.seasons, new_aired: a.aired, new_ended: a.ended, new_release: d.first_air_date || "TBA" });
    if (e) throw e;
    return saved === true;
  });
  const { error: e } = await db.rpc("save_next_episodes", { found: next });
  if (e) throw e;
  return changed.filter(Boolean).length;
}

/* ---------- IGDB (games) ---------- */
let igdbToken = "";
async function igdb(endpoint: string, body: string) {
  if (!igdbToken) {
    const u = `https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(TWITCH_ID!)}&client_secret=${encodeURIComponent(TWITCH_SECRET!)}&grant_type=client_credentials`;
    const r = await fetch(u, { method: "POST" });
    if (!r.ok) throw new Error(`Twitch sign-in: HTTP ${r.status}`);
    igdbToken = (await r.json()).access_token;
  }
  const r = await fetch("https://api.igdb.com/v4/" + endpoint, {
    method: "POST", body,
    headers: { "Client-ID": TWITCH_ID!, Authorization: "Bearer " + igdbToken, accept: "application/json" },
  });
  if (!r.ok) throw new Error(`IGDB ${endpoint}: HTTP ${r.status}`);
  return r.json();
}
const GAME_FIELDS = "fields name,first_release_date,genres.name,involved_companies.developer,involved_companies.company.name,cover.image_id,franchises.name,collections.name;";
async function addGames(offset: number, maxNew: number, t: Thresholds): Promise<number> {
  const now = Math.floor(Date.now() / 1000);
  const [popular, upcoming] = await Promise.all([
    igdb("games", `${GAME_FIELDS} where total_rating_count > 50 & version_parent = null & parent_game = null; sort total_rating_count desc; limit 100; offset ${offset};`),
    igdb("games", `${GAME_FIELDS} where first_release_date > ${now} & hypes > 5 & version_parent = null & parent_game = null; sort hypes desc; limit 50;`),
  ]);
  const seen = new Map<string, any>();
  [...popular, ...upcoming].forEach((g: any) => seen.set(String(g.id), g));
  const all = [...seen.values()];
  const yearOf = (g: any) => g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : null;
  const ex = await existing("Video Game", "IGDB", [...seen.keys()], all.map((g) => g.name));
  const fresh = all.filter((g) => !ex.has(String(g.id), g.name, yearOf(g))).slice(0, maxNew);
  if (!fresh.length) return 0;
  const times = new Map<number, any>();
  try {
    const ttb = await igdb("game_time_to_beats", `fields game_id,normally,completely,count; where game_id = (${fresh.map((g) => g.id).join(",")}); limit 500;`);
    ttb.forEach((x: any) => times.set(x.game_id, x));
  } catch { /* play times are optional */ }
  const rows = fresh.map((g: any) => {
    const tt = times.get(g.id), main = tt?.normally ? half(tt.normally / 3600) : null, full = tt?.completely ? half(tt.completely / 3600) : null;
    const companies = g.involved_companies ?? [];
    const devs = companies.filter((c: any) => c.developer).map((c: any) => c.company?.name).filter(Boolean);
    const date = g.first_release_date ? new Date(g.first_release_date * 1000).toISOString().slice(0, 10) : "TBA";
    return {
      title: g.name, media_type: "Video Game",
      creator: (devs.length ? devs : companies.map((c: any) => c.company?.name).filter(Boolean)).slice(0, 2).join(", ") || null,
      year: yearOf(g), release_date: date,
      genres: (g.genres ?? []).slice(0, 3).map((x: any) => x.name),
      series: g.franchises?.[0]?.name ?? g.collections?.[0]?.name ?? null,
      total: 100, unit: "%", length: lengthOf("Video Game", main, t),
      hours_main: main, hours_full: full,
      length_source: tt?.count ? `IGDB (${tt.count} players)` : "IGDB: no player times yet",
      source: "IGDB", source_id: String(g.id),
      cover_url: g.cover?.image_id ? `https://images.igdb.com/igdb/image/upload/t_cover_big_2x/${g.cover.image_id}.jpg` : null,
    };
  });
  return insertRows(rows);
}

/* ---------- release dates for titles not out yet ---------- */
async function refreshDates(useTmdb: boolean, useIgdb: boolean): Promise<number> {
  const { data, error } = await db.from("titles").select("id,source,source_id,release_date")
    .in("source", ["TMDB", "IGDB"]).neq("media_type", "TV Series").or(`release_date.eq.TBA,release_date.gte.${today()}`).limit(60);
  if (error) throw error;
  const found = new Map<string, string>();
  const movies = data!.filter((r) => r.source === "TMDB" && useTmdb);
  await inBatches(movies, 8, async (r) => {
    const d = await tmdb(`/movie/${r.source_id}`).catch(() => null);
    if (d) found.set(r.id, d.release_date || "TBA");
  });
  const games = data!.filter((r) => r.source === "IGDB" && useIgdb);
  if (games.length) {
    const res = await igdb("games", `fields first_release_date; where id = (${games.map((g) => g.source_id).join(",")}); limit 100;`);
    const byId = new Map(res.map((g: any) => [String(g.id), g.first_release_date ? new Date(g.first_release_date * 1000).toISOString().slice(0, 10) : "TBA"]));
    games.forEach((g) => { if (byId.has(g.source_id)) found.set(g.id, byId.get(g.source_id) as string); });
  }
  let n = 0;
  for (const r of data!) {
    const d = found.get(r.id);
    if (!d || d === r.release_date) continue;
    const { error: e } = await db.from("titles").update({ release_date: d, year: d === "TBA" ? null : Number(d.slice(0, 4)) }).eq("id", r.id);
    if (!e) n++;
  }
  return n;
}

/* ---------- how popular titles are right now ---------- */
/* The popular lists already say it for the titles on them. One that has left the lists would keep its old number, so the most popular
   titles that weren't on a list today are asked about one by one, and so are some that were never asked about. */
async function moviePopularity(kind: "movie" | "tv", medium: string): Promise<void> {
  const lists = await Promise.all([1, 2, 3, 4, 5].map((page) => tmdb(`/${kind}/popular`, { page })));
  const scores: Record<string, number> = Object.fromEntries(lists.flatMap((l) => l.results ?? []).map((x: any) => [String(x.id), x.popularity]));
  const mine = () => db.from("titles").select("source_id").eq("media_type", medium).eq("source", "TMDB").not("source_id", "is", null);
  const [top, never] = await Promise.all([mine().not("popularity", "is", null).order("popularity", { ascending: false }).limit(40), mine().is("popularity", null).limit(200)]);
  if (top.error || never.error) throw top.error ?? never.error;
  await inBatches([...top.data, ...never.data].map((r) => String(r.source_id)).filter((id) => !(id in scores)).slice(0, 120), 10, async (id) => {
    const d = await tmdb(`/${kind}/${id}`).catch(() => null);
    if (d?.popularity != null) scores[id] = d.popularity;
  });
  const { error } = await db.rpc("save_popularity", { medium, from_source: "TMDB", scores });
  if (error) throw error;
}
/* IGDB counts how often a game's page is visited (popularity type 1), and can be asked about 500 games at once. */
async function gamePopularity(): Promise<void> {
  for (let from = 0; ; from += 500) {
    const { data, error } = await db.from("titles").select("source_id").eq("source", "IGDB").order("id").range(from, from + 499);
    if (error) throw error;
    const ids = data.map((r) => r.source_id).filter((id) => /^\d+$/.test(id ?? ""));
    if (ids.length) {
      const found = await igdb("popularity_primitives", `fields game_id,value; where popularity_type = 1 & game_id = (${ids.join(",")}); limit 500;`);
      const { error: e } = await db.rpc("save_popularity", { medium: "Video Game", from_source: "IGDB", scores: Object.fromEntries(found.map((x: any) => [String(x.game_id), x.value])) });
      if (e) throw e;
    }
    if (data.length < 500) return;
  }
}

/* ---------- AniList (anime and manga), no key needed ---------- */
/* Asks only about titles that people have added to the catalog, 50 at a time, and slowly enough for its limit of 30 requests a minute.
   "trending" is how much is happening around a title at the moment. Many older titles have the same small number, so of those,
   the one on more people's lists comes first. */
async function refreshAnime(): Promise<number> {
  let dates = 0;
  const next: Record<string, NextEpisode | null> = {}, scores: Record<string, Record<string, number>> = { Anime: {}, Manga: {} };
  for (let from = 0; ; from += 50) {
    const { data, error } = await db.from("titles").select("id,media_type,source_id,release_date,year").eq("source", "AniList").order("id").range(from, from + 49);
    if (error) throw error;
    const rows = data.filter((r) => r.media_type in scores && /^\d+$/.test(r.source_id ?? ""));
    if (from && rows.length) await new Promise((r) => setTimeout(r, 2100));
    const found = rows.length ? await anilist(rows.map((r) => Number(r.source_id))) : new Map();
    for (const r of rows) {
      const m = found.get(r.source_id), soon = m?.nextAiringEpisode;
      if (!m) continue;
      scores[r.media_type][r.source_id] = m.trending + Math.min(m.popularity / 1e7, 0.99);
      if (r.media_type === "Anime") next[r.id] = soon ? { episode: soon.episode, date: new Date(soon.airingAt * 1000).toISOString() } : null;
      /* A title that isn't out yet gets its date once AniList has the whole day. Until then only its year can change. */
      if (r.release_date !== "TBA" && !(r.release_date >= today())) continue;
      const { year, month, day } = m.startDate ?? {}, two = (n: number) => String(n).padStart(2, "0");
      const release_date = year && month && day ? `${year}-${two(month)}-${two(day)}` : "TBA";
      if (release_date === r.release_date && (year ?? null) === r.year) continue;
      const { error: e } = await db.from("titles").update({ release_date, year: year ?? null }).eq("id", r.id);
      if (!e) dates++;
    }
    if (data.length < 50) break;
  }
  const saved = await Promise.all([
    ...Object.entries(scores).map(([medium, s]) => db.rpc("save_popularity", { medium, from_source: "AniList", scores: s })), db.rpc("save_next_episodes", { found: next }),
  ]);
  for (const { error } of saved) if (error) throw error;
  return dates;
}
async function anilist(ids: number[]): Promise<Map<string, any>> {
  const r = await fetch("https://graphql.anilist.co", {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ query: "query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids) { id trending popularity startDate { year month day } nextAiringEpisode { episode airingAt } } } }", variables: { ids } }),
  });
  if (!r.ok) throw new Error(`AniList: HTTP ${r.status}`);
  return new Map((await r.json()).data.Page.media.map((m: any) => [String(m.id), m]));
}

Deno.serve(async (req) => {
  const token = req.headers.get("x-cron-token") ?? "";
  const { data: ok } = await db.rpc("catalog_token_ok", { token });
  if (!ok) return new Response(JSON.stringify({ error: "not allowed" }), { status: 401, headers: { "content-type": "application/json" } });

  const opts = await req.json().catch(() => ({}));
  const maxMovies = Math.min(Number(opts.maxMovies ?? 40), 80), maxShows = Math.min(Number(opts.maxShows ?? 40), 80), maxGames = Math.min(Number(opts.maxGames ?? 100), 150);
  const { data: settings } = await db.from("settings").select("key,value").in("key", ["length_thresholds", "catalog_sync"]);
  const get = (k: string) => settings?.find((s) => s.key === k)?.value ?? {};
  const t = get("length_thresholds") as Thresholds;
  const state = { tmdb_page: 1, tv_page: 1, igdb_offset: 0, ...(get("catalog_sync") as Record<string, number>) };

  const { data: run } = await db.from("catalog_sync_runs").insert({}).select("id").single();
  const result = { movies_added: 0, shows_added: 0, shows_updated: 0, games_added: 0, dates_updated: 0, skipped: [] as string[], errors: [] as string[] };
  const haveTmdb = !!(TMDB_KEY || TMDB_TOKEN), haveIgdb = !!(TWITCH_ID && TWITCH_SECRET);

  if (!haveTmdb) result.skipped.push("Movies and TV shows: add TMDB_API_KEY in Edge Function secrets");
  else try { result.movies_added = await addMovies(state.tmdb_page, maxMovies, t); state.tmdb_page = state.tmdb_page >= 25 ? 1 : state.tmdb_page + 1; }
  catch (e) { result.errors.push("Movies: " + (e as Error).message); }

  if (haveTmdb) {
    try { result.shows_added = await addShows(state.tv_page, maxShows, t); state.tv_page = state.tv_page >= 25 ? 1 : state.tv_page + 1; }
    catch (e) { result.errors.push("TV shows: " + (e as Error).message); }
    try { result.shows_updated = await refreshShows(120); }
    catch (e) { result.errors.push("New episodes: " + (e as Error).message); }
  }

  if (!haveIgdb) result.skipped.push("Games: add TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET in Edge Function secrets");
  else try { result.games_added = await addGames(state.igdb_offset, maxGames, t); state.igdb_offset = state.igdb_offset >= 2000 ? 0 : state.igdb_offset + 100; }
  catch (e) { result.errors.push("Games: " + (e as Error).message); }

  if (haveTmdb || haveIgdb) {
    try { result.dates_updated = await refreshDates(haveTmdb, haveIgdb); }
    catch (e) { result.errors.push("Release dates: " + (e as Error).message); }
  }

  const popular = await Promise.allSettled([
    haveTmdb && moviePopularity("movie", "Movie"), haveTmdb && moviePopularity("tv", "TV Series"), haveIgdb && gamePopularity(), refreshAnime(),
  ]);
  popular.forEach((r) => { if (r.status === "rejected") result.errors.push("Popularity: " + (r.reason?.message ?? r.reason)); });
  const anime = popular[3];
  if (anime.status === "fulfilled") result.dates_updated += anime.value as number;
  const { error: ranking } = await db.rpc("rank_popular");
  if (ranking) result.errors.push("Popularity: " + ranking.message);
  const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toISOString();
  await db.from("title_details").delete().lt("checked_at", daysAgo(150));
  await db.from("title_watch").delete().lt("checked_at", daysAgo(30));

  await db.from("settings").update({ value: state, updated_at: new Date().toISOString() }).eq("key", "catalog_sync");
  if (run) await db.from("catalog_sync_runs").update({ ...result, finished_at: new Date().toISOString() }).eq("id", run.id);
  return new Response(JSON.stringify(result), { headers: { "content-type": "application/json" } });
});
