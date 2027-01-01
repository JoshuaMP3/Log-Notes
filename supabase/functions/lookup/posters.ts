// The posters TMDB has for a movie or show in the catalog, for the Change cover window. TMDB's order is kept: the best liked first.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { tmdb } from "./sources.ts";

const MOST = 40;
type Poster = { file_path?: string; iso_639_1?: string | null };

/* In English, in the title's own language, or without words on them. Gives back null for a title that TMDB doesn't have. */
export async function postersOf(db: SupabaseClient, id: string): Promise<string[] | null> {
  const { data: t, error } = await db.from("titles").select("media_type,source,source_id").eq("id", id).maybeSingle();
  if (error) throw error;
  const kind = t && ({ Movie: "movie", "TV Series": "tv" } as Record<string, string>)[t.media_type];
  if (!t || !kind || t.source !== "TMDB" || !/^\d+$/.test(String(t.source_id))) return null;
  const d = await tmdb(`/${kind}/${t.source_id}`, { append_to_response: "images" });
  const fits = (p: Poster) => !p.iso_639_1 || p.iso_639_1 === "en" || p.iso_639_1 === d.original_language;
  return (d.images?.posters ?? []).filter((p: Poster) => /^\/[\w-]+\.(jpg|png)$/.test(p.file_path ?? "") && fits(p))
    .slice(0, MOST).map((p: Poster) => "https://image.tmdb.org/t/p/w780" + p.file_path);
}
