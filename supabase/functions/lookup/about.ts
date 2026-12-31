// What a title is about: a few sentences, plus the main cast of a movie or show, or what a game plays on.
// For a book, also the other books of its series.
// The first person to open a title's page gets it from the source, and it's kept in title_details for everyone.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { ani, BOOK_FIELDS, coverLink, igdb, openLibrary, openLibraryWork, placeIn, tmdb } from "./sources.ts";

export type Details = { about: string | null; people: string[]; plays_on: string[]; checked_at: string; series?: Series | null };
export type Series = { name?: string; books?: Book[] };   // {} for a book that isn't in one, null when it hasn't been asked for
type Book = { sourceId: string; n: number | null; title: string; creator: string | null; year: number | null; coverUrl: string | null; pages: number | null };
type Answer = { about?: string | null; people?: string[]; plays_on?: string[]; series?: Series | null; found?: any };   // found: the book as Open Library's search has it

const KEEP_DAYS = 30, CAST = 5, MOST = 4000, SERIES_MOST = 40;

/* Gives back null when nothing is known, such as for a title someone typed in by hand. */
/* changed: the title itself got its pages or its series from this. */
export async function aboutTitle(db: SupabaseClient, id: string): Promise<Details & { changed?: boolean } | null> {
  const { data: t, error } = await db.from("titles")
    .select("id,media_type,source,source_id,total,unit,series,title_details(about,people,plays_on,checked_at,series)").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!t) return null;
  const kept = t.title_details as unknown as Details | null;
  if (kept && Date.now() - Date.parse(kept.checked_at) < KEEP_DAYS * 864e5 && !(t.source === "Open Library" && !kept.series)) return kept;
  let answer: Answer | null;
  try { answer = await ask(t.media_type, t.source, String(t.source_id ?? "")); }
  catch (e) { if (kept) return kept; throw e; }   // an old description is better than none
  if (!answer) return kept;
  const now: Details = { about: tidy(answer.about), people: answer.people ?? [], plays_on: answer.plays_on ?? [], checked_at: new Date().toISOString(), series: answer.series ?? kept?.series ?? null };
  const { error: e } = await db.from("title_details").upsert({ title_id: id, ...now });
  if (e) throw e;
  return { ...now, changed: await fillBook(db, t, answer.found) };
}
/* A book that came into the catalog without its pages or its series gets them. A number someone put there stays,
   and so does a book that somebody counts in chapters, or is further along in than the pages found. */
async function fillBook(db: SupabaseClient, t: any, d: any): Promise<boolean> {
  if (!d) return false;
  const add: Record<string, unknown> = {}, pages = d.number_of_pages_median;
  if (t.total == null && t.unit === "pages" && pages > 0) {
    const { count } = await db.from("entries").select("id", { count: "exact", head: true }).eq("title_id", t.id).gte("progress", pages);
    if (count === 0) add.total = pages;
  }
  if (!t.series && d.series_name?.[0]) { add.series = d.series_name[0]; add.series_order = placeIn(d.series_position?.[0]); }
  if (!Object.keys(add).length) return false;
  const { error } = await db.from("titles").update(add).eq("id", t.id);
  if (error) console.error("book", error);
  return !error;
}
/* The books of a series in order, one for each number. Open Library can list a number twice: this book itself wins, then the one with the most editions. */
export function seriesBooks(docs: any[], key: string, own: string): Book[] {
  const all = docs.map((d) => { const i = (d.series_key ?? []).indexOf(key); return { d, id: String(d.key ?? "").replace("/works/", ""), n: placeIn(d.series_position?.[i]) }; }).filter((x) => x.d.title && x.id);
  const by = new Map<number, typeof all[0]>();
  for (const x of all.filter((x) => x.n != null)) {
    const had = by.get(x.n!);
    if (!had || x.id === own || had.id !== own && (x.d.edition_count ?? 0) > (had.d.edition_count ?? 0)) by.set(x.n!, x);
  }
  return [...by.values()].sort((a, b) => a.n! - b.n!).slice(0, SERIES_MOST).map(({ d, id, n }) =>
    ({ sourceId: id, n, title: d.title, creator: d.author_name?.[0] ?? null, year: d.first_publish_year ?? null, coverUrl: coverLink(d.cover_i), pages: d.number_of_pages_median || null }));
}
async function bookSeries(id: string): Promise<{ series: Series | null; found: any }> {
  try {
    const soon = () => AbortSignal.timeout(9000), d = (await openLibrary({ q: `key:/works/${id}`, limit: "1", fields: BOOK_FIELDS }, soon()))[0], key = d?.series_key?.[0];
    if (!d) return { series: null, found: null };
    const books = key && /^OL\d+L$/.test(key) ? seriesBooks(await openLibrary({ q: `series_key:${key}`, limit: "100", fields: BOOK_FIELDS + ",edition_count" }, soon()), key, id) : [];
    return { series: books.length > 1 && books.some((b) => b.sourceId === id) ? { name: d.series_name[0], books } : {}, found: d };
  } catch (e) { console.error("series", e); return { series: null, found: null }; }   // asked again the next time
}

async function ask(media: string, source: string | null, id: string): Promise<Answer | null> {
  if (source === "TMDB" && media === "Movie" && /^\d+$/.test(id)) {
    const d = await tmdb(`/movie/${id}`, { append_to_response: "credits" });
    return { about: d.overview, people: cast(d.credits) };
  }
  if (source === "TMDB" && media === "TV Series" && /^\d+$/.test(id)) {
    const d = await tmdb(`/tv/${id}`, { append_to_response: "aggregate_credits" });   // everyone from every season, the leads first
    return { about: d.overview, people: cast(d.aggregate_credits) };
  }
  if (source === "IGDB" && /^\d+$/.test(id)) {
    const g = (await igdb("games", `fields summary,platforms.name; where id = ${id};`))[0];
    return g ? { about: g.summary, plays_on: platforms(g.platforms) } : {};
  }
  if (source === "Open Library" && /^OL\d+W$/.test(id)) {
    const [work, more] = await Promise.all([openLibraryWork(id), bookSeries(id)]), d = work.description;
    return { about: typeof d === "string" ? d : d?.value, ...more };
  }
  if (source === "AniList" && /^\d+$/.test(id)) {
    const d = await ani("query ($id: Int) { Media(id: $id) { description(asHtml: false) } }", { id: Number(id) });
    return { about: plain(d?.Media?.description) };
  }
  return null;
}

const cast = (credits: any): string[] =>
  (credits?.cast ?? []).toSorted((a: any, b: any) => a.order - b.order).slice(0, CAST).map((c: any) => c.name);

/* IGDB's names for the platforms people know by shorter ones. */
const SHORT: Record<string, string> = { "PC (Microsoft Windows)": "PC", "Xbox Series X|S": "Xbox Series X and S", "Web browser": "Web", "Nintendo Entertainment System": "NES", "Super Nintendo Entertainment System": "SNES" };
export const platforms = (all: any[]): string[] => [...new Set((all ?? []).map((p) => SHORT[p.name] ?? p.name).filter(Boolean))];

/* AniList's descriptions have some HTML in them, and can hide spoilers between ~! and !~. Notes about awards or extra chapters come last. */
const SIGNS: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", ndash: "–", mdash: "—" };
export const plain = (html?: string | null): string =>
  String(html ?? "").replace(/~!.*?!~/gs, "").replace(/\r?\n/g, " ").replace(/<br\s*\/?>/gi, "\n").replace(/<!--.*?-->|<\/?[a-z][^>]*>/gis, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&([a-z]+);/gi, (all, name) => SIGNS[name.toLowerCase()] ?? all)
    .split(/\n\s*(?:\*?notes?:|\*?this includes)/i)[0];

/* Open Library's descriptions can end in links and notes about other editions, and can have Markdown in them. */
export function tidy(text?: string | null): string | null {
  const s = String(text ?? "").replace(/\r\n?/g, "\n")
    .split(/\n\s*(?:-{3,}|\*{3,}|_{3,}|\[\d+\]:|\(?\[?source\b|also contained in|contains:)/i)[0]
    .replace(/\(\[[^\]]*\]\[\d+\]\)|\[\d+\]/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{2,}/g, "\n\n").trim();
  return !s ? null : s.length <= MOST ? s : s.slice(0, MOST - 1).replace(/\s+\S*$/, "") + "…";
}
