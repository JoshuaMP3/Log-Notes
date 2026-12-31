// Matches a batch of titles from an import (up to 50 anime or manga, 20 movies or 15 books at a time).
// Each result is one of:
//   {match}    this is the one
//   {choices}  up to three that could be it: the person picks
//   {}         nothing found
// A match already in the shared catalog carries its id. Nothing is saved here: the website adds titles once the person says so.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { ANI_FIELDS, ani, aniTitle, type AniType, BOOK_FIELDS, bookTitle, type Found, movieById, movieSearch, openLibrary } from "./sources.ts";

type Item = { title: string; year: number | null; author: string; isbn: string[]; malId: number | null };
type Match = Found & { id?: string };
export type Result = { match?: Match; choices?: Match[] };

const MAX: Record<string, number> = { Movie: 20, Book: 15, Anime: 50, Manga: 50 };

/* Compares names without case, accents or punctuation, in any alphabet. */
const simple = (s: unknown) => String(s ?? "").normalize("NFKD").toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, "");
const lead = (s: unknown) => simple(String(s ?? "").split(/[:(]/)[0]);   // the part before a subtitle
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function inBatches<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn)));
  return out;
}

/* ---------- the shared catalog, checked first so known titles need no look-up ---------- */
const fromRow = (r: any): Match => ({
  id: r.id, title: r.title, creator: r.creator, year: r.year, releaseDate: r.release_date, genres: r.genres ?? [], series: r.series, order: r.series_order,
  total: r.total == null ? null : Number(r.total), unit: r.unit, source: r.source ?? "", sourceId: r.source_id ?? "", coverUrl: r.cover_url,
});
async function catalog(db: SupabaseClient, media: string, names: string[]): Promise<Match[]> {
  if (!names.length) return [];
  const quoted = names.map((n) => `"${n.replace(/[\\"]/g, "\\$&")}"`).join(",");
  const { data, error } = await db.from("titles").select("*").eq("media_type", media).filter("title", "in", `(${quoted})`);
  if (error) throw error;
  return data!.map(fromRow);
}
/* The ones found elsewhere may be in the catalog under a slightly different name. */
async function withIds(db: SupabaseClient, media: string, results: Result[]): Promise<Result[]> {
  const all = results.flatMap((r) => [...(r.match ? [r.match] : []), ...(r.choices ?? [])]).filter((m) => !m.id);
  if (!all.length) return results;
  const { data, error } = await db.from("titles").select("id,source_id").eq("media_type", media).eq("source", all[0].source).in("source_id", all.map((m) => m.sourceId));
  if (error) throw error;
  const ids = new Map(data!.map((r) => [r.source_id, r.id]));
  all.forEach((m) => { if (ids.has(m.sourceId)) m.id = ids.get(m.sourceId); });
  return results;
}

/* ---------- movies: by title and year ---------- */
const yearOf = (m: any) => Number((m.release_date ?? "").slice(0, 4)) || null;
export function pickMovies(found: any[], title: string, year: number | null): { sure: boolean; hits: any[] } {
  const named = found.filter((m) => simple(m.title) === simple(title) || simple(m.original_title) === simple(title));
  const exact = year ? named.filter((m) => yearOf(m) === year) : named;
  /* A year can be one off when a film opened in one country before another. */
  const hits = exact.length ? exact : named.filter((m) => Math.abs((yearOf(m) ?? 0) - (year ?? 0)) === 1);
  if (hits.length) {
    const [a, b] = [...hits].sort((x, y) => (y.vote_count ?? 0) - (x.vote_count ?? 0));
    const known = !b || (a.vote_count ?? 0) >= 50 && (a.vote_count ?? 0) >= 10 * (b.vote_count ?? 0);   // the rest are little-known films with the same name
    return known ? { sure: true, hits: [a] } : { sure: false, hits: hits.slice(0, 3) };
  }
  return { sure: false, hits: found.filter((m) => year && yearOf(m) === year).slice(0, 3) };   // same year, another name: maybe a translated title
}
async function movies(db: SupabaseClient, items: Item[]): Promise<Result[]> {
  const known = await catalog(db, "Movie", items.map((i) => i.title));
  return inBatches(items, 5, async (i) => {
    const have = known.find((k) => simple(k.title) === simple(i.title) && k.year === i.year);
    if (have) return { match: have };
    let found = await movieSearch(i.title, i.year);
    if (!found.length && i.year) found = await movieSearch(i.title);
    const { sure, hits } = pickMovies(found, i.title, i.year), full = await Promise.all(hits.map((h) => movieById(h.id)));
    return sure ? { match: full[0] } : full.length ? { choices: full } : {};
  });
}

/* ---------- books: by ISBN, then by title and author ---------- */
/* "J.R.R. Tolkien" and "John Ronald Reuel Tolkien" are the same person, so only the last name is compared. */
const surname = (s: unknown) => simple(String(s ?? "").trim().replace(/,?\s+(jr|sr|ii|iii|phd|md)\.?$/i, "").split(/\s+/).pop());
export function pickBooks(docs: any[], title: string, author: string, year: number | null = null): { sure: boolean; hits: any[] } {
  const by = docs.filter((d) => (d.author_name ?? []).some((a: string) => surname(a) === surname(author)));
  const named = by.filter((d) => [d.title, `${d.title} ${d.subtitle ?? ""}`].some((t) => simple(t) === simple(title))
    || (!d.subtitle && year && Math.abs(d.first_publish_year - year) <= 1 && simple(d.title) === lead(title)));   // listed without its subtitle
  /* Open Library often lists one book twice. The entry with the most editions is the real one. */
  if (named.length) return { sure: true, hits: [named.sort((a, b) => (b.edition_count ?? 0) - (a.edition_count ?? 0))[0]] };
  /* The same up to the subtitle comes first: it could be this book, or a graphic novel or a guide to it. */
  return { sure: false, hits: [...by].sort((a, b) => Number(lead(b.title) === lead(title)) - Number(lead(a.title) === lead(title))).slice(0, 3) };
}
/* Open Library names a book in its first language, often without capitals, and may list a translator or a foreword first.
   The person's own file has the name they know it by, so that one is kept, without its subtitle where Open Library leaves it out too. */
function asFiled(d: any, i: Item): Found {
  const b = bookTitle(d), short = i.title.split(":")[0].trim(), author = i.author.trim();
  return { ...b, title: simple(b.title) === simple(short) ? short : i.title, creator: (b.creator ?? "").split(", ").some((a) => surname(a) === surname(author)) ? b.creator : author || b.creator };
}
async function books(db: SupabaseClient, items: Item[]): Promise<Result[]> {
  const known = await catalog(db, "Book", items.map((i) => i.title));
  const out: (Result | null)[] = items.map((i) => {
    const have = known.find((k) => simple(k.title) === simple(i.title) && surname(String(k.creator ?? "").split(",")[0]) === surname(i.author));
    return have ? { match: have } : null;
  });
  const isbns = items.flatMap((i, n) => out[n] ? [] : i.isbn);
  if (isbns.length) {
    const docs = await openLibrary({ q: `isbn:(${isbns.join(" OR ")})`, limit: "50", fields: BOOK_FIELDS + ",isbn" });
    items.forEach((i, n) => {
      const d = out[n] ? null : docs.find((x) => i.isbn.some((b) => (x.isbn ?? []).includes(b)));
      if (d) out[n] = { match: asFiled(d, i) };
    });
  }
  for (const [n, i] of items.entries()) {
    if (out[n]) continue;
    await wait(1100);   // Open Library allows one request a second
    const docs = await openLibrary({ title: i.title.split(":")[0], author: i.author, limit: "10", fields: BOOK_FIELDS + ",subtitle,edition_count" });
    const { sure, hits } = pickBooks(docs, i.title, i.author, i.year);
    out[n] = sure ? { match: asFiled(hits[0], i) } : hits.length ? { choices: hits.map(bookTitle) } : {};
  }
  return out as Result[];
}

/* ---------- anime and manga: by MyAnimeList number, which AniList also keeps ---------- */
async function byMal(items: Item[], type: AniType): Promise<Result[]> {
  const ids = items.map((i) => i.malId).filter(Boolean);
  if (!ids.length) return items.map(() => ({}));
  const data = await ani(`query ($ids: [Int], $t: MediaType) { Page(perPage: 50) { media(idMal_in: $ids, type: $t) { idMal ${ANI_FIELDS} } } }`, { ids, t: type });
  const found = new Map((data?.Page?.media ?? []).map((m: any) => [m.idMal, m]));
  return items.map((i) => found.has(i.malId) ? { match: aniTitle(found.get(i.malId), type) } : {});
}

export async function matchBatch(db: SupabaseClient, media: string, raw: any[]): Promise<Result[]> {
  if (!MAX[media] || !raw.length || raw.length > MAX[media]) throw new Error("That batch can’t be matched.");
  const items: Item[] = raw.map((r) => ({
    title: String(r?.title ?? "").slice(0, 300), year: Number(r?.year) || null, author: String(r?.author ?? "").slice(0, 200), malId: Number(r?.malId) || null,
    isbn: (Array.isArray(r?.isbn) ? r.isbn : []).map(String).filter((x: string) => /^(\d{9}[\dX]|\d{13})$/.test(x)).slice(0, 2),
  }));
  const results = media === "Movie" ? await movies(db, items) : media === "Book" ? await books(db, items) : await byMal(items, media === "Anime" ? "ANIME" : "MANGA");
  return withIds(db, media, results);
}
