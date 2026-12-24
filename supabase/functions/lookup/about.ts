// What a title is about: a few sentences, plus the main cast of a movie or show, or what a game plays on.
// The first person to open a title's page gets it from the source, and it's kept in title_details for everyone.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { ani, igdb, openLibraryWork, tmdb } from "./sources.ts";

export type Details = { about: string | null; people: string[]; plays_on: string[]; checked_at: string };
type Answer = { about?: string | null; people?: string[]; plays_on?: string[] };

const KEEP_DAYS = 30, CAST = 5, MOST = 4000;

/* Gives back null when nothing is known, such as for a title someone typed in by hand. */
export async function aboutTitle(db: SupabaseClient, id: string): Promise<Details | null> {
  const { data: t, error } = await db.from("titles")
    .select("id,media_type,source,source_id,title_details(about,people,plays_on,checked_at)").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!t) return null;
  const kept = t.title_details as unknown as Details | null;
  if (kept && Date.now() - Date.parse(kept.checked_at) < KEEP_DAYS * 864e5) return kept;
  let answer: Answer | null;
  try { answer = await ask(t.media_type, t.source, String(t.source_id ?? "")); }
  catch (e) { if (kept) return kept; throw e; }   // an old description is better than none
  if (!answer) return kept;
  const now: Details = { about: tidy(answer.about), people: answer.people ?? [], plays_on: answer.plays_on ?? [], checked_at: new Date().toISOString() };
  const { error: e } = await db.from("title_details").upsert({ title_id: id, ...now });
  if (e) throw e;
  return now;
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
    const d = (await openLibraryWork(id)).description;
    return { about: typeof d === "string" ? d : d?.value };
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
