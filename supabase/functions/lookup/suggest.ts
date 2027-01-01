// The titles offered while someone types in the Log It window, best match first.
// Each source is searched its own way, then the same two questions decide the order: how well does the name fit, and how well known is it?
import { ani, ANI_FIELDS, aniTitle, type AniType, BOOK_FIELDS, bookTitle, type Found, gameSearch, gameTitle, movieSearch, movieTitle, openLibrary, showSearch, showTitle } from "./sources.ts";

/* thumb: a small cover for the list. kind: what sets it apart from others with the same name, such as "Remake". */
export type Suggestion = Found & { thumb: string | null; kind: string };
type Hit = { title: Suggestion; names: string[]; fame: number };

const MOST = 8;

/* ---------- comparing names: without case, accents or punctuation, in any alphabet ---------- */
const words = (s: unknown) =>
  String(s ?? "").normalize("NFKD").toLowerCase().replace(/[\p{M}'’]/gu, "").replace(/&/g, " and ").match(/[\p{L}\p{N}]+/gu) ?? [];
const bare = (s: unknown) => { const w = words(s); return w.length > 1 && /^(the|a|an)$/.test(w[0]) ? w.slice(1) : w; };   // "Hobbit" is "The Hobbit"
/* Does the name hold what's typed, with the last word maybe unfinished? "spiderman" finds "Spider-Man" too. */
function fits(typed: string[], name: string): boolean {
  const w = words(name), run = typed.join("");
  return typed.every((t) => w.some((x) => x.startsWith(t))) || w.some((_, i) => w.slice(i).join("").startsWith(run));
}
/* Ten times as well known is worth 1. The very same name is worth more than that, so "Hades" is the game people mean,
   but not so much that an unknown "Dark" comes before "The Dark Knight". Other names for a title count half. */
function nameScore(typed: string, name: string): number {
  const t = bare(typed).join(" "), n = bare(name).join(" ");
  return n === t ? 1.5 : n.startsWith(t) ? 0.6 : 0;
}
const score = (typed: string, h: Hit) =>
  Math.log10(h.fame + 1) + Math.max(...h.names.map((n, i) => nameScore(typed, n) * (i ? 0.5 : 1)));

/* any: keep titles whose name doesn't fit too, but further down. */
export function rank(typed: string, hits: Hit[], any = false): Suggestion[] {
  const t = bare(typed), fit = any ? hits : hits.filter((h) => h.names.some((n) => fits(t, n)));
  /* No name fits? Then it's a typo or a name the source knows and we don't: trust the source's own order. */
  if (!fit.length) return hits.slice(0, 5).map((h) => h.title);
  return fit.map((h) => ({ h, s: score(typed, h) - (any && !fits(t, h.names[0]) ? 1.5 : 0) })).sort((a, b) => b.s - a.s).slice(0, MOST).map((x) => x.h.title);
}

/* ---------- the sources ---------- */
async function movies(q: string): Promise<Suggestion[]> {
  return rank(q, (await movieSearch(q)).map((m) => ({
    title: { ...movieTitle(m), thumb: m.poster_path ? "https://image.tmdb.org/t/p/w154" + m.poster_path : null, kind: "" },
    names: [m.title, m.original_title].filter(Boolean), fame: m.vote_count ?? 0,
  })), true);   // TMDB also finds films by their names in other languages, which it doesn't list
}

async function shows(q: string): Promise<Suggestion[]> {
  return rank(q, (await showSearch(q)).map((s) => ({
    title: { ...showTitle(s), thumb: s.poster_path ? "https://image.tmdb.org/t/p/w154" + s.poster_path : null, kind: "" },
    names: [s.name, s.original_name].filter(Boolean), fame: s.vote_count ?? 0,
  })), true);
}

const NOT_GAMES = new Set([5, 12, 13, 14]);   // mods, forks, packs and updates
async function games(q: string): Promise<Suggestion[]> {
  return rank(q, (await gameSearch(q)).filter((g) => !NOT_GAMES.has(g.game_type?.id)).map((g) => ({
    title: {
      ...gameTitle(g), kind: g.game_type?.id ? g.game_type.type ?? "" : "",
      thumb: g.cover?.image_id ? `https://images.igdb.com/igdb/image/upload/t_cover_small_2x/${g.cover.image_id}.jpg` : null,
    },
    names: [g.name, ...(g.alternative_names ?? []).map((a: any) => a.name)], fame: (g.total_rating_count ?? 0) + (g.hypes ?? 0),
  })));
}

const FORMATS: Record<string, string> = { MOVIE: "Movie", SPECIAL: "Special", OVA: "OVA", ONA: "Web series", MUSIC: "Music video", NOVEL: "Light novel", ONE_SHOT: "One-shot" };
const ANI_LIST = `{ ${ANI_FIELDS} format popularity synonyms }`;
async function anime(q: string, type: AniType): Promise<Suggestion[]> {
  const found = (await ani(`query ($q: String, $t: MediaType) { Page(perPage: 15) { media(search: $q, type: $t, sort: SEARCH_MATCH, isAdult: false) ${ANI_LIST} } }`, { q, t: type }))?.Page?.media ?? [];
  const hits = found.map((m: any) => aniHit(m, type)), t = bare(q);
  if (t.length > 1 && !hits.some((h: Hit) => h.names.some((n) => fits(t, n)))) {
    try { const made = await animeBy(q, type); if (made.length) return made; } catch (e) { if (!hits.length) throw e; }
  }
  return rank(q, hits);
}
function aniHit(m: any, type: AniType): Hit {
  return {
    title: { ...aniTitle(m, type), kind: FORMATS[m.format] ?? "", thumb: m.coverImage?.medium ?? null },
    names: [m.title?.english, m.title?.romaji, ...(m.synonyms ?? [])].filter(Boolean), fame: m.popularity ?? 0,
  };
}
/* AniList only searches titles, so "Monster Naoki Urasawa" finds nothing there. Then the last one, two or three words are taken for a name,
   and only titles with someone of that name behind them count. All the ways to split it go in one request. */
async function animeBy(q: string, type: AniType): Promise<Suggestion[]> {
  const w = words(q), splits = [1, 2, 3].filter((n) => n < w.length).map((n) => {
    const name = w.slice(-n), title = w.slice(0, -n);
    if (title.length > 1 && title.at(-1) === "by") title.pop();
    return { title: title.join(" "), name };
  }).filter((x) => x.name[0] !== "by");
  if (!splits.length) return [];
  const vars = Object.fromEntries(splits.map((x, i) => ["q" + i, x.title]));
  const got = await ani(`query ($t: MediaType, ${splits.map((_, i) => `$q${i}: String`).join(", ")}) { ${splits.map((_, i) =>
    `p${i}: Page(perPage: 8) { media(search: $q${i}, type: $t, sort: SEARCH_MATCH, isAdult: false) ${ANI_LIST} }`).join(" ")} }`, { t: type, ...vars });
  for (let i = splits.length - 1; i >= 0; i--) {   // the longest name first: it says the most
    const { title, name } = splits[i], hits = (got?.[`p${i}`]?.media ?? []).filter((m: any) => {
      const people = [...(m.staff?.edges ?? []).map((e: any) => e.node?.name?.full), ...(m.studios?.nodes ?? []).map((s: any) => s.name)].map(words);
      return people.some((p) => name.every((n) => p.some((x) => x.startsWith(n))));
    }).map((m: any) => aniHit(m, type)).filter((h: Hit) => h.names.some((n) => fits(bare(title), n)));
    if (hits.length) return rank(title, hits);
  }
  return [];
}

/* Open Library matches whole words, so a title that's still being typed ("harry pott") often finds nothing well known.
   Then it's asked again with the last word left open. That can be slow, so it gets a few seconds and no more. */
const SMALL = new Set(["the", "a", "an", "of", "and", "in", "on", "to", "for", "with", "at", "by", "from", "is", "it"]);
async function books(q: string): Promise<Suggestion[]> {
  const params = { limit: "20", lang: "en", fields: BOOK_FIELDS + ",readinglog_count,editions,editions.title,editions.cover_i" };
  const typed = words(q), last = typed.at(-1) ?? "";
  if (!last) return [];
  let hits = (await openLibrary({ ...params, q: typed.join(" ").length < 3 ? `title:${last}` : typed.join(" ") }, AbortSignal.timeout(9000))).map((d) => bookHit(d, q));   // searches need 3 letters
  if (last.length > 2 && !hits.some((h) => h.fame >= 200 && h.names.some((n) => fits(typed, n)))) {
    const open = [...typed.slice(0, -1).filter((w) => !SMALL.has(w)), last + "*"].join(" ");
    try { hits = [...hits, ...(await openLibrary({ ...params, q: open }, AbortSignal.timeout(5000))).map((d) => bookHit(d, q))]; } catch { /* keep what the first search found */ }
  }
  return rank(q, [...new Map(hits.map((h) => [h.title.sourceId, h])).values()]);
}
/* Open Library files a book under its first name, often in its first language. The edition it matched has the name people typed. */
function bookHit(d: any, q: string): Hit {
  const e = d.editions?.docs?.[0], typed = bare(q), b = bookTitle(d);
  const other = e?.title && !fits(typed, d.title) && fits(typed, e.title);
  const cover = other && e.cover_i || d.cover_i, link = (size: string) => cover ? `https://covers.openlibrary.org/b/id/${cover}-${size}.jpg` : null;
  const title = other ? e.title : d.title;
  return { title: { ...b, title, coverUrl: link("L"), thumb: link("M"), kind: "" }, names: [title, `${title} ${b.creator ?? ""}`], fame: d.readinglog_count ?? 0 };
}

export function suggest(q: string, media: string): Promise<Suggestion[]> {
  return media === "Movie" ? movies(q) : media === "TV Series" ? shows(q) : media === "Video Game" ? games(q) : media === "Book" ? books(q)
    : media === "Anime" ? anime(q, "ANIME") : media === "Manga" ? anime(q, "MANGA") : Promise.resolve([]);
}
