// paperback: what the Log Notes extension in Paperback (paperback/src/LogNotes) talks to. Manga only.
//   {do: "me"}                                    -> {name}, whose log the key opens
//   {do: "search", q}                             -> {titles}, this person's own manga first, then others. An empty search lists what they're reading.
//   {do: "title", id}                             -> {title}, one manga and where they are in it
//   {do: "read", items: [{ref, id, chapter, day, at}], finish} -> {done, failed}, the refs of the chapters that were and weren't taken
//   {do: "save", id, status, progress, rating, day}        -> {title}, after a change made by hand
//   {do: "lists"}                                 -> {lists}, all the manga in the log by status, for Paperback's own lists
//   {do: "sort", items: [{ref, id, status}], day} -> {failed: [{ref, reason}]}, after manga were moved between those lists
// Every request carries the key from Settings in the `x-log-notes-key` header. A key that isn't in use gets a 401.
// People aren't logged in to Supabase when they call this, so it's deployed without the sign-in check (verify_jwt off).
// What happens to the log is decided in the database: see paperback_read() and paperback_save().
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { ani, ANI_FIELDS, aniTitle } from "../lookup/sources.ts";
import { suggest } from "../lookup/suggest.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
function secretKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys.default) return keys.default;
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}
const db = createClient(SUPABASE_URL, secretKey(), { auth: { persistSession: false } });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

type Who = { log: string; user: string; name: string };
type Shown = { id: string; title: string; creator: string | null; cover: string | null; total: number | null; status: string | null; progress: number | null; rating: number | null; started: string | null; changed: string | null };
class Wrong extends Error {}   // something in the request isn't right: the message goes back to the extension

const STATUSES = ["In Progress", "Planned", "On Hold", "Caught Up", "Finished", "Dropped"];
const COLUMNS = "id,title,creator,cover_url,total,unit,source,source_id";
const text = (v: unknown, most = 200) => String(v ?? "").trim().slice(0, most);
const DAY = 864e5;
/* The reader's own day, because it may already be tomorrow here. Anything that can't be right becomes today. */
function dayOf(v: unknown): string {
  const s = text(v), at = /^\d{4}-\d\d-\d\d$/.test(s) ? Date.parse(s) : NaN, now = Date.now();
  return at <= now + DAY && at > now - 366 * DAY ? s : new Date(now).toISOString().slice(0, 10);
}

/* A title from AniList goes by its number there, so it has the same id in Paperback before and after it joins the catalog. */
const idOf = (t: any): string => t.source === "AniList" && t.source_id ? `anilist-${t.source_id}` : t.id;
const shown = (t: any, e?: any): Shown => ({
  id: idOf(t), title: t.title, creator: t.creator, cover: t.cover_url, total: (t.unit ?? "chapters") === "chapters" ? t.total : null,
  status: e?.status ?? null, progress: e?.progress ?? null, rating: e?.rating ?? null, started: e?.started ?? null, changed: e?.updated_at ?? null,
});

const aniId = (id: string) => /^anilist-(\d{1,9})$/.exec(id)?.[1];
async function inCatalog(id: string): Promise<any | null> {
  const n = aniId(id), q = db.from("titles").select(COLUMNS).eq("media_type", "Manga");
  const { data, error } = await (n ? q.eq("source", "AniList").eq("source_id", n) : q.eq("id", id)).maybeSingle();
  if (error) throw error;
  return data;
}
async function fromAniList(id: string) {
  const n = aniId(id);
  const m = n && (await ani(`query ($id: Int) { Media(id: $id, type: MANGA) { ${ANI_FIELDS} } }`, { id: Number(n) }))?.Media;
  if (!m) throw new Wrong("That manga can’t be found any more.");
  return aniTitle(m, "MANGA");
}
/* The catalog's id for a title. Adds it to the catalog if it isn't there yet. */
async function catalogId(id: string, who: Who): Promise<string> {
  const have = await inCatalog(id);
  if (have) return have.id;
  const f = await fromAniList(id);
  const { error } = await db.from("titles").upsert({
    title: f.title, media_type: "Manga", creator: f.creator, year: f.year, release_date: f.releaseDate, genres: f.genres, total: f.total, unit: f.unit,
    source: f.source, source_id: f.sourceId, cover_url: f.coverUrl, created_by: who.user,
  }, { onConflict: "media_type,source,source_id", ignoreDuplicates: true });   // someone else may have added it a moment ago
  if (error) throw error;
  return (await inCatalog(id)).id;
}

async function title(id: string, who: Who): Promise<Shown> {
  const t = await inCatalog(id);
  if (!t) {
    const f = await fromAniList(id);
    return shown({ ...f, source_id: f.sourceId, cover_url: f.coverUrl });
  }
  const { data, error } = await db.from("entries").select("status,progress,rating,started,updated_at").eq("profile_id", who.log).eq("title_id", t.id).maybeSingle();
  if (error) throw error;
  return shown(t, data);
}

const plain = (s: unknown) => String(s ?? "").normalize("NFKD").toLowerCase().replace(/[\p{M}'’]/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
async function search(q: string, who: Who): Promise<Shown[]> {
  const { data, error } = await db.from("entries").select(`status,progress,rating,started,updated_at,titles!inner(${COLUMNS})`)
    .eq("profile_id", who.log).eq("titles.media_type", "Manga").order("updated_at", { ascending: false });
  if (error) throw error;
  const want = plain(q), own = data!.map((e: any) => shown(e.titles, e));
  if (want.length < 2) {
    const first = (t: Shown) => ["In Progress", "Caught Up", "On Hold", "Planned"].indexOf(t.status!);
    return own.filter((t) => first(t) >= 0).sort((a, b) => first(a) - first(b)).slice(0, 60);
  }
  const hits = own.filter((t) => plain(t.title).includes(want)), byId = new Map(own.map((t) => [t.id, t]));
  try {
    for (const s of await suggest(q, "Manga")) {
      const t = shown({ ...s, source_id: s.sourceId, cover_url: s.coverUrl }), mine = byId.get(t.id);
      if (!hits.some((h) => h.id === t.id)) hits.push(mine ?? t);
    }
  } catch (e) { if (!hits.length) throw e; console.error("search:", (e as Error).message); }
  return hits;
}

/* Marking many chapters in one go happens in two ways: the reader catches up to a chapter, or Paperback itself marks everything up to the
   log's chapter. It goes by volume first, so in a series that starts again at chapter 1 (Dragon Ball), or whose newest chapters have no
   volume yet, some of those have a higher number than the chapter it was about. So of three or more marked in one go, only the last one in
   reading order counts, and none when that is no further than the log. at: when each was marked, in milliseconds. */
async function reallyRead(id: string, reads: any[], who: Who): Promise<any[]> {
  const inOrder = [...reads].sort((a, b) => a.at - b.at), goes: any[][] = [];
  for (const r of inOrder) {
    const last = goes.at(-1);
    if (last && r.at - last.at(-1).at <= 5000) last.push(r); else goes.push([r]);   // NaN, from an older extension, always starts a new one
  }
  if (!goes.some((g) => g.length > 2)) return reads;
  const now = (await title(id, who)).progress;
  return goes.flatMap((g) => {
    if (g.length < 3) return g;
    const own = now != null && g.some((r) => r.chapter <= now && r.chapter > now - 1);
    if (g.some((r) => r.volume === undefined)) return own && !straight(g, now!) ? [] : g;   // before 1.2.3 the volume wasn't sent
    const end = lastRead(g);
    return own && end.volumed.chapter <= now! ? [] : [end.last];
  });
}
/* Without volumes: from the log's chapter on, no number is missing, and none is there twice. */
function straight(go: any[], now: number) {
  const all = go.map((r) => r.chapter).sort((a, b) => a - b);
  let last = now;
  for (const c of all) if (c > last) { if (c > Math.floor(last) + 1) return false; last = c; }
  return new Set(all).size === all.length;
}
/* Chapters without a volume may come first or last in Paperback, so they only count where they carry on from the ones with a volume. */
function lastRead(go: any[]) {
  const byChapter = [...go].sort((a, b) => a.chapter - b.chapter), loose = byChapter.filter((r) => !r.volume);
  if (loose.length === go.length) return { volumed: loose.at(-1), last: loose.at(-1) };
  const volumed = byChapter.filter((r) => r.volume).reduce((a, b) => b.volume >= a.volume ? b : a);
  let last = volumed;
  for (const r of loose) if (r.chapter > last.chapter && r.chapter <= Math.floor(last.chapter) + 1) last = r;
  return { volumed, last };
}
/* Only the furthest chapter of each manga counts, so a long queue is one change for each. */
async function read(items: any[], finish: boolean, who: Who) {
  const done: string[] = [], failed: string[] = [], byTitle = new Map<string, any[]>();
  for (const i of items.slice(0, 1000)) {
    const id = text(i?.id);
    byTitle.set(id, [...(byTitle.get(id) ?? []), { ref: text(i?.ref), chapter: typeof i?.chapter === "number" && isFinite(i.chapter) ? i.chapter : -1, day: dayOf(i?.day), at: typeof i?.at === "number" ? i.at : NaN,
      volume: i?.volume === undefined ? undefined : typeof i.volume === "number" && i.volume > 0 ? i.volume : 0 }]);
  }
  for (const [id, reads] of byTitle) {
    const refs = reads.map((r) => r.ref), valid = reads.filter((r) => r.chapter >= 0 && r.chapter <= 9999);
    try {
      const sane = await reallyRead(id, valid, who);
      const all = valid.map((r) => r.chapter);
      console.log("read:", id, JSON.stringify({ sent: reads.length, from: Math.min(...all), to: Math.max(...all), volumes: valid.some((r) => r.volume !== undefined), seconds: (Math.max(...valid.map((r) => r.at)) - Math.min(...valid.map((r) => r.at))) / 1000, counts: sane.length ? Math.max(...sane.map((r) => r.chapter)) : null }));
      if (sane.length) {
        const last = sane.reduce((a, b) => b.chapter > a.chapter ? b : a);
        const { error } = await db.rpc("paperback_read", { log: who.log, title: await catalogId(id, who), chapter: last.chapter, day: last.day, may_finish: finish });
        if (error) throw error;
      }
      done.push(...refs);
    } catch (e) { console.error("read:", (e as Error).message); failed.push(...refs); }
  }
  return { done, failed };
}

async function save(b: any, who: Who): Promise<Shown> {
  const n = (v: unknown, from: number, to: number, what: string) => {
    if (v == null) return null;
    if (typeof v !== "number" || !(v >= from && v <= to)) throw new Wrong(`That ${what} doesn’t look right.`);
    return v;
  };
  if (b.status != null && !STATUSES.includes(b.status)) throw new Wrong("That status doesn’t look right.");
  const progress = n(b.progress, 0, 9999, "chapter"), rating = n(b.rating, 1, 10, "score"), id = text(b.id);
  const { error } = await db.rpc("paperback_save", { log: who.log, title: await catalogId(id, who), new_status: b.status ?? null, new_progress: progress, new_rating: rating, day: dayOf(b.day) });
  if (error) throw error;
  return title(id, who);
}

async function lists(who: Who): Promise<Record<string, Shown[]>> {
  const out: Record<string, Shown[]> = Object.fromEntries(STATUSES.map((s) => [s, []])), page = 1000;
  for (let at = 0; ; at += page) {
    const { data, error } = await db.from("entries").select(`id,status,progress,rating,started,updated_at,titles!inner(${COLUMNS})`)
      .eq("profile_id", who.log).eq("titles.media_type", "Manga").order("id").range(at, at + page - 1);
    if (error) throw error;
    for (const e of data as any[]) out[e.status]?.push(shown(e.titles, e));   // Wishlist and Coming Soon have no list there
    if (data!.length < page) return out;
  }
}

/* Only the status changes, and a finished manga gets its last chapter, as on the site. One that already has the status is left alone. */
async function sort(items: any[], day: unknown, who: Who) {
  const failed: { ref: string; reason: string }[] = [], todo = items.slice(0, 200);
  const one = async (i: any) => {
    try {
      const id = text(i?.id), t = await title(id, who);
      if (t.status === i?.status) return;
      const end = i?.status === "Finished" && t.total && t.total > (t.progress ?? 0) ? t.total : undefined;
      await save({ id, status: text(i?.status), progress: end, day }, who);
    } catch (e) {
      if (!(e instanceof Wrong)) console.error("sort:", (e as Error).message);
      failed.push({ ref: text(i?.ref), reason: e instanceof Wrong ? e.message : "Log Notes couldn’t save this one. Try again in a moment." });
    }
  };
  for (let n = 0; n < todo.length; n += 5) await Promise.all(todo.slice(n, n + 5).map(one));
  return { failed };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  let b: any = {};
  try { b = await req.json(); } catch { /* empty */ }
  try {
    const key = text(req.headers.get("x-log-notes-key"), 60);
    const { data: who, error } = key ? await db.rpc("paperback_who", { key }) : { data: null, error: null };
    if (error) throw error;
    if (!who) return json({ error: "This key doesn’t work. Make a new one in Log Notes, under Settings, Paperback." }, 401);
    if (b?.do === "me") return json({ name: who.name });
    if (b?.do === "search") return json({ titles: await search(text(b.q), who) });
    if (b?.do === "title") return json({ title: await title(text(b.id), who) });
    if (b?.do === "read" && Array.isArray(b.items)) return json(await read(b.items, b.finish !== false, who));
    if (b?.do === "save") return json({ title: await save(b, who) });
    if (b?.do === "lists") return json({ lists: await lists(who) });
    if (b?.do === "sort" && Array.isArray(b.items)) return json(await sort(b.items, b.day, who));
    return json({ error: "Unknown request" }, 400);
  } catch (e) {
    if (e instanceof Wrong) return json({ error: e.message }, 400);
    console.error("paperback:", (e as Error).message ?? e);
    return json({ error: "Log Notes couldn’t answer. Try again in a moment." }, 502);
  }
});
