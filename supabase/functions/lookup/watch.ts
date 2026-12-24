// Where a movie or show can be watched in one country, and which services a country has.
// TMDB gets this from JustWatch and asks for JustWatch to be named wherever it shows.
// An answer is kept in title_watch for a few days, for everyone in the same country.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { tmdb } from "./sources.ts";

export type Watch = { stream: string[]; rent: string[]; link: string | null; checked_at: string };
type Provider = { provider_name: string; display_priority?: number; display_priorities?: Record<string, number> };

const KEEP_DAYS = 3, MOST_SERVICES = 20, COUNTRY = /^[A-Z]{2}$/;

/* Gives back null for a title TMDB doesn't know. Two empty lists mean that nobody has it in that country. */
export async function watchTitle(db: SupabaseClient, id: string, country: string): Promise<Watch | null> {
  if (!COUNTRY.test(country)) throw new Error("Pick a country first.");
  const [title, saved] = await Promise.all([
    db.from("titles").select("media_type,source,source_id").eq("id", id).maybeSingle(),
    db.from("title_watch").select("stream,rent,link,checked_at").eq("title_id", id).eq("country", country).maybeSingle(),
  ]);
  if (title.error || saved.error) throw title.error ?? saved.error;
  const t = title.data, kept = saved.data as Watch | null, kind = t && ({ Movie: "movie", "TV Series": "tv" } as Record<string, string>)[t.media_type];
  if (!t || !kind || t.source !== "TMDB" || !/^\d+$/.test(String(t.source_id))) return null;
  if (kept && Date.now() - Date.parse(kept.checked_at) < KEEP_DAYS * 864e5) return kept;
  let d: any;
  try { d = (await tmdb(`/${kind}/${t.source_id}/watch/providers`)).results?.[country] ?? {}; }
  catch (e) { if (kept) return kept; throw e; }   // an old list is better than none
  const now: Watch = {
    stream: names(d.flatrate, d.free, d.ads), rent: names(d.rent, d.buy),
    link: /^https:\/\/www\.themoviedb\.org\//.test(d.link ?? "") ? d.link : null, checked_at: new Date().toISOString(),
  };
  const { error } = await db.from("title_watch").upsert({ title_id: id, country, ...now });
  if (error) throw error;
  return now;
}

/* The countries JustWatch covers, and the best-known services in one of them. */
let countries: string[] = [];
const known = new Map<string, string[]>();
export async function servicesIn(country: string): Promise<{ countries: string[]; services: string[] }> {
  if (!COUNTRY.test(country)) throw new Error("Pick a country first.");
  const [regions, movies, shows] = await Promise.all([
    countries.length ? null : tmdb("/watch/providers/regions"),
    ...["movie", "tv"].map((kind) => known.has(country) ? null : tmdb(`/watch/providers/${kind}`, { watch_region: country })),
  ]);
  if (regions) countries = (regions.results ?? []).map((r: any) => r.iso_3166_1).filter((c: string) => COUNTRY.test(c));
  if (movies && shows) {
    const place = (p: Provider) => p.display_priorities?.[country] ?? p.display_priority ?? 999;
    const all = [...(movies.results ?? []), ...(shows.results ?? [])].map((p: Provider) => ({ ...p, display_priority: place(p) }));
    known.set(country, names(all).filter((n) => !STORES.includes(n)).slice(0, MOST_SERVICES));
  }
  return { countries, services: known.get(country) ?? [] };
}

/* Shops, which have nothing to watch without paying for each title. */
const STORES = ["Amazon", "Google Play", "YouTube", "Fandango at Home", "Microsoft Store", "Spectrum On Demand"];
/* One name for each service, whichever plan it is and wherever it's bought: "Netflix Standard with Ads" is Netflix,
   and "Paramount Plus Apple TV Channel" is Paramount+. */
const SAME: [RegExp, string][] = [
  [/^netflix\b/i, "Netflix"], [/^(amazon )?prime video\b/i, "Prime Video"], [/^amazon video$/i, "Amazon"], [/^disney(\+| plus)/i, "Disney+"],
  [/^paramount(\+| plus)/i, "Paramount+"], [/^peacock\b/i, "Peacock"], [/^(hbo )?max$/i, "HBO Max"], [/^apple (tv|itunes)\b/i, "Apple TV"],
  [/^tubi\b/i, "Tubi"], [/^fubo/i, "Fubo"], [/^google play\b/i, "Google Play"], [/^fandango at home/i, "Fandango at Home"], [/^crunchyroll/i, "Crunchyroll"],
];
export function serviceName(name: string): string {
  const s = name.replace(/\s+/g, " ").trim().replace(/ (Amazon|Apple TV|Roku Premium) Channel$/i, "").replace(/( (standard|basic|free))? with ads$/i, "");
  return SAME.find(([like]) => like.test(s))?.[1] ?? s.replace(/ Plus$/i, "+");
}
/* The names from one or more lists, the best-known first within each list, each name once. */
function names(...lists: (Provider[] | undefined)[]): string[] {
  const all = lists.flatMap((l) => (l ?? []).toSorted((a, b) => (a.display_priority ?? 999) - (b.display_priority ?? 999)));
  return [...new Set(all.map((p) => serviceName(p.provider_name ?? "")).filter(Boolean))];
}
