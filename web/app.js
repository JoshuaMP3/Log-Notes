{
/* ======================================================================
   Log Notes: reads and writes the "Media Library (shared)" sheet
   (tabs Titles, Library, Replays, Settings). Covers come from the Drive
   folder the Covers script fills; this page keeps its own copy once.
   ====================================================================== */
const ART_COL = "Log Notes Art ID";
const MEDIA = [["All","Everything"],["Video Game","Games"],["Movie","Movies"],["TV Series","TV"],["Book","Books"],["Manga","Manga"],["Anime","Anime"]];
const NOUN = {"Video Game":"game","Book":"book","Manga":"manga","Anime":"anime","Movie":"movie","TV Series":"TV show","All":"title"};
const GROUPS = [["In Progress",["In Progress"]],["Planned",["Planned"]],["Wishlist",["Wishlist"]],["Coming Soon",["Coming Soon"]],
  ["On Hold",["On Hold","Caught Up"],"On Hold & Caught Up"],["Finished",["Finished"]],["Dropped",["Dropped"]]];
const FORMULAS = {
  Library: { "Title": '=IFERROR(VLOOKUP(INDIRECT("C"&ROW()),Titles!$A:$B,2,FALSE),"")' },
  Replays: { "Member": '=IFERROR(VLOOKUP(INDIRECT("B"&ROW()),Library!$A:$D,2,FALSE),"")',
             "Title": '=IFERROR(VLOOKUP(INDIRECT("B"&ROW()),Library!$A:$D,4,FALSE),"")' }
};
const NUMERIC = ["Total","Hours (Main)","Hours (100%)","Series Order","Progress","Rating","Target Price","Up Next","Run #","Updated Rating"];

const S = { mcp:null, assets:null, sample:null, hdr:{}, titles:new Map(), entries:[], replays:[], set:null,
  me:"", viewing:"", media:"All", view:"home", filter:"All", narrow:{}, mode:"grid", q:"", sort:"added",
  art:{}, loaded:false, ctx:[], cur:null, goals:[], lists:[], list:"", goalYear:String(new Date().getFullYear()),
  db:null, user:null, uid:"", isOwner:false, canWrite:null, members:[], profiles:[], lastSync:0 };
try { S.mode = localStorage.getItem("ln-mode") || "grid"; S.viewing = localStorage.getItem("ln-viewing") || ""; S.media = localStorage.getItem("ln-media") || "All"; } catch {}

const $ = id => document.getElementById(id);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const dayOf = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`, today = () => dayOf(new Date());
const isMonth = s => /^\d{4}-\d\d$/.test(s || "");   // a rough finish date: "2026-11"
const fmtDate = s => { if (isMonth(s)) return new Date(s + "-15T12:00").toLocaleDateString(undefined, {month: "long", year: "numeric"}); if (!s || !/^\d{4}-\d\d-\d\d/.test(s)) return s || ""; const [y,m,d] = s.slice(0,10).split("-").map(Number); return new Date(y,m-1,d).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"}); };
const daysUntil = s => { if (!/^\d{4}-\d\d-\d\d/.test(s||"")) return null; const [y,m,d] = s.slice(0,10).split("-").map(Number); const t = new Date(); return Math.round((new Date(y,m-1,d) - new Date(t.getFullYear(),t.getMonth(),t.getDate()))/86400000); };
const money = n => n == null ? "" : Number(n).toLocaleString(undefined,{style:"currency",currency:"USD"});
const num = v => { if (v === "" || v == null) return null; const n = Number(String(v).replace(/[$,\s%]/g,"")); return isNaN(n) ? null : n; };
const simple = s => String(s||"").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");   // without accents, spaces or punctuation, in any alphabet
const rid = (p, n) => p + Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2,"0")).join("");
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = ms => new Promise(r => setTimeout(r, ms));
const list = v => String(v||"").split(",").map(s => s.trim()).filter(Boolean);
const mediaName = m => (MEDIA.find(x => x[0] === m) || ["", m])[1];
const mediaWord = m => m === "TV Series" ? "TV" : mediaName(m).toLowerCase();   // inside a sentence

/* A window covers everything else on the page, so a message sent while one is open is lifted above it. */
function overWindow(t){
  t.removeAttribute("popover");
  if (t.showPopover && document.querySelector("dialog[open]")) { t.popover = "manual"; t.showPopover(); }
}
/* also: a second button, as [its text, what it does] */
let tT; function toast(m, undo, ms = 6500, also){ const t = $("toast"); t.textContent = m; [undo && ["Undo", undo], also].filter(Boolean).forEach(([text, act]) => { const b = document.createElement("button"); b.type = "button"; b.textContent = text; if (act !== undo) b.className = "keep"; b.onclick = () => { t.hidden = true; act(); }; t.append(" ", b); }); t.hidden = false; overWindow(t); clearTimeout(tT); tT = setTimeout(() => t.hidden = true, ms); }
const noNet = e => /Failed to fetch|NetworkError|Load failed|fetch failed/i.test(String((e && e.message) || ""));
function errText(e){
  if (!e) return "Something went wrong. Try again in a minute.";
  const m = String(e.message || e.error_description || "");
  if (e.code === "tool_error") return m.slice(0, 200);
  if (e.code === "42501" || /row-level security|permission denied/i.test(m)) return "You can't change this. It belongs to someone else or to the shared catalog.";
  if (e.code === "23505") return "That's already saved.";
  if (e.code === "23514") return "One of the values isn't allowed here.";
  if (noNet(e)) return "Couldn't reach Log Notes. Check your connection and try again.";
  if (/JWT|session|not authenticated/i.test(m)) return "You've been logged out. Log in again.";
  console.error(e);   // the database's own words mean nothing to the person
  return "Something went wrong. Try again in a minute.";
}

let rq = 0;
/* ======================================================================
   Data: everything lives in Supabase. Each person signs in with their
   own account and sees only their own notebook. The rest of the page
   keeps the same field names it always used ("Title ID", "Status"…);
   the mapping below turns them into database columns and back.
   ====================================================================== */
const SB = window.supabase.createClient(window.LN_CONFIG.url, window.LN_CONFIG.key, {auth: {persistSession: true, autoRefreshToken: true, detectSessionInUrl: true}});

const T_MAP = [["Title ID","id"],["Title","title"],["Media Type","media_type"],["Creator","creator"],["Year","year","int"],["Release Date","release_date"],
  ["Genres","genres","list"],["Series","series"],["Series Order","series_order","num"],["Part Type","part_type"],["Total","total","num"],["Unit","unit"],
  ["Length","length"],["Hours (Main)","hours_main","num"],["Hours (100%)","hours_full","num"],["Length Source","length_source"],["Source","source"],
  ["Source ID","source_id"],["Cover URL","cover_url"],["Cover File ID","cover_drive_file_id"],["Added","added_at","ro"],
  ["Seasons","seasons","ints"],["Aired","aired","int"],["Ended","ended","bool"],["Next Episode","next_episode","json"]];   // TV only: see "TV shows" below
const E_MAP = [["Entry ID","id"],["Title ID","title_id"],["Status","status"],["Priority","priority"],["Progress","progress","num"],["Progress Unit","progress_unit"],["Own Total","own_total","num"],["Own Cover","own_cover"],["Up Next","up_next","int"],
  ["Started","started"],["Finished","finished"],["Format","format"],["Access","access"],["Copy","copy"],["Store","store"],["Tags","tags","list"],
  ["DLC & Expansions","dlc_expansions"],["Rating","rating","num"],["Recommended","recommended"],["Review","review"],
  ["Review Date","review_date"],["Review Spoilers","review_spoilers","bool"],["Added","added_at"],["Imported","imported_at","ro"],["Updated","updated_at","ro"]];
const R_MAP = [["Replay ID","id"],["Entry ID","entry_id"],["Run #","run_no","int"],["Status","status"],["Format","format"],["Started","started"],
  ["Finished","finished"],["How It's Going","how_its_going"],["Updated Rating","updated_rating","num"],["Added","added_at"]];
const G_MAP = [["Goal ID","id"],["Year","year","int"],["Goal Type","goal_type"],["Media Type","media_type"],["Target","target","int"],["Details","details"],
  ["Goal","goal"],["Visibility","visibility"],["Count Repeats","count_repeats","bool"],["Added","added_at"]];
const MAPS = {Titles:["titles",T_MAP], Library:["entries",E_MAP], Replays:["replays",R_MAP], Goals:["goals",G_MAP]};

/* database row -> the page's shape */
function fromRow(map, row){
  const o = {};
  for (const [k, c, kind] of map) {
    const x = row[c];
    if (kind === "list") o[k] = Array.isArray(x) ? x.join(", ") : (x || "");
    else if (kind === "ints") o[k] = x || [];
    else if (kind === "bool" || kind === "json") o[k] = x ?? null;
    else if (kind === "num" || kind === "int") o[k] = x == null ? null : Number(x);
    else o[k] = x == null ? "" : String(x);
  }
  if (o["Year"] != null && map === T_MAP) o["Year"] = String(o["Year"]);
  if (map === T_MAP && o["Year"] === "null") o["Year"] = "";
  return o;
}
/* the page's shape -> database columns (only the fields given) */
function toRow(map, fields){
  const r = {};
  for (const [k, c, kind] of map) {
    if (!(k in fields) || kind === "ro") continue;
    const x = fields[k];
    if (kind === "list") r[c] = Array.isArray(x) ? x : list(x);
    else if (kind === "ints") r[c] = x && x.length ? x : null;
    else if (kind === "bool" || kind === "json") r[c] = x ?? null;
    else if (kind === "num") r[c] = num(x);
    else if (kind === "int") { const n = num(x); r[c] = n == null ? null : Math.round(n); }
    else r[c] = x === "" || x === undefined ? null : x;
  }
  return r;
}

/* Turns the settings rows into the lists the forms use. */
function buildSet(kv){
  const tags = kv.tags || [], units = {}, labels = {};
  (kv.media_types || []).forEach(x => { units[x.media_type] = x.unit; });
  Object.entries(kv.status_labels || {}).forEach(([m, o]) => Object.entries(o || {}).forEach(([st, l]) => { (labels[st] = labels[st] || {})[m] = l; }));
  return { statuses: kv.statuses || [], members: [], tags: tags.map(t => t.tag),
    access: kv.access || [], copy: kv.copy || [], store: kv.stores || [], partTypes: kv.part_types || [], units, defTotal: kv.default_total || {},
    formats: kv.formats || {}, labels, tagFor: Object.fromEntries(tags.map(t => [t.tag, t.for && t.for.length ? t.for : ["All"]])) };
}

/* Margin notes by the entry they belong to, the newest first. The ones without a date are the oldest. */
function byEntry(rows){
  const out = new Map();
  [...rows].sort((a, b) => String(b.written_at || "").localeCompare(String(a.written_at || "")) || a.id.localeCompare(b.id)).forEach(n => out.set(n.entry_id, [...out.get(n.entry_id) || [], n]));
  return out;
}
const DB = {tit: new Map(), ent: [], rep: [], goa: [], lis: [], lin: [], sto: [], bes: [], prof: null};
function rebuild(){
  const ex = LNTour.examples();   // the tour of an empty log shows titles that aren't really there
  S.titles = ex ? new Map([...DB.tit, ...ex.titles.map(t => [t["Title ID"], t])]) : DB.tit;
  S.me = DB.prof ? DB.prof.username : "";
  S.viewing = S.me;   // everyone sees only their own notebook
  S.entries = (ex ? ex.entries : DB.ent).map(e => ({...e, "Member": S.me}));
  /* A cover someone picked takes the place of the catalog's everywhere in their log. The catalog's waits in "First Cover". */
  DB.tit.forEach(t => { if ("First Cover" in t) { t["Cover URL"] = t["First Cover"]; delete t["First Cover"]; } });
  S.entries.forEach(e => { const t = e["Own Cover"] && S.titles.get(e["Title ID"]); if (t) { t["First Cover"] = t["Cover URL"]; t["Cover URL"] = e["Own Cover"]; } });
  S.replays = DB.rep.map(r => ({...r}));
  S.lines = byEntry(DB.lin);
  S.members = DB.prof ? [{"Member": DB.prof.username, "Bio": DB.prof.bio || "", "Since": DB.prof.since || "", "Updated": DB.prof.updated_at || "", uid: S.uid, _id: DB.prof.id, owner: true}] : [];
  S.profiles = S.members.map(m => ({"Member": m["Member"], "Bio": m["Bio"], "Since": m["Since"]}));
  if (S.set) S.set.members = S.members.map(m => m["Member"]);
  S.goals = DB.goa.map(g => ({...g, "Member": S.me}));
  S.goals.forEach(g => { g["Pace"] = paceOf(g); });
  S.lists = ex ? [] : DB.lis; S.stories = ex ? [] : DB.sto; S.best = ex ? [] : DB.bes;
  cancelAnimationFrame(rq); rq = requestAnimationFrame(() => render());
}
const one = x => Array.isArray(x) ? x[0] : x;
/* The database gives at most 1,000 rows at a time, so long logs come in pages. The query has to ask for EXACT, which says how many rows there are. */
const EXACT = {count: "exact"};
async function allRows(query){
  const page = async from => { const r = await query().range(from, from + 999); if (r.error) throw r.error; return r; };
  const {data, count} = await page(0), size = data.length;
  if (!size || size >= count) return data;
  const rest = await Promise.all(Array.from({length: Math.ceil(count / size) - 1}, (_, i) => page((i + 1) * size)));
  const rows = [data, ...rest.map(r => r.data)].flat();
  if (rows.length < count) throw {code:"tool_error", message:"Part of your log didn’t load. Try again."};
  return rows;
}
/* Reads this person's whole log again. */
const stepping = new Map();   // entry id -> {want, kept}: see setProgress
let asked = 0, shown = 0;   // readings started, and the newest one that's in use
async function refresh(){
  const turn = ++asked;
  let before = listSaves; await Promise.all([before, storySaves, bestSaves]);   // so an older order isn't read back
  const {data: prof, error: pe} = await SB.from("profiles").select("*").eq("user_id", S.uid).maybeSingle();
  if (pe) throw pe;
  if (turn < shown) return;   // a newer reading, from after a save, is already in use
  DB.prof = prof || null;
  LNLook.keep(prof && prof.page_style);
  if (!dlg.querySelector("[name=p-mat]")) LNLook.wear(LNLook.keptMaterial());   // the Settings window is showing a choice of its own
  if (prof) {
    const readLists = () => allRows(() => SB.from("lists").select("*", EXACT).eq("profile_id", prof.id).order("added_at").order("id"));
    let [ents, gls, lis, reps, lins, stos, bess] = await Promise.all([
      allRows(() => SB.from("entries").select("*, titles(*), entry_private(target_price)", EXACT).eq("profile_id", prof.id).order("id")),
      allRows(() => SB.from("goals").select("*", EXACT).eq("profile_id", prof.id).order("id")),
      readLists(),
      allRows(() => SB.from("replays").select("*, entries!inner(profile_id)", EXACT).eq("entries.profile_id", prof.id).order("id")),
      allRows(() => SB.from("margin_notes").select("*, entries!inner(profile_id)", EXACT).eq("entries.profile_id", prof.id).order("id")),
      allRows(() => SB.from("stories").select("*", EXACT).eq("profile_id", prof.id).order("added_at").order("id")),
      allRows(() => SB.from("best_of").select("*", EXACT).eq("profile_id", prof.id).order("year"))]);
    while (before !== listSaves) { before = listSaves; await before; lis = await readLists(); }   // a list changed meanwhile
    if (turn < shown) return;
    DB.ent = ents.map(row => {
      const t = one(row.titles); if (t) DB.tit.set(t.id, fromRow(T_MAP, t));
      const p = one(row.entry_private);
      return {...fromRow(E_MAP, row), "Target Price": p && p.target_price != null ? Number(p.target_price) : null};
    });
    DB.goa = gls.map(row => fromRow(G_MAP, row));
    DB.lis = lis;
    DB.rep = reps.map(row => fromRow(R_MAP, row));
    DB.lin = lins; DB.sto = stos; DB.bes = bess;
  } else { DB.ent = []; DB.goa = []; DB.lis = []; DB.rep = []; DB.lin = []; DB.sto = []; DB.bes = []; }
  shown = turn; rebuild();
  stepping.forEach((q, id) => { const e = byId(id); if (e) Object.assign(e, q.want); });   // quick taps still being saved
}
async function loadTitle(id){
  if (DB.tit.has(id)) return DB.tit.get(id);
  const {data} = await SB.from("titles").select("*").eq("id", id).maybeSingle();
  if (data) DB.tit.set(data.id, fromRow(T_MAP, data));
  return DB.tit.get(id);
}
/* Catalog search for the title box in the Log It window: asks the database for titles of the picked medium, then redraws the drop-down. */
let sT = 0, lastQ = "";
function searchCatalog(q, media){
  const s = String(q || "").trim(), key = media + ":" + s; clearTimeout(sT);
  if (s.length < 2 || key === lastQ || !looseTitle(s)) return;
  sT = setTimeout(async () => {
    lastQ = key;
    const {data} = await SB.from("titles").select("*").eq("media_type", media).filter("title", "imatch", looseTitle(s)).order("added_at", {ascending: false}).limit(40);
    (data || []).forEach(r => { if (!DB.tit.has(r.id)) DB.tit.set(r.id, fromRow(T_MAP, r)); });
    const inp = dlg.querySelector("#a-title");
    if (inp && inp.value.trim() === s && segVal("media") === media) drawSugg();
  }, 220);
}

function liveLine(){
  $("syncLine").textContent = S.lastSave ? "Saved " + new Date(S.lastSave).toLocaleTimeString([], {hour:"numeric", minute:"2-digit"}) : S.loaded ? "Up to date" : "Loading…";
}
async function afterLoad(){
  if (!S.me) joinDialog();
  if (S.pendingOpen && byId(S.pendingOpen)) openEntry(S.pendingOpen);
  else if (S.pendingOpen.startsWith(NEW)) openNew(S.pendingOpen);
  else if (spot.t && !S.cur) route(true);   // the title in the address isn't in this log
  S.pendingOpen = "";
  if (S.wantSet && S.me && canEdit()) S.wantSet === "paperback" ? paperbackDialog() : settingsDialog();
  S.wantSet = "";
  LNDraft.reopen();
  seenHere(); if (BACK && S.view === "home") render();
  greet();
}
/* The tour's question, for a log that's still empty. Returns whether it was asked. */
const greet = () => !!S.me && S.view === "home" && !S.cur && !S.needsPass && canEdit() && !dlg.open && LNTour.greet();
const load = async () => render();

/* Writes keep the same shape the forms already use. */
const saved = async () => { S.lastSave = Date.now(); await refresh(); liveLine(); };
async function setPrivate(entryId, price){
  const {error} = await SB.from("entry_private").upsert({entry_id: entryId, target_price: num(price)}, {onConflict: "entry_id"});
  if (error) throw error;
}
/* line: a margin note to save along with it (see lineRow). */
async function appendRow(tab, fields, line){
  if (!S.uid) throw {code:"tool_error", message:"Log in to save changes."};
  const [table, map] = MAPS[tab], row = toRow(map, fields);
  if (tab === "Titles") row.created_by = S.uid;
  else if (tab === "Library" || tab === "Goals") { if (!DB.prof) throw {code:"tool_error", message:"Start your log to save this."}; row.profile_id = DB.prof.id; }
  if (tab === "Goals" && !row.visibility) row.visibility = "Private";
  const {error} = await SB.from(table).insert(row);
  if (error) throw error;
  if (tab === "Library" && fields["Target Price"] != null && fields["Target Price"] !== "") await setPrivate(fields["Entry ID"], fields["Target Price"]);
  if (line) try { await keepLine(line); } catch { typed.set(line.entry_id, line.line); }   // the title is in by now. Its page has the words, ready to try again.
  if (tab === "Titles") DB.tit.set(fields["Title ID"], {...fromRow(T_MAP, {...row, id: fields["Title ID"]})});
  else await saved();
}
async function updateRow(tab, id, fields, line){
  if (!S.uid) throw {code:"tool_error", message:"Log in to save changes."};
  const [table, map] = MAPS[tab], row = toRow(map, fields);
  if (tab === "Library" && "Target Price" in fields) await setPrivate(id, fields["Target Price"]);
  if (Object.keys(row).length) {
    const {data, error} = await SB.from(table).update(row).eq("id", id).select("id");
    if (error) throw error;
    if (!data || !data.length) throw {code:"tool_error", message: tab === "Titles" ? "This title is shared with everyone, so only the person who added it can change its details." : "That couldn't be saved. Try reloading the page."};
  }
  if (tab === "Titles") { const t = DB.tit.get(id); if (t) Object.assign(t, fields); }
  if (line) await keepLine(line);
  await saved();
}
/* Saving the same line again, after a save that stopped halfway, doesn't make a second one. */
async function keepLine(row){
  const {error} = await SB.from("margin_notes").upsert(row, {onConflict: "id"});
  if (error) throw error;
}
/* Takes something out of the log and keeps a copy for 30 days. what: title, review, goal or list. Gives back the copy's id, for putBack. */
async function removeRow(what, id){
  if (!S.uid) throw {code:"tool_error", message:"Log in to save changes."};
  if (what === "list") await listSaves;   // so the copy has the titles that were just added
  const {data, error} = await SB.rpc("remove_from_log", {what, which: id});
  if (error) throw error.code === "P0002" ? {code:"tool_error", message:"That’s already gone. Try reloading the page."} : error;
  await saved();
  return data;
}
async function saveMember(fields){
  if (!DB.prof) throw {code:"tool_error", message:"Start your log to save this."};
  const row = {};
  if ("Username" in fields) row.username = fields["Username"];
  if ("Bio" in fields) row.bio = fields["Bio"] || null;
  if ("Favorites" in fields) row.favorites = fields["Favorites"];
  if ("Page Style" in fields) row.page_style = fields["Page Style"];
  if ("Public" in fields) row.is_public = !!fields["Public"];
  if ("Notes Public" in fields) row.notes_public = !!fields["Notes Public"];
  if ("Country" in fields) row.country = fields["Country"];
  if ("Services" in fields) row.services = fields["Services"];
  const {data, error} = await SB.from("profiles").update(row).eq("id", DB.prof.id).select("id");
  if (error) throw error;
  if (!data || !data.length) throw {code:"tool_error", message:"That couldn't be saved. Try reloading the page."};
  await saved();
}

/* ---------- covers: a link from TMDB, IGDB, AniList or Open Library, or one you paste ---------- */
/* own: the pages in this person's copy of a book, when the catalog has another number. */
const titleOf = e => { const t = S.titles.get(e["Title ID"]) || {"Title":"(missing title)", "Media Type":"", _missing:true}, own = e["Own Total"]; return own ? {...t, "Total": own} : t; };
const artSrc = t => /^https:\/\//.test(t["Cover URL"] || "") ? t["Cover URL"] : "";
/* The stored link is a large picture. Sites that offer smaller copies get them listed here, and the browser takes the
   smallest one that looks sharp at the width it's shown. If a copy won't load, the stored link is used (see the end of this file). */
function artSet(url){
  let m;
  if ((m = url.match(/^(https:\/\/image\.tmdb\.org\/t\/p\/)w(500|780)(\/.+)$/))) return [92, 154, 185, 342, 500, 780].filter(w => w <= Number(m[2])).map(w => `${m[1]}w${w}${m[3]} ${w}w`).join(", ");
  if ((m = url.match(/^(https:\/\/images\.igdb\.com\/igdb\/image\/upload\/)t_cover_big_2x(\/.+)$/))) return [["small", 90], ["small_2x", 180], ["big", 264], ["big_2x", 528]].map(([k, w]) => `${m[1]}t_cover_${k}${m[2]} ${w}w`).join(", ");
  return "";
}
/* wide: about how many pixels across the cover is on the page */
const artAttrs = (t, wide) => { const s = artSrc(t), set = artSet(s); return `${set ? `srcset="${esc(set)}" sizes="${wide === 190 ? "(max-width: 760px) 128px, " : ""}${wide}px" ` : ""}${t["First Cover"] ? `data-first="${esc(t["First Cover"])}" ` : ""}src="${esc(s)}"`; };
const thumbHTML = t => artSrc(t) ? `<img ${artAttrs(t, 48)} alt="" loading="lazy" decoding="async">` : `<i class="nocover" style="--m:${mcol(t["Media Type"])}"></i>`;
const pending = new Set();
function fetchArt(){}
function artQueue(){}
/* Without a cover, the title is typed on an index card in the medium's color. */
function picHTML(t, wide = 190){   // wide covers are the one big picture on a title's page, so they load right away
  const s = artSrc(t);
  return s ? `<img ${artAttrs(t, wide)} alt="Cover of ${esc(t["Title"])}"${wide > 190 ? "" : ' loading="lazy"'} decoding="async" data-hide-broken>` : `<span class="ph card${pending.has(t["Title ID"]) ? " load" : ""}" style="--m:${mcol(t["Media Type"])}"><span>${esc(t["Title"])}</span></span>`;
}
function paintPic(t){
  const id = CSS.escape(t["Title ID"]), s = artSrc(t);
  document.querySelectorAll(`[data-pic-of="${id}"]`).forEach(el => el.innerHTML = picHTML(t));
  document.querySelectorAll(`[data-thumb-of="${id}"]`).forEach(el => { el.innerHTML = thumbHTML(t); });
  document.querySelectorAll(`[data-bg-of="${id}"]`).forEach(el => { el.style.backgroundImage = s ? `url("${s}")` : ""; });
}

/* ---------- derived values ---------- */
const label = (status, media) => (S.set && S.set.labels[status] && S.set.labels[status][media]) || status;
/* Caught Up is for series that are still coming out. Everything else is either finished or on hold. */
const CAUGHT_UP = ["Manga", "Anime", "TV Series"];
const canCatchUp = (media, now, over) => CAUGHT_UP.includes(media) && !over || now === "Caught Up";   // over: a TV show with no more episodes coming
const statusSeg = (media, sel, over) => seg("status", S.set.statuses.filter(s => s !== "Caught Up" || canCatchUp(media, sel, over)).map(s => [s, label(s, media)]), sel);
const groupLabel = (g, media) => (g[0] === "On Hold" && !mine().some(e => e["Status"] === "Caught Up") ? "" : g[2]) || (media === "All" ? g[0] : label(g[0], media));
const mineAll = () => S.entries.filter(e => e["Member"] === S.viewing);
const phone = matchMedia("(max-width:700px)");   // the same width phone.css uses
const medium = () => phone.matches && ["home", "history"].includes(S.view) ? "All" : S.media;   // on a phone these pages have no medium buttons, so they always show everything
const mine = () => mineAll().filter(e => medium() === "All" || titleOf(e)["Media Type"] === medium());
const canEdit = () => !!S.me && S.me === S.viewing;
/* ----- the second time and after -----
   Each one is a row in the replays table, whatever the medium calls it: to do it, done, one, and several. */
const AGAIN = {"Video Game": ["Replay", "Replayed", "replay", "replays"], "Book": ["Reread", "Reread", "reread", "rereads"], "Manga": ["Reread", "Reread", "reread", "rereads"]};
const againWords = media => AGAIN[media] || ["Rewatch", "Rewatched", "rewatch", "rewatches"];
const runDay = r => r["Finished"] || r["Started"] || "";
const runsOf = e => S.replays.filter(r => r["Entry ID"] === e["Entry ID"]).sort((a, b) => runDay(a).localeCompare(runDay(b)) || (a["Run #"] || 0) - (b["Run #"] || 0));
/* The first time and every one after it, in order. The one in the entry itself comes first when it has no date, and before others in the same year when one has only a year. */
const timesOf = e => [{d: (e.Of || e)["Finished"] || "", score: e["Rating"]}, ...runsOf(e).map(r => ({d: runDay(r), score: r["Updated Rating"], r}))].sort((a, b) => timeKey(a).localeCompare(timeKey(b)));
const timeKey = x => x.r && /^\d{4}(-\d\d)?$/.test(x.d) ? x.d + "-99" : x.d;
/* from: set when the score isn't from the first time. */
function newestScore(e){
  const x = timesOf(e).filter(x => x.score != null).pop();
  return x ? {score: x.score, d: x.d, from: x.r ? "from your " + againWords(titleOf(e)["Media Type"])[2] : ""} : null;
}
/* Everything finished: titles, and each time one was finished again. Those are the entry with that time's own date. Again is the row, and Of the entry itself. */
const agains = e => runsOf(e).filter(r => r["Status"] === "Finished").map(r => ({...e, "Status": "Finished", "Started": r["Started"], "Finished": r["Finished"], "Review": "", Again: r, Of: e}));
const finishes = all => all.flatMap(e => e["Status"] === "Finished" ? [e, ...agains(e)] : agains(e));
const doneIn = (yr, all = mineAll()) => finishes(all).filter(e => finishedIn(e, yr));
/* "2 rewatches and 1 reread" */
function againCount(done){
  const c = new Map(); done.filter(e => e.Again).forEach(e => { const w = againWords(titleOf(e)["Media Type"]), x = c.get(w[2]) || {n: 0, w}; x.n++; c.set(w[2], x); });
  return andList([...c.values()].sort((a, b) => b.n - a.n).map(({n, w}) => plural(n, w[2], w[3])));
}
const hoursText = n => n + (n === 1 ? " hour" : " hours");
/* A game's progress is a percentage, or the hours played when the game doesn't show one. Each person picks this per game. */
const inHours = (e, t) => t["Media Type"] === "Video Game" && e["Progress Unit"] === "hours";
/* ----- TV shows: one title is the whole show -----
   Progress counts every episode watched since the first one. The list of seasons, [9, 10], turns 14 into season 2, episode 5. */
const isTV = t => t["Media Type"] === "TV Series";
const seasonsOf = t => isTV(t) && t["Seasons"] || [];
const episodesTo = (t, season, episode) => seasonsOf(t).slice(0, season - 1).reduce((a, n) => a + n, 0) + episode;
function showAt(t, p){
  const c = seasonsOf(t); let s = 0, e = p || 0;
  while (s < c.length - 1 && e > c[s]) e -= c[s++];
  return {season: s + 1, episode: e, of: c[s]};
}
/* A show that's still running can't be finished yet. Whoever has seen every episode that's out is caught up. */
const stillOn = t => isTV(t) && t["Ended"] === false;
const outNow = t => stillOn(t) && t["Aired"] || null;
const newEpisodes = (e, t) => e["Status"] === "Caught Up" && e["Progress"] != null ? Math.max(0, outNow(t) - e["Progress"]) : 0;
/* The number that means "finished". Hours never do: the main story's length is only an estimate. */
const endOf = (e, t) => inHours(e, t) || stillOn(t) ? null : t["Unit"] === "%" ? 100 : t["Total"];
function progressText(e, t){
  const p = e["Progress"], tot = t["Total"], unit = t["Unit"] || (S.set && S.set.units[t["Media Type"]]) || "";
  if (seasonsOf(t).length) { const at = showAt(t, p); return p == null ? "—" : `Season ${at.season}, Ep. ${at.episode} of ${at.of}`; }
  if (inHours(e, t)) { const h = t["Hours (Main)"]; return p == null ? "—" : h && p <= h ? `${p} of ${hoursText(h)}` : hoursText(p); }
  if (unit === "%") return p == null ? "—" : p + "%";
  const short = {chapters:"Ch.", episodes:"Ep.", minutes:"Min.", pages:"p."}[unit] || unit;
  if (p == null && tot == null) return "—";
  return `${short} ${p ?? 0}${tot ? " of " + tot : ""}`;
}
function progressPct(e, t){ const p = e["Progress"], tot = inHours(e, t) ? t["Hours (Main)"] : endOf(e, t) || outNow(t); return p != null && tot ? Math.max(0, Math.min(100, p / tot * 100)) : null; }
/* ----- margin notes: short, dated lines about a title, each with where the person was when they wrote it ----- */
const linesOf = e => S.lines.get(e["Entry ID"]) || [];
const LINE_MOST = 280;   // characters in a quick line. The window for changing one takes more.
/* Where someone is, short enough for the margin: "41%", "S2 E5", "Ch. 12". */
function placeOf(e, t = titleOf(e)){
  const st = e["Status"], p = e["Progress"], unit = t["Unit"] || S.set.units[t["Media Type"]] || "";
  if (st === "Finished") return runsOf(e).some(r => r["Status"] === "In Progress") ? againWords(t["Media Type"])[0] : "Done";
  if (!p) return st === "Dropped" ? label(st, t["Media Type"]) : "Start";
  if (seasonsOf(t).length) { const at = showAt(t, p); return `S${at.season} E${at.episode}`; }
  if (inHours(e, t)) return p + (p === 1 ? " hr" : " hrs");
  if (unit === "%") return p + "%";
  return `${{chapters: "Ch.", episodes: "Ep.", minutes: "Min.", pages: "p."}[unit] || unit} ${p}`.trim();
}
/* The same place in a sentence: " at 41%". Nothing for the ones that aren't a number. */
function atPlace(e){
  const t = titleOf(e), p = e["Progress"], unit = t["Unit"] || S.set.units[t["Media Type"]] || "";
  if (e["Status"] === "Finished" || !p) return "";
  if (seasonsOf(t).length) { const at = showAt(t, p); return ` at season ${at.season}, episode ${at.episode}`; }
  if (inHours(e, t)) return " at " + hoursText(p);
  return unit === "%" ? ` at ${p}%` : ` at ${({chapters: "chapter", episodes: "episode", minutes: "minute", pages: "page"}[unit] || unit)} ${p}`;
}
const lineRow = (e, box, t) => box && box.value.trim() ? {id: box.dataset.id = box.dataset.id || rid("n-", 6), entry_id: e["Entry ID"], place: placeOf(e, t), line: box.value.trim(), spoilers: !!($(box.id + "-sp") || {}).checked, written_at: new Date().toISOString(), ...(box.id === "lineNew" && quoting ? {quote: true, said_by: v2("lineBy") || null} : {})} : null;
const v2 = id => { const x = $(id); return x ? x.value.trim() : ""; };
const lineDay = n => { const d = n.written_at && dayOf(new Date(n.written_at)); return !d ? "Earlier note" : d === today() ? "Today" : d.slice(0, 4) === today().slice(0, 4) ? shortDate(d) : fmtDate(d); };
/* What's typed in a line box and not saved yet, by entry. Every box for that title starts with it, so it isn't lost on the way from one to the other. */
const typed = new Map();
const LINES_SHOWN = 5;   // on a title page, until "Show all" is chosen
let allLines = "";   // the entry whose lines are all showing
let quoting = false, typedBy = "";   // the box on a title page is for a quote, and who said it
const lineHTML = (n, own) => { const words = `<span class="at">${esc(n.place || "")}</span> <span class="tx">${esc(n.line)}</span> <small>${esc(lineDay(n))}${n.said_by ? `<span>Said by ${esc(n.said_by)}</span>` : ""}${n.spoilers && notesShared() ? `<b>Has spoilers</b>` : ""}${own ? `<u>Edit</u>` : ""}</small>`; return `<li${n.quote ? ` class="qt"` : ""}>${own ? `<button type="button" data-line="${esc(n.id)}">${words}</button>` : `<div>${words}</div>`}</li>`; };
/* ----- how far, day by day -----
   The database keeps every change of progress (progress_steps). They're read when a title's page or the full history opens, and only their owner has them.
   TRAIL: entry id -> its steps, oldest first. trailAt: which reading of the log they go with, by entry id, or "" for all of them at once. */
const TRAIL = new Map(), trailAt = new Map();
async function readTrail(id, again){
  if (!S.loaded || !DB.prof || !canEdit() || String(id).startsWith(NEW) || trailAt.get(id) === shown && !again) return;
  const turn = shown; trailAt.set(id, turn);
  let rows;
  try { rows = await allRows(() => { const q = SB.from("progress_steps").select(id ? "*" : "*, entries!inner(profile_id)", EXACT); return (id ? q.eq("entry_id", id) : q.eq("entries.profile_id", DB.prof.id)).order("saved_at").order("entry_id"); }); }
  catch (err) { console.warn("steps", err); trailAt.delete(id); return; }   // the page is fine without them
  if (trailAt.get(id) !== turn) return;
  const was = JSON.stringify(id ? TRAIL.get(id) || [] : [...TRAIL]);
  if (id) TRAIL.set(id, rows); else { TRAIL.clear(); rows.forEach(r => TRAIL.set(r.entry_id, [...TRAIL.get(r.entry_id) || [], r])); }
  if (was === JSON.stringify(id ? rows : [...TRAIL])) return;
  if (id && S.cur === id) paintTrail(); else if (!id && S.view === "history") renderHistory();
}
const VERB = {"Video Game": "Played", "Book": "Read", "Manga": "Read"};
const unitNow = (e, t) => e["Progress Unit"] || progUnit(t);
/* One row for each day: {d, from, to, n (how much), unit, rows (its steps), key}, oldest first. Starting over begins a new row, and a day that ends
   where it began has none. The number a title came into the log with isn't progress, except the first chapter or episode.
   The step that finished a title counts on the day it was finished, not the day that was saved. When that day isn't known, or the whole title
   was marked in one go, it's left out: the finish itself says it. */
function daysOf(e){
  const rows = TRAIL.get(e["Entry ID"]) || [], out = [], fin = e["Status"] === "Finished" ? rows.findLast(r => r.status === "Finished" && Number(r.after) > 0) : null;
  rows.forEach(r => {
    const to = Number(r.after), one = r.before == null && to === 1 && ["chapters", "episodes"].includes(r.unit), from = one ? 0 : r.before == null ? null : Number(r.before);
    if (from == null || to === 0) return;
    let d = dayOf(new Date(r.saved_at));
    if (r === fin) { d = dateOnly(e["Finished"]); if (!d || from === 0) return; }
    const last = out[out.length - 1];
    if (last && last.d === d && last.unit === r.unit && last.to === from) { last.to = to; last.rows.push(r); } else out.push({d, from, to, unit: r.unit, rows: [r]});
  });
  return out.map(x => ({...x, n: tenth(x.to - x.from), key: e["Entry ID"] + " " + x.rows[x.rows.length - 1].saved_at})).filter(x => x.n).sort((a, b) => a.d.localeCompare(b.d));
}
const tenth = n => Math.round(n * 10) / 10;
const ONE_OF = {chapters: "chapter", episodes: "episode", pages: "page", minutes: "minute", hours: "hour"};
const count = (n, unit) => unit === "%" ? n + "%" : plural(n, ONE_OF[unit] || unit, unit);
/* The end of a day, as the margin has it: "Ch. 95", "S2 E5", "12 hrs". */
const dayPlace = (x, t) => placeOf({"Status": "In Progress", "Progress": x.to, "Progress Unit": x.unit === "hours" ? "hours" : ""}, {...t, "Unit": x.unit === "hours" ? "%" : x.unit}) ;
const daySays = x => x.n < 0 ? `Corrected, was ${x.unit === "%" ? x.from + "%" : x.from}` : x.unit === "%" ? `Up from ${x.from}%` : count(x.n, x.unit);
/* What was read or watched that day, for the full history: "ch. 81 to 95", "S1 E3 to E5", "2 hours". */
function spanOf(x, t){
  const a = Math.min(Math.floor(x.from) + 1, x.to), one = a === x.to;
  if (x.unit === "%") return `${x.from} to ${x.to}%`;
  if (x.unit === "episodes" && seasonsOf(t).length) { const f = showAt(t, a), l = showAt(t, x.to); return `S${f.season} E${f.episode}` + (one ? "" : ` to ${f.season === l.season ? "" : `S${l.season} `}E${l.episode}`); }
  const short = {chapters: "ch.", episodes: "ep.", pages: "p."}[x.unit];
  return !short ? count(x.n, x.unit) : `${short} ${one ? x.to : `${a} to ${x.to}`}`;
}
/* The total above a month of the full history. A percentage can't be added up. */
function stepSum(rows){
  const sum = {}; rows.forEach(({day: x}) => { if (x && ONE_OF[x.unit]) sum[x.unit] = (sum[x.unit] || 0) + x.n; });
  const parts = ["chapters", "pages", "episodes", "hours", "minutes"].filter(k => sum[k] > 0).map(k => count(tenth(sum[k]), k) + (k === "hours" ? " of games" : k === "minutes" ? " of movies" : ""));
  return parts.length ? `<p class="msum">${esc(andList(parts))}</p>` : "";
}
/* Small marks on the ruler where each day ended, since the last time it was started over. A day with a note has a violet one. */
const MARKS_MOST = 60;
function marksHTML(e, t){
  const unit = unitNow(e, t), full = unit === "hours" ? t["Hours (Main)"] : endOf(e, t) || outNow(t), all = daysOf(e).filter(x => x.unit === unit), noted = new Set(linesOf(e).filter(n => n.written_at).map(n => dayOf(new Date(n.written_at))));
  const since = all.findLastIndex((x, i) => i && x.from < all[i - 1].to && x.from === 0), on = all.slice(Math.max(0, since)).filter(x => full && x.to <= full).slice(-MARKS_MOST);
  return on.length ? `<span class="marks own">${on.map(x => `<i${noted.has(x.d) ? ` class="n"` : ""} style="left:${Math.round(x.to / full * 1000) / 10}%"></i>`).join("")}</span>` : `<span class="marks"></span>`;
}
/* The day someone is fixing: {key, a, b}, with a and b as they're typed. */
let FIX = null;
const dayBy = key => { const e = byId(key.slice(0, key.indexOf(" "))), all = e ? daysOf(e) : [], x = all.find(x => x.key === key); return x && {e, t: titleOf(e), x, last: x === all[all.length - 1] && x.unit === unitNow(e, titleOf(e))}; };
const startFix = key => { const w = dayBy(key); return w && {key, a: String(w.x.from), b: String(w.x.to)}; };
function dayHTML(e, x){
  const t = titleOf(e), day = x.d === today() ? "Today" : x.d.slice(0, 4) === today().slice(0, 4) ? shortDate(x.d) : fmtDate(x.d);
  if (!FIX || FIX.key !== x.key) return `<li class="st"><button type="button" data-day="${esc(x.key)}" aria-label="${esc(`${day}: ${dayPlace(x, t)}, ${daySays(x)}. Fix or remove`)}"><span class="at">${esc(dayPlace(x, t))}</span> <span class="tx">${esc(daySays(x))}</span> <small>${esc(day)}</small></button></li>`;
  const c = x.unit === "episodes" ? seasonsOf(t) : [], pick = (id, k, name) => `<select id="${id}" data-fix="${k}" aria-label="${name}"><option value="0"${FIX[k] === "0" ? " selected" : ""}>The start</option>${c.map((n, s) => `<optgroup label="Season ${s + 1}">${Array.from({length: n}, (_, i) => { const p = episodesTo(t, s + 1, i + 1); return `<option value="${p}"${String(p) === FIX[k] ? " selected" : ""}>S${s + 1} E${i + 1}</option>`; }).join("")}</optgroup>`).join("")}</select>`;
  const box = (id, k, name) => c.length ? pick(id, k, name) : `<input id="${id}" data-fix="${k}" inputmode="decimal" autocomplete="off" aria-label="${name}" value="${esc(FIX[k])}">`;
  return `<li class="fx"><form class="fixrow" data-fixday><p>${esc(day)}</p><div>From ${box("fixFrom", "a", "Where that day began")} to ${box("fixTo", "b", "Where that day ended")} ${c.length ? "" : esc(x.unit === "%" ? "percent" : x.unit)}</div>
   <div><button class="btn act" id="fixSave" type="button">Save</button><button class="btn" id="fixGone" type="button">Remove this day</button><button class="btn ghost" id="fixNo" type="button">Cancel</button></div></form></li>`;
}
/* Saves or removes the day in FIX. For the newest day the title itself moves along, so the two always agree. A finished title stays finished. */
async function saveDay(btn, gone){
  const w = FIX && dayBy(FIX.key); if (!w) return;
  const {e, t, x, last} = w, a = num(FIX.a), b = num(FIX.b), end = endOf(e, t), open = e["Status"] !== "Finished", id = e["Entry ID"], name = {chapters: "chapter", episodes: "episode", pages: "page"}[x.unit] || "number";
  if (!gone) {
    if (a == null || b == null || a < 0) return toast("Type two numbers, such as 80 and 95.");
    if (b <= a) return toast("The second number has to be higher than the first. To take the day off, choose Remove this day.");
    if (end && b > end) return toast(`This one ends at ${name} ${end}.`);
    if (open && last && end && b >= end) return toast("That’s the end of it. Use Update progress to finish it.");
    if (a === x.from && b === x.to) { FIX = null; return paintTrail(`[data-day="${CSS.escape(x.key)}"]`); }
  }
  const at = x.rows[x.rows.length - 1], was = e["Progress"], old = x.rows.map(({saved_at, before, after, unit, status}) => ({saved_at, before, after, unit, status}));
  const call = async (gone, steps, place) => {
    const {data, error} = await SB.rpc("set_steps", {which: id, gone, steps, place: open && last ? place : null});
    if (error) throw error; if (!data) throw {code:"tool_error", message:"That day isn’t there anymore. Try reloading the page."};
    await Promise.all([saved(), readTrail(id, true)]); render();
  };
  btn.disabled = true; btn.textContent = gone ? "Removing…" : "Saving…";
  try {
    await call(old.map(r => r.saved_at), gone ? [] : [{saved_at: at.saved_at, before: a, after: b, unit: x.unit, status: at.status}], gone ? x.from : b);
    FIX = null; paintTrail("lineNew");
    toast(gone ? "Day removed." : "Saved.", async () => { try { await call([at.saved_at], old, was); toast("It’s back as it was."); } catch (err) { toast(errText(err)); } }, 20000);
  } catch (err) { toast(errText(err)); btn.disabled = false; btn.textContent = gone ? "Remove this day" : "Save"; }
}
/* Remembers the box someone is typing in, and gives back a function that puts them there again once the page has been drawn. */
function keepCaret(){
  const box = document.activeElement, id = box && box.id, at = box && ["INPUT", "TEXTAREA"].includes(box.tagName) && box.type !== "checkbox" ? [box.selectionStart, box.selectionEnd] : null;
  return () => { const x = id && $("detail").contains($(id)) && $(id); if (!x || !at) return; x.focus({preventScroll: true}); if (at[0] != null) x.setSelectionRange(...at); };
}
/* Draws the days, the lines and the marks again. to: what gets the focus, by id or selector. */
function paintTrail(to){
  const e = S.cur && byId(S.cur), box = $("lines"); if (!e || !box) return;
  const back = keepCaret(), sp = $("lineNew-sp") && $("lineNew-sp").checked, marks = $("detail").querySelector(".ruler .marks");
  box.outerHTML = linesHTML(e); if (marks) marks.outerHTML = marksHTML(e, titleOf(e));
  if (sp && $("lineNew-sp")) $("lineNew-sp").checked = true;
  const x = to && ($(to) || to.includes("[") && $("lines").querySelector(to)); if (x) { x.focus({preventScroll: true}); x.scrollIntoView({block: "nearest"}); } else back();
}
/* The days and the lines together, newest first. Lines come before the day's own row, and the ones without a date come last. */
function linesHTML(e){
  const own = canEdit(), id = e["Entry ID"], lines = linesOf(e), days = own ? daysOf(e).filter(x => x.n > 0 || x.unit === unitNow(e, titleOf(e))) : [], at = atPlace(e);
  const key = n => n.written_at ? dayOf(new Date(n.written_at)) + " 1 " + n.written_at : "", all = [...lines.map(n => [key(n), lineHTML(n, own)]), ...days.map(x => [x.d + " 0 " + x.key, () => dayHTML(e, x)])].sort((a, b) => b[0].localeCompare(a[0]));
  const open = allLines === id || FIX && days.some(x => x.key === FIX.key) && all.findIndex(x => x[0].endsWith(" 0 " + FIX.key)) >= LINES_SHOWN, few = open ? all : all.slice(0, LINES_SHOWN), draw = x => typeof x === "string" ? x : x();
  const box = `<input class="typ" id="lineNew" maxlength="${LINE_MOST}" autocomplete="off" enterkeyhint="done" aria-label="${quoting ? "Add a quote" : "Add a line"}${esc(at)}" placeholder="${quoting ? "Type the line to keep" : `Add a line${at ? " at " + esc(placeOf(e)) : ""}`}" value="${esc(typed.get(id) || "")}">`;
  const first = days[0], verb = {"Video Game": "played", "Book": "read", "Manga": "read"}[titleOf(e)["Media Type"]] || "watched", since = first && first.from > 0 && few.length === all.length;
  const said = !all.length ? "Each line is kept with the date and where you were. " : !since ? "" : first.d === today() ? `From now on, each step is kept here with its date. What you ${verb} before today wasn’t saved step by step. ` : `Steps are kept since ${first.d.slice(0, 4) === thisYear() ? shortDate(first.d) : fmtDate(first.d)}. What you ${verb} before that wasn’t saved step by step. `;
  const who = notesShared() ? `Anyone who opens your log can read ${days.length ? "your notes. The days are only for you" : "these"}.` : "Only you can see these.";
  return `<section class="notes" id="lines"><h2>${days.length ? "Along the way" : "Margin notes"}</h2>
   ${own ? `<div class="kinds" role="group" aria-label="What are you adding?">${[["n", "A note"], ["q", "A quote"]].map(([k, l]) => `<button type="button" data-lkind="${k}" aria-pressed="${quoting === (k === "q")}">${l}</button>`).join("")}</div>
   <form class="addline" data-addline="${esc(id)}">${box}<button class="btn act">Add</button>${quoting ? `<input class="typ by2" id="lineBy" maxlength="80" autocomplete="off" enterkeyhint="done" aria-label="Who said it" placeholder="Who said it, if you like" value="${esc(typedBy)}">` : ""}${notesShared() ? spoilTick("lineNew") : ""}</form>` : ""}
   ${all.length ? `<ul class="mlines">${few.map(x => draw(x[1])).join("")}</ul>${few.length < all.length ? `<button class="lnk" id="allLines">Show all ${all.length} ${days.length ? "entries" : "lines"}</button>` : ""}` : own ? "" : `<p class="muted" style="margin:6px 0 0">No notes yet.</p>`}
   ${own ? `<p class="empty-note">${said}${days.length ? "Tap a day to fix it. " : ""}${who}</p>` : ""}</section>`;
}
const spoilTick = id => `<label class="chk sptick"><input type="checkbox" id="${id}-sp">This line has spoilers</label>`;
/* Saves what's in a line box on its own. place: the entry as it is or will be, for the margin. */
async function saveLine(e, row, said = "Written in the margin."){
  typed.set(e["Entry ID"], row.line);   // still there if it doesn't save
  try { await keepLine(row); if (typed.get(e["Entry ID"]) === row.line) typed.delete(e["Entry ID"]); await saved(); render(); if (said) toast(said); return true; }
  catch (err) { toast("Your line didn’t save: " + errText(err)); return false; }
}
async function addLine(form){
  const e = byId(form.dataset.addline), box = $("lineNew"), row = lineRow(e, box), b = form.querySelector("button"); if (!row) return box.focus();
  b.disabled = true; b.textContent = "Adding…";
  if (await saveLine(e, row, quoting ? "Quote kept." : undefined)) { typedBy = ""; if ($("lineBy")) $("lineBy").value = ""; if ($("lineNew")) $("lineNew").focus({preventScroll: true}); }
  else { b.disabled = false; b.textContent = "Add"; }
}
/* "Add a line", next to Undo after a step on Home. Its box stays at the bottom of the page until the line is saved, also if the person steps again. */
let jotFor = "";
const lineButton = id => jotFor === id ? null : ["Add a line", () => openJot(id)];
function openJot(id){
  const box = S.cur === id && $("lineNew"); if (box) { box.scrollIntoView({block: "center"}); return box.focus({preventScroll: true}); }
  const e = byId(id); if (!e) return;
  jotFor = id;
  $("jot").innerHTML = `<form aria-label="A margin note about ${esc(titleOf(e)["Title"])}"><label for="jotIn" id="jotSay"></label><input class="typ" id="jotIn" maxlength="${LINE_MOST}" autocomplete="off" enterkeyhint="done" value="${esc(typed.get(id) || "")}">${notesShared() ? spoilTick("jotIn") : ""}<div><button type="button" id="jotNo">Cancel</button><button class="keep">Save line</button></div></form>`;
  $("jot").hidden = false; paintJot(); $("jotIn").focus({preventScroll: true});
}
function closeJot(){ jotFor = ""; $("jot").hidden = true; $("jot").innerHTML = ""; }
/* On the title's own page there's a box already, and what was typed is in it. */
function paintJot(){
  const e = jotFor && byId(jotFor); if (jotFor && (!e || S.cur === jotFor)) return closeJot();
  if (e) $("jotSay").textContent = `How’s it going${atPlace(e)}?`;
}
async function saveJot(){
  const e = byId(jotFor), row = lineRow(e, $("jotIn")), b = $("jot").querySelector(".keep"); if (!row) return $("jotIn").focus();
  b.disabled = true; b.textContent = "Saving…";
  if (await saveLine(e, row)) return closeJot();
  if (jotFor) { b.disabled = false; b.textContent = "Save line"; }
}
$("jot").addEventListener("submit", ev => { ev.preventDefault(); saveJot(); });
$("jot").addEventListener("input", ev => { if (ev.target.id === "jotIn") typed.set(jotFor, ev.target.value); });
$("jot").addEventListener("click", ev => { if (ev.target.id === "jotNo") { typed.delete(jotFor); closeJot(); } });
$("jot").addEventListener("keydown", ev => { if (ev.key === "Escape") { ev.stopPropagation(); typed.delete(jotFor); closeJot(); } });
$("detail").addEventListener("submit", ev => { ev.preventDefault(); if (ev.target.dataset.addline) addLine(ev.target); if (ev.target.id === "pagesForm") savePages(); });
$("detail").addEventListener("input", ev => { const t = ev.target; if (t.id === "lineNew") typed.set(S.cur, t.value); if (t.id === "lineBy") typedBy = t.value; if (FIX && t.dataset.fix) FIX[t.dataset.fix] = t.value; });
$("detail").addEventListener("change", ev => { const t = ev.target; if (FIX && t.dataset.fix) FIX[t.dataset.fix] = t.value; });
/* Changing a line: its words, where they were, and the spoiler mark. The date stays. */
const lineById = id => DB.lin.find(n => n.id === id);
function lineDialog(n){
  const e = byId(n.entry_id); if (!e) return;
  openDlg(`<form method="dialog" data-keep="line:${esc(n.id)}">${dlgHead(n.quote ? "Edit this quote" : "Edit your line", `${esc(titleOf(e)["Title"])}. ${n.written_at ? "Written " + esc(fmtDate(dayOf(new Date(n.written_at)))) : "Earlier note"}`)}
  <div class="db">${lineSpoil(`<label class="f">${n.quote ? "The quote" : "Your line"}<textarea class="typ" id="m-text" rows="3" placeholder=" ">${esc(n.line)}</textarea></label>`, "m-text", n.spoilers)}
   <div><p class="lab">What is it?</p>${seg("mkind", [["n", "A note"], ["q", "A quote"]], n.quote ? "q" : "n")}</div>
   <label class="f" id="m-byWrap"${n.quote ? "" : " hidden"}>Who said it<input id="m-by" maxlength="80" autocomplete="off" value="${esc(n.said_by || "")}"></label>
   <label class="f">Where you were<input id="m-place" maxlength="20" autocomplete="off" value="${esc(n.place || "")}"></label></div>
  <div class="df"><button type="button" class="lnk del first" data-delline="${esc(n.id)}">${TRASH}Remove line</button><button class="btn ghost" value="cancel">Cancel</button><button type="button" class="btn" id="saveLine" data-id="${esc(n.id)}">Save line</button></div></form>`);
}
const lineSpoil = (field, id, on) => notesShared() ? withSpoil(field, id + "-sp", on, "This line has spoilers", true) : field;
async function saveLineEdit(btn){
  const n = lineById(btn.dataset.id), text = v("m-text"), sp = $("m-text-sp"); if (!n) return closeDlg();
  if (!text) { toast("Write something, or remove the line."); return $("m-text").focus(); }
  btn.disabled = true; btn.textContent = "Saving…";
  try {
    const {data, error} = await SB.from("margin_notes").update({line: text, place: v("m-place") || null, quote: segVal("mkind") === "q", said_by: segVal("mkind") === "q" ? v("m-by") || null : null, ...(sp ? {spoilers: sp.checked} : {})}).eq("id", n.id).select("id");
    if (error) throw error;
    if (!data.length) throw {code:"tool_error", message:"That line isn’t there anymore. Try reloading the page."};
    LNDraft.forget("line:" + n.id); await saved(); render(); closeDlg(); toast("Saved.");
  } catch (err) { toast(errText(err)); btn.disabled = false; btn.textContent = "Save line"; }
}
/* One line goes without a question, because Undo brings it back the same. */
async function removeLine(btn){
  const n = lineById(btn.dataset.delline); if (!n) return closeDlg();
  btn.disabled = true;
  try {
    const {error} = await SB.from("margin_notes").delete().eq("id", n.id); if (error) throw error;
    LNDraft.forget("line:" + n.id); await saved(); render(); closeDlg();
    const {entries: _, ...row} = n;
    toast("Line removed.", async () => { try { await keepLine(row); await saved(); render(); toast("Your line is back."); } catch (err) { toast(errText(err)); } }, 20000);
  } catch (err) { toast(errText(err)); btn.disabled = false; }
}
const runtime = m => m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? " " + (m % 60) + " min" : ""}` : `${m} min`;
function lengthText(t){
  if (t["Media Type"] === "Movie") return t["Total"] ? `${t["Length"] ? t["Length"] + ", " : ""}${runtime(t["Total"])}` : (t["Length"] || "—");
  if (t["Media Type"] === "Video Game") return t["Hours (Main)"] ? `${t["Length"] ? t["Length"] + ", " : ""}${t["Hours (Main)"]} h main${t["Hours (100%)"] ? ", " + t["Hours (100%)"] + " h full" : ""}` : (t["Length"] || "—");
  if (seasonsOf(t).length) return `${plural(seasonsOf(t).length, "season")}, ${plural(t["Total"], "episode")}`;
  return t["Total"] ? `${t["Length"] ? t["Length"] + ", " : ""}${t["Total"]} ${t["Unit"]}` : (t["Length"] || (t["Media Type"] === "Book" || isTV(t) ? "—" : "Still running"));
}
function deckFor(e, t){
  const st = e["Status"], name = NOUN[t["Media Type"]] || "title";
  if (st === "In Progress") { const p = progressText(e, t); return p === "—" ? "In progress." : `At ${p}.`; }
  if (st === "Planned") return `On the shelf${e["Up Next"] ? ", number " + (queueOf(mineAll()).findIndex(x => x["Entry ID"] === e["Entry ID"]) + 1 || e["Up Next"]) + " in the queue" : ""}.`;
  if (st === "Wishlist") return `On the wishlist${e["Store"] ? ", to buy from " + e["Store"] : ""}.`;
  if (st === "Coming Soon") { const d = daysUntil(t["Release Date"]); return t["Release Date"] && t["Release Date"] !== "TBA" ? `Out ${fmtDate(t["Release Date"])}${d != null && d >= 0 ? ", in " + d + (d === 1 ? " day" : " days") : ""}.` : "Release date to be announced."; }
  if (st === "On Hold") { const p = progressText(e, t); return p === "—" ? "On hold." : `Paused at ${p}.`; }
  if (st === "Caught Up" && newEpisodes(e, t)) { const n = newEpisodes(e, t); return `${plural(n, "new episode")} ${n === 1 ? "is" : "are"} out since you caught up.`; }
  if (st === "Caught Up" && t["Ended"]) return "Caught up, and the show has ended. You can mark it as finished.";
  if (st === "Caught Up") return t["Next Release"] ? `Caught up. ${t["Next Part"] || "The next part"} arrives ${fmtDate(t["Next Release"])}.` : "Caught up and waiting for more.";
  if (st === "Finished") return /^\d{4}(-\d\d)?$/.test(e["Finished"] || "") ? `Finished in ${fmtDate(e["Finished"])}.` : `Finished${e["Finished"] ? " " + fmtDate(e["Finished"]) : ""}.`;
  if (st === "Dropped") return "Set aside for good.";
  return `A ${name} in the library.`;
}

/* ---------- small pieces ---------- */
const MKEY = {"All":"All","Video Game":"Game","Movie":"Movie","TV Series":"TV","Book":"Book","Manga":"Manga","Anime":"Anime"};
const MCOL = {"Video Game":"#77A3D8","Movie":"#7964AE","TV Series":"#DE8F84","Book":"#A1CCDB","Manga":"#7DB88F","Anime":"#D1A255"};
const mcol = m => MCOL[m] || "#CFD5DE";
const stamp = r => r == null ? "" : `<span class="stamp" aria-label="${esc(r)} out of 10">${esc(r)}/10</span>`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + "s")}`;
const MNOUN = {"Video Game":["game","games"],"Movie":["movie","movies"],"TV Series":["TV show","TV shows"],"Book":["book","books"],"Manga":["manga","manga"],"Anime":["anime","anime"]};
function mediaCount(list){
  const c = {}; list.forEach(e => { const m = titleOf(e)["Media Type"]; c[m] = (c[m] || 0) + 1; });
  const parts = Object.entries(c).sort((a, b) => b[1] - a[1]).map(([m, n]) => { const w = MNOUN[m] || ["title","titles"]; return n === 1 ? (w[0] === "anime" || w[0] === "manga" ? "1 " + w[0] : "a " + w[0]) : n + " " + w[1]; });
  return parts.length < 2 ? (parts[0] || "nothing") : parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1];
}
const dateOnly = s => /^\d{4}-\d\d-\d\d/.test(s || "") ? String(s).slice(0, 10) : "";
const shortDate = s => { const d = dateOnly(s); if (!d) return ""; const [y, m, dd] = d.split("-").map(Number); return new Date(y, m - 1, dd).toLocaleDateString(undefined, {month:"short", day:"numeric"}); };
const coverBox = (t, extra = "", wide) => `<span class="pp" style="--m:${mcol(t["Media Type"])}">${extra}<span class="pic" data-pic-of="${esc(t["Title ID"])}">${picHTML(t, wide)}</span></span>`;
/* On Home and in the Library, a ribbon on the cover is as long as the progress. Without a known total there's no telling how long
   it should be, so then there is none. */
const ribbonAt = (e, t) => { const p = progressPct({...e, "Progress": e["Progress"] ?? 0}, t); return p == null ? null : p / 100; };
function ribbonCover(e, extra, over = ""){
  const t = titleOf(e), st = e["Status"], p = st === "In Progress" || st === "On Hold" ? ribbonAt(e, t) : null;
  return `<span class="cv" style="--m:${mcol(t["Media Type"])}">${coverBox(t, extra)}${e.Example ? `<span class="exmark">Example</span>` : ""}${p == null ? "" : `<span class="rib${st === "On Hold" ? " hold" : ""}" data-rib="${esc(e["Entry ID"])}" style="--p:${p}" aria-hidden="true"><i></i></span>`}${over}</span>`;
}
const setCtx = arr => { S.ctx = arr.map(e => e["Entry ID"]); };
const byId = id => S.entries.find(e => e["Entry ID"] === id);
/* A title from the catalog has a page too, before it's in the log. There it goes by "new:" and its title id, in the place of an entry's id,
   and gets a stand-in for the entry. Once it's logged, the same id leads to the real one. */
const NEW = "new:";
const asEntry = titleId => mineAll().find(e => e["Title ID"] === titleId) || {"Entry ID": NEW + titleId, "Title ID": titleId, New: true};
const pageOf = id => byId(id) || (String(id).startsWith(NEW) && S.titles.has(id.slice(NEW.length)) ? asEntry(id.slice(NEW.length)) : undefined);
const thisYear = () => String(new Date().getFullYear());
const finishedIn = (e, yr) => e["Status"] === "Finished" && String(e["Finished"] || "").startsWith(yr);
/* The backlog is everything someone has but hasn't finished: planned, on the desk or on hold. A wishlist title isn't theirs yet, one that's
   coming soon can't be started, and after catching up there's nothing left to watch or read. */
const inBacklog = e => ["Planned", "In Progress", "On Hold"].includes(e["Status"]);
/* The day a title was logged, where the person is. Exactly midnight means that only the day was known. */
const addedDay = e => !e["Added"] ? "" : /T00:00:00(\.0+)?(Z|[+-]00:?00)?$/.test(e["Added"]) ? dateOnly(e["Added"]) : dayOf(new Date(e["Added"]));

/* ---------- header ---------- */
function renderHeader(){
  const mem = S.set ? S.set.members : [];
  const pb = $("pBtn"), ps = pageStyle(DB.prof && DB.prof.page_style, S.me);
  pb.querySelector("span").textContent = ps.initials; pb.className = "pbtn " + stampClass(ps);
  pb.setAttribute("aria-label", S.me || !S.loaded ? "Your profile" : S.canWrite === false ? "About this page" : "Start your log"); pb.title = pb.getAttribute("aria-label");
  if (S.view === "profile" && S.me) pb.setAttribute("aria-current", "page"); else pb.removeAttribute("aria-current");
  /* on a phone the profile is the menu bar's last tab, and Goals sits at the top of the page, next to search */
  const tp = $("t-profile"), gb = $("goalsBtn");
  tp.querySelector("i").className = "pstamp " + stampClass(ps); tp.querySelector("b").textContent = ps.initials; tp.querySelector("span").textContent = S.me || !S.loaded ? "Profile" : pb.title;
  tp.setAttribute("aria-selected", ["profile", "stats", "notes"].includes(S.view) || (S.view === "history" && HIST.from === "profile"));
  if (["goals", "recap", "best"].includes(S.view)) gb.setAttribute("aria-current", "page"); else gb.removeAttribute("aria-current");
  $("addBtn").hidden = $("findBtn").hidden = !canEdit();
  ["home","library","reviews","goals"].forEach(k => $("t-" + k).setAttribute("aria-selected", S.view === k || (k === "goals" && ["recap", "best"].includes(S.view)) || (k === "home" && S.view === "history" && !HIST.from) || (k === "library" && ["browse", "lists", "list"].includes(S.view))));
  VIEWS.forEach(k => { $("v-" + k).hidden = S.view !== k; });
  $("main").classList.toggle("first", S.view === "home" || (S.view === "history" && !HIST.from));
  $("mediaBar").hidden = ["goals", "profile", "recap", "browse", "lists", "list", "stats", "notes", "best"].includes(S.view) || !S.me;
  $("mediaBar").innerHTML = mediaButtons();
}
const mediaButtons = (all = "Everything") => MEDIA.map(([k, l]) => `<button class="m-${MKEY[k]}" data-media="${esc(k)}" aria-pressed="${S.media === k}">${esc(k === "All" ? all : l)}</button>`).join("");
const mediaRow = () => `<div class="ph-only ph-meds${S.media === "All" ? "" : " one"}" role="group" aria-label="Show one medium">${mediaButtons("All")}</div>`;

/* ---------- home ---------- */
/* An import brings its own history. What happened before the day it came in isn't news here, and doesn't count for or against the backlog. */
const sinceImport = (e, day) => !e["Imported"] || day >= dayOf(new Date(e["Imported"]));
/* What happened, newest first. whole: for the full history, which also has what happened before an import, one row for the import itself,
   finishes where only the year or the month is known, which come last in it, and each day of progress (see "how far, day by day"). */
function logEvents(all, whole){
  const ev = [], came = new Map();
  all.forEach(e => {
    const t = titleOf(e), m = t["Media Type"], added = addedDay(e);
    const fin = {"Movie":"Watched","Anime":"Finished","Book":"Finished reading","Manga":"Finished reading"}[m] || "Finished";
    const start = {"Movie":"Started watching","TV Series":"Started watching","Anime":"Started watching","Book":"Started reading","Manga":"Started reading"}[m] || "Started";
    if (whole && e["Imported"]) came.set(e["Imported"], [...came.get(e["Imported"]) || [], e]);
    if (added && !(whole && e["Imported"] && added === dayOf(new Date(e["Imported"])))) ev.push({d: added, k: 0, e, text: e["Status"] === "Wishlist" ? "Added to the wishlist:" : "Logged"});
    if (dateOnly(e["Started"])) ev.push({d: dateOnly(e["Started"]), k: 1, e, text: start});
    const f = !["Finished", "Dropped"].includes(e["Status"]) ? "" : dateOnly(e["Finished"]) || (whole && /^\d{4}(-\d\d)?$/.test(e["Finished"] || "") ? e["Finished"] : "");
    if (f) ev.push({d: f, k: 2, e, text: e["Status"] === "Dropped" ? "Dropped" : fin, dropped: e["Status"] === "Dropped", score: e["Rating"]});
    if (dateOnly(e["Review Date"]) && (e["Review"] || e["Rating"] != null) && dateOnly(e["Review Date"]) !== dateOnly(e["Finished"])) ev.push({d: dateOnly(e["Review Date"]), k: 3, e, text: "Reviewed", score: newestScore(e) && newestScore(e).score, quote: e["Review"]});
    else if (f && e["Review"]) ev[ev.length - 1].quote = e["Review"];
    runsOf(e).forEach(r => {
      const end = r["Status"] === "Finished" && (dateOnly(r["Finished"]) || (whole && /^\d{4}$/.test(r["Finished"] || "") ? r["Finished"] : ""));
      if (dateOnly(r["Started"])) ev.push({d: dateOnly(r["Started"]), k: 1, e, text: start + " again:"});
      if (end) ev.push({d: end, k: 2, e, r, text: againWords(m)[1], score: r["Updated Rating"], quote: r["How It's Going"]});
    });
  });
  came.forEach((list, at) => ev.push({d: dayOf(new Date(at)), k: 0, list, text: "Brought in " + mediaCount(list)}));
  if (whole) all.forEach(e => daysOf(e).filter(x => x.n > 0).forEach(x => ev.push({d: x.d, k: 1.5, e, day: x, text: VERB[titleOf(e)["Media Type"]] || "Watched", span: spanOf(x, titleOf(e))})));
  return ev.filter(x => whole || sinceImport(x.e, x.k === 0 ? "" : x.d)).sort((a, b) => b.d.localeCompare(a.d) || b.k - a.k);
}
/* One line of the log. mark: a note in its margin. dot: with its medium's color, for the full history. */
function logRow(x, mark = "", dot){
  const cls = mark ? " noted" : "", kinds = x.list ? [...new Set(x.list.map(e => titleOf(e)["Media Type"]))] : [titleOf(x.e)["Media Type"]];
  return `<div class="d${cls}">${esc(x.d.length === 4 ? x.d : isMonth(x.d) ? monthName(Number(x.d.slice(5))).slice(0, 3) : shortDate(x.d))}</div><div class="e${cls}">${dot ? `<i class="dot" style="background:${kinds.length === 1 ? mcol(kinds[0]) : "var(--muted)"}" aria-hidden="true"></i>` : ""}${esc(x.text)}${x.e ? ` <button data-open="${esc(x.e["Entry ID"])}">${esc(titleOf(x.e)["Title"])}</button>` : ""}${x.span ? ` <span class="pl">${esc(x.span)}</span>` : ""}${x.score != null ? " " + stamp(x.score) : ""}${x.quote ? ` <span class="q">“${esc(x.quote.length > 60 ? x.quote.slice(0, 58).trim() + "…" : x.quote)}”</span>` : ""}</div>${mark ? `<div class="mnote"><span>${esc(mark)}</span></div>` : ""}`;
}
/* Rare notes in the margin of the log, by entry or by the row of a second time: the 10th, 25th, 50th, 75th and 100th title finished in a
   year, then every 50th, and the year's first 10/10. Nothing counts days in a row. A finish with only a year counts first, as in "This year". */
const isRound = n => [10, 25, 50, 75].includes(n) || (n >= 100 && n % 50 === 0);
function milestones(){
  const out = new Map(), count = {}, tens = new Set();
  finishes(mineAll()).filter(e => /^\d{4}/.test(e["Finished"] || "")).sort((a, b) => a["Finished"].localeCompare(b["Finished"]) || a["Added"].localeCompare(b["Added"])).forEach(e => {
    const y = e["Finished"].slice(0, 4), when = y === thisYear() ? "this year" : "in " + y, n = count[y] = (count[y] || 0) + 1, ten = (e.Again ? e.Again["Updated Rating"] : e["Rating"]) === 10 && !tens.has(y);
    const id = e.Again ? e.Again["Replay ID"] : e["Entry ID"];
    if (ten) tens.add(y);
    if (isRound(n)) out.set(id, `${n} finished ${when}!`); else if (ten) out.set(id, `First 10/10 ${when}`);
  });
  return out;
}
/* On the desk: up to three titles show as covers, four or more as a list. Each has one button that adds a step and one that finishes it. */
const DESK_COVERS = 3, DESK_ROWS = 6;
const STEPS = {"%": [5, "+5%"], minutes: [10, "+10 minutes"], chapters: [1, "+1 chapter"], episodes: [1, "+1 episode"], pages: [10, "+10 pages"]};
const stepOf = (e, t) => inHours(e, t) ? [1, "+1 hour"] : STEPS[t["Unit"] || S.set.units[t["Media Type"]]] || [1, "+1"];
const deskSaid = e => { const p = progressText(e, titleOf(e)); return p === "—" ? "Just started" : p; };
const startedOn = e => (dateOnly(e["Started"]).slice(0, 4) === today().slice(0, 4) ? shortDate : fmtDate)(e["Started"]);
const deskLine = e => deskSaid(e) + (e["Started"] ? ", started " + startedOn(e) : "");
/* ----- a nudge: one title that has sat on the desk for a month, untouched for a week -----
   Without a start date it goes by the day the title was added, and says so. There's at most one a week. "Not now" also keeps that title quiet for a month. It's remembered in this browser. */
const NUDGE = {later: {}, id: "", thanks: ""};   // id: the title being nudged. thanks: the one that just got a step.
try { NUDGE.later = JSON.parse(localStorage.getItem("ln-later")) || {}; } catch {}
const daysAgo = s => s ? Math.floor((Date.now() - new Date(/^\d{4}-\d\d-\d\d$/.test(s) ? s + "T12:00" : s)) / 864e5) : 0;
const deskDays = e => daysAgo(dateOnly(e["Started"]) || e["Added"]);
const quietFor = k => (NUDGE.later[k] || 0) > Date.now();
function pickNudge(desk){
  const due = canEdit() && !quietFor("any") ? desk.filter(e => e["Status"] === "In Progress" && deskDays(e) >= 30 && daysAgo(e["Updated"]) >= 7 && !linesOf(e).some(n => n.written_at && daysAgo(n.written_at) < 7) && !quietFor(e["Entry ID"])) : [];
  NUDGE.id = due.length ? due.reduce((a, e) => deskDays(e) > deskDays(a) ? e : a)["Entry ID"] : "";
}
const ONE_MORE = {"%": "One more session?", minutes: "Finish it tonight?", chapters: "One more chapter?", episodes: "One more episode?", pages: "A few more pages?"};
function nudgeHTML(e){
  const id = e["Entry ID"], t = titleOf(e), days = deskDays(e), months = Math.floor(days / 30);
  if (NUDGE.thanks === id) return `<p class="nudge thanks">That’s the spirit.</p>`;
  if (NUDGE.id !== id) return "";
  const more = inHours(e, t) ? "One more hour?" : ONE_MORE[t["Unit"] || S.set.units[t["Media Type"]]] || "One more go?";
  return `<p class="nudge" data-nudge="${esc(id)}">${dateOnly(e["Started"]) ? "On your desk" : "In your log"} for ${days >= 365 ? "over a year" : months === 1 ? "a month" : months + " months"}. ${more}</p>`;
}
const notNow = e => NUDGE.id === e["Entry ID"] && NUDGE.thanks !== NUDGE.id ? `<button class="lnk" data-later="${esc(e["Entry ID"])}" aria-label="Not now, ${esc(titleOf(e)["Title"])}">Not now</button>` : "";
function quietNudges(days){   // days by title, or "any" for all of them. 0 ends it.
  const now = Date.now(); Object.entries(days).forEach(([k, n]) => { NUDGE.later[k] = now + n * 864e5; });
  NUDGE.later = Object.fromEntries(Object.entries(NUDGE.later).filter(x => x[1] > now));
  try { localStorage.setItem("ln-later", JSON.stringify(NUDGE.later)); } catch {}
}
function nudgeLater(id){
  quietNudges({any: 7, [id]: 30}); render();
  const b = [...document.querySelectorAll(`#v-home :is([data-step],[data-where])`)].filter(x => [x.dataset.step, x.dataset.where].includes(id)).find(x => x.offsetParent); if (b) b.focus({preventScroll: true});
}
/* ----- a title finished from the desk stays there with a stamp until the person leaves Home -----
   before: the numbers on the meter until the stamp lands. */
let sendoff = null;   // {id, before, landed, slam}
const sentOff = e => !!sendoff && sendoff.id === e["Entry ID"] && e["Status"] === "Finished";
const clearedStamp = e => sentOff(e) && sendoff.landed ? `<span class="cleared${sendoff.slam ? " slam" : ""}" aria-hidden="true">Cleared</span>` : "";
const lastWords = () => mineAll().some(inBacklog) ? "One fewer in the backlog!" : "The backlog is empty!";
const deskCover = e => ribbonCover(e, "", clearedStamp(e));
/* Under a title on the desk: the nudge and the buttons, or the last words once it's finished. A row has the stamp where its buttons were. */
const deskNote = e => !sentOff(e) ? nudgeHTML(e) : sendoff.landed ? `<p class="nudge thanks">↳ ${lastWords()}</p>` : "";
const deskButtons = (e, row) => !sentOff(e) ? quickButtons(e) : row ? clearedStamp(e) : "";
const deskText = (e, kind) => `<span data-said="${esc(e["Entry ID"])}" data-kind="${kind}">${esc(kind === "line" ? deskLine(e) : deskSaid(e))}</span>`;
function quickButtons(e){
  if (!canEdit()) return "";
  if (asking(e)) return backButtons(e);
  const t = titleOf(e), id = esc(e["Entry ID"]), name = esc(t["Title"]), [kind, step] = seasonsOf(t).length ? ["where", "Set episode"] : ["step", stepOf(e, t)[1]];
  return `<div class="quick"><button class="btn act" data-${kind}="${id}" aria-label="${step}, ${name}">${step}</button>${outNow(t) ? `<button class="btn" data-catchup="${id}" aria-label="Caught up, ${name}">Caught up</button>` : `<button class="btn" data-finish="${id}" aria-label="Finish, ${name}">Finish</button>`}${notNow(e)}</div>`;
}
function deskHTML(desk){
  const id = e => esc(e["Entry ID"]), name = e => esc(titleOf(e)["Title"]);
  if (desk.length > DESK_COVERS) return `<ul class="going" data-row-key="desk">${desk.slice(0, DESK_ROWS).map(e => `<li><button class="pc turns" data-open="${id(e)}" aria-label="Open ${name(e)}">${ribbonCover(e)}</button>
    <div class="gt"><button data-open="${id(e)}">${name(e)}</button><span class="m">${deskText(e, "line")}</span>${deskNote(e)}</div>${deskButtons(e, true)}</li>`).join("")}</ul>${desk.length > DESK_ROWS ? `<button class="lnk" data-see="In Progress">See all ${desk.length} in progress</button>` : ""}`;
  /* a phone shows the newest one large and the others as short rows */
  const [e, ...rest] = desk;
  return `<div class="ph-only ph-desk" data-row-key="desk"><div class="ph-lead"><button class="pc turns" data-open="${id(e)}" aria-label="Open ${name(e)}">${deskCover(e)}</button>
    <div><h3>${name(e)}</h3>${e["Started"] ? `<p>Started ${esc(startedOn(e))}</p>` : ""}<p class="type">${deskText(e, "said")}</p></div>${deskNote(e)}${deskButtons(e)}</div>
   ${rest.map(x => `<div class="ph-going"><button class="ph-row turns" data-open="${id(x)}">${ribbonCover(x)}<span><span class="ln"><b>${name(x)}</b>${deskText(x, "said")}</span></span></button>${deskNote(x)}${deskButtons(x, true)}</div>`).join("")}</div>
   <div class="desk" data-row-key="desk">${desk.map(x => `<div class="deskone"><button class="pc turns" data-open="${id(x)}">${deskCover(x)}<span class="t">${name(x)}</span><span class="m">${deskText(x, "line")}</span></button>${deskNote(x)}${deskButtons(x)}</div>`).join("")}</div>`;
}
/* Redraws one title's numbers in place, so the ribbon slides and the button keeps its focus. */
function paintDesk(e){
  const at = ribbonAt(e, titleOf(e)), of = k => document.querySelectorAll(`#v-home [data-${k}="${CSS.escape(e["Entry ID"])}"]`);
  if (at != null) of("rib").forEach(x => x.style.setProperty("--p", at));
  of("said").forEach(x => { x.textContent = x.dataset.kind === "line" ? deskLine(e) : deskSaid(e); });
  paintJot();
  if (NUDGE.thanks === e["Entry ID"]) { of("nudge").forEach(x => { x.outerHTML = nudgeHTML(e); }); of("later").forEach(x => x.remove()); }
}
/* With the Cloth look on, a cover on the desk turns toward the mouse or finger, and lies flat again after. looks.css does the drawing. */
function tiltCover(ev){
  const b = ev.target.closest && ev.target.closest(".turns"), was = document.querySelector("[data-turning]");
  if (was && was !== b) flatCover(was);
  if (!b || document.documentElement.dataset.look !== "cloth") return;
  const c = b.querySelector(".cv"), r = b.getBoundingClientRect(), part = n => Math.max(-1, Math.min(1, n * 2 - 1)).toFixed(2);
  b.dataset.turning = "";
  c.style.setProperty("--tx", part((ev.clientX - r.left) / r.width)); c.style.setProperty("--ty", part((ev.clientY - r.top) / c.offsetHeight)); c.style.setProperty("--lift", 1);
}
function flatCover(b = document.querySelector("[data-turning]")){
  if (!b) return;
  delete b.dataset.turning; ["--tx", "--ty", "--lift"].forEach(k => b.querySelector(".cv").style.setProperty(k, 0));
}
["pointerdown", "pointermove"].forEach(k => $("v-home").addEventListener(k, tiltCover));
["pointerleave", "pointercancel"].forEach(k => $("v-home").addEventListener(k, () => flatCover()));
$("v-home").addEventListener("pointerup", ev => { if (ev.pointerType !== "mouse") flatCover(); });
/* Ribbons keep moving when the page is drawn again: each starts from the length it had. Only with a material on. */
const ribbons = () => [...document.querySelectorAll("#main section:not([hidden]) [data-rib]")].filter(x => x.offsetHeight);
const ribbonLengths = () => document.documentElement.dataset.look ? new Map(ribbons().map(x => [S.view + x.dataset.rib, x.offsetHeight])) : new Map();
function slideRibbons(had){
  const moved = had.size ? ribbons().map(x => [x, had.get(S.view + x.dataset.rib), x.offsetHeight]).filter(([, a, b]) => a && Math.abs(a - b) > 1) : [];
  moved.forEach(([x, a]) => { x.style.transition = "none"; x.style.height = a + "px"; });
  if (moved.length) void moved[0][0].offsetHeight;
  moved.forEach(([x]) => { x.style.transition = ""; x.style.height = ""; });
}
/* Quick taps show at once and save one after another. Reloading the log (refresh) keeps the numbers still waiting to save.
   A new status can come along, which takes the title off the desk or puts it back. */
async function setProgress(id, value, status){
  let q = stepping.get(id); const e = byId(id); if (!e) return;
  const want = {"Progress": value, ...(status ? {"Status": status} : {})}, kept = {"Progress": e["Progress"], "Status": e["Status"]};
  Object.assign(e, want); if (status) render(); else paintDesk(e);
  if (q) { q.want = {...q.want, ...want}; return; }
  stepping.set(id, q = {want, kept});
  try {
    for (let sent; sent !== q.want;) {
      sent = q.want;
      await updateRow("Library", id, {...sent, ...(byId(id)["Started"] ? {} : {"Started": today()})});
      q.kept = {...q.kept, ...sent};
    }
  } catch (err) { const x = byId(id); if (x) { Object.assign(x, q.kept); render(); } toast(`${titleOf(e)["Title"]} didn’t update: ${errText(err)}`); }
  stepping.delete(id);
  const now = byId(id); if (now) paintDesk(now);
}
function stepProgress(e){
  const t = titleOf(e), was = e["Progress"], to = Math.round(((was || 0) + stepOf(e, t)[0]) * 100) / 100, end = num(endOf(e, t)), id = e["Entry ID"];
  if (end && to >= end) return editDialog(e, true);
  if (outNow(t) && to >= outNow(t)) return catchUp(e, to);
  if (NUDGE.id === id) { NUDGE.thanks = id; quietNudges({any: 7}); }
  setProgress(id, to);
  toast(`${t["Title"]}: ${deskSaid(byId(id))}`, () => { if (NUDGE.thanks === id) { NUDGE.thanks = ""; quietNudges({any: 0}); } setProgress(id, was); }, 8000, lineButton(id));
}
/* A show's episode, picked in its own window. It saves at once, and "Undo" puts the last one back. line: what was written in the same window. */
function setEpisode(e, to, line){
  const t = titleOf(e), id = e["Entry ID"], was = e["Progress"], st = e["Status"], end = num(endOf(e, t));
  if (line) { LNDraft.forget("where:" + id); typed.delete(id); saveLine(e, line, to === was && st === "In Progress" ? undefined : ""); }
  if (end && to >= end) return editDialog(e, true);
  closeDlg();
  if (to === was && st === "In Progress") return;
  if (outNow(t) && to >= outNow(t)) return catchUp(e, to, line);
  const cheer = NUDGE.id === id && to > (was || 0), put = (p, status) => { setProgress(id, p, status); if (S.cur) render(); };
  if (cheer) { NUDGE.thanks = id; quietNudges({any: 7}); }
  put(to, st === "In Progress" ? "" : "In Progress");
  toast(`${t["Title"]}: ${deskSaid(byId(id))}`, () => { if (cheer) { NUDGE.thanks = ""; quietNudges({any: 0}); } put(was, st === "In Progress" ? "" : st); }, 8000, line ? null : lineButton(id));
}
/* The newest episode of a show that's still running: it leaves the desk until more come out. */
function catchUp(e, to, line){
  const t = titleOf(e), id = e["Entry ID"], was = e["Progress"], st = e["Status"];
  setProgress(id, to || Math.max(outNow(t), was || 0), "Caught Up");
  toast(`You’re caught up on ${t["Title"]}. It’s under On Hold & Caught Up in your library.`, () => setProgress(id, was, st), 8000, line ? null : lineButton(id));
}
/* Nothing in progress. Up next is only suggested when there's something in it. */
function emptyDesk(queued){
  if (!canEdit() || !S.loaded) return `<p class="empty">Nothing in progress.</p>`;
  if (queued) return `<p class="empty">The desk is clear. Pick something from Up next.</p>`;
  const brandNew = !mineAll().length;
  return `<p class="empty">${brandNew ? "Start with something you’re playing, watching or reading." : "The desk is clear. Log something you’re playing, watching or reading."}</p>
   <div class="firsts"><button class="btn act" data-add>Log It</button>${brandNew && !S.guest ? `<button class="btn" data-import>Import a log</button>` : ""}</div>`;
}
/* The backlog meter. "Cleared" is what was finished this month, counted as in the "Finish more than you add" goal. The pile is shrinking when
   more of what was already waiting got finished than was added since the month began. */
function backlogNow(all){
  const ym = today().slice(0, 7), waiting = all.filter(inBacklog);
  const cleared = all.filter(e => e["Status"] === "Finished" && String(e["Finished"] || "").startsWith(ym) && sinceImport(e, e["Finished"]));
  return {waiting: waiting.length, cleared: cleared.length, shrinking: cleared.filter(e => addedDay(e) < ym).length > waiting.filter(e => !e["Imported"] && addedDay(e).startsWith(ym)).length};
}
const meterShare = m => m.cleared + m.waiting ? Math.round(m.cleared / (m.cleared + m.waiting) * 100) : 0;
const meterHTML = (m, cls, from) => `<section class="yearcard meter ${cls}"><h2>Your backlog</h2>
    <p class="big"><span class="type">${m.waiting}</span> <span class="muted">${m.waiting === 1 ? "title" : "titles"} waiting</span></p>
    <div class="mbar" aria-hidden="true"><i data-to="${meterShare(m)}" style="width:${from ?? meterShare(m)}%"></i></div>
    <p>${m.cleared ? `<b>${m.cleared} cleared this month.</b>${m.waiting ? m.shrinking ? " The pile is shrinking." : "" : " Nothing left in the pile."}` : "Nothing cleared yet this month."}</p></section>`;
/* What's on the way, by date: titles someone waits for, and the next episode of each show they've caught up on.
   There's a limit on the episodes, so shows that come out every week don't push everything else out. */
const SOON_ROWS = 6, SOON_EPISODES = 3, dated = (a, b) => String(a.day || "9").localeCompare(String(b.day || "9"));
function nextEpisode(e){
  const n = titleOf(e)["Next Episode"]; if (!n || !n.date) return null;
  const day = n.date.length > 10 ? dayOf(new Date(n.date)) : n.date;   // a moment in time falls on another day in some places
  return daysUntil(day) >= 0 ? {e, day, text: `${n.season ? `Season ${n.season}, ` : ""}Ep. ${n.episode}`} : null;
}
const comingUp = (waited, all) => [...waited.map(e => ({e, day: titleOf(e)["Release Date"]})),
  ...all.filter(e => e["Status"] === "Caught Up").map(nextEpisode).filter(Boolean).sort(dated).slice(0, SOON_EPISODES)].sort(dated).slice(0, SOON_ROWS);
const startButton = e => canEdit() ? `<button type="button" class="btn" data-begin="${esc(e["Entry ID"])}" aria-label="Start ${esc(titleOf(e)["Title"])}">Start</button>` : "";
let startedHere = "";   // a title started from its button in Up next. That button goes away, so the focus goes along to the desk.
function renderHome(){
  if (sendoff && (!byId(sendoff.id) || sendoff.landed && !sentOff(byId(sendoff.id)))) sendoff = null;
  const all = mine(), yr = thisYear(), ex = all.some(e => e.Example);
  const by = st => all.filter(e => (Array.isArray(st) ? st : [st]).includes(e["Status"]));
  const desk = deskOf(all), next = queueOf(all), answered = BACK ? all.filter(e => BACK.did[e["Entry ID"]] && e["Status"] !== "In Progress") : [], shown = sendoff ? deskOf(all, sendoff.id) : answered.length ? deskOf([...desk, ...answered.map(e => ({...e, "Status": "In Progress"}))]).map(e => byId(e["Entry ID"])) : desk;
  const now = backlogNow(all), from = sendoff && !sendoff.landed ? sendoff.before : now, meter = canEdit() && S.loaded && !ex && (now.waiting || now.cleared) ? from : null;
  const slide = meter && sendoff && sendoff.landed && sendoff.slam ? meterShare(sendoff.before) : null;   // the meter moves as the stamp lands
  if (BACK && !BACK.said) NUDGE.id = ""; else pickNudge(shown.length > DESK_COVERS ? shown.slice(0, DESK_ROWS) : shown);
  const soon = by("Coming Soon").sort((a, b) => String(titleOf(a)["Release Date"] || "9").localeCompare(String(titleOf(b)["Release Date"] || "9")));
  const coming = comingUp(soon, all);
  const ev = ex ? [] : logEvents(all), weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  let rows = ev.filter(x => x.d >= weekAgo), logTitle = "This week in the log";
  if (rows.length < 3) { rows = ev.slice(0, 8); logTitle = "Latest in the log"; }
  rows = rows.slice(0, 10);
  const marks = milestones(), markOf = x => x.k === 2 && marks.get(x.r ? x.r["Replay ID"] : x.e["Entry ID"]) || "";
  const goal = (S.goals || []).find(g => g["Member"] === S.viewing && String(g["Year"]) === yr && g["Goal Type"] === "Finish Count" && (medium() === "All" || g["Media Type"] === medium() || !g["Media Type"] || g["Media Type"] === "All"));
  const target = goal ? num(goal["Target"]) : null, aim = target && goalStats(goal), doneYear = (aim ? aim.done : doneIn(yr, all)).length;
  const summary = !all.length ? (S.loaded ? (canEdit() ? "Nothing logged yet. Click Log It to add your first game, movie, TV show, book, manga or anime." : "Nothing logged here yet.") : "Reading your log…")
    : ex ? "This is what a log looks like once it has a few titles."
    : `${desk.length ? mediaCount(desk)[0].toUpperCase() + mediaCount(desk).slice(1) + " on the desk" : plural(all.length, "title") + " in your log"}${soon.length ? `, and ${esc(titleOf(soon[0])["Title"])} coming ${titleOf(soon[0])["Release Date"] && titleOf(soon[0])["Release Date"] !== "TBA" ? shortDate(titleOf(soon[0])["Release Date"]) : "soon"}` : ""}.`;
  const at = document.activeElement, held = at && at.closest(".quick") ? ["step", "finish", "catchup", "later"].filter(k => at.dataset[k]).map(k => `[data-${k}="${CSS.escape(at.dataset[k])}"]`).join("")
    : startedHere && at === document.body && desk.some(e => e["Entry ID"] === startedHere) ? `.home-in [data-open="${CSS.escape(startedHere)}"]` : "";
  if (held) startedHere = "";
  const place = movedHome(desk, next), settle = place && LNMove.homeMove($("v-home"));
  $("v-home").innerHTML = `<div class="home">
  <div class="home-main"><div class="margin" aria-hidden="true"></div><div class="home-in">
   ${BACK ? "" : recapNote()}<h1 class="h1" style="font-size:44px">${esc(BACK ? S.guest ? "Welcome back" : "Welcome back, " + S.viewing : S.viewing ? S.viewing + "’s log" : "Log Notes")}</h1>
   <p class="lede">${BACK ? "Everything is where you left it." : summary}</p>
   ${BACK ? backNote() : ""}
   <h2 class="sec" style="margin-top:38px">On the desk</h2>
   ${BACK ? backAsk(shown) : ""}
   ${shown.length ? deskHTML(shown) : emptyDesk(next.length)}
   ${meter ? meterHTML(meter, "ph-only", slide) : ""}
  </div>
  <div class="log"><h2>${logTitle}</h2>
   ${rows.length ? `<div class="logrows">${rows.map(x => logRow(x, markOf(x))).join("")}</div>` : `<p class="empty" style="padding-left:128px;line-height:44px;margin:0">Nothing logged yet.</p>`}
   ${all.length && !ex ? `<button class="lnk under histlink" data-tab="history">See your full history</button>` : ""}
  </div></div>
  <aside class="home-side">
   ${meter ? meterHTML(meter, "wide", slide) : ""}
   <div><div class="next-h"><h2 class="sec">Up next</h2>${canEdit() ? `<button class="btn" id="nextBtn">What’s next?</button>` : ""}</div>
    ${canEdit() && next.length > 1 ? `<p class="next-n">Want a different order? <button class="lnk" id="queueBtn">Drag titles in your queue</button>.</p>` : ""}
    ${next.length ? `<div class="ph-only ph-next" data-row-key="next">${next.slice(0, 3).map(e => `<div><button class="pc" data-open="${esc(e["Entry ID"])}" aria-label="Open ${esc(titleOf(e)["Title"])}">${coverBox(titleOf(e))}</button>${startButton(e)}</div>`).join("")}</div>` : ""}${next.length ? `<ol class="queue">${next.slice(0, 5).map((e, i) => { const t = titleOf(e); return `<li><span class="no">${i + 1}</span><button data-open="${esc(e["Entry ID"])}" data-row-key="next" aria-label="${esc(t["Title"])}"><span class="th" style="--m:${mcol(t["Media Type"])}" data-thumb-of="${esc(t["Title ID"])}">${thumbHTML(t)}</span><span><b>${esc(t["Title"])}</b><small>${esc(kindOf(t))}</small></span></button>${startButton(e)}</li>`; }).join("")}</ol>` : `<p class="empty">Your queue is empty.</p>`}
   </div>
   <div class="yearcard"><h2 style="font-size:18px">This year</h2>
    ${target ? `<p class="muted" style="margin:4px 0 12px;font-size:15px">Goal: finish ${target}${aim.media ? " " + MNOUN[aim.media][1] : ""} in ${yr}.</p>
     <div style="display:flex;align-items:baseline;gap:8px"><span class="type" style="font-size:40px;font-weight:700">${doneYear}</span><span class="muted">of ${target}${goal["Pace"] ? ", " + esc(String(goal["Pace"]).toLowerCase()) : ""}</span></div>
     <div class="ticks" style="grid-template-columns:repeat(${Math.min(target, 30)},minmax(0,1fr))" aria-hidden="true">${Array.from({length: Math.min(target, 30)}, (_, i) => `<i class="${i < doneYear ? "on" : ""}"></i>`).join("")}</div>${canEdit() ? `<button class="lnk under ph-only seegoals" data-tab="goals">See your goals</button>` : ""}`
     : `<p style="margin:4px 0 0;display:flex;align-items:baseline;gap:8px"><span class="type" style="font-size:40px;font-weight:700">${doneYear}</span><span class="muted">finished in ${yr}</span></p>${canEdit() ? `<button class="lnk" data-tab="goals" style="margin-top:6px">Set a goal</button>` : ""}`}
   </div>
   <div><h2 class="sec" style="font-size:18px;margin-bottom:10px">Coming soon</h2>
    ${coming.length ? `<ul class="soons">${coming.map(x => { const d = daysUntil(x.day); return `<li><button class="lnk" data-open="${esc(x.e["Entry ID"])}">${esc(titleOf(x.e)["Title"])}${x.text ? ` <small>${esc(x.text)}</small>` : ""}</button><span class="type muted">${d === 0 ? "today" : d > 0 ? "in " + plural(d, "day") : "TBA"}</span></li>`; }).join("")}</ul>`
     : `<p class="muted" style="margin:0;font-size:15px;line-height:1.5"><b style="color:var(--ink)">Nothing dated yet.</b> Titles with a future release date show here with a countdown. So do new episodes of shows you’re caught up on.</p>`}
   </div>
  </aside></div>`;
  S.rows = {desk: shown, next};
  if (slide != null) { sendoff.slam = false; void $("v-home").offsetWidth; document.querySelectorAll("#v-home .mbar i").forEach(x => { x.style.width = x.dataset.to + "%"; }); }
  if (held) { const b = [...document.querySelectorAll("#v-home " + held)].find(x => x.offsetParent); if (b) b.focus({preventScroll: true}); }
  if (settle) settle(place);
}
/* The one title that just went from Up next to the desk, or back, while Home was in view. */
function movedHome(desk, next){
  if (!S.rows || !S.rows.desk || !S.rows.next || S.cur || dlg.open || $("v-home").hidden || !$("post").hidden) return "";
  const has = (arr, e) => arr.some(x => x["Entry ID"] === e["Entry ID"]);
  const moved = [...desk.filter(e => has(S.rows.next, e)), ...next.filter(e => has(S.rows.desk, e))];
  return moved.length === 1 ? moved[0]["Entry ID"] : "";
}

/* ---------- the full history ---------- */
const HIST = {year: "", kind: "", most: 0, from: ""}, HIST_ROWS = 150;   // most: how many lines to draw, so a very long log opens quickly; from: "profile" if it was opened there
const HIST_KINDS = [["", "Everything"], ["2", "Finished"], ["1", "Started"], ["step", "Progress"], ["3", "Reviewed"], ["0", "Logged"], ["drop", "Dropped"]];
const histKind = x => x.dropped ? "drop" : x.day ? "step" : String(x.k);
const monthOf = m => m.length === 4 ? "Sometime in " + m : new Date(m + "-15T12:00").toLocaleDateString(undefined, {month: "long", year: "numeric"});
function renderHistory(){
  readTrail("");
  const ev = logEvents(mine(), true), years = [...new Set(ev.map(x => x.d.slice(0, 4)))], used = document.activeElement && document.activeElement.id;
  if (!years.includes(HIST.year)) HIST.year = "";
  const kinds = HIST_KINDS.filter(([k]) => !["drop", "step"].includes(k) || HIST.kind === k || ev.some(x => histKind(x) === k)), pick = (id, name, on, opts) => `<select id="${id}" aria-label="${name}"${on ? " data-on" : ""}>${opts.map(([v, l]) => `<option value="${v}"${v === on ? " selected" : ""}>${l}</option>`).join("")}</select>`;
  const hit = ev.filter(x => (!HIST.year || x.d.startsWith(HIST.year)) && (!HIST.kind || histKind(x) === HIST.kind)), month = x => x.d.slice(0, 7);
  let n = Math.min(hit.length, HIST.most || HIST_ROWS); while (n < hit.length && month(hit[n]) === month(hit[n - 1])) n++;   // whole months only
  const months = new Map(); hit.slice(0, n).forEach(x => months.set(month(x), [...months.get(month(x)) || [], x]));
  setCtx([...new Set(hit.slice(0, n).map(x => x.e).filter(Boolean))]);
  const oldest = hit.length && month(hit[hit.length - 1]), say = !S.loaded ? "Reading your log…" : !ev.length ? "Nothing logged yet." : `${hit.length.toLocaleString()} ${hit.length === 1 ? "entry" : "entries"}${HIST.year || HIST.kind || months.size < 2 ? "" : ", back to " + (oldest.length === 4 ? oldest : monthOf(oldest))}.`;
  $("v-history").innerHTML = `<div class="hpage"><div class="hp-top"><button class="btn plain" data-tab="${HIST.from || "home"}">Back to ${HIST.from || "home"}</button>
   <div class="headrow"><div><h1 class="h1">Your history</h1><p class="lede" role="status">${say}</p></div>
   ${ev.length ? `<div class="narrow">${pick("h-year", "Year", HIST.year, [["", "Every year"], ...years.map(y => [y, y])])}${pick("h-kind", "Show", HIST.kind, kinds)}</div>` : ""}</div></div>
   ${[...months].map(([m, rows]) => `<section class="log"><h2>${esc(monthOf(m))}</h2>${stepSum(rows)}<div class="logrows">${rows.map(x => logRow(x, "", true)).join("")}</div></section>`).join("")}
   ${ev.length && !hit.length ? `<p class="empty">Nothing like that ${HIST.year ? "in " + HIST.year : "yet"}.</p>` : ""}
   ${n < hit.length ? `<button class="btn" id="histMore">Show older entries</button>` : ""}</div>`;
  if (["h-year", "h-kind", "histMore"].includes(used)) { const b = $(used) || $("h-year"); b.focus({preventScroll: true}); }
}

/* ---------- finding things in the log ---------- */
/* Text without capitals or accents, and with straight quotation marks, one character for each one of the original, so a match can be shown in place. */
const foldChar = c => { if ("‘’ʼ".includes(c)) return "'"; if ("“”".includes(c)) return '"'; const f = c.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase(); return Array.from(f).length === 1 ? f : c.toLowerCase(); };
const fold = s => { const x = String(s || ""); return /^[\x00-\x7f]*$/.test(x) ? x.toLowerCase() : Array.from(x.normalize("NFC"), foldChar).join(""); };
/* The same without punctuation, so "assassins creed" finds "Assassin's Creed" and "spiderman" finds "Spider-Man". */
const plainWord = s => s.replace(/[^\p{L}\p{N}\s]+/gu, "");
/* Sequels go by either kind of number: "final fantasy 7" is "Final Fantasy VII". Each number from 2 to 20, both ways. */
const NUMERAL = new Map("ii iii iv v vi vii viii ix x xi xii xiii xiv xv xvi xvii xviii xix xx".split(" ").flatMap((r, i) => [[r, String(i + 2)], [String(i + 2), r]]));
const both = s => { const x = plainWord(s), n = s.split(/[^\p{L}\p{N}]+/u).map(w => NUMERAL.get(w)).filter(Boolean); return [s, ...(x === s ? [] : [x]), ...n].join(" "); };
/* What each title can be found by. Every save makes new entries, so these never go out of date. */
const FOLDED = new WeakMap();
function wordsOf(e){
  if (!FOLDED.has(e)) { const t = titleOf(e); FOLDED.set(e, {name: fold(t["Title"]), all: both(fold([t["Title"], t["Creator"], t["Genres"], t["Series"], e["Format"], e["Tags"]].join(" "))), said: [e["Review"], ...linesOf(e).map(n => n.line)].filter(Boolean).map(x => [x, fold(x)])}); }
  return FOLDED.get(e);
}
/* A title fits when every word is somewhere in its name, creator, genres, series, format or tags. "by" only joins a title to its creator, as in "Monster by Naoki Urasawa". */
function fitsWords(e, q){
  const typed = fold(q).split(/[\s,]+/).filter(Boolean), some = typed.filter(plainWord), words = some.length ? some : typed, all = wordsOf(e).all;
  return words.filter(w => w !== "by" || words.length === 1).every(w => all.includes(w) || plainWord(w) && all.includes(plainWord(w)));
}
/* The same for the catalog, as a pattern the database can search with: any accent on a letter, and punctuation inside a word or not. Empty when nothing typed is a letter or a number. */
const ALIKE = {a: "aàáâãäåāă", c: "cçćč", e: "eèéêëēę", i: "iìíîïī", l: "lł", n: "nñńň", o: "oòóôõöøōő", s: "sśşš", u: "uùúûüūů", y: "yýÿ", z: "zźżž"};
const looseTitle = q => q.normalize("NFC").replace(/['‘’ʼ]/g, "").slice(0, 80).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  .map((w, i) => { const other = i && NUMERAL.get(w.toLowerCase()), it = Array.from(w, c => { const f = foldChar(c); return ALIKE[f] ? `[${ALIKE[f]}]` : c; }).join("[^[:alnum:]]?"); return other ? `(${it}|\\m${other}\\M)` : it; }).join(".*");
const FOUND = 5;   // of each kind
/* A list fits when every word is in its name or the line about it. Titles first: those that start with the words, then those with a word that does, then the rest. */
function findIn(q){
  const f = fold(q).trim(), all = mineAll(); if (!f) return {titles: [], said: [], lists: []};
  const rank = e => { const n = wordsOf(e).name; return n.startsWith(f) ? 0 : (" " + n).includes(" " + f) ? 1 : n.includes(f) ? 2 : 3; };
  const titles = all.filter(e => fitsWords(e, q)).map(e => [rank(e), e]).sort((a, b) => a[0] - b[0] || titleOf(a[1])["Title"].localeCompare(titleOf(b[1])["Title"])).map(x => x[1]);
  const said = all.flatMap(e => { const x = wordsOf(e).said.find(([, y]) => y.includes(f)); return x ? [{e, bit: bitOf(x[0], x[1], f)}] : []; });
  return {titles, said, lists: S.lists.filter(l => f.split(/\s+/).every(w => fold(l.name + " " + (l.about || "")).includes(w)))};
}
/* The words around a match, with the match itself apart: [before, match, after]. */
function bitOf(text, folded, f){
  const c = Array.from(String(text).normalize("NFC")), at = Array.from(folded.slice(0, folded.indexOf(f))).length, end = at + Array.from(f).length, to = end + 60; let from = Math.max(0, at - 26);
  while (from && from < at && c[from - 1] !== " ") from++;   // starts with a whole word
  return [(from ? "…" : "") + c.slice(from, at).join(""), c.slice(at, end).join(""), c.slice(end, to).join("") + (to < c.length ? "…" : "")];
}
const GLASS = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>`;
function findDialog(){
  openDlg(`<form method="dialog" class="finder"><h3 class="sr" id="findH">Search</h3>
   <div class="find">${GLASS}<input id="findQ" type="text" inputmode="search" enterkeyhint="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="Search" placeholder="Search"><button class="x" value="cancel" aria-label="Close">×</button></div>
   <div class="res" id="findRes" role="region" aria-label="Results"></div><p class="sr" id="findSay" role="status"></p></form>`);
  dlg.setAttribute("aria-labelledby", "findH"); drawFound(); $("findQ").focus();
}
const whatIs = e => { const m = titleOf(e)["Media Type"], n = m === "Video Game" ? "game" : NOUN[m] || "title"; return n[0].toUpperCase() + n.slice(1) + ", " + label(e["Status"], m).toLowerCase(); };
/* The catalog is searched while someone types, and its matches come in under the ones from the log. */
let CAT = {q: "", ids: [], wrong: false}, catT = 0;
function searchAll(q){
  clearTimeout(catT); if (fold(q) === fold(CAT.q) && !CAT.wrong || q.length < 2) return;
  catT = setTimeout(async () => {
    let ids = [], wrong = false; const like = looseTitle(q);
    try { if (like) ids = rowsOf(await catalog().filter("title", "imatch", like).order("popular_rank", {nullsFirst: false}).order("id").limit(40)); }
    catch (err) { console.warn("catalog search", err); wrong = true; }
    const box = $("findQ"); if (!box || box.value.trim() !== q) return;
    CAT = {q, ids, wrong}; drawFound(true);
  }, 220);
}
/* later: the catalog has answered. The rest stays as it was, so nobody loses their place. */
function drawFound(later){
  const q = $("findQ").value.trim(), f = fold(q), {titles, said, lists} = findIn(q), any = titles.length || said.length || lists.length, asked = q.length < 2 || fold(CAT.q) === f; S.found = titles;
  const near = id => { const n = fold(DB.tit.get(id)["Title"]); return n.startsWith(f) ? 0 : (" " + n).includes(" " + f) ? 1 : 2; };
  const others = q && asked && q.length > 1 ? CAT.ids.map(asEntry).filter(e => e.New).sort((a, b) => near(a["Title ID"]) - near(b["Title ID"])).slice(0, FOUND) : []; S.rows = {...S.rows, others};
  const row = (e, sub, end = "", key = "found") => { const t = titleOf(e); return `<button type="button" class="fr" data-open="${esc(e["Entry ID"])}" data-shut data-row-key="${key}"><span class="th" style="--m:${mcol(t["Media Type"])}">${thumbHTML(t)}</span><span><b>${esc(t["Title"])}</b>${sub}</span>${end}</button>`; };
  const more = others.length ? `<h4>In the catalog</h4>${others.map(e => row(e, `<small>${esc(kindYear(titleOf(e)))}</small>`, "", "others")).join("")}` : "";
  $("findSay").textContent = !q || !asked && !any ? "" : any || others.length ? [titles.length && plural(titles.length, "title") + " in your log", said.length && plural(said.length, "review or note", "reviews or notes"), lists.length && plural(lists.length, "list"), others.length && others.length + " in the catalog"].filter(Boolean).join(", ") : "Nothing found";
  if (!later) searchAll(q);
  if (later && any) { $("findCat").innerHTML = more; return; }
  $("findRes").innerHTML = !q ? `<p class="hint">Your log first, with your notes, reviews and lists. Then everything in the catalog.</p>`
    : `${titles.length ? `<h4>In your log</h4>${titles.slice(0, FOUND).map(e => { const n = newestScore(e); return row(e, `<small>${esc(whatIs(e))}</small>`, n ? stamp(n.score) : ""); }).join("")}${titles.length > FOUND ? `<button type="button" class="lnk under" id="findAll">See all ${titles.length} in your library</button>` : ""}` : ""}
     ${said.length ? `<h4>In your reviews and notes</h4>${said.slice(0, FOUND).map(x => row(x.e, `<small class="typ">${esc(x.bit[0])}<mark>${esc(x.bit[1])}</mark>${esc(x.bit[2])}</small>`)).join("")}` : ""}
     ${lists.length ? `<h4>Lists</h4>${lists.slice(0, FOUND).map(l => `<button type="button" class="fr wide" data-list="${esc(l.id)}" data-shut><span><b>${esc(l.name)}</b><small>${listSays(l)}</small></span></button>`).join("")}` : ""}
     <div id="findCat">${more}</div>
     ${any || others.length ? "" : `<p class="hint">${asked && CAT.wrong && q.length > 1 ? "The catalog isn’t answering right now. Try again in a minute." : asked ? `Nothing matches “${esc(q)}”. Log It can still look it up online.` : "Looking in the catalog…"}</p>`}
     <div class="notyet"><span>Not in your log yet?</span><button type="button" class="btn act" id="findLog">Log “${esc(q.length > 18 ? q.slice(0, 17).trim() + "…" : q)}”</button></div>`;
  $("findRes").scrollTop = 0;
}

/* ---------- library ---------- */
const inGroup = (e, key) => key === "All" || (GROUPS.find(g => g[0] === key) || [0, [key]])[1].includes(e["Status"]);
/* The drop-downs for genre, year and score work together with the status, the medium and the search. S.narrow holds the picks: {genre, year, score}.
   Genres come from five catalogs that name the same thing differently, so those names count as one, and "Action & Adventure" counts as both. */
const SAME_GENRE = {"sci-fi": ["Science Fiction"], "science-fiction": ["Science Fiction"], "sci-fi & fantasy": ["Science Fiction", "Fantasy"], "action & adventure": ["Action", "Adventure"],
  "action-adventure": ["Action", "Adventure"], "war & politics": ["War"], "rpg": ["Role-playing (RPG)"], "role-playing": ["Role-playing (RPG)"], "role-playing game": ["Role-playing (RPG)"],
  "tactical rpg": ["Role-playing (RPG)", "Tactical"], "simulator": ["Simulation"], "sport": ["Sports"], "platformer": ["Platform"]};
const genresOf = t => [...new Set(list(t["Genres"]).flatMap(g => SAME_GENRE[g.toLowerCase()] || [g[0].toUpperCase() + g.slice(1)]))];
const NARROW = {
  genre: {name: "Genre", any: "Any genre", all: rows => [...new Set(rows.flatMap(e => genresOf(titleOf(e))))].sort((a, b) => a.localeCompare(b)).map(g => [g, g]),
    has: (e, v) => genresOf(titleOf(e)).includes(v)},
  year: {name: "Year", any: "Any year", all: rows => [...new Set(rows.map(decade).filter(Boolean))].sort((a, b) => b - a).map(y => [String(y), y + "s"]), has: (e, v) => decade(e) === Number(v)},
  score: {name: "Score", any: "Any score", all: () => [["10", "10 only"], ["9", "9 and up"], ["8", "8 and up"], ["7", "7 and up"], ["low", "Below 7"], ["none", "No score yet"]],
    has: (e, v) => { const n = newestScore(e); return !n ? v === "none" : v === "low" ? n.score < 7 : v !== "none" && n.score >= Number(v); }}
};
const decade = e => { const y = parseInt(titleOf(e)["Year"], 10); return y ? Math.floor(y / 10) * 10 : 0; };
const narrowed = () => Object.keys(NARROW).some(k => S.narrow[k]);
/* Does a title fit every drop-down? skip: one to leave out, for counting its own choices. */
const fits = (e, skip) => Object.keys(NARROW).every(k => k === skip || !S.narrow[k] || NARROW[k].has(e, S.narrow[k]));
const matches = e => !S.q.trim() || fitsWords(e, S.q.trim());
/* Only choices that some title has are listed. The picked one stays, even when nothing fits it any more. */
function narrowRow(all, tally){
  const rows = all.filter(e => inGroup(e, S.filter) && matches(e));
  return `<div class="narrow" role="group" aria-label="Filters">${Object.entries(NARROW).map(([k, f]) => {
    const on = S.narrow[k] || "", pool = rows.filter(e => fits(e, k));
    const opts = f.all(all).map(([v, l]) => [v, l, pool.filter(e => f.has(e, v)).length]).filter(([v, , n]) => n || v === on);
    if (on && !opts.some(o => o[0] === on)) opts.push([on, k === "year" ? on + "s" : on, 0]);
    return `<select id="nr-${k}" data-narrow="${k}" aria-label="${f.name}"${on ? " data-on" : ""}><option value="">${f.any}</option>${opts.map(([v, l, n]) =>
      `<option value="${esc(v)}"${v === on ? " selected" : ""}>${esc(l)}${v === on ? "" : ` (${n})`}</option>`).join("")}</select>`; }).join("")}
    ${tally ? `<button class="lnk" data-widen>Clear filters</button><p class="said" role="status">${tally}</p>` : ""}</div>`;
}
function widen(both){ S.narrow = {}; if (both) S.q = ""; renderLibrary(); const g = $("nr-genre"); if (g) g.focus({preventScroll: true}); }
function libRows(){
  const key = {title: e => titleOf(e)["Title"].toLowerCase(), score: e => -((newestScore(e) || {score:-1}).score), progress: e => -(progressPct(e, titleOf(e)) ?? -1),
    added: e => -Date.parse(e["Added"] || 0) || 0, release: e => String(titleOf(e)["Release Date"] || titleOf(e)["Year"] || "9999")}[S.sort] || (e => 0);
  return mine().filter(e => inGroup(e, S.filter) && matches(e) && fits(e))
    .sort((a, b) => { const x = key(a), y = key(b); return x < y ? -1 : x > y ? 1 : 0; });
}
function shelfMeta(e, t){
  const ns = newestScore(e), st = e["Status"];
  if (ns && (st === "Finished" || st === "Dropped")) return stamp(ns.score);
  if (st === "In Progress" || st === "On Hold") return `<span class="type">${esc(seasonsOf(t).length ? progressText(e, t).replace(/ of \d+$/, "") : progressText(e, t))}</span>`;
  if (st === "Coming Soon") { const d = daysUntil(t["Release Date"]); return `<span class="type">${d != null && d >= 0 ? "in " + plural(d, "day") : "TBA"}</span>`; }
  if (st === "Wishlist" && canEdit() && e["Target Price"] != null) return `<span class="type">Target ${esc(money(e["Target Price"]))}</span>`;
  if (newEpisodes(e, t)) return `<span class="type">${newEpisodes(e, t)} new</span>`;
  if (ns) return stamp(ns.score);
  const L = lengthText(t); return L !== "—" ? `<span class="type">${esc(L.replace(/^(Short|Medium|Long), /, "").replace(/(seasons?), .*/, "$1"))}</span>` : "";
}
function renderLibrary(){
  const all = mine(), rows = libRows(), used = document.activeElement && document.activeElement.dataset.narrow;
  /* A search also shows what fits outside the picked medium, status and filters. The medium is kept between visits, so it's easy to forget it's on. */
  const rest = S.q.trim().length > 1 ? mineAll().filter(e => matches(e) && !rows.includes(e)).sort((a, b) => titleOf(a)["Title"].localeCompare(titleOf(b)["Title"])) : []; setCtx([...rows, ...rest]);
  const listed = all.filter(e => matches(e) && fits(e)), counts = k => listed.filter(e => inGroup(e, k)).length;
  const groups = GROUPS.filter(g => all.some(e => inGroup(e, g[0])) || S.filter === g[0]);   // the picked one stays, even when it empties
  const chips = !groups.length ? "" : [["All",[],"All"]].concat(groups).map(g => `<button class="chip" data-filter="${esc(g[0])}" aria-pressed="${S.filter === g[0]}">${esc(g[0] === "All" ? "All" : groupLabel(g, S.media))}${g[0] === "All" ? "" : `<span class="n">${counts(g[0])}</span>`}</button>`).join("");
  const covers = rows => `<div class="shelf">${rows.map(e => { const t = titleOf(e);
    return `<button class="pc" data-open="${esc(e["Entry ID"])}">${ribbonCover(e, `<span class="strip" style="background:${mcol(t["Media Type"])}"></span>`)}<span class="t">${esc(t["Title"])}</span><span class="by">${esc([t["Creator"], t["Year"]].filter(Boolean).join(", "))}</span><span class="st${seasonsOf(t).length ? " show" : ""}"><span>${esc(label(e["Status"], t["Media Type"]))}</span>${shelfMeta(e, t)}</span></button>`; }).join("")}</div>`;
  const table = rows => `<div class="scroll"><table class="ix"><thead><tr><th style="width:56px"><span class="sr">Cover</span></th><th>Title</th><th>Status</th><th>Progress</th><th>Score</th><th>Length</th></tr></thead><tbody>${rows.map(e => { const t = titleOf(e), ns = newestScore(e);
    return `<tr data-row="${esc(e["Entry ID"])}" tabindex="0"><td><div class="th" data-thumb-of="${esc(t["Title ID"])}">${thumbHTML(t)}</div></td><td><div class="tt">${esc(t["Title"])}</div><div class="sub">${esc([mediaName(t["Media Type"]).replace(/s$/, ""), t["Creator"], t["Year"]].filter(Boolean).join(", "))}</div></td><td>${esc(label(e["Status"], t["Media Type"]))}${e["Status"] === "Finished" && e["Finished"] ? " " + esc(/^\d{4}$/.test(e["Finished"]) ? e["Finished"] : isMonth(e["Finished"]) ? "in " + fmtDate(e["Finished"]) : shortDate(e["Finished"])) : ""}</td><td>${esc(progressText(e, t))}</td><td>${ns ? stamp(ns.score) : '<span class="muted">none yet</span>'}</td><td>${esc(lengthText(t))}</td></tr>`; }).join("")}</tbody></table></div>`;
  const show = S.mode === "grid" || phone.matches ? covers : table;
  let body;
  if (!rows.length && all.length && narrowed()) body = `<div class="none"><p>${S.q.trim() ? "No titles match your search and filters." : "No titles match these filters."}</p><button class="btn" data-widen="all">${S.q.trim() ? "Clear both" : "Clear filters"}</button></div>`;
  else if (!rows.length) body = `<p class="empty">${S.loaded ? (S.q ? rest.length ? "No titles here match that search." : "Flipped every page. No titles match that search." : all.length ? "No titles with this status yet." : canEdit() && !mineAll().length ? "First page, nothing on it. Log the last thing you loved." : "Nothing logged yet.") : "Reading your log…"}</p>`;
  else body = show(rows);
  if (rest.length) body += `<section class="rest"><h2 class="sec">Elsewhere in your library</h2>${show(rest)}</section>`;
  const page = `<div class="pad">
   <div class="headrow"><div><h1 class="h1">Library</h1><p class="lede">${all.some(e => e.Example) ? "Example titles, only for the tour." : all.length ? `${plural(all.length, "title")}: ${mediaCount(all)}.` : "Nothing here yet."}</p></div>${severalBtn()}${libTabs("library")}
    <div class="ctl"><label><span class="sr">Search the library</span><input id="lq" type="search" placeholder="Search titles, creators, tags" value="${esc(S.q)}"></label>
     <label class="muted" style="display:flex;gap:8px;align-items:center;font-size:14px">Sort <select id="sortSel"><option value="added">Recently added</option><option value="title">Title A to Z</option><option value="score">Highest score</option><option value="progress">Most progress</option><option value="release">Release date</option></select></label>
     <div class="seg2" role="group" aria-label="View"><button id="m-grid" aria-pressed="${S.mode === "grid"}">Covers</button><button id="m-list" aria-pressed="${S.mode === "list"}">Rows</button></div></div></div>
   ${mediaRow()}<div class="ph-only ph-pick"><select id="phStatus" aria-label="Status">${[["All",[],"Any status"]].concat(groups).map(g => `<option value="${esc(g[0])}">${esc(g[0] === "All" ? "Any status" : groupLabel(g, S.media))} (${counts(g[0])})</option>`).join("")}</select>
    <select id="phSort" aria-label="Sort by"><option value="added">Recently added</option><option value="title">Title A to Z</option><option value="score">Highest score</option><option value="progress">Most progress</option><option value="release">Release date</option></select></div>
   ${chips && `<div class="filters" role="group" aria-label="Status">${chips}</div>${narrowRow(all, narrowed() && rows.length ? plural(rows.length, "title") : "")}`}${body}</div>`;
  /* While someone types in the search box, only what's under it is drawn again. A new box would break keyboards that build up a word, such as Japanese ones. */
  const box = $("lq"), typing = box && document.activeElement === box && box.value === S.q;
  if (typing) { const old = box.closest(".pad"), made = document.createElement("template"); made.innerHTML = page; [...old.children].slice(1).forEach(x => x.remove()); old.append(...[...made.content.firstElementChild.children].slice(1)); }
  else $("v-library").innerHTML = page;
  $("sortSel").value = $("phSort").value = S.sort; $("phStatus").value = S.filter;
  const again = used && $("nr-" + used); if (again) again.focus({preventScroll: true});   // the drop-down that was just used was drawn again
}

/* ---------- browse: the whole catalog ---------- */
/* With nothing picked there are a few shelves. A pick turns them into one grid of everything that fits, some rows at a time. */
const BR_ANY = {medium: "All", genre: "", decade: "", sort: "popular"}, BR_ROWS = 48, BR_SHELF = 18, BR_LEAST = 4;   // a shelf with fewer titles is left out
const BR = {...BR_ANY, choices: null, shelves: null, grid: null, wrong: false};
const BR_SORTS = [["popular", "Popular first"], ["newest", "Newest first"], ["title", "A to Z"]];
const catalog = more => SB.from("titles").select("*", more);
const rowsOf = r => { if (r.error) throw r.error; return r.data.map(row => { if (!DB.tit.has(row.id)) DB.tit.set(row.id, fromRow(T_MAP, row)); return row.id; }); };
/* The names a genre goes by in the catalog, so picking "Science Fiction" also finds "Sci-Fi": the other way around from genresOf. */
const genreNames = (genre, medium) => [...new Set(BR.choices.genres.filter(([m, g]) => (medium === "All" || m === medium) && genresOf({"Genres": g}).includes(genre)).map(x => x[1]))];
const anyGenre = names => `{${names.map(g => `"${g.replace(/["\\]/g, "\\$&")}"`).join(",")}}`;
function browseRows(from){
  let q = catalog({count: "exact"});
  if (BR.medium !== "All") q = q.eq("media_type", BR.medium);
  if (BR.genre) q = q.filter("genres", "ov", anyGenre(genreNames(BR.genre, BR.medium)));
  if (BR.decade) q = q.gte("year", Number(BR.decade)).lte("year", Number(BR.decade) + 9);
  if (BR.sort === "popular") q = q.order("popular_rank", {nullsFirst: false}).order("year", {ascending: false, nullsFirst: false});
  if (BR.sort === "newest") q = q.or(`release_date.is.null,release_date.lte.${today()}`).order("year", {ascending: false, nullsFirst: false}).order("release_date", {ascending: false, nullsFirst: false});
  if (BR.sort === "title") q = q.order("title");
  return q.order("id").range(from, from + BR_ROWS - 1);
}
/* Something like the last title they loved: the same medium, sharing its genres, and not in the log yet. */
async function likedShelf(){
  const liked = mineAll().filter(e => scoreOf(e) >= 8 || e["Recommended"] === "Recommended").filter(e => list(titleOf(e)["Genres"]).length)
    .sort((a, b) => String(b["Finished"] || b["Review Date"] || b["Added"]).localeCompare(String(a["Finished"] || a["Review Date"] || a["Added"])));
  for (const e of liked.slice(0, 3)) {
    const t = titleOf(e), genres = list(t["Genres"]), ids = rowsOf(await catalog().eq("media_type", t["Media Type"]).filter("genres", "ov", anyGenre(genres)).order("popular_rank", {nullsFirst: false}).order("id").limit(120));
    const shared = id => list(DB.tit.get(id)["Genres"]).filter(g => genres.includes(g)).length;
    const like = ids.filter(id => asEntry(id).New && !notOut(DB.tit.get(id))).map((id, i) => [id, shared(id), i]).sort((a, b) => b[1] - a[1] || a[2] - b[2]).slice(0, BR_SHELF).map(x => x[0]);
    if (like.length >= BR_LEAST) return {name: `Because you liked ${t["Title"]}`, ids: like};
  }
  return null;
}
async function browseShelves(){
  const since = new Date(); since.setMonth(since.getMonth() - 6);
  const [popular, fresh, liked] = await Promise.all([
    catalog().not("popular_rank", "is", null).order("popular_rank").order("id").limit(BR_SHELF).then(rowsOf),
    catalog().gte("release_date", dayOf(since)).lte("release_date", today()).order("release_date", {ascending: false}).order("id").limit(BR_SHELF).then(rowsOf),
    likedShelf()]);
  return [{name: "Popular right now", ids: popular}, {name: "New", ids: fresh}, liked].filter(s => s && s.ids.length >= BR_LEAST);
}
const browsing = () => Object.keys(BR_ANY).some(k => BR[k] !== BR_ANY[k]), picksOf = () => Object.keys(BR_ANY).map(k => BR[k]).join("|");
/* Loads whatever the page needs next, then draws it again. */
let brBusy = false;
async function loadBrowse(){
  if (brBusy || BR.wrong) return;
  const picks = picksOf();
  brBusy = true;
  try {
    if (!BR.choices) { const {data, error} = await SB.rpc("catalog_choices"); if (error) throw error; BR.choices = data; }
    if (browsing()) { if (!BR.grid || BR.grid.picks !== picks) { const r = await browseRows(0); BR.grid = {picks, ids: rowsOf(r), count: r.count}; } }
    else if (!BR.shelves) BR.shelves = await browseShelves();
  } catch (err) { console.warn("browse", err); BR.wrong = true; }
  brBusy = false;
  if (S.view === "browse") renderBrowse();
}
async function browseMore(btn){
  const g = BR.grid, from = g.ids.length; btn.disabled = true; btn.textContent = "Loading…";
  try { const got = rowsOf(await browseRows(from)); if (BR.grid === g) g.ids.push(...got.filter(id => !g.ids.includes(id))); }
  catch (err) { toast(errText(err)); }
  if (S.view !== "browse" || BR.grid !== g) return;
  renderBrowse(); const next = $("v-browse").querySelectorAll(".shelf .pc")[from]; if (next) next.focus({preventScroll: true});
}
/* What the drop-downs offer. A genre or decade with a single title isn't worth a line, except the one that's picked. */
function browseOptions(){
  const c = BR.choices || {media: [], genres: [], decades: []}, has = m => c.media.some(x => x[0] === m), here = ([m]) => BR.medium === "All" || m === BR.medium;
  const tally = (rows, name) => { const n = new Map(); rows.filter(here).forEach(x => name(x).forEach(k => n.set(k, (n.get(k) || 0) + x[2]))); return n; };
  const some = (n, on) => [...n.keys()].filter(k => n.get(k) > 1 || String(k) === on), genres = some(tally(c.genres, x => genresOf({"Genres": x[1]})), BR.genre).sort((a, b) => a.localeCompare(b));
  if (BR.genre && !genres.includes(BR.genre)) genres.push(BR.genre);
  const decades = some(tally(c.decades, x => [x[1]]), BR.decade).sort((a, b) => b - a); if (BR.decade && !decades.includes(Number(BR.decade))) decades.push(Number(BR.decade));
  return {medium: ["Medium", [["All", "Everything"], ...MEDIA.slice(1).filter(([m]) => has(m) || m === BR.medium)]], genre: ["Genre", [["", "Any genre"], ...genres.map(g => [g, g])]],
    decade: ["Year", [["", "Any year"], ...decades.map(y => [String(y), y + "s"])]], sort: ["Sort by", BR_SORTS]};
}
const kindYear = t => { const m = t["Media Type"], n = m === "Video Game" ? "game" : NOUN[m] || "title"; return [n[0].toUpperCase() + n.slice(1), t["Year"]].filter(Boolean).join(", "); };
function catalogCard(e){
  const t = titleOf(e);
  return `<button class="pc" data-open="${esc(e["Entry ID"])}">${coverBox(t, `<span class="strip" style="background:${mcol(t["Media Type"])}"></span>${e.New ? "" : `<span class="own">In your log</span>`}`)}<span class="t">${esc(t["Title"])}</span><span class="kind">${esc(kindYear(t))}</span></button>`;
}
function renderBrowse(){
  const at = document.activeElement, used = !at ? "" : at.dataset.browse ? "#br-" + at.dataset.browse : at.closest("#v-browse .libtabs") ? "#v-browse .libtabs [aria-pressed=true]" : "", picked = browsing(), grid = picked ? BR.grid : null, late = grid && grid.picks !== picksOf(), total = BR.choices && BR.choices.media.reduce((n, x) => n + x[1], 0);
  let body;
  if (BR.wrong) body = `<div class="none"><p>The catalog didn’t load. Check your connection and try again.</p><button class="btn" id="brRetry">Try again</button></div>`;
  else if (picked ? !grid : !BR.shelves) { body = `<p class="empty">Looking through the catalog…</p>`; loadBrowse(); }
  else if (picked) {
    if (late) loadBrowse();   // the last answer stays up until the new one is here
    const rows = grid.ids.map(asEntry); setCtx(rows);
    body = `<div class="brsay"><p role="status">${plural(grid.count, "title").replace(/^\d+/, n => Number(n).toLocaleString())}</p><button class="lnk" id="brClear">Clear</button></div>
     ${rows.length ? `<div class="shelf"${late ? ` aria-busy="true"` : ""}>${rows.map(catalogCard).join("")}</div>${rows.length < grid.count ? `<button class="btn" id="brMore">Show more</button>` : ""}` : `<p class="empty">Nothing in the catalog matches that yet.</p>`}`;
  } else {
    S.rows = {}; setCtx([]);
    body = BR.shelves.map((s, i) => { S.rows["shelf" + i] = s.ids.map(asEntry);
      return `<section class="brshelf"><h2 id="brs${i}">${esc(s.name)}</h2><div class="strips" role="group" aria-labelledby="brs${i}" data-row-key="shelf${i}">${S.rows["shelf" + i].map(catalogCard).join("")}</div></section>`; }).join("") || `<p class="empty">Pick a medium, a genre or a year to look around.</p>`;
  }
  const were = [...$("v-browse").querySelectorAll(".strips")].map(x => x.scrollLeft);
  $("v-browse").innerHTML = `<div class="pad">
   <div class="headrow"><div><h1 class="h1">Library</h1><p class="lede">${total ? `${total.toLocaleString()} titles in the catalog.` : "Everything in the catalog."}</p></div>${libTabs("browse")}</div>
   <div class="narrow four" role="group" aria-label="Filters">${Object.entries(browseOptions()).map(([k, [name, opts]]) => `<select id="br-${k}" data-browse="${k}" aria-label="${name}"${BR[k] !== BR_ANY[k] && k !== "sort" ? " data-on" : ""}>${opts.map(([val, l]) => `<option value="${esc(val)}"${val === BR[k] ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`).join("")}</div>
   ${body}</div>`;
  $("v-browse").querySelectorAll(".strips").forEach((x, i) => { x.scrollLeft = were[i] || 0; });
  if (used) document.querySelector(used).focus({preventScroll: true});   // it was drawn again
}

/* ---------- lists ---------- */
/* A list has its titles as title ids, in order. One that isn't in the log right now doesn't show, but keeps its place for when it's back. */
const LIST_MOST = 1000;   // the database takes no more
const listById = id => S.lists.find(l => l.id === id);
const logByTitle = () => new Map(mineAll().map(e => [e["Title ID"], e]));
const onList = (l, log = logByTitle()) => l.titles.map(id => log.get(id)).filter(Boolean);
const listsWith = id => S.lists.filter(l => l.titles.includes(id));
const listSays = l => `${plural(onList(l).length, "title")}, ${!l.is_public ? "only you" : DB.prof.is_public ? "on your public log" : "hidden while your log is private"}`;
const libTabs = on => `<div class="libtabs" role="group" aria-label="Library view">${[["library", "Titles"], ["browse", "Browse"], ["lists", "Lists"]].map(([k, l]) => `<button data-tab="${k}" aria-pressed="${k === on}">${l}</button>`).join("")}</div>`;
/* The first few covers of a list, fanned out like cards. */
const fanHTML = titles => `<span class="fan" aria-hidden="true">${titles.slice(0, 5).map(t => coverBox(t)).join("") || `<span class="blank"></span>`}</span>`;
const placeOn = (l, i) => l.numbered ? `<span class="lno">${i + 1}</span>` : "";
function renderLists(){
  const all = S.lists, out = all.filter(l => l.is_public).length, add = cls => `<button class="btn act ${cls}" data-newlist>New list</button>`;
  setCtx([]);
  $("v-lists").innerHTML = `<div class="pad">
   <div class="headrow"><div><h1 class="h1">Library</h1><p class="lede">${all.length ? `${plural(all.length, "list")}${out && DB.prof.is_public ? `, ${out === all.length ? out === 1 ? "on your public log" : "all on your public log" : out + " on your public log"}` : ""}.` : S.loaded ? "Nothing here yet." : "Reading your log…"}</p></div>${libTabs("lists")}
    ${all.length ? add("") : ""}</div>
   ${all.length ? `<div class="lcards">${all.map(l => `<button class="lcard" data-list="${esc(l.id)}">${fanHTML(onList(l).map(titleOf))}<b>${esc(l.name)}</b><span>${listSays(l)}</span></button>`).join("")}</div>${canEdit() ? add("ph-only") : ""}`
    : S.loaded ? `<div class="none"><p>Make a list for anything: the best of the year, Friday movie nights, or what to finish before summer.</p>${add("")}</div>` : ""}</div>`;
}
function renderList(){
  const l = listById(S.list), rows = l ? onList(l) : [], back = `<button class="btn plain" data-tab="lists">All lists</button>`;
  setCtx(rows);
  if (!l) { $("v-list").innerHTML = `<div class="pad">${back}${S.loaded ? `<h1 class="h1">This list isn’t here</h1><p class="lede">It may have been removed. If so, you can put it back from Settings for 30 days.</p>` : `<p class="empty">Reading your log…</p>`}</div>`; return; }
  $("v-list").innerHTML = `<div class="pad">${back}
   <div class="headrow"><div><h1 class="h1">${esc(l.name)}</h1>${l.about ? `<p class="lede">${esc(l.about)}</p>` : ""}<p class="lsay">${listSays(l)}.</p></div>
    <div class="acts"><button class="btn" id="editList">Edit list</button><button class="btn act" id="addToList">Add titles</button></div></div>
   ${rows.length ? `<div class="shelf">${rows.map((e, i) => { const t = titleOf(e), n = newestScore(e);
    return `<button class="pc" data-open="${esc(e["Entry ID"])}">${ribbonCover(e, `<span class="strip" style="background:${mcol(t["Media Type"])}"></span>${placeOn(l, i)}`)}<span class="t">${esc(t["Title"])}</span>${n ? `<span class="st">${stamp(n.score)}</span>` : ""}</button>`; }).join("")}</div>`
    : `<p class="empty">Nothing on this list yet. Add titles from your library.</p>`}</div>`;
}

/* ---------- reviews ---------- */
function reviewHTML(e){
  const t = titleOf(e), ns = newestScore(e), tags = list(e["Tags"]);
  const brief = !e["Review"] && !tags.length;   // only a score or a verdict: one line is enough
  return `<article class="rv${brief ? " brief" : ""}"><button class="pc" data-open="${esc(e["Entry ID"])}" aria-label="Open ${esc(t["Title"])}">${coverBox(t, `<span class="strip" style="background:${mcol(t["Media Type"])}"></span>`)}</button>
   <div><h2><button data-open="${esc(e["Entry ID"])}">${esc(t["Title"])}</button></h2>
    <p class="by">${esc([mediaName(t["Media Type"]).replace(/s$/, ""), [t["Creator"], t["Year"]].filter(Boolean).join(", ")].filter(Boolean).join(", "))}</p>
    ${e["Review"] ? `<p class="txt">${esc(e["Review"])}</p>` : ""}
    ${tags.length ? `<div class="tagrow" style="margin-top:14px">${tags.map(x => `<span>${esc(x)}</span>`).join("")}</div>` : ""}</div>
   <div class="side">${ns ? `<div class="rv-got">${pictureBtn(e, "rp-at icon")}<span class="bigstamp" aria-label="${esc(ns.score)} out of 10">${esc(ns.score)}</span></div><span class="muted" style="font-size:13px">out of 10${ns.from ? ", " + ns.from : ""}</span>` : ""}
    ${e["Recommended"] === "Recommended" ? `<span class="badge b-good">Recommended</span>` : e["Recommended"] ? `<span class="badge b-plain">Not recommended</span>` : ""}
    ${e["Review Date"] ? `<span class="type muted" style="font-size:13px">${esc(/^\d{4}$/.test(e["Review Date"]) ? e["Review Date"] : fmtDate(e["Review Date"]))}</span>` : ""}
    ${canEdit() ? `<button class="lnk" data-review="${esc(e["Entry ID"])}" aria-label="Edit review of ${esc(t["Title"])}">Edit review</button>` : ""}</div></article>`;
}
function renderReviews(){
  const all = mine().filter(e => e["Recommended"] || e["Review"] || e["Rating"] != null || runsOf(e).some(r => r["Updated Rating"] != null))
    .sort((a, b) => String(b["Review Date"]).localeCompare(String(a["Review Date"])));
  setCtx(all);
  const scores = all.map(newestScore).filter(Boolean).map(s => s.score);
  const avg = scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : "—";
  const rec = all.filter(e => e["Recommended"] === "Recommended").length, verdict = rec === all.length ? (rec === 1 ? "recommended" : "all recommended") : `${rec || "none"} recommended`;
  const dist = Array.from({length: 10}, (_, i) => scores.filter(s => Math.round(s) === i + 1).length), dmax = Math.max(1, ...dist);
  const byM = {}; all.forEach(e => { const ns = newestScore(e); if (!ns) return; const m = titleOf(e)["Media Type"]; (byM[m] = byM[m] || []).push(ns.score); });
  const waiting = mine().filter(e => (e["Status"] === "Finished" || e["Status"] === "Dropped") && !e["Recommended"] && !e["Review"] && e["Rating"] == null);
  $("v-reviews").innerHTML = `<div class="pad"><div class="rv-grid"><div>
   <div class="headrow"><div><h1 class="h1">Reviews</h1><p class="lede">${all.length ? `${plural(all.length, "review")}${all.some(e => e["Recommended"]) ? ", " + verdict : ""}. Newest first.` : "No reviews yet."}</p></div>
    ${canEdit() ? `<button class="btn act" id="writeBtn">Write a review</button>` : ""}</div>
   ${mediaRow()}${waiting.length && canEdit() ? `<div class="waiting"><b>Waiting for a review:</b>${waiting.slice(0, 6).map(e => `<button data-review="${esc(e["Entry ID"])}">${esc(titleOf(e)["Title"])}</button>`).join("")}</div>` : ""}
   <div style="margin-top:26px">${all.length ? all.map(reviewHTML).join("") : `<p class="empty">${canEdit() ? "No reviews yet. Finish something, or use Write a review." : "Nothing reviewed here yet."}</p>`}</div></div>
   <aside style="display:flex;flex-direction:column;gap:30px;padding-top:6px">
    <div><h2 style="font-size:18px">Average score</h2><p style="margin:2px 0 0;display:flex;align-items:baseline;gap:8px"><span class="type" style="font-weight:700;font-size:44px;color:var(--accent)">${avg}</span><span class="muted" style="font-size:15px">${scores.length ? "from " + plural(scores.length, "score") : ""}</span></p></div>
    <div><h2 style="font-size:18px;margin-bottom:12px">How you score</h2><div class="dist" role="img" aria-label="${dist.map((n, i) => n ? n + " scored " + (i + 1) : "").filter(Boolean).join(", ") || "No scores yet"}">${dist.map((n, i) => `<div><span class="bar"><i class="${n ? "on" : ""}" style="height:${n ? 8 + n / dmax * 56 : 4}px"></i></span><span>${i + 1}</span></div>`).join("")}</div></div>
    ${Object.keys(byM).length ? `<div><h2 style="font-size:18px;margin-bottom:10px">By medium</h2><dl class="kv">${Object.entries(byM).map(([m, a]) => `<dt><span class="sw" style="background:${mcol(m)}"></span>${esc(mediaName(m))}</dt><dd>${plural(a.length, "review")}, ${(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1)}</dd>`).join("")}</dl></div>` : ""}
   </aside></div></div>`;
}

/* ---------- goals ---------- */
const GOAL_TYPES = [["Finish Count","Finish a number of titles","Counts titles you finish in the year."],["Backlog Cleanup","Finish more than you add","Shrink the pile overall."],
  ["Challenge","Finish a list you pick","Choose the exact titles."],["Variety","Try different genres or media","Branch out."],
  ["Oldest First","Oldest first","Finish titles that have waited over a year."],["One a Month","One a month","Finish at least one title every month."],
  ["Finish the Series","Finish the series","Clear every entry in a series you started."],["Quick Wins","Quick wins","Finish a few short titles, to build momentum."]];
function goalStats(g){
  const yr = String(g["Year"]), media = g["Media Type"] && g["Media Type"] !== "All" ? g["Media Type"] : "", target = num(g["Target"]);
  const mineE = S.entries.filter(e => e["Member"] === g["Member"] && (!media || titleOf(e)["Media Type"] === media));
  /* again: titles finished a second time that this goal can count, whether or not it's set to. The pile only gets smaller the first time. */
  const kind = g["Goal Type"], again = ["Finish Count", "One a Month", "Variety", "Quick Wins"].includes(kind) ? doneIn(yr, mineE).filter(e => e.Again && (kind !== "Quick Wins" || isShort(titleOf(e)))) : [];
  const done = [...mineE.filter(e => finishedIn(e, yr)), ...(g["Count Repeats"] === false ? [] : again)];
  const now = new Date(), y = Number(yr), start = new Date(y, 0, 1), end = new Date(y + 1, 0, 1);
  const frac = now < start ? 0 : now >= end ? 1 : (now - start) / (end - start);
  return {yr, media, target, mineE, done, again, frac, daysLeft: Math.max(0, Math.ceil((end - now) / 864e5)), past: now >= end, future: now < start};
}
const backlogOf = s => ({added: s.mineE.filter(e => !e["Imported"] && addedDay(e).startsWith(s.yr)).length, done: s.done.filter(e => sinceImport(e, dateOnly(e["Finished"]))).length});
/* ----- the four goals that clear the backlog: how far each one is, and one line about where it stands -----
   on: the squares to fill in. note: HTML. */
const nextYear = day => Number(day.slice(0, 4)) + 1 + day.slice(4);
/* Finished more than a year after it was added. A finish with only a year counts from January 1, so it has to have waited that long by then. */
function waitedYear(e){
  const f = e["Finished"], day = dateOnly(f) || (/^\d{4}$/.test(f) ? f + "-01-01" : isMonth(f) ? f + "-01" : ""), from = addedDay(e);
  return !!day && !!from && day >= nextYear(from);
}
const isShort = t => t["Media Type"] === "Movie" || (hoursLeft(t) ?? 10) < 10;
const inSeries = (e, name) => simple(titleOf(e)["Series"]) === simple(name) && !["Dropped", "Coming Soon"].includes(e["Status"]);
const monthName = m => new Date(2026, m - 1, 1).toLocaleDateString(undefined, {month: "long"});
const goalLink = e => `<button class="lnk" data-open="${esc(e["Entry ID"])}">${esc(titleOf(e)["Title"])}</button>`;
function backlogGoal(g, s = goalStats(g)){
  const type = g["Goal Type"], many = s.media ? (MNOUN[s.media] || ["title", "titles"]) : ["title", "titles"], fill = (n, t) => Array.from({length: Math.min(t, 48)}, (_, i) => i < n);
  if (type === "Oldest First") {
    const n = s.done.filter(waitedYear).length, t = s.target || 5, old = s.mineE.filter(e => inBacklog(e) && e["Added"]).sort((a, b) => a["Added"].localeCompare(b["Added"]))[0], ripe = old && nextYear(addedDay(old)) <= today();
    return {n, t, on: fill(n, t), ripe, title: "Oldest first", sub: `Finish ${many[1]} that have waited over a year.`,
      note: n >= t ? "Goal met." : s.past ? `Finished ${n} of ${t}.` : !old ? "Nothing is waiting right now." : ripe ? `Longest waiting: ${goalLink(old)}` : `Nothing has waited a year yet. ${goalLink(old)} gets there first, on ${esc(fmtDate(nextYear(addedDay(old))))}.`};
  }
  if (type === "One a Month") {
    /* A goal set partway through its year starts with that month, so it can still be met. */
    const made = addedDay(g), from = made.slice(0, 4) === s.yr ? Number(made.slice(5, 7)) : 1, at = s.future ? 0 : s.past ? 13 : new Date().getMonth() + 1;
    const got = new Set(s.done.map(e => Number(String(e["Finished"]).slice(5, 7)))), on = Array.from({length: 13 - from}, (_, i) => got.has(from + i)), n = on.filter(Boolean).length;
    const names = on.map((x, i) => x && monthName(from + i)).filter(Boolean), open = at <= 12 && !got.has(at) ? `${monthName(at)} is still open.` : "";
    return {n, t: on.length, on, title: "One a month", sub: `Finish at least one ${many[0]} every month${from > 1 ? `, from ${monthName(from)}` : ""}.`, kept: n >= Math.min(at, 13) - from,
      note: n >= on.length ? "Goal met." : s.future ? "It starts in January." : [n > 3 ? `${n} months are done.` : n ? `${andList(names)} ${n === 1 ? "is" : "are"} done.` : "", open].filter(Boolean).join(" ") || "No months yet."};
  }
  if (type === "Finish the Series") {
    const name = g["Details"] || "the series", all = s.mineE.filter(e => inSeries(e, g["Details"])), on = all.map(e => e["Status"] === "Finished").sort((a, b) => b - a), n = on.filter(Boolean).length, left = all.length - n;
    const kinds = [...new Set(all.map(e => titleOf(e)["Media Type"]))], word = kinds.length === 1 && MNOUN[kinds[0]] || ["title", "titles"];
    return {n, t: all.length, on: on.slice(0, 48), title: "Finish the series", full: `Finish the series: ${name}`, sub: "Clear every entry in a series you started.",
      note: !all.length ? `Nothing from ${esc(name)} is in your log right now.` : `<b>${esc(name)}:</b> ${left ? `${left === 1 ? "one" : left} ${word[left === 1 ? 0 : 1]} to go` : "all done"}`};
  }
  if (type === "Quick Wins") {
    const n = s.done.filter(e => isShort(titleOf(e))).length, t = s.target || 5, words = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
    return {n, t, on: fill(n, t), title: "Quick wins", sub: `Finish ${words[t] || t} short ${many[t === 1 ? 0 : 1]}, to build momentum.`,
      note: n >= t ? "Goal met." : s.past ? `Finished ${n} of ${t}.` : s.media === "Movie" ? "Every movie counts as short." : s.media ? "Short means under 10 hours." : "Short means a movie, or under 10 hours."};
  }
  return null;
}
/* The titles in a "list you pick" goal, separated by semicolons. One in the middle of a title someone has, such as Steins;Gate, doesn't separate. */
function pickedNames(details){
  const parts = String(details || "").split(";"), have = parts.length > 1 ? new Set([...S.titles.values()].map(t => simple(t["Title"]))) : null, out = [];
  for (let i = 0; i < parts.length; i++) {
    const both = i + 1 < parts.length && /\S$/.test(parts[i]) && /^\S/.test(parts[i + 1]) ? parts[i] + ";" + parts[i + 1] : "";
    if (both && have.has(simple(both))) { out.push(both.trim()); i++; } else out.push(parts[i].trim());
  }
  return out.filter(Boolean);
}
/* The one a name in that goal stands for. When a manga and its anime share the name, a finished one counts. */
function pickedEntry(all, name){ const same = all.filter(e => simple(titleOf(e)["Title"]) === simple(name)); return same.find(e => e["Status"] === "Finished") || same[0]; }
function paceClass(p){ p = String(p || "").toLowerCase(); return p.startsWith("on pace") ? "p-on" : p.startsWith("behind") || p.startsWith("missed") ? "p-behind" : p.startsWith("done") ? "p-done" : "p-other"; }
function goalCard(g){
  const s = goalStats(g), type = g["Goal Type"], pace = g["Pace"] || "", scope = s.media ? mediaWord(s.media) : "any medium";
  const B = backlogGoal(g, s);
  let title = g["Goal"] || "", sub = "", body = "";
  if (B) {
    title = title || B.title; sub = B.sub;
    body = `${B.t ? `<div class="gsq" role="img" aria-label="${B.n} of ${B.t}">${B.on.map(x => `<i class="${x ? "on" : ""}"></i>`).join("")}</div>` : ""}<p class="gnote">${B.note}</p>`;
  } else if (type === "Finish Count") {
    const t = s.target || 0, n = s.done.length, cap = Math.min(t, 48), at = Math.round(t * s.frac), re = s.done.filter(e => e.Again), firsts = n - re.length;
    title = title || `Finish ${t} titles`; sub = `${scope[0].toUpperCase() + scope.slice(1)}, in ${s.yr}`;
    body = `<div style="display:flex;align-items:baseline;gap:10px"><span class="type done-n" style="font-weight:700;font-size:48px;line-height:1">${n}</span><span class="type muted" style="font-size:18px">/ ${t} finished</span></div>
     ${cap ? `<div class="boxes" role="img" aria-label="${n} of ${t} finished; on pace would be ${at}">${Array.from({length: cap}, (_, i) => `<span class="${i < n ? "on" : ""}${i >= firsts && i < n ? " re" : ""} ${i === at && at < t && !s.past ? "pace" : ""}"></span>`).join("")}</div>` : ""}
     <p class="muted" style="margin:0;font-size:15px;line-height:1.5">${n >= t ? "Goal met." : s.past ? `Finished ${n} of ${t}.` : `${at > n ? `The line marks where you’d be on pace today. ` : ""}Finish <b style="color:var(--ink)">${t - n} more</b> in the next ${plural(s.daysLeft, "day")} to make it.`}</p>${re.length && firsts < cap ? `<p class="gnote">${re.length === 1 ? `The striped square is your ${againWords(titleOf(re[0])["Media Type"])[2]} of ${goalLink(re[0])}.` : `The striped squares are ${againCount(re)}.`}</p>` : ""}`;
  } else if (type === "Backlog Cleanup") {
    const {added, done: n} = backlogOf(s), need = s.target || 1, max = Math.max(1, n, added);
    title = title || "Finish more than you add"; sub = `Backlog cleanup, ${scope}`;
    body = `<div class="duo"><span>Finished</span><span class="bar"><i style="width:${n / max * 100}%;background:var(--primary)"></i></span><span style="text-align:right;font-weight:700">${n}</span>
     <span>Added</span><span class="bar"><i style="width:${added / max * 100}%;background:var(--line)"></i></span><span style="text-align:right;font-weight:700">${added}</span></div>
     <p class="muted" style="margin:0;font-size:15px;line-height:1.5">${n - added >= 0 ? `You’ve cleared <b style="color:var(--ink)">${n - added} more</b> than you added.` : `You’ve added <b style="color:var(--ink)">${added - n} more</b> than you finished.`} The goal is ${need} more.</p>`;
  } else if (type === "Challenge") {
    const names = pickedNames(g["Details"]);
    const items = names.map(nm => { const e = pickedEntry(s.mineE, nm); const t = e && titleOf(e); const ok = e && e["Status"] === "Finished";
      return `<li class="${ok ? "done" : ""}"><span class="bx">[${ok ? "x" : "&nbsp;"}]</span><span class="nm">${e ? `<button class="lnk" style="color:inherit;font-weight:500;min-height:0;text-align:left" data-open="${esc(e["Entry ID"])}">${esc(t["Title"])}</button>` : esc(nm)}</span><span class="note">${ok ? (dateOnly(e["Finished"]) ? "done " + esc(shortDate(e["Finished"])) : "done") : e ? esc(progressText(e, t) === "—" ? label(e["Status"], t["Media Type"]) : progressText(e, t)) : "not logged"}</span></li>`; });
    title = title || `Finish ${plural(names.length, "picked title")}`; sub = `Challenge, by Dec 31, ${s.yr}`;
    body = names.length ? `<ul class="checks">${items.join("")}</ul>` : `<p class="muted" style="margin:0">No titles in this goal yet. Choose Edit goal to add them.</p>`;
  } else if (type === "Variety") {
    const byMedia = String(g["Details"] || "").toLowerCase().includes("media");
    const got = [...new Set(s.done.flatMap(e => byMedia ? [mediaName(titleOf(e)["Media Type"])] : list(titleOf(e)["Genres"])))];
    const pool = [...new Set(s.mineE.flatMap(e => byMedia ? [mediaName(titleOf(e)["Media Type"])] : list(titleOf(e)["Genres"])))].filter(x => !got.includes(x)).slice(0, 8);
    title = title || `Try ${s.target || ""} ${byMedia ? "media" : "genres"}`.replace("  ", " "); sub = `Variety: different ${byMedia ? "media" : "genres"} finished in ${s.yr}`;
    body = `<div class="genres">${got.map(x => `<span class="on">${esc(x)}</span>`).join("")}${pool.map(x => `<span>${esc(x)}</span>`).join("")}</div>
     <p class="muted" style="margin:0;font-size:15px;line-height:1.5">${s.target && got.length >= s.target ? "Goal met." : `${got.length}${s.target ? " of " + s.target : ""} so far.`}${pool.length ? " Dashed ones are in your library but not finished yet this year." : ""}</p>`;
  } else { title = title || type || "Goal"; body = `<p class="muted" style="margin:0">${esc(g["Progress"] || "")}</p>`; }
  return `<article class="goal" data-goal="${esc(g["Goal ID"])}"><div class="gh"><div><h2>${esc(title)}</h2><p class="sub">${esc(sub)}</p></div>
   <div class="right">${B ? `<span class="type gcount" aria-hidden="true">${B.n} / ${B.t}</span>` : ""}${pace ? `<span class="badge ${paceClass(pace)}">${esc(pace)}</span>` : ""}</div></div>${body}
   ${s.again.length && canEdit() ? `<label class="chk"><input type="checkbox" data-countagain="${esc(g["Goal ID"])}"${g["Count Repeats"] === false ? "" : " checked"}><span>Count rewatches, rereads and replays</span></label>` : ""}
   ${canEdit() ? `<div class="gfoot"><button class="lnk" data-editgoal="${esc(g["Goal ID"])}" aria-label="Edit goal: ${esc(B && B.full || title)}">Edit goal</button></div>` : ""}</article>`;
}
function renderGoals(){
  const yrNow = thisYear(), goals = (S.goals || []).filter(g => g["Member"] === S.viewing);
  const years = [...new Set([yrNow, ...recapYears(), ...goals.map(g => String(g["Year"])).filter(Boolean)])].sort();
  if (!years.includes(S.goalYear)) S.goalYear = yrNow;
  const shown = goals.filter(g => String(g["Year"]) === S.goalYear && canEdit());
  const onPace = shown.filter(g => paceClass(g["Pace"]) === "p-on" || paceClass(g["Pace"]) === "p-done").length;
  const done = doneIn(S.goalYear);
  const hours = done.reduce((a, e) => a + (num(titleOf(e)["Hours (Main)"]) || 0), 0);
  const top = done.map(newestScore).filter(Boolean).reduce((a, s) => Math.max(a, s.score), 0);
  const days = Math.max(0, Math.ceil((new Date(Number(S.goalYear) + 1, 0, 1) - new Date()) / 864e5));
  const past = goals.filter(g => String(g["Year"]) < S.goalYear), held = document.activeElement.dataset.countagain;
  $("v-goals").innerHTML = `<div class="pad"><div class="rv-grid goals"><div>
   <div class="headrow"><div><h1 class="h1">Goals for ${esc(S.goalYear)}</h1><p class="lede">${shown.length ? `${plural(shown.length, "goal")}, ${onPace} on pace or done.` : "No goals for this year yet."}${S.goalYear === yrNow ? ` ${plural(days, "day")} left in the year.` : ""}</p></div>
    <div class="ctl">${years.length > 1 ? `<div class="seg2" role="group" aria-label="Year">${years.map(y => `<button data-year="${esc(y)}" aria-pressed="${y === S.goalYear}">${esc(y)}</button>`).join("")}</div>` : ""}
     ${canEdit() ? `<button class="btn act" id="newGoal">New goal</button>` : ""}</div></div>
   ${shown.length ? `<div class="goal-grid">${shown.map(goalCard).join("")}</div>` : `<p class="empty" style="margin-top:26px">${canEdit() ? "Set a goal for the year: a number to finish, one title a month, or the ones that have waited longest." : "Nothing to show here."}</p>`}
   </div>
   <aside style="display:flex;flex-direction:column;gap:22px">
    <div class="wrapped"><h2>Your ${esc(S.goalYear)} recap</h2>
     <p>${recapOpen(S.goalYear) ? "How the year went:" : "It opens December 31. Here’s your year so far."}</p>
     <dl class="kv type" style="font-size:15px"><dt>Finished</dt><dd style="font-weight:700">${done.length}</dd>
      <dt>Game hours, about</dt><dd style="font-weight:700">${Math.round(hours)}</dd>
      <dt>Highest score</dt><dd style="font-weight:700">${top ? top + "/10" : "none yet"}</dd></dl>
     <p style="margin:14px 0 0;font-size:13px">Game hours add up the main-story times of the games you finished. They’re an estimate, not time played.</p>
     ${recapOpen(S.goalYear) && done.length ? `<button class="btn" data-recap="${esc(S.goalYear)}">Open your recap</button>` : ""}</div>
    <div><h2 style="font-size:18px;margin-bottom:8px">How pace works</h2><p class="muted" style="margin:0;font-size:15px;line-height:1.55">Each goal compares where you are with where you’d be if you spread it evenly over the year.</p></div>
    <div><h2 style="font-size:18px;margin-bottom:8px">What’s in your backlog</h2><p class="muted" style="margin:0;font-size:15px;line-height:1.55">Titles that are planned, in progress or on hold. Your wishlist and titles that aren’t out yet don’t count.</p></div>
    ${past.length ? `<div><h2 style="font-size:18px;margin-bottom:8px">Earlier years</h2><p class="past">${past.map(g => { const b = goalBrief(g); return `<span class="type">[${paceClass(g["Pace"]) === "p-done" ? "x" : "&nbsp;"}]</span> ${esc(b.title)} <span class="type muted">${esc(g["Year"])}, ${b.n}/${b.t}</span>`; }).join("<br>")}</p></div>` : ""}
   </aside></div></div>`;
  if (held) { const box = document.querySelector(`[data-countagain="${CSS.escape(held)}"]`); if (box) box.focus({preventScroll: true}); }
  markGoals();
}
/* A square filled since this browser last showed the goal is colored in as you watch, once. The first look at a goal, and a goal whose
   number was changed, only get remembered. */
function markGoals(){
  if (S.view !== "goals" || S.cur || dlg.open || !$("post").hidden || $("app").hidden) return;
  let seen = {}; try { seen = JSON.parse(localStorage.getItem("ln-goals")) || {}; } catch {}
  document.querySelectorAll("#v-goals [data-goal]").forEach(card => {
    const squares = [...card.querySelectorAll(".boxes>span,.gsq>i")], g = S.goals.find(x => x["Goal ID"] === card.dataset.goal);
    if (!squares.length || !g) return;
    const now = squares.map(x => x.classList.contains("on") ? 1 : 0).join(""), was = seen[g["Goal ID"]] || "";
    seen[g["Goal ID"]] = now;
    const fresh = was.length === now.length ? squares.filter((x, i) => now[i] === "1" && was[i] === "0") : [];
    if (fresh.length && fresh.length < 6) LNMove.colorIn(fresh, card.querySelector(".gcount,.done-n"));
  });
  try { localStorage.setItem("ln-goals", JSON.stringify(seen)); } catch {}
}

/* The checkbox on a goal that rewatches, rereads or replays could count toward. */
async function countAgain(box){
  const on = box.checked;
  try { await updateRow("Goals", box.dataset.countagain, {"Count Repeats": on}); }
  catch (err) { toast(errText(err)); box.checked = !on; }
}

/* ---------- yearly recap ---------- */
/* A year's recap opens on its last day and stays open. The card itself is drawn in recap.js. */
const recapOpen = yr => today() >= yr + "-12-31";
const recapYears = () => [...new Set(finishes(mineAll()).map(e => String(e["Finished"] || "").slice(0, 4)).filter(y => /^\d{4}$/.test(y) && y <= thisYear()))].sort();
function recapNote(){   // on Home from December 31 to the end of January
  const now = today(), yr = now.slice(5) === "12-31" ? now.slice(0, 4) : now.slice(5, 7) === "01" ? String(now.slice(0, 4) - 1) : "";
  return yr && canEdit() && recapYears().includes(yr) ? `<div class="rc-open"><p>Your ${yr} recap is ready.</p><button class="btn" data-recap="${yr}">Open your recap</button></div>` : "";
}
function recapData(yr){
  const done = doneIn(yr), sc = e => { const x = newestScore(e); return x ? x.score : null; };
  const once = [...new Map(done.map(e => [e["Entry ID"], e]).reverse()).values()].reverse();   // a title finished twice in the year has one score
  const scored = once.filter(e => sc(e) != null), byDate = done.filter(e => dateOnly(e["Finished"])).sort((a, b) => dateOnly(a["Finished"]).localeCompare(dateOnly(b["Finished"])));
  const best = [...once].sort((a, b) => (sc(b) ?? -1) - (sc(a) ?? -1) || String(b["Finished"]).localeCompare(String(a["Finished"])));
  const genres = {}; once.forEach(e => list(titleOf(e)["Genres"]).forEach(g => { genres[g] = (genres[g] || 0) + 1; }));
  return {year: yr, who: S.viewing, count: done.length, done, best, byDate,
    media: MEDIA.filter(([k]) => k !== "All").map(([key, name]) => ({key, name, n: done.filter(e => titleOf(e)["Media Type"] === key).length})),
    top: best.slice(0, 3).map(e => { const t = titleOf(e); return {title: t["Title"], media: t["Media Type"], src: artSrc(t), score: sc(e), color: mcol(t["Media Type"])}; }),
    avg: scored.length ? (scored.reduce((a, e) => a + sc(e), 0) / scored.length).toFixed(1) : "",
    hours: Math.round(done.reduce((a, e) => a + (num(titleOf(e)["Hours (Main)"]) || 0), 0)),
    genre: Object.entries(genres).sort((a, b) => b[1] - a[1])[0], quote: best.find(e => e["Review"] && !e["Review Spoilers"])};   // the card may be shared
}
let recap = null;
function renderRecap(){
  const years = recapYears().filter(recapOpen), yr = S.recapYear || years[years.length - 1] || thisYear(), el = $("v-recap");
  const back = `<button class="btn plain" data-tab="goals">Back to goals</button>`;
  if (!recapOpen(yr) || !recapYears().includes(yr)) {
    el.innerHTML = `<div class="pad">${back}<h1 class="h1" style="margin-top:14px">Your ${esc(yr)} recap</h1><p class="lede">${!S.loaded ? "Reading your log…" : recapOpen(yr) ? `Nothing in your log has a ${esc(yr)} finish date. Add the date on a finished title and it shows up here.` : `It opens December 31. ${plural(doneIn(yr).length, "title")} finished so far.`}</p></div>`; recap = null; return;
  }
  const d = recapData(yr), monthly = d.done.filter(e => /^\d{4}-\d\d/.test(e["Finished"])), months = Array.from({length: 12}, (_, i) => monthly.filter(e => Number(e["Finished"].slice(5, 7)) === i + 1));
  const most = Math.max(...months.map(m => m.length)), names = months.map((_, i) => new Date(2000, i, 1).toLocaleDateString(undefined, {month: "long"}));
  const busy = months.map((m, i) => most && m.length === most ? i : -1).filter(i => i >= 0), undated = d.count - monthly.length, h = Math.min(18, Math.floor(132 / Math.max(1, most)));
  const row = (k, e, r) => `<div><dt>${k}</dt><dd><button data-open="${esc(e["Entry ID"])}">${esc(titleOf(e)["Title"])}</button></dd><span class="r">${r}</span></div>`;
  const first = d.byDate[0], last = d.byDate[d.byDate.length - 1], goals = (S.goals || []).filter(g => g["Member"] === S.viewing && String(g["Year"]) === yr);
  const long = [...d.done].filter(e => titleOf(e)["Media Type"] === "Video Game" && num(titleOf(e)["Hours (Main)"])).sort((a, b) => num(titleOf(b)["Hours (Main)"]) - num(titleOf(a)["Hours (Main)"]))[0];
  const used = d.media.filter(m => m.n), said = used.map(m => plural(m.n, ...MNOUN[m.key])).join(", ");
  setCtx(d.best); recap = d;
  el.innerHTML = `<div class="pad"><div class="rc">
   <figure class="rc-card"><canvas id="rcCard" width="1080" height="1920" role="img" aria-label="${esc(`Recap card. ${d.who}’s ${yr}: ${plural(d.count, "title")} finished. ${said}. ${d.top[0].score != null ? `Top score: ${d.top[0].title}, ${d.top[0].score} out of 10.` : ""}`)}"></canvas></figure>
   <div class="rc-side">
    <div class="rc-intro">${back}<h1 class="h1" style="margin-top:14px">Your ${esc(yr)} recap</h1><p class="lede">You finished ${esc(mediaCount(d.done))}${d.done.some(e => e.Again) ? `, including ${againCount(d.done)}` : ""}.</p>
     <div class="rc-act">${canEdit() ? `<button class="btn act" id="saveCard">${LNRecap.canShare() ? "Share the card" : "Save card as picture"}</button>` : ""}
      ${years.length > 1 ? `<div class="seg2" role="group" aria-label="Year">${years.map(y => `<button data-recap="${esc(y)}" aria-pressed="${y === yr}">${esc(y)}</button>`).join("")}</div>` : ""}</div></div>
    ${bestDoor(yr)}
    ${monthly.length ? `<section><h2>Month by month</h2><p class="rc-by">${busy.length === 1 ? `${esc(names[busy[0]])} was your busiest month, with ${most}.` : busy.length < 4 ? `${esc(busy.map(i => names[i]).join(", ").replace(/, ([^,]*)$/, " and $1"))} were your busiest months, with ${most} each.` : "Spread evenly through the year."}${undated ? ` ${undated === 1 ? "One title has" : undated + " titles have"} only a year, so ${undated === 1 ? "it isn’t" : "they aren’t"} shown here.` : ""}</p>
     <ol class="rc-months">${months.map((m, i) => `<li class="${busy.length < 4 && busy.includes(i) ? "busy" : ""}" aria-label="${esc(names[i])}: ${m.length}">${m.map(e => `<i style="--h:${h}px;background:${mcol(titleOf(e)["Media Type"])}"></i>`).join("")}<span aria-hidden="true">${esc(names[i].slice(0, 1))}</span></li>`).join("")}</ol>
     <ul class="rc-key">${used.map(m => `<li><i style="background:${mcol(m.key)}"></i>${esc(m.name)}</li>`).join("")}</ul></section>` : ""}
    <section><h2>From your log</h2><dl class="rc-rows">
     ${d.top[0].score != null ? row("Top score", d.best[0], stamp(d.top[0].score)) : ""}
     ${first ? row(first === last ? "Finished" : "First finished", first, esc(shortDate(first["Finished"]))) : ""}${last && last !== first ? row("Last finished", last, esc(shortDate(last["Finished"]))) : ""}
     ${long ? row("Longest game", long, "about " + esc(num(titleOf(long)["Hours (Main)"])) + " h") : ""}
     ${d.genre && d.genre[1] > 1 ? `<div><dt>Top genre</dt><dd style="font-weight:600">${esc(d.genre[0])}</dd><span class="r">${plural(d.genre[1], "title")}</span></div>` : ""}</dl></section>
    ${d.quote ? `<section><h2>In your words</h2><blockquote class="rc-quote">${esc(d.quote["Review"].length > 260 ? d.quote["Review"].slice(0, 257).trim() + "…" : d.quote["Review"])}</blockquote><p class="rc-by">Your review of ${esc(titleOf(d.quote)["Title"])}</p></section>` : ""}
    ${goals.length ? `<section><h2>How your goals went</h2><dl class="rc-rows">${goals.map(g => { const b = goalBrief(g), ok = b.t && b.n >= b.t; return `<div style="grid-template-columns:minmax(0,1fr) auto"><dt style="color:var(--ink);font-size:16px;font-weight:600">${esc(b.title)}</dt><dd class="r">${b.n}/${b.t}${ok ? ", done" : ""}</dd></div>`; }).join("")}</dl></section>` : ""}
   </div></div></div>`;
  LNRecap.show($("rcCard"), d);
}
async function saveCard(btn){
  if (!recap) return; btn.disabled = true;
  try { const r = await LNRecap.save(recap); const left = LNRecap.missing(recap);
    if (r !== "cancelled" && (r === "saved" || left)) toast((r === "saved" ? "Card saved to your downloads." : "Card shared.") + (left ? ` ${plural(left, "cover")} couldn’t be copied, so the card shows the title instead.` : "")); }
  catch (e) { toast("The card didn’t save: " + errText(e)); }
  btn.disabled = false;
}

/* ---------- stats ---------- */
/* Everything finished, second times included, in numbers. Opened from "By the numbers" on the profile. y: a year, or "" for all time. m: a medium. */
const ST = {y: "", m: ""}, STAT_YEARS = 16, STAT_GENRES = 6, STAT_WHO = 5;
const STACK = ["Movie", "Anime", "Book", "TV Series", "Video Game", "Manga"];   // colors that look alike aren't next to each other in this order
const oncePer = all => [...new Map(all.map(e => [e["Entry ID"], e])).values()];
const avgScore = all => { const n = oncePer(all).map(newestScore).filter(Boolean); return n.length ? (n.reduce((a, x) => a + x.score, 0) / n.length).toFixed(1) : ""; };
const byMedium = all => STACK.map(m => [m, all.filter(e => titleOf(e)["Media Type"] === m)]).filter(([, l]) => l.length);
const spellOut = all => byMedium(all).map(([m, l]) => plural(l.length, ...MNOUN[m])).join(", ");
/* The parts of a bar, one for each medium. */
const segments = all => byMedium(all).map(([m, l]) => `<i style="flex:${l.length} 1 0;background:${mcol(m)}"></i>`).join("");
function timeSpent(m, all){
  const add = f => Math.round(all.reduce((a, e) => a + (num(f(e, titleOf(e))) || 0), 0)), say = (n, unit) => n ? `${n.toLocaleString()} ${unit}` : "";
  return m === "Movie" ? say(Math.round(add((e, t) => t["Total"]) / 60), "h") : m === "Video Game" ? say(add((e, t) => !e.Again && inHours(e, t) && e["Progress"] || t["Hours (Main)"]), "h")
    : m === "TV Series" || m === "Anime" ? say(add((e, t) => t["Total"] || e["Progress"]), "ep.") : "";
}
/* Makers with at least two titles here. "Joel Coen and Ethan Coen" and "Naughty Dog, Iron Galaxy" are two each. */
function comeBackTo(all){
  const by = new Map();
  oncePer(all).forEach(e => { const t = titleOf(e), film = ["Movie", "TV Series"].includes(t["Media Type"]);
    String(t["Creator"] || "").split(film ? /, | and / : ", ").map(x => x.trim()).filter(x => x && !/^(jr|sr|inc|ltd|llc)\.?$/i.test(x)).forEach(name => { const k = simple(name), x = by.get(k) || {name, all: []}; x.all.push(e); by.set(k, x); }); });
  return [...by.values()].filter(x => x.all.length > 1).sort((a, b) => b.all.length - a.all.length || avgScore(b.all) - avgScore(a.all) || a.name.localeCompare(b.name)).slice(0, STAT_WHO);
}
function renderStats(){
  const every = finishes(mineAll()), dated = every.filter(e => /^\d{4}/.test(e["Finished"] || "")), yearOf = e => e["Finished"].slice(0, 4), used = document.activeElement && document.activeElement.id;
  const years = [...new Set(dated.map(yearOf))].sort(), kinds = MEDIA.slice(1).filter(([k]) => every.some(e => titleOf(e)["Media Type"] === k));
  if (!years.includes(ST.y)) ST.y = ""; if (!kinds.some(([k]) => k === ST.m)) ST.m = "";
  const all = every.filter(e => (!ST.m || titleOf(e)["Media Type"] === ST.m) && (!ST.y || String(e["Finished"] || "").startsWith(ST.y))), again = all.filter(e => e.Again).length, avg = avgScore(all);
  const [one, many] = ST.m ? MNOUN[ST.m] : ["title", "titles"], pick = (id, name, on, opts) => `<select id="${id}" data-stat="${id.slice(3)}" aria-label="${name}"${on ? " data-on" : ""}>${opts.map(([v, l]) => `<option value="${esc(v)}"${v === on ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  /* A bar for each month of a year, or for each year. With one year in the log, all time is that year. */
  const inYear = ST.y || (years.length === 1 ? years[0] : ""), here = all.filter(e => /^\d{4}/.test(e["Finished"] || "")), last = Number(years[years.length - 1]), from = Math.max(Number(years[0]), last - STAT_YEARS + 1);
  const bars = inYear ? Array.from({length: 12}, (_, i) => ({name: monthName(i + 1), x: phone.matches ? monthName(i + 1).slice(0, 1) : monthName(i + 1).slice(0, 3), all: here.filter(e => Number(e["Finished"].slice(5, 7)) === i + 1)}))
    : years.length ? Array.from({length: last - from + 1}, (_, i) => { const y = String(from + i); return {name: y, x: last - from > (phone.matches ? 6 : 10) ? "’" + y.slice(2) : y, all: here.filter(e => yearOf(e) === y)}; }) : [];
  const most = Math.max(0, ...bars.map(b => b.all.length)), top = bars.filter(b => b.all.length === most), left = all.length - bars.reduce((a, b) => a + b.all.length, 0);
  const busy = most < 2 || top.length > 3 ? "" : top.length === 1 ? `${top[0].name} was your busiest, with ${most} ${many}.` : `${andList(top.map(b => b.name))} were your busiest, with ${most} ${many} each.`;
  const older = !inYear && here.filter(e => Number(yearOf(e)) < from).length, undated = left - (older || 0);
  const rest = [older ? `${older} ${older === 1 ? "is" : "are"} from before ${from}.` : "", undated ? `${plural(undated, one, many)} without ${inYear ? "a month" : "a date"} ${undated === 1 ? "isn’t" : "aren’t"} shown here.` : ""].filter(Boolean).join(" ");
  const genres = new Map(); all.forEach(e => genresOf(titleOf(e)).forEach(g => genres.set(g, [...genres.get(g) || [], e])));
  const topG = [...genres].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).slice(0, STAT_GENRES), gmax = topG.length ? topG[0][1].length : 1, who = ST.y ? [] : comeBackTo(all);
  const table = byMedium(all).sort((a, b) => b[1].length - a[1].length), has = k => table.some(([m]) => m === k), books = ["Book", "Manga"].filter(has).map(k => k === "Book" ? "books" : "manga"), foot = [has("Video Game") ? "Game hours are main-story estimates, or your own if you track hours." : "", books.length ? `${andList(books)[0].toUpperCase() + andList(books).slice(1)} don’t have a time.` : ""].filter(Boolean).join(" ");
  $("v-stats").innerHTML = `<div class="pad stats"><button class="btn plain" data-tab="profile">Back to profile</button>
   <div class="headrow"><div><h1 class="h1">Your stats</h1><p class="lede" role="status">${!S.loaded ? "Reading your log…" : !every.length ? "Nothing finished yet. Finish something and it shows up here." : ST.y ? `What you finished in ${ST.y}.` : years.length ? `Everything you’ve finished since ${years[0]}.` : "Everything you’ve finished."}</p></div>
    ${every.length ? `<div class="narrow two">${pick("st-y", "Time", ST.y, [["", "All time"], ...[...years].reverse().map(y => [y, y])])}${pick("st-m", "Medium", ST.m, [["", "Everything"], ...kinds])}</div>` : ""}</div>
   ${every.length ? `<dl class="stot"><div><dt>finished</dt><dd>${all.length.toLocaleString()}</dd></div><div><dt>average score</dt><dd>${avg || "–"}</dd></div><div><dt>${ST.m ? againWords(ST.m)[1].toLowerCase() : "rewatched, reread or replayed"}</dt><dd>${again}</dd></div></dl>` : ""}
   ${!every.length ? "" : !all.length ? `<p class="empty">No ${many} finished in ${ST.y}.</p>` : `${ST.m || table.length < 2 ? "" : `<ul class="skey" aria-label="Colors">${STACK.filter(has).map(m => `<li><i style="background:${mcol(m)}" aria-hidden="true"></i>${esc(mediaName(m))}</li>`).join("")}</ul>`}
   <div class="sgrid">
    ${bars.length ? `<section><h2>Finished by ${inYear ? "month" : "year"}</h2><p>${[busy, rest].filter(Boolean).join(" ")}</p>
     <ol class="sbars">${bars.map(b => { const n = b.all.length, say = `${b.name}: ${n ? spellOut(b.all) : "nothing finished"}`; return `<li aria-label="${esc(say)}" title="${esc(say)}"><b>${n || ""}</b>${n ? `<span style="height:${Math.round(n / most * 82)}%">${segments(b.all)}</span>` : ""}</li>`; }).join("")}</ol>
     <ol class="sxs" aria-hidden="true">${bars.map(b => `<li>${b.x}</li>`).join("")}</ol></section>` : ""}
    ${topG.length ? `<section><h2>Genres you finish most</h2><p>How many, and the average score you gave</p>
     <ul class="sgen">${topG.map(([g, l]) => { const a = avgScore(l); return `<li><span>${esc(g)}</span><span class="tr" title="${esc(`${g}: ${spellOut(l)}`)}"><span style="width:${Math.round(l.length / gmax * 100)}%">${segments(l)}</span></span><small><b>${l.length}</b>${a ? `, ${a}/10` : ""}</small></li>`; }).join("")}</ul></section>` : ""}
    <section><h2>By medium</h2><table class="stbl"><thead><tr><th scope="col">Medium</th><th scope="col">Finished</th><th scope="col">Average</th><th scope="col">Time</th></tr></thead>
     <tbody>${table.map(([m, l]) => `<tr><th scope="row"><i style="background:${mcol(m)}" aria-hidden="true"></i>${esc(mediaName(m))}</th><td>${l.length}</td><td>${avgScore(l) || "–"}</td><td>${timeSpent(m, l) || "–"}</td></tr>`).join("")}</tbody></table>${foot ? `<p class="sfoot">${foot}</p>` : ""}</section>
    ${who.length ? `<section><h2>Creators you come back to most</h2><ul class="swho">${who.map(x => { const a = avgScore(x.all), n = byMedium(x.all).length > 2 ? plural(x.all.length, "title", "titles") : spellOut(x.all); return `<li><b>${esc(x.name)}</b><span>${n}${a ? `, ${a}/10` : ""}</span></li>`; }).join("")}</ul></section>` : ""}
   </div>`}</div>`;
  if (["st-y", "st-m"].includes(used)) $(used).focus({preventScroll: true});
}

/* ---------- title page ---------- */
/* What a title is about, from the database, or from the site the title came from when nobody has opened it before.
   It loads after the page has opened, and stays until the website is closed. */
const ABOUT = new Map();   // title id -> {about, people, plays_on}, or null while it loads
const TELLS = ["TMDB", "IGDB", "AniList", "Open Library"], ABOUT_DAYS = 30, ABOUT_LONG = 300;
async function loadAbout(t){
  const id = t["Title ID"]; if (ABOUT.get(id) && ABOUT.get(id).series) loadSeriesBooks(ABOUT.get(id).series, id); if (ABOUT.has(id) || !t["Source ID"] || !TELLS.includes(t["Source"])) return;
  ABOUT.set(id, null);
  let got = null;
  try {
    const {data} = await SB.from("title_details").select("*").eq("title_id", id).maybeSingle(); got = data;
    if (!got || Date.now() - Date.parse(got.checked_at) > ABOUT_DAYS * 864e5 || t["Source"] === "Open Library" && !got.series) {   // series is empty until it has been asked for once
      const r = await SB.functions.invoke("lookup", {body: {about: id}}); got = r.data && r.data.details || got;
      if (got && got.changed) { rowsOf(await catalog().eq("id", id)); ABOUT.set(id, got); if (S.cur && pageOf(S.cur)["Title ID"] === id) { const back = keepCaret(); render(); back(); } }
    }
  } catch (err) { console.warn("about", err); }
  if (!got) return ABOUT.delete(id);   // asked again the next time the page opens
  ABOUT.set(id, got);
  const e = S.cur && pageOf(S.cur); if (!e || e["Title ID"] !== id) return;
  $("aboutBox").outerHTML = aboutHTML(t); $("whoBox").outerHTML = whoHTML(t);
  if ($("seriesBox")) $("seriesBox").outerHTML = seriesHTML(titleOf(e)); if (booksOn(t) && $("seriesFact")) $("seriesFact").remove(); loadSeriesBooks(got.series, id);
}
let aboutOpen = "";   // the title whose long description is open
function aboutHTML(t){
  const x = ABOUT.get(t["Title ID"]), s = x && x.about || "", open = aboutOpen === t["Title ID"], long = s.length > ABOUT_LONG + 60;
  return `<div class="about" id="aboutBox"${s ? "" : " hidden"}><p>${esc(!long || open ? s : s.slice(0, ABOUT_LONG).replace(/[\s,.;:–—-]+\S*$/, "") + "…")}</p>${long ? `<button type="button" class="lnk" id="aboutMore" aria-expanded="${open}">${open ? "Show less" : "Read more"}</button>` : ""}</div>`;
}
/* The main cast of a movie or show, or what a game can be played on. */
function whoHTML(t){
  const x = ABOUT.get(t["Title ID"]), game = t["Media Type"] === "Video Game", all = x && (game ? x.plays_on : x.people) || [];
  return `<div class="wide" id="whoBox"${all.length ? "" : " hidden"}><dt>${game ? "Plays on" : "Starring"}</dt><dd>${esc(all.join(", "))}</dd></div>`;
}
/* Where a movie or show can be watched in this person's country. TMDB has it from JustWatch, which has to be named with it.
   Services someone has come first, with a check mark. Until they pick a country, it's the one the browser is set to. */
const WATCH = new Map(), WATCH_DAYS = 3, STREAM_ROW = 8, RENT_ROW = 6;   // title id and country -> {stream, rent, link}, or null while it loads
const guessCountry = () => { for (const l of navigator.languages || []) { try { const c = new Intl.Locale(l).region; if (/^[A-Z]{2}$/.test(c || "")) return c; } catch {} } return "US"; };
const TICK = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const myCountry = () => DB.prof && DB.prof.country || guessCountry(), myServices = () => DB.prof && DB.prof.services || [];
const countryName = c => { try { return new Intl.DisplayNames(["en"], {type: "region"}).of(c); } catch { return c; } };
const watchable = t => ["Movie", "TV Series"].includes(t["Media Type"]) && t["Source"] === "TMDB" && !!t["Source ID"], watchKey = t => t["Title ID"] + " " + myCountry();
async function loadWatch(t){
  const k = watchKey(t), id = t["Title ID"], country = myCountry(); if (!watchable(t) || !canEdit() || WATCH.has(k)) return;
  WATCH.set(k, null);
  let got = null;
  try {
    const {data} = await SB.from("title_watch").select("*").eq("title_id", id).eq("country", country).maybeSingle(); got = data;
    if (!got || Date.now() - Date.parse(got.checked_at) > WATCH_DAYS * 864e5) { const r = await SB.functions.invoke("lookup", {body: {watch: id, country}}); got = r.data && r.data.watch || got; }
  } catch (err) { console.warn("watch", err); }
  if (!got) return WATCH.delete(k);   // asked again the next time the page opens
  WATCH.set(k, got);
  const e = S.cur && pageOf(S.cur); if (e && e["Title ID"] === id) $("watchBox").outerHTML = watchHTML(t);
}
function watchHTML(t){
  const x = watchable(t) && canEdit() && WATCH.get(watchKey(t)); if (!x) return `<section class="watch" id="watchBox" hidden></section>`;
  const have = myServices(), mine = n => have.includes(n), stream = [...x.stream.filter(mine), ...x.stream.filter(n => !mine(n))], when = notOut(t) || Number(t["Year"]) >= new Date().getFullYear() - 1 ? "yet" : "right now";
  const row = (name, all) => all.length ? `<div class="wrow"><h3>${name}</h3><ul>${all.map(n => name === "Stream" && mine(n) ? `<li class="mine">${TICK}<span class="sr">You have </span>${esc(n)}</li>` : `<li>${esc(n)}</li>`).join("")}</ul></div>` : "";
  const said = !stream.length ? (x.rent.length ? `Not streaming ${when}.` : `Not on any service ${when}.`) : have.length && !stream.some(mine) ? "Not on the services you have." : "";
  return `<section class="watch" id="watchBox"><h2>Where to watch</h2>${row("Stream", stream.slice(0, Math.max(STREAM_ROW, stream.filter(mine).length)))}${said ? `<p>${said}</p>` : ""}${row("Rent or buy", x.rent.slice(0, RENT_ROW))}
   <div class="wfoot"><button type="button" class="lnk" id="openServices">${have.length ? "Change your services" : "Pick your services"}</button><span>Country: ${esc(countryName(myCountry()))}. Data from JustWatch${x.link ? `, <a href="${esc(x.link)}" target="_blank" rel="noopener">links and prices on TMDB</a>` : ""}.</span></div></section>`;
}
/* The window where someone picks their country and services. d.all: what the country has, once it's known. */
let SVC = null;
async function servicesDialog(settings){
  SVC = {country: myCountry(), have: new Set(myServices()), countries: [], all: null, wrong: false, settings};
  openDlg(`<form method="dialog">${dlgHead("Your services", "They show first on every movie and TV page. You can change them in Settings too.")}
  <div class="db"><div class="f"><label for="sv-country">Country</label><select id="sv-country"></select></div>
   <fieldset class="svc"><legend>Services you have</legend><div id="svList" aria-live="polite"></div></fieldset></div>
  <div class="df">${settings ? `<button type="button" class="btn ghost" id="openSet">Back to Settings</button>` : `<button class="btn ghost" value="cancel">Cancel</button>`}<button type="button" class="btn" id="saveServices">Done</button></div></form>`);
  drawServices(); await loadServices();
}
function drawServices(){
  const d = SVC, sel = $("sv-country"); if (!d || !sel) return;
  const codes = [...new Set([...d.countries, d.country])].map(c => [c, countryName(c)]).sort((a, b) => a[1].localeCompare(b[1]));
  sel.innerHTML = codes.map(([c, n]) => `<option value="${esc(c)}"${c === d.country ? " selected" : ""}>${esc(n)}</option>`).join("");
  const all = [...new Set([...(d.all || []), ...d.have])].sort((a, b) => a.localeCompare(b));
  $("svList").innerHTML = (d.wrong ? `<p class="empty-note">We couldn’t load the services. Close this and try again in a minute.</p>` : !d.all ? `<p class="empty-note">Loading…</p>` : !all.length ? `<p class="empty-note">We don’t know of any services there.</p>` : "")
    + (d.all || d.have.size ? `<div class="svgrid">${all.map(n => `<label class="chk"><input type="checkbox" data-service="${esc(n)}"${d.have.has(n) ? " checked" : ""}><span>${esc(n)}</span></label>`).join("")}</div>` : "");
}
async function loadServices(){
  const d = SVC, country = d.country; d.all = null; d.wrong = false; drawServices();
  let got = null; try { const r = await SB.functions.invoke("lookup", {body: {services: country}}); got = r.data && r.data.services ? r.data : null; } catch (err) { console.warn("services", err); }
  if (SVC !== d || d.country !== country) return;   // another window or country by now
  if (got) { d.all = got.services; d.countries = got.countries || []; } else d.wrong = true;
  drawServices();
}
async function saveServices(btn){
  const d = SVC; btn.disabled = true; btn.textContent = "Saving…";
  try { await saveMember({"Country": d.country, "Services": [...d.have].sort()}); }
  catch (err) { btn.disabled = false; btn.textContent = "Done"; return toast(errText(err)); }
  if (d.settings) settingsDialog(); else closeDlg();
  toast(d.have.size ? "Services saved." : "Saved.");
  const e = S.cur && pageOf(S.cur); if (e) { $("watchBox").outerHTML = watchHTML(titleOf(e)); loadWatch(titleOf(e)); }
}
/* How long a title is: the facts that are the same for everyone. */
function lengthFacts(t){
  const media = t["Media Type"], facts = [];
  if (media === "Video Game") { if (t["Hours (Main)"]) facts.push(["Main story", t["Hours (Main)"] + " hours"]); if (t["Hours (100%)"]) facts.push(["Everything", t["Hours (100%)"] + " hours"]); }
  else if (media === "Movie") { if (t["Total"]) facts.push(["Runtime", runtime(t["Total"])]); }
  else if (seasonsOf(t).length) facts.push(["Length", lengthText(t)], ["New episodes", stillOn(t) ? `Still coming, ${t["Aired"]} out so far` : "None, the show has ended"]);
  else if (t["Total"]) facts.push(["Length", t["Total"] + " " + (t["Unit"] || "")]);
  if (t["Length"] && !isTV(t)) facts.push(["Length", t["Length"]]);
  facts.push(["Released", t["Release Date"] ? fmtDate(t["Release Date"]) : (t["Year"] || "Unknown")]);
  return facts;
}
const factsHTML = (t, facts, more = "") => `<dl class="facts">${facts.map(([k, v]) => `<div${k === "Series" ? ` id="seriesFact"` : ""}><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}${whoHTML(t)}${more}</dl>`;
const booksOn = t => isBook(t) && ((ABOUT.get(t["Title ID"]) || {}).series || {}).books;   // its books are on the page, so it needs no line of its own
const seriesFact = t => t["Series"] && !booksOn(t) ? [["Series", t["Series"] + (t["Series Order"] ? ", no. " + t["Series Order"] : "")]] : [];
const byLine = t => [t["Creator"] && ({"Movie":"Directed by ","TV Series":"Created by ","Book":"By ","Manga":"By "}[t["Media Type"]] || "") + t["Creator"], t["Year"]].filter(Boolean).join(", ");
const arrow = to => `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="${to < 0 ? "M10 3 5 8l5 5" : "m6 3 5 5-5 5"}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
function topHTML(e){
  const i = S.ctx.indexOf(e["Entry ID"]), n = S.ctx.length;
  return `<div class="dtop"><div class="dback"><button class="logo" data-tab="home" aria-label="Log Notes home" title="Log Notes home">${LN(46)}</button><button class="btn plain" id="dClose">Back to ${S.view === "list" ? "the list" : S.view === "notes" ? "your notes" : S.view === "best" ? "your list" : esc(S.view)}</button></div>
   <div class="dright">${n > 1 && i >= 0 ? `<div class="dnav"><button class="sq" id="dPrev" ${i <= 0 ? "disabled" : ""} aria-label="Previous title">${arrow(-1)}</button><span class="type">${i + 1} of ${n}</span><button class="sq" id="dNext" ${i >= n - 1 ? "disabled" : ""} aria-label="Next title">${arrow(1)}</button></div>` : ""}${canEdit() ? `<button class="sbtn" data-find aria-label="Search" title="Search">${GLASS}</button>` : ""}</div></div>`;
}
/* The cover with the medium and genres under it. links: what can be done about them. */
/* Right under the cover, so nothing sits on the picture. */
const coverBtn = e => `<button type="button" class="lnk cv-at" data-pic="${esc(e["Entry ID"])}">Change cover</button>`;
function posterHTML(t, under = ""){
  const media = t["Media Type"];
  return `<div class="dposter" style="--m:${mcol(media)}">${coverBox(t, `<span class="strip" style="background:${mcol(media)}"></span>`, 300)}${under}
    <div class="tagrow" style="margin-top:14px"><span style="background:${mcol(media)};color:${media === "Movie" ? "#fff" : "#091726"};font-weight:600">${esc(mediaName(media).replace(/s$/, ""))}</span>${list(t["Genres"]).map(g => `<span>${esc(g)}</span>`).join("")}</div>
    <button class="lnk wrong" data-wrong="${esc(t["Title ID"])}">Something wrong?</button></div>`;
}
/* --w is the longest word, so a wide screen can make the letters just small enough for it to fit beside the score. */
const titleHead = t => `<h1 style="--w:${Math.max(1, ...String(t["Title"] ?? "").split(/[\s-]+/).map(w => w.length))}">${esc(t["Title"])}</h1>`;
const phoneHead = (t, under, below = "") => `<div class="ph-only ph-head">${coverBox(t, "", 191)}<div><p>${esc([t["Creator"], t["Year"]].filter(Boolean).join(", "))}</p><h1>${esc(t["Title"])}</h1>${under}</div>${below}</div>`;
const timesFrom = t => t["Length Source"] && t["Media Type"] === "Video Game" && /IGDB/.test(t["Length Source"]) ? `<p class="muted" style="margin:6px 0 0;font-size:13px;line-height:1.5">Play times come from ${esc(t["Length Source"])}.</p>` : "";
/* A title that isn't in the log yet. On a phone the buttons are right under the description. */
const notOut = t => t["Release Date"] === "TBA" || daysUntil(t["Release Date"]) > 0;
function newHTML(e){
  const t = titleOf(e), id = esc(t["Title ID"]), acts = !canEdit() ? "" : `<button class="btn act" data-lognew="${id}">Log It</button><button class="btn" data-waitnew="${id}">Add to ${notOut(t) ? "Coming soon" : "Up next"}</button>`;
  return `<div class="wrap" style="padding-right:28px">
  ${topHTML(e)}
  <div class="dsheet dnew dstep ${S.dir < 0 ? "back" : ""}">
   ${phoneHead(t, "<p>Not in your log yet</p>")}
   ${posterHTML(t, "")}
   <div class="dmain">
    <p class="by">${esc(byLine(t))}</p>
    ${titleHead(t)}
    <p class="deck">Not in your log yet.</p>
    ${aboutHTML(t)}
    ${acts && `<div class="ph-only newacts">${acts}</div>`}
    ${factsHTML(t, [...lengthFacts(t), ...seriesFact(t)])}
    ${seriesHTML(t)}
    ${storyHTML(e)}
    ${watchHTML(t)}
   </div>
   <aside class="dside">${acts && `<div class="newside">${acts}</div>`}${timesFrom(t)}</aside>
  </div></div>`;
}
/* Puts a title at the end of the queue without opening Log It. One that isn't out yet waits under Coming soon instead. */
async function waitFor(btn){
  const t = S.titles.get(btn.dataset.waitnew), soon = notOut(t), said = btn.textContent;
  btn.disabled = true; btn.textContent = "Adding…";
  try {
    await appendRow("Library", {"Entry ID": rid("e-", 6), "Member": S.me, "Title ID": t["Title ID"], "Status": soon ? "Coming Soon" : "Planned", "Added": new Date().toISOString()});
    toast(`“${t["Title"]}” is in your log, under ${soon ? "Coming soon" : "Up next"}.`);
  } catch (err) { toast(errText(err)); btn.disabled = false; btn.textContent = said; }
}
function detailHTML(e){
  if (e.New) return newHTML(e);
  const t = titleOf(e), media = t["Media Type"], own = canEdit(), ns = newestScore(e), runs = runsOf(e), pct = progressPct(e, t);
  const facts = lengthFacts(t);
  if (inHours(e, t) && e["Progress"] != null && (pct == null || e["Status"] === "Finished")) facts.unshift(["You played", hoursText(e["Progress"])]);
  const copy = [e["Copy"], e["Format"], e["Store"]].filter(Boolean).join(", "); if (copy) facts.push(["Copy", copy]);
  if (e["Access"]) facts.push(["Access", e["Access"]]);
  if (e["Started"]) facts.push(["Started", fmtDate(e["Started"])]);
  if (e["Status"] === "Finished" && !e["Finished"]) facts.push(["Finished", "Date not noted"]);   // the date itself is in the line under the title
  facts.push(...seriesFact(t));
  if (e["Tags"]) facts.push(["Tags", list(e["Tags"]).join(", ")]);
  if (e["Status"] === "Wishlist" && own && e["Target Price"] != null) facts.push(["Target price", money(e["Target Price"]) + ", private"]);
  /* The likely next step goes first. A finished title has no progress left to update, so its review does, or a second time that's going on. */
  const act = (kind, text) => `<button class="btn" data-${kind}="${esc(e["Entry ID"])}">${text}</button>`, done = e["Status"] === "Finished", word = againWords(media), now = runs.some(r => r["Status"] === "In Progress");
  const review = act("review", e["Rating"] != null || e["Review"] ? "Edit review" : "Write a review"), again = act("replay", now ? `Update ${word[2]}` : word[0]);
  const acts = seasonsOf(t).length && ["In Progress", "On Hold", "Caught Up"].includes(e["Status"]) ? [act("where", "Set episode"), review, act("edit", "Edit details")] : !done ? [act("edit", "Update progress"), review] : [...(now ? [again, review] : [review, again]), act("edit", "Edit details")];
  const on = own ? listsWith(e["Title ID"]) : [];
  return `<div class="wrap" style="padding-right:28px">
  ${topHTML(e)}
  <div class="dsheet dstep ${S.dir < 0 ? "back" : ""}">
   ${phoneHead(t, ns ? `<div class="ph-got"><span class="ph-score" aria-label="${esc(ns.score)} out of 10">${esc(ns.score)}/10</span>${pictureBtn(e, "rp-at")}</div>` : `<p>Not scored yet</p>`, own ? coverBtn(e) : "")}
   ${posterHTML(t, own ? coverBtn(e) : "")}
   <div class="dmain">
    <p class="by">${esc(byLine(t))}</p>
    ${titleHead(t)}
    ${aboutHTML(t)}
    <p class="deck">${["Planned","Wishlist"].includes(e["Status"]) ? esc(label(e["Status"], media)) + ". " : ""}${esc(deckFor(e, t))}</p>
    ${pct != null && e["Status"] !== "Finished" ? `<div class="ruler"><div class="top"><span>Progress</span><span>${esc(progressText(e, t))}</span></div><div class="track" aria-hidden="true"><span class="bg"></span><span class="fill" style="width:${pct}%;background:${mcol(media)}"></span>${marksHTML(e, t)}</div></div>` : ""}
    ${pagesHTML(e)}
    ${linesHTML(e)}
    ${seriesHTML(t)}
    ${storyHTML(e)}
    ${factsHTML(t, facts, on.length ? `<div class="wide"><dt>On your lists</dt><dd>${on.map(l => `<button class="lnk" data-list="${esc(l.id)}">${esc(l.name)}</button>`).join(", ")}</dd></div>` : "")}
    ${watchHTML(t)}
    ${e["DLC & Expansions"] ? `<div class="notes"><h2>DLC and expansions</h2><div class="ruled">${esc(e["DLC & Expansions"])}</div></div>` : ""}
    ${e["Review"] ? `<div class="notes"><h2>Review${spoilTag(e["Review Spoilers"])}</h2><div class="ruled">${esc(e["Review"])}</div></div>` : ""}
    ${timesHTML(e)}
   </div>
   <aside class="dside">
    <div class="scorecard"><h2>${own ? "Your score" : "Score"}</h2>
     ${ns ? `<div style="display:flex;align-items:center;gap:14px;margin-top:10px"><span class="bigstamp" aria-label="${esc(ns.score)} out of 10">${esc(ns.score)}</span><span class="muted" style="font-size:15px;line-height:1.4">out of 10${ns.from ? `,<br>${ns.from}` : e["Review Date"] ? `,<br>given ${esc(/^\d{4}$/.test(e["Review Date"]) ? e["Review Date"] : shortDate(e["Review Date"]))}` : ""}</span></div>
      <div class="tenbar" aria-hidden="true">${Array.from({length: 10}, (_, k) => `<i class="${k < Math.round(ns.score) ? "on" : ""}"></i>`).join("")}</div>${canPicture(e) ? `<div style="margin-top:12px">${pictureBtn(e, "rp-at")}</div>` : ""}` : `<p class="muted" style="margin:8px 0 0">Not scored yet.</p>`}
     ${e["Recommended"] ? `<p style="margin:14px 0 0"><span class="badge ${e["Recommended"] === "Recommended" ? "b-good" : "b-plain"}">${e["Recommended"] === "Recommended" ? "Recommended" : "Not recommended"}</span></p>` : ""}</div>
    ${own ? `<div class="upbar">${acts[0].replace('class="btn"', 'class="btn ink"')}</div>${acts.slice(1).join("")}${act("pick", "Add to a list")}${alsoTold(e["Title ID"]).length ? "" : `<button class="btn" data-story="${esc(e["Title ID"])}">Link the same story</button>`}
     <div class="delrow"><button class="btn del" data-delentry="${esc(e["Entry ID"])}">${TRASH}Remove from library</button></div>` : `<p class="ro">You’re looking at ${esc(S.viewing)}’s library.</p>`}
    ${timesFrom(t)}
   </aside>
  </div></div>`;
}
/* Every time someone finished a title, newest first, once there's more than one. */
function timesHTML(e){
  const media = titleOf(e)["Media Type"], word = againWords(media), ing = ING[media] || "watching"; if (!runsOf(e).length) return "";
  const rows = timesOf(e).map((x, i) => {
    const st = x.r && x.r["Status"], on = st === "In Progress", d = x.d ? (on ? "Since " : "") + fmtDate(x.d) : "Date not noted";
    const say = on ? `Still ${ing}` : st === "Dropped" ? "Stopped partway" : i === 0 ? "First time" : word[1];
    return `<li><span><b>${esc(d)}</b><small>${say}</small></span>${x.score != null ? stamp(x.score) : ""}${x.r && canEdit() ? `<button class="lnk" data-run="${esc(x.r["Replay ID"])}" aria-label="Edit: ${esc(say + ", " + d)}">Edit</button>` : ""}${x.r && x.r["How It's Going"] ? `<p>${esc(x.r["How It's Going"])}</p>` : ""}</li>`;
  });
  return `<section class="notes runs"><h2>Every time you ${{reading: "read", playing: "played"}[ing] || "watched"} it</h2><ul>${rows.reverse().join("")}</ul></section>`;
}
const ING = {"Video Game": "playing", "Book": "reading", "Manga": "reading"};
/* ---------- the browser's Back and Forward ----------
   Every view, title page and window gets its own step in the browser's history, so Back undoes the last move.
   Here: v is the view, t the open title, y the year of the recap or of the best of the year, the open list or where the full history was opened from, i the step's number, b the step a title was opened from,
   d a step made for a window, and s how far down the page was. */
let spot = {i: 0, v: "home", t: null, y: ""};
const VIEWS = ["home","library","browse","reviews","goals","profile","recap","history","lists","list","stats","notes","best"];
const part = () => S.view === "recap" ? S.recapYear || "" : S.view === "best" ? S.bestYear || "" : S.view === "list" ? S.list : S.view === "history" ? HIST.from : "";
const setPart = y => { if (S.view === "recap") S.recapYear = y; if (S.view === "best") S.bestYear = y; if (S.view === "list") S.list = y; if (S.view === "history") HIST.from = y; };
const pageURL = () => "#" + (spot.t ? spot.t.startsWith(NEW) ? "title/" + spot.t.slice(NEW.length) : "t/" + spot.t : spot.v === "list" ? "list/" + spot.y : spot.v);
/* The title an address asks for: #t/ and an entry's id, or #title/ and a title's id for one that isn't in the log. */
const titleIn = h => h.startsWith("t/") ? h.slice(2) : h.startsWith("title/") ? NEW + h.slice(6) : null;
/* The name on the browser's tab, so open tabs, bookmarks and the browser's own history can be told apart. */
const PAGE_NAMES = {home: "Home", library: "Library", browse: "Browse", reviews: "Reviews", goals: "Goals", profile: "Profile", recap: "Recap", history: "History", lists: "Lists", list: "List", stats: "Stats", notes: "Margin notes", best: "Best of the year",
  login: "Log in", signup: "Sign up", guest: "Try it as a guest", check: "Check your email", forgot: "Forgot password", reset: "New password"};
function namePage(){
  const e = S.cur && pageOf(S.cur), out = !$("auth").hidden, l = !out && S.view === "list" && listById(S.list), n = !out && e ? titleOf(e)["Title"] : l ? l.name : PAGE_NAMES[out ? A.view : S.view];
  document.title = n ? n + ": Log Notes" : "Log Notes";
}
/* The strip at the top on phones (top.css): away while someone scrolls down, back as soon as they scroll up. */
function watchTop(){
  const bar = document.querySelector("header.top"), name = $("pageName"); let last = 0;
  const look = () => {
    if (!phone.matches || $("app").hidden) return;
    const from = $("guestBar").offsetHeight, y = Math.max(0, Math.min(scrollY, document.documentElement.scrollHeight - innerHeight));   // the bounce at either end is not scrolling
    const h1 = [...$("main").querySelectorAll(".h1")].find(x => x.offsetWidth), under = y > from && (!h1 || h1.getBoundingClientRect().bottom < bar.offsetHeight + 4);
    if (under) name.textContent = S.view === "home" || S.view === "list" ? h1 ? h1.textContent : "" : PAGE_NAMES[S.view] || "";
    bar.classList.toggle("stuck", y > from + 4); bar.classList.toggle("named", under);
    if (y <= from + 60) bar.classList.remove("away"); else if (Math.abs(y - last) > 6) bar.classList.toggle("away", y > last); else return;
    last = y;
  };
  addEventListener("scroll", look, {passive: true}); look();
}
/* The view an address asks for, such as #library. #settings is the profile with its Settings window open. */
const viewIn = h => h === "settings" || h === "paperback" ? {v: "profile", y: ""} : h.startsWith("list/") ? {v: "list", y: h.slice(5)} : h !== "list" && VIEWS.includes(h) ? {v: h, y: ""} : null;
const putState = (how, url) => { try { history[how](spot, "", url); } catch {} };
const leaving = () => { try { history.replaceState({...spot, s: scrollY}, ""); } catch {} };
/* Records where the page is now. swap: replace this step instead of adding one. */
function route(swap){
  const to = {v: S.view, t: S.cur || null, y: part()}, was = spot;
  if (to.v === was.v && to.t === was.t && to.y === was.y) return;
  const left = was.d && !dlg.open;   // the step of a window that has closed is free to reuse
  if (to.t) to.b = was.t ? was.b : left ? was.i - 1 : was.i;
  if (!swap && !left) leaving();
  spot = {...to, i: swap || left ? was.i : was.i + 1};
  putState(swap || left ? "replaceState" : "pushState", pageURL());
}
function routeDlg(){
  if (spot.d || $("app").hidden) return;
  leaving(); spot = {...spot, i: spot.i + 1, d: 1}; putState("pushState", pageURL());
}
/* The first step, once someone's log opens. fresh: a different person's log replaced the one that was open. */
function routeStart(fresh){
  const st = history.state;
  spot = !fresh && st && st.i != null ? {...st} : {i: fresh ? spot.i : 0, v: S.view, t: fresh ? null : S.pendingOpen || null, y: part()};
  try { history.scrollRestoration = "manual"; } catch {}
  putState("replaceState", pageURL());
}
let stayAt = null;   // the step to go back to, when Back was pressed in a window that isn't saved
window.addEventListener("popstate", ev => {
  LNTour.stop(true);
  const st = ev.state && ev.state.i != null ? ev.state : null;
  if (stayAt) { if (st && st.i !== stayAt.i) return history.go(stayAt.i - st.i); spot = stayAt; stayAt = null; return; }
  if (!$("app").hidden && LNDraft.stop()) {   // the browser has already gone back, so it goes forward again and the window asks
    const steps = st ? spot.i - st.i : -1; if (!steps) return;
    stayAt = spot; return history.go(steps);
  }
  if ($("app").hidden) {
    if (st) spot = {...st};
    else if (!S.uid && SHARED === null) showAuth(authFromURL());
    return;
  }
  const was = spot, open = dlg.open, asked = location.hash;
  if (st) spot = {...st};
  else {   // an address typed or pasted while the page was open
    const h = location.hash.slice(1);
    spot = {i: was.i + 1, ...(viewIn(h) || {v: S.view, y: part()}), t: titleIn(h)}; putState("replaceState", pageURL());
  }
  if (open) closeDlg();
  else if (was.d && spot.i === was.i - 1) return history.back();   // that window was already closed, so keep going
  const moved = S.view !== spot.v || spot.y !== part();
  S.view = spot.v; setPart(spot.y);
  let back = () => {};
  const page = spot.t && pageOf(spot.t);
  if (page) { if (spot.t !== page["Entry ID"]) { spot.t = page["Entry ID"]; putState("replaceState", pageURL()); } }   // it has been logged since then
  else { if (spot.t && !S.loaded) S.pendingOpen = spot.t; back = leaveEntry(); }
  if (moved) { render(); window.scrollTo(0, spot.s || 0); }
  back();
  if (page && S.cur !== spot.t) showEntry(spot.t);
  else if (!page && S.loaded && spot.t && spot.t.startsWith(NEW)) openNew(spot.t);
  if (!st && S.me && canEdit()) { if (asked === "#settings") settingsDialog(); else if (asked === "#paperback") paperbackDialog(); }
});

/* "Skip to the page", for people on a keyboard: past the menu, to whatever is showing. */
$("skip").addEventListener("click", () => {
  const to = $("detail").querySelector(".dsheet") || ($("shared").hidden ? $("auth").hidden ? $("main") : $("authBody") : $("sharedBody"));
  to.tabIndex = -1; to.focus();
});

let lastFocus = null;
/* With a material on, the page behind an open title takes its colors from the cover: a small copy, blurred by looks.css. The next
   title's colors fade in over the last ones. Without a cover, or when it won't load, it's the medium's color. */
function paintTint(t){
  const box = $("tint"), s = artSrc(t), small = (artSet(s) || s).split(" ")[0], key = t["Title ID"] + " " + s;
  box.hidden = false;
  if (!document.documentElement.dataset.look || box.dataset.of === key) return;
  box.dataset.of = key;
  const lay = el => {
    if (box.dataset.of !== key) return;   // another title was opened while this cover was loading
    const under = [...box.children];
    box.append(el); void el.offsetWidth; el.classList.add("on");
    Promise.all(el.getAnimations().map(x => x.finished)).then(() => under.forEach(x => x.remove()), () => {});   // stopped early: the page was closed
  };
  const plain = () => { const i = document.createElement("i"); i.style.background = mcol(t["Media Type"]); lay(i); };
  if (!s) return plain();
  const pic = new Image(); pic.alt = "";
  pic.onload = () => lay(pic); pic.onerror = () => { if (pic.src !== s) pic.src = s; else plain(); };
  pic.src = small;
}
function clearTint(){ const box = $("tint"); box.hidden = true; box.dataset.of = ""; box.replaceChildren(); }
/* from: what was tapped on the page. Its cover travels to the title page. */
function openEntry(id, dir = 0, from){
  const e = pageOf(id); if (!e) return;
  id = e["Entry ID"];
  LNMove.land();
  const at = from && $("detail").hidden ? LNMove.spot(LNMove.coverOf(id, from)) : null;
  showEntry(id, dir); route(dir !== 0);
  if (at) { tapped = from; LNMove.fly(at, LNMove.openCover($("detail")), 420); }
}
let tapped = null;
/* The page of a catalog title that hasn't been loaded yet, from an address. It takes the place of the current step. */
async function openNew(id){
  await loadTitle(id.slice(NEW.length));
  const e = pageOf(id); if (spot.t !== id) return;
  if (e) showEntry(e["Entry ID"]);
  route(true);
}
/* Closes the title page. The function it gives back lands the cover on the page behind, once that page is drawn. */
function leaveEntry(){
  const d = $("detail"), id = S.cur; if (d.hidden) return () => {};
  LNMove.land();
  const at = LNMove.spot(LNMove.openCover(d)), near = tapped && (tapped.dataset.open || tapped.dataset.row) === id ? tapped : null;
  const page = LNMove.fadeOut(d); LNMove.fadeOut($("tint"));
  hideEntry(); tapped = null;
  return () => { if (at && !S.cur && !dlg.open && LNMove.fly(at, LNMove.coverOf(id, near), 380)) LNMove.lift(page); markGoals(); };
}
function showEntry(id, dir = 0){
  const e = pageOf(id); if (!e) return;
  if (!S.ctx.includes(id)) S.ctx = [id];
  const d = $("detail");
  FIX = null; quoting = false; typedBy = "";
  if (d.hidden) lastFocus = document.activeElement;
  S.cur = id; S.dir = dir; namePage(); paintTint(titleOf(e));
  d.innerHTML = detailHTML(e); d.hidden = false; d.scrollTop = 0; loadAbout(titleOf(e)); loadWatch(titleOf(e)); paintJot(); readTrail(id);
  document.body.style.overflow = "hidden";
  $("dClose").focus({preventScroll:true});
}
/* Closing a title goes back to the step it was opened from, so Back afterwards doesn't open it again. */
function closeEntry(){
  if ($("detail").hidden) return;
  leaveEntry()();
  if (spot.t && spot.b != null) return history.go(spot.b - spot.i);
  route(true);
}
function hideEntry(){
  const d = $("detail"); if (d.hidden) return;
  LNMove.land(); d.hidden = true; d.innerHTML = ""; S.cur = null; namePage(); clearTint(); document.body.style.overflow = "";
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus({preventScroll:true});
}
function stepEntry(k){ const i = S.ctx.indexOf(S.cur) + k; if (i >= 0 && i < S.ctx.length) openEntry(S.ctx[i], k); }

/* ---------- your margin notes: every line and quote on one page ---------- */
const NP = {kind: "", most: 0}, NOTES_ROWS = 60;   // kind: "" for all, "n" for notes, "q" for quotes. most: how many are drawn
const allNoted = () => mineAll().flatMap(e => linesOf(e).map(n => ({e, n}))).sort((a, b) => String(b.n.written_at || "").localeCompare(String(a.n.written_at || "")));
const noteMonth = n => n.written_at ? dayOf(new Date(n.written_at)).slice(0, 7) : "";
const placeSaid = n => !n.place ? "" : /^(Ch|Ep|Min)\.|^[A-Z][a-z]+$/.test(n.place) ? n.place[0].toLowerCase() + n.place.slice(1) : n.place;
const inWords = n => ["", "", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"][n] || String(n);
/* One thing from this day in an earlier year: a line if there is one, or a finish, a review or a start. Nothing on most days. */
function yearAgo(){
  const now = today(), md = now.slice(4), old = d => d.length === 10 && d.slice(4) === md && d < now, all = allNoted();
  const past = [...all.filter(x => x.n.written_at && !x.n.spoilers).map(({e, n}) => ({d: dayOf(new Date(n.written_at)), k: 9, e, n})), ...logEvents(mineAll(), true).filter(x => x.e && x.k && !x.day)].filter(x => old(x.d));
  const x = past.sort((a, b) => b.d.localeCompare(a.d) || b.k - a.k)[0]; if (!x) return "";
  const t = titleOf(x.e), n = Number(now.slice(0, 4)) - Number(x.d.slice(0, 4)), name = t["Title"], score = x.score != null ? ` and gave it ${x.score === 8 || x.score === 8.5 ? "an" : "a"} ${x.score}` : "";
  const say = x.n ? x.n.line : x.dropped ? `You stopped with ${name}.` : x.k === 3 ? `You reviewed ${name}${score}.` : `You ${x.text[0].toLowerCase() + x.text.slice(1)} ${name}${score}.`.replace(" again:", " again,");
  return `<section class="ago" style="--mc:${mcol(t["Media Type"])}"><button class="pc" data-open="${esc(x.e["Entry ID"])}" aria-label="Open ${esc(name)}">${coverBox(t)}</button><h2>${n === 1 ? "A year" : inWords(n) + " years"} ago today</h2><p>${x.n && x.n.quote ? `“${esc(say)}”` : esc(say)}</p><small>${x.n ? `${esc([name, placeSaid(x.n)].filter(Boolean).join(", "))}. ` : ""}${esc(new Date(x.d + "T12:00").toLocaleDateString(undefined, {month: "long", day: "numeric", year: "numeric"}))}</small></section>`;
}
function noteRow({e, n}, again){
  const t = titleOf(e), key = "line:" + n.id, id = esc(e["Entry ID"]), at = placeSaid(n), day = n.written_at ? lineDay(n) : "";
  return `<li class="${[n.quote && "qt", again && "again"].filter(Boolean).join(" ")}"><div class="mg">${again ? "" : `<button class="pc" data-open="${id}" aria-label="Open ${esc(t["Title"])}">${coverBox(t)}</button>`}</div>
   <div class="bd">${n.spoilers && !uncovered.has(key) ? `<button class="cover2" data-showline="${esc(key)}" aria-label="Has spoilers. Show it: ${esc(t["Title"])}">Has spoilers. Show it</button>` : `<p class="tx">${esc(n.line)}</p>`}
    <small><button data-open="${id}">${esc(t["Title"])}</button>${at ? ", " + esc(at) : ""}</small><small>${esc([day, n.said_by && `${day ? "said" : "Said"} by ${n.said_by}`].filter(Boolean).join(", "))}<button class="ed" data-line="${esc(n.id)}">Edit</button></small></div></li>`;
}
function renderNotes(){
  const all = allNoted(), q = all.filter(x => x.n.quote).length, n = all.length - q, used = document.activeElement && document.activeElement.dataset.nkind;
  if (!q || !n) NP.kind = "";
  const hit = all.filter(x => !NP.kind || !!x.n.quote === (NP.kind === "q")); let to = Math.min(hit.length, NP.most || NOTES_ROWS); while (to < hit.length && noteMonth(hit[to].n) === noteMonth(hit[to - 1].n)) to++;   // whole months only
  const months = new Map(); hit.slice(0, to).forEach(x => { const m = noteMonth(x.n); months.set(m, [...months.get(m) || [], x]); });
  const dated = all.filter(x => x.n.written_at), oldest = dated.length && noteMonth(dated[dated.length - 1].n), some = (k, one, many) => k === 1 && n && q ? `a ${one}` : plural(k, one, many);
  const say = !S.loaded ? "Reading your log…" : `${[n && some(n, "note"), q && some(q, "quote")].filter(Boolean).join(" and ")}${oldest && oldest !== noteMonth(all[0].n) ? ", back to " + monthOf(oldest) : ""}.`, up = say[0].toUpperCase() + say.slice(1);
  setCtx([...new Set(hit.slice(0, to).map(x => x.e))]);
  const ago = NP.kind || !S.loaded ? "" : yearAgo(), next = !all.length && deskOf(mineAll())[0] || mineAll().find(e => e["Status"] !== "Wishlist"), nt = next && titleOf(next);
  $("v-notes").innerHTML = `<div class="npage"><button class="btn plain" data-tab="profile">Back to profile</button><h1 class="h1">Your margin notes</h1>
   ${all.length || !S.loaded ? `<p class="lede" role="status">${esc(up)}</p>` : ""}
   ${n && q ? `<div class="kinds" role="group" aria-label="Show">${[["", "All"], ["n", "Notes"], ["q", "Quotes"]].map(([k, l]) => `<button type="button" data-nkind="${k}" aria-pressed="${k === NP.kind}">${l}</button>`).join("")}</div>` : ""}
   ${ago}
   ${[...months].map(([m, rows]) => `${months.size > 1 || !m ? `<h2>${m ? esc(monthOf(m)) : "Earlier"}</h2>` : ""}<ul class="sheetn">${rows.map((x, i) => noteRow(x, i > 0 && rows[i - 1].e === x.e)).join("")}</ul>`).join("")}
   ${to < hit.length ? `<button class="btn" id="notesMore">Show older notes</button>` : ""}
   ${all.length || !S.loaded ? "" : `<div class="blankn"><ul class="sheetn"><li><div class="mg">${nt ? `<button class="pc" data-open="${esc(next["Entry ID"])}" aria-label="Open ${esc(nt["Title"])}">${coverBox(nt)}</button>` : ""}</div><div class="bd"><p class="tx">Nothing in the margin yet.${nt ? next["Status"] === "In Progress" ? ` How is ${esc(nt["Title"])} going?` : ` What do you think of ${esc(nt["Title"])}?` : ""}</p></div></li></ul>${nt ? `<button class="btn act" data-firstline="${esc(next["Entry ID"])}">Write the first line</button>` : `<button class="btn act" data-add>Log It</button>`}</div>`}</div>`;
  if (used != null) { const b = document.querySelector(`[data-nkind="${used}"]`); if (b) b.focus({preventScroll: true}); }
}

/* ---------- the same story as a book, a show or a game ----------
   Each person links their own titles. S.stories has one row for each story, with title ids; they don't have to be in the log. */
let storySaves = Promise.resolve();
const storyOf = id => (S.stories || []).find(x => x.titles.includes(id));
const alsoTold = id => { const x = storyOf(id); return x ? x.titles.filter(y => y !== id) : []; };
const STORY_MOST = 20, STORY_ROWS = 6;
const noStory = {get all(){ try { return JSON.parse(localStorage.getItem("ln-nostory")) || []; } catch { return []; } }, add(a, b){ try { localStorage.setItem("ln-nostory", JSON.stringify([...new Set([...this.all, [a, b].sort().join(" ")])].slice(-300))); } catch {} }};
const bareName = x => simple(String(x || "").replace(/^(the|an?)\s+/i, "").replace(/\s*\([^)]*\)\s*$/, ""));
/* Another title in the log with the same name in another medium, unless someone said it isn't the same story. */
function sameName(e){
  const t = titleOf(e), id = t["Title ID"], name = bareName(t["Title"]), had = alsoTold(id), no = noStory.all; if (!name || e.New) return null;
  return mineAll().find(x => { const o = titleOf(x), oid = o["Title ID"]; return oid !== id && o["Media Type"] !== t["Media Type"] && bareName(o["Title"]) === name && !had.includes(oid) && !no.includes([id, oid].sort().join(" ")); }) || null;
}
const aKind = t => { const n = NOUN[t["Media Type"]] || "title"; return (/^[aeiou]/.test(n) ? "an " : "a ") + n; };
const tellKind = t => [MKEY[t["Media Type"]] || t["Media Type"], t["Year"]].filter(Boolean).join(", ");
function storyHTML(e){
  const t = titleOf(e), id = t["Title ID"], own = canEdit(), ids = alsoTold(id), all = ids.map(x => DB.tit.has(x) && asEntry(x)).filter(Boolean);
  if (ids.length > all.length) loadMissing(ids);
  const other = own && sameName(e), ask = other ? `<section class="same" id="sameBox"><p>There’s also ${aKind(titleOf(other))} called ${esc(titleOf(other)["Title"])} in your log. Same story?</p><button class="btn act" data-linkit="${esc(other["Title ID"])}">Link them</button><button class="btn" data-nolink="${esc(other["Title ID"])}">No</button></section>` : "";
  if (!all.length) return ask;
  const state = x => { if (x.New) return "Not in your log"; const n = newestScore(x), p = progressText(x, titleOf(x)); return n ? stamp(n.score) : esc(["In Progress", "On Hold"].includes(x["Status"]) && p !== "—" ? p : label(x["Status"], titleOf(x)["Media Type"])); };
  return `<section class="story" id="storyBox"><h2>Same story</h2><ul>${all.map(x => { const o = titleOf(x); return `<li style="--mc:${mcol(o["Media Type"])}"><i class="tp" aria-hidden="true"></i><button data-open="${esc(x["Entry ID"])}" aria-label="Open ${esc(o["Title"])}, ${esc(tellKind(o))}">${coverBox(o)}<b>${esc(tellKind(o))}</b>${bareName(o["Title"]) === bareName(t["Title"]) ? "" : `<span class="nm">${esc(o["Title"])}</span>`}<span class="s">${state(x)}</span></button></li>`; }).join("")}${own && !e.New ? `<li class="more"><button data-story="${esc(id)}">Link another</button></li>` : ""}</ul></section>${ask}`;
}
const missing = new Set();
async function loadMissing(ids){
  const need = ids.filter(x => !DB.tit.has(x) && !missing.has(x)); if (!need.length) return;
  need.forEach(x => missing.add(x));
  try { rowsOf(await catalog().in("id", need)); if (S.cur) render(); } catch (err) { console.warn("story", err); need.forEach(x => missing.delete(x)); }
}
/* Links or unlinks two titles. It shows at once and saves in turn. Linking joins the stories both were in. */
function linkStory(a, b, on){
  const x = storyOf(a), y = storyOf(b), was = S.stories, all = on ? [...new Set([...(x ? x.titles : [a]), ...(y ? y.titles : [b])])] : x.titles.filter(z => z !== b);
  if (all.length > STORY_MOST) { toast(`One story can have up to ${STORY_MOST} titles.`); return false; }
  const old = [...new Set([x, y].filter(Boolean))], row = all.length > 1 ? {id: old.length ? old[0].id : rid("s-", 6), titles: all} : null, gone = old.filter(z => !row || z.id !== row.id).map(z => z.id);
  S.stories = DB.sto = [...was.filter(z => !old.includes(z)), ...(row ? [row] : [])]; render();
  storySaves = storySaves.then(async () => {
    if (row) { const {error} = await SB.from("stories").upsert({...row, profile_id: DB.prof.id}, {onConflict: "id"}); if (error) throw error; }
    if (gone.length) { const {error} = await SB.from("stories").delete().in("id", gone); if (error) throw error; }
    S.lastSave = Date.now(); liveLine();
  }).catch(err => { toast("The link didn’t save: " + errText(err)); setTimeout(() => refresh().then(render, () => {}), 0); });
  return true;
}
/* The window for linking: what's in the log first, then the catalog. */
let ST2 = null, st2T = 0;   // {e, ids (from the catalog), q (what they're for)}
function storyDialog(e){
  const t = titleOf(e); ST2 = {e, ids: [], q: null, first: alsoTold(t["Title ID"])};
  openDlg(`<form method="dialog" class="lcard ucard" style="${cardInk(t)}">${cardTop(t, "Link the same story")}
  <div class="db storywin"><div><label class="f">Look for a title<input id="stQ" autocomplete="off" autocapitalize="off" enterkeyhint="search" value="${esc(t["Title"])}"></label></div><div id="stRes"></div></div>
  <div class="df"><button class="btn" value="cancel">Done</button></div></form>`);
  dlg.classList.add("tall"); drawStories();
}
function drawStories(){
  const w = ST2, box = $("stQ"); if (!w || !box) return;
  const id = w.e["Title ID"], q = box.value.trim(), f = fold(q), on = alsoTold(id), row = t => { const x = asEntry(t["Title ID"]), yes = on.includes(t["Title ID"]); return `<li><button type="button" data-storypick="${esc(t["Title ID"])}" aria-pressed="${yes}">${coverBox(t)}<span><b>${esc(t["Title"])}</b><small>${esc([tellKind(t), x.New ? "" : label(x["Status"], t["Media Type"]).toLowerCase()].filter(Boolean).join(", "))}</small></span><u>${yes ? "Linked" : "Link"}</u></button></li>`; };
  const held = w.first.filter(x => DB.tit.has(x)), mineToo = q ? findIn(q).titles.map(x => x["Title ID"]).filter(x => x !== id && !held.includes(x)).slice(0, STORY_ROWS) : [];
  const near = x => { const n = fold(DB.tit.get(x)["Title"]); return n === f ? 0 : n.startsWith(f) ? 1 : 2; }, far = fold(w.q) === f ? w.ids.filter(x => x !== id && !held.includes(x) && asEntry(x).New).sort((a, b) => near(a) - near(b)).slice(0, STORY_ROWS) : [];
  const part = (name, ids) => ids.length ? `<p class="lab">${name}</p><ul class="pickl">${ids.map(x => row(DB.tit.get(x))).join("")}</ul>` : "";
  $("stRes").innerHTML = part("Linked", held) + part("In your log", mineToo) + part("Not in your log yet", far) + (held.length || mineToo.length || far.length ? "" : `<p class="empty-note" role="status">${q.length < 2 ? "Type the name of a book, show, movie or game." : fold(w.q) !== f ? "Looking in the catalog…" : w.wrong ? "The catalog isn’t answering right now. Try again in a minute." : `Nothing matches “${esc(q)}”. Log it first, then link it here.`}</p>`);
  if (q.length > 1 && fold(w.q) !== f) { clearTimeout(st2T); st2T = setTimeout(async () => {
    let ids = [], wrong = false; const like = looseTitle(q);
    try { if (like) ids = rowsOf(await catalog().filter("title", "imatch", like).order("popular_rank", {nullsFirst: false}).order("id").limit(40)); } catch (err) { console.warn("story search", err); wrong = true; }
    if (ST2 !== w || !$("stQ") || $("stQ").value.trim() !== q) return;
    Object.assign(w, {ids, q, wrong}); drawStories();
  }, 260); }
}
function pickStory(b){
  const id = ST2.e["Title ID"], other = b.dataset.storypick, on = b.getAttribute("aria-pressed") !== "true"; if (!linkStory(id, other, on)) return;
  drawStories(); const x = dlg.querySelector(`[data-storypick="${CSS.escape(other)}"]`); if (x) x.focus({preventScroll: true});
}

/* ---------- welcome back ----------
   After three weeks without a change to the log, and without a visit in this browser, Home starts with a hello instead of a nudge. It says nothing about
   how long it was. ln-seen: the last visit. ln-back: a hello that hasn't been answered yet, so it's still there after a reload that day. */
const AWAY_DAYS = 21;
let BACK = null;   // {day, since (the last month something changed), ask: ids on the desk, did: {id: what was answered}, when: the id being dated, said}
function seenHere(){
  const uid = S.uid, get = k => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } }, put = (k, x) => { try { localStorage.setItem(k, JSON.stringify(x)); } catch {} };
  const last = get("ln-seen"), kept = get("ln-back"), all = mineAll();
  put("ln-seen", {uid, at: Date.now()});
  if (!canEdit() || !all.length || all.some(e => e.Example)) return;
  if (kept.uid === uid && kept.day === today()) { BACK = {day: kept.day, since: kept.since, ask: kept.ask, did: {}, when: "", said: false}; return; }
  const moved = [...all.flatMap(e => [e["Updated"], e["Added"], ...linesOf(e).map(n => n.written_at)]), ...S.replays.map(r => r["Added"])].filter(Boolean).map(x => Date.parse(x)).reduce((a, x) => Math.max(a, x || 0), 0);
  if (!moved || Date.now() - moved < AWAY_DAYS * 864e5 || last.uid === uid && Date.now() - last.at < AWAY_DAYS * 864e5) return;
  BACK = {day: today(), since: dayOf(new Date(moved)).slice(0, 7), ask: deskOf(all).map(e => e["Entry ID"]), did: {}, when: "", said: false};
  put("ln-back", {uid, day: BACK.day, since: BACK.since, ask: BACK.ask});
}
const endBack = () => { try { localStorage.removeItem("ln-back"); } catch {} };
const asking = e => !!BACK && !BACK.said && BACK.ask.includes(e["Entry ID"]) && (e["Status"] === "In Progress" || !!BACK.did[e["Entry ID"]]);
function backNote(){
  const x = allNoted().find(x => x.n.written_at && !x.n.spoilers); if (!x) return "";
  const d = dayOf(new Date(x.n.written_at));
  return `<div class="oldnote" style="--mc:${mcol(titleOf(x.e)["Media Type"])}"><p>${x.n.quote ? `“${esc(x.n.line)}”` : esc(x.n.line)}</p><small>${x.n.quote ? "Kept from" : "You, about"} <button data-open="${esc(x.e["Entry ID"])}">${esc(titleOf(x.e)["Title"])}</button>, ${esc(d.slice(0, 4) === thisYear() ? new Date(d + "T12:00").toLocaleDateString(undefined, {month: "long", day: "numeric"}) : fmtDate(d))}</small></div>`;
}
const backAsk = desk => BACK.said ? `<div class="wbask"><p role="status">Good. Your usual buttons are back.</p></div>` : desk.some(e => asking(e) && !BACK.did[e["Entry ID"]]) ? `<div class="wbask"><p>Did any of these change while you were away?</p><button class="btn" id="backSame">Nothing changed</button></div>` : "";
/* The months someone may have been away, this one first. */
function backMonths(){
  const out = []; let [y, m] = today().split("-").map(Number); const from = BACK.since || today().slice(0, 7);
  while (out.length < 4) { const x = `${y}-${String(m).padStart(2, "0")}`; if (x < from && out.length) break; out.push(x); if (--m < 1) { m = 12; y--; } }
  return out;
}
function backButtons(e){
  const id = esc(e["Entry ID"]), t = titleOf(e), name = esc(t["Title"]), did = BACK.did[e["Entry ID"]];
  if (did) return `<p class="rowsaid" role="status">${esc(did)}</p>`;
  if (BACK.when === e["Entry ID"]) return `<div class="when" role="group" aria-label="About when did you finish ${name}?"><p>About when?</p><div class="kinds">${backMonths().map((m, i) => `<button type="button" data-backwhen="${m}" data-id="${id}">${i ? esc(monthName(Number(m.slice(5)))) : "This month"}</button>`).join("")}<button type="button" data-backwhen="" data-id="${id}">Not sure</button></div></div>`;
  return `<div class="quick">${outNow(t) ? `<button class="btn" data-backdid="up" data-id="${id}" aria-label="I caught up, ${name}">I caught up</button>` : `<button class="btn" data-backdid="fin" data-id="${id}" aria-label="I finished it, ${name}">I finished it</button>`}<button class="btn" data-backdid="hold" data-id="${id}" aria-label="Put on hold, ${name}">Put on hold</button></div>`;
}
async function backDid(btn, fields, said){
  const id = btn.dataset.id, e = byId(id); if (!e || !BACK) return;
  const t = titleOf(e), was = {"Status": e["Status"], "Progress": e["Progress"], "Finished": e["Finished"]}, to = applyRules(e, {"Status": e["Status"], "Progress": e["Progress"], "Progress Unit": e["Progress Unit"], ...fields}, t);
  btn.closest(".quick,.when").querySelectorAll("button").forEach(b => { b.disabled = true; });
  try {
    await updateRow("Library", id, {"Status": to["Status"], "Progress": to["Progress"], ...("Finished" in fields ? {"Finished": fields["Finished"]} : {})});
    BACK.did[id] = said; BACK.when = ""; if (BACK.ask.every(x => BACK.did[x] || !byId(x))) endBack();
    render(); const next = document.querySelector("#v-home [data-backdid]"); if (next && next.offsetParent) next.focus({preventScroll: true});
    toast(`${t["Title"]}: ${said.split(".")[0].toLowerCase()}.`, async () => { try { await updateRow("Library", id, was); if (BACK) delete BACK.did[id]; render(); } catch (err) { toast(errText(err)); } }, 12000);
  } catch (err) { toast(errText(err)); render(); }
}
const backWhen = b => { const m = b.dataset.backwhen; return backDid(b, {"Status": "Finished", "Finished": m}, `Finished${!m ? "" : m === today().slice(0, 7) ? " this month" : " in " + monthName(Number(m.slice(5)))}. Rate it whenever you like.`); };
function backChoice(b){
  const id = b.dataset.id, kind = b.dataset.backdid;
  if (kind === "hold") return backDid(b, {"Status": "On Hold"}, "On hold. It’ll wait for you.");
  if (kind === "up") return backDid(b, {"Status": "Caught Up"}, "Caught up. New episodes show under Coming soon.");
  BACK.when = id; render(); const x = [...document.querySelectorAll(`[data-backwhen][data-id="${CSS.escape(id)}"]`)].find(x => x.offsetParent); if (x) x.focus({preventScroll: true});
}

/* ---------- best of the year ----------
   Someone's own top ten of what they finished that year, in their own order. S.best has a row for each year: picks, [{id, why}], number 1 first. */
const BEST_MOST = 10;
let BO = {on: "", edit: false}, bestSaves = Promise.resolve();   // on: the title whose tools are open. edit: changing the order
const bestRow = yr => (S.best || []).find(x => String(x.year) === yr);
const bestPool = yr => recapData(yr).best;
const bestPicks = yr => { const x = bestRow(yr); return (x ? x.picks : bestPool(yr).slice(0, BEST_MOST).map(e => ({id: e["Title ID"]}))).filter(p => !asEntry(p.id).New); };
const TOPS = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
function bestDoor(yr){
  const n = Math.min(BEST_MOST, bestPool(yr).length); if (!canEdit() || n < 2) return "";
  return bestRow(yr) ? `<div class="door"><p><b>Your best of ${esc(yr)}</b>Your own top ${TOPS[bestPicks(yr).length] || "ten"}, in your order.</p><button class="btn" data-best="${esc(yr)}">See your list</button></div>`
    : `<div class="door"><p><b>Now pick your best of ${esc(yr)}</b>The recap goes by your scores. This one is your own top ${TOPS[n]}, in your order.</p><button class="btn" data-best="${esc(yr)}">Pick your ${TOPS[n]}</button></div>`;
}
function saveBest(yr, picks){
  const x = bestRow(yr), row = {year: Number(yr), picks: picks.map(p => p.why ? {id: p.id, why: p.why} : {id: p.id})};
  S.best = DB.bes = [...(S.best || []).filter(y => y !== x), row];
  bestSaves = bestSaves.then(async () => {
    const {error} = await SB.from("best_of").upsert({...row, profile_id: DB.prof.id, saved_at: new Date().toISOString()}, {onConflict: "profile_id,year"}); if (error) throw error;
    S.lastSave = Date.now(); liveLine();
  }).catch(err => { toast("Your list didn’t save: " + errText(err)); });
}
const undatedDone = picks => mineAll().filter(e => e["Status"] === "Finished" && !e["Finished"] && !picks.some(p => p.id === e["Title ID"])).sort((a, b) => (scoreOf(b) ?? -1) - (scoreOf(a) ?? -1) || String(b["Updated"]).localeCompare(String(a["Updated"])));
const UNDATED = 6;
const pickRow = (e, attr, word) => { const t = titleOf(e), s = scoreOf(e); return `<li><button type="button" ${attr}="${esc(e["Entry ID"])}">${coverBox(t)}<span><b>${esc(t["Title"])}</b><small>${esc(tellKind(t))}${s == null ? "" : ", " + esc(s) + "/10"}</small></span><u>${word}</u></button></li>`; };
function renderBest(){
  const yr = S.bestYear || recapYears().filter(recapOpen).pop() || thisYear(), el = $("v-best"), back = `<button class="btn plain" data-recap="${esc(yr)}">Back to your recap</button>`, head = `<h1 class="h1">Your best of ${esc(yr)}</h1>`;
  const pool = S.loaded && recapOpen(yr) ? bestPool(yr) : [], picks = pool.length || bestRow(yr) ? bestPicks(yr) : [];
  if (!picks.length && !pool.length) { el.innerHTML = `<div class="best">${back}${head}<p class="lede">${!S.loaded ? "Reading your log…" : recapOpen(yr) ? `Nothing in your log has a ${esc(yr)} finish date yet.` : "It opens December 31."}</p></div>`; return; }
  setCtx(picks.map(p => asEntry(p.id)));
  const row = (p, i, edit) => { const e = asEntry(p.id), t = titleOf(e), on = edit && BO.on === p.id, sc = scoreOf(e), inner = `<span class="no">${i + 1}</span>${coverBox(t)}<span><b>${esc(t["Title"])}</b><small>${esc(MKEY[t["Media Type"]] || t["Media Type"])}</small>${p.why ? `<span class="why">${esc(p.why)}</span>` : ""}</span>`;
    return `<li class="${on ? "on" : ""}">${edit ? `<button type="button" class="rk" data-rank="${esc(p.id)}" aria-expanded="${on}">${inner}${sc != null ? stamp(sc) : `<span></span>`}</button>` : `<button type="button" class="rk" data-open="${esc(e["Entry ID"])}">${inner}<span></span></button>`}
     ${on ? `<div class="tools2"><input class="typ" id="bestWhy" maxlength="140" autocomplete="off" enterkeyhint="done" aria-label="Why it’s here, in a line" placeholder="Why it’s here, in a line" value="${esc(p.why || "")}"><div><button type="button" class="btn" data-bmove="-1"${i ? "" : " disabled"}>Move up</button><button type="button" class="btn" data-bmove="1"${i < picks.length - 1 ? "" : " disabled"}>Move down</button><button type="button" class="btn" id="bestOff">Take it off</button></div></div>` : ""}</li>`; };
  if (bestRow(yr) && !BO.edit && picks.length) {
    const top = picks.length > 2 ? picks.slice(0, 3) : [], rest = picks.slice(top.length);
    el.innerHTML = `<div class="best">${back}${head}${top.length ? `<div class="podium">${top.map((p, i) => { const e = asEntry(p.id), t = titleOf(e); return `<div style="--mc:${mcol(t["Media Type"])}"><button data-open="${esc(e["Entry ID"])}"><i class="tp" aria-hidden="true"></i>${coverBox(t)}<span class="no">${i + 1}</span>${esc(t["Title"])}</button>${p.why ? `<span class="why">${esc(p.why)}</span>` : ""}</div>`; }).join("")}</div>` : ""}
     ${rest.length ? `<ol class="rank" start="${top.length + 1}">${rest.map((p, i) => row(p, i + top.length)).join("")}</ol>` : ""}
     <div class="acts2"><button class="btn act" id="bestPic">${LNRecap.canShare() ? "Share as a picture" : "Save as a picture"}</button><button class="btn" id="bestEdit">Change it</button></div></div>`;
    return;
  }
  const few = pool.length < BEST_MOST, left = undatedDone(picks), full = picks.length >= BEST_MOST;
  el.innerHTML = `<div class="best">${back}${head}<p class="lede">${few && !bestRow(yr) ? pool.length === 1 ? `You finished one title in ${esc(yr)}, so it takes the top spot.` : `You finished ${TOPS[pool.length]} titles in ${esc(yr)}, so this is a top ${TOPS[pool.length]}.` : "Your scores set the first order. The rest is up to you."}</p>
   ${picks.length ? `<ol class="rank">${picks.map((p, i) => row(p, i, true)).join("")}</ol>` : `<p class="empty">Nothing on the list. Add a title to begin.</p>`}
   <div class="acts2">${picks.length ? `<button class="btn act" id="bestDone">Done</button>` : ""}<button class="btn" id="bestAdd">Add a title</button></div>
   ${left.length ? `<section class="undated"><h2>Finished, but not dated</h2><p>${left.length === 1 ? "This could be" : "These could be"} from ${esc(yr)}. Add ${left.length === 1 ? "it" : "one"} and it gets the year too.${full ? " Your list is full, so take one off first." : ""}</p><ul class="pickl">${left.slice(0, UNDATED).map(e => pickRow(e, "data-bestold", "Add")).join("")}</ul></section>` : ""}</div>`;
}
const bestYear = () => S.bestYear || recapYears().filter(recapOpen).pop() || thisYear();
const redrawBest = sel => { renderBest(); const x = sel && document.querySelector(sel); if (x) x.focus({preventScroll: true}); };
function keepWhy(){   // what's in the box for the open title, before anything else redraws it
  const box = $("bestWhy"), yr = bestYear(); if (!box || !BO.on) return;
  const picks = bestPicks(yr), p = picks.find(x => x.id === BO.on), why = box.value.trim(); if (!p || (p.why || "") === why) return;
  saveBest(yr, picks.map(x => x === p ? {id: x.id, why} : x));
}
function moveBest(by){
  keepWhy(); const yr = bestYear(), picks = bestPicks(yr), i = picks.findIndex(p => p.id === BO.on), j = i + by; if (i < 0 || j < 0 || j >= picks.length) return;
  [picks[i], picks[j]] = [picks[j], picks[i]]; saveBest(yr, picks); BO.edit = true;
  redrawBest(`[data-bmove="${by}"]:not(:disabled)`); const at = document.querySelector(".best li.on"); if (at) { if (!at.contains(document.activeElement)) at.querySelector("[data-bmove]:not(:disabled)").focus({preventScroll: true}); at.scrollIntoView({block: "nearest"}); }
}
function dropBest(){
  keepWhy(); const yr = bestYear(), was = bestPicks(yr), id = BO.on, name = titleOf(asEntry(id))["Title"]; saveBest(yr, was.filter(p => p.id !== id)); BO = {on: "", edit: true}; redrawBest("#bestAdd");
  toast(`${name} is off the list. It stays in your log.`, () => { saveBest(yr, was); if (S.view === "best") redrawBest(); }, 12000);
}
/* date: it had no finish date, so it gets the year. */
async function addBest(e, date){
  const yr = bestYear(), picks = bestPicks(yr); if (picks.length >= BEST_MOST) return toast("Your list has ten already. Take one off first.");
  if (date) try { await updateRow("Library", e["Entry ID"], {"Finished": yr}); } catch (err) { return toast(errText(err)); }
  saveBest(yr, [...picks, {id: e["Title ID"]}]); BO = {on: e["Title ID"], edit: true}; closeDlg(); redrawBest("#bestWhy");
  toast(date ? `${titleOf(e)["Title"]} added, finished in ${yr}.` : `${titleOf(e)["Title"]} added.`, async () => { saveBest(yr, picks); if (date) try { await updateRow("Library", e["Entry ID"], {"Finished": ""}); } catch (err) { toast(errText(err)); } if (S.view === "best") redrawBest(); }, 12000);
}
function bestAddDialog(){
  if (bestPicks(bestYear()).length >= BEST_MOST) return toast("Your list has ten already. Take one off first.");
  openDlg(`<form method="dialog">${dlgHead("Add a title", `What you finished in ${esc(bestYear())}, and what has no finish date`)}
  <div class="db ladd"><input id="bestQ" type="search" aria-label="Find a title" placeholder="Find a title" autocomplete="off" enterkeyhint="search"><ul class="pickl" id="bestRows"></ul><p class="empty-note" id="bestMore" role="status"></p></div>
  <div class="df"><button class="btn" value="cancel">Close</button></div></form>`);
  dlg.classList.add("tall"); drawBestAdd();
}
function drawBestAdd(){
  const yr = bestYear(), picks = bestPicks(yr), q = $("bestQ").value.trim(), had = new Set(picks.map(p => p.id));
  const all = [...bestPool(yr).filter(e => !had.has(e["Title ID"])), ...undatedDone(picks)].map(e => e.Of || e).filter((e, i, a) => a.indexOf(e) === i && (!q || fitsWords(e, q)));
  $("bestRows").innerHTML = all.slice(0, LADD_SHOWN).map(e => pickRow(e, "data-bestpick", "Add")).join("");
  $("bestMore").textContent = !all.length ? q ? "No finished titles match that search." : `Everything you finished in ${yr} is on the list.` : all.length > LADD_SHOWN ? `Showing ${LADD_SHOWN} of ${all.length} titles. Search to find the rest.` : "";
}
async function bestPicture(btn){
  const yr = bestYear(), d = {who: S.viewing, year: yr, picks: bestPicks(yr).map(p => { const t = titleOf(asEntry(p.id)); return {title: t["Title"], media: t["Media Type"], src: artSrc(t), color: mcol(t["Media Type"]), why: p.why || ""}; })};
  btn.disabled = true;
  try { const r = await LNRecap.saveBest(d), left = LNRecap.missingBest(d); if (r !== "cancelled" && (r === "saved" || left)) toast((r === "saved" ? "Picture saved to your downloads." : "Picture shared.") + (left ? ` ${plural(left, "cover")} couldn’t be copied, so the picture shows the title instead.` : "")); }
  catch (e) { toast("The picture didn’t save: " + errText(e)); }
  btn.disabled = false;
}

/* ---------- pictures of ratings ----------
   One title as the note from the saving animation, or several covers on the Log It card. rated.js draws them, and what's shown is what gets saved. */
const PIC_MOST = 9, PIC_SHOWN = 24, PIC_ICON = `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="13" rx="2"/><circle cx="7" cy="8" r="1.4"/><path d="m3 14.5 4.2-3.8 2.6 2.2 3.4-3.6 4 4"/></svg>`;
let PIC = null, picShape = "tall";   // the open picture window: the entry, or the picks and their heading, and what's left off
const canPicture = e => canEdit() && !e.New && !!newestScore(e);
const pictureBtn = (e, cls) => canPicture(e) ? `<button type="button" class="${cls}" data-rated="${esc(e["Entry ID"])}"${/\bicon\b/.test(cls) ? ` aria-label="Save a picture of ${esc(titleOf(e)["Title"])}" title="Save a picture"` : ""}>${PIC_ICON}${/\bicon\b/.test(cls) ? "" : "Save a picture"}</button>` : "";
/* What can go on one picture, newest score first. */
const pictured = () => mineAll().filter(newestScore).map(e => ({e, at: newestScore(e).d || e["Review Date"] || e["Added"] || ""})).sort((a, b) => String(b.at).localeCompare(String(a.at))).map(x => x.e);
const severalBtn = () => canEdit() && mineAll().filter(newestScore).length > 1 ? `<button type="button" class="btn" data-several>Make a picture</button>` : "";
const pictureItem = e => { const id = e["Entry ID"], t = titleOf(e); if (!PIC.items.has(id)) PIC.items.set(id, {title: t["Title"], media: t["Media Type"], src: artSrc(t), score: newestScore(e).score}); return PIC.items.get(id); };
/* "Dec 15, 2026, finished", or "watched again" when the score comes from a later time. */
function pictureDate(e){
  const x = timesOf(e).filter(x => x.score != null).pop(), st = x.r ? x.r["Status"] : e["Status"], day = x.r ? x.r["Finished"] : e["Finished"];
  return st === "Finished" && day ? `${fmtDate(day)}, ${label("Finished", titleOf(e)["Media Type"]).toLowerCase()}${x.r ? " again" : ""}` : "";
}
function pictureData(){
  const root = document.documentElement, look = root.dataset.look || "", on = k => !PIC.off.has(k);
  const d = {shape: picShape, look, desk: look && getComputedStyle(root).getPropertyValue("--dye").trim() || "#B3C1D6", name: on("name") ? S.viewing + "’s log" : ""};
  if (PIC.picks) return Object.assign(d, {heading: PIC.heading.trim(), items: PIC.picks.map(id => pictureItem(byId(id)))});
  return Object.assign(pictureItem(PIC.e), d, {date: on("date") ? pictureDate(PIC.e) : "", review: on("review") && !PIC.e["Review Spoilers"] ? PIC.e["Review"] || "" : ""});
}
async function paintPicture(play){
  const cv = $("rpCard"); if (!cv) return;
  const d = pictureData(); cv.classList.toggle("sq", picShape === "square");
  cv.setAttribute("aria-label", d.items ? `The picture: ${d.heading ? d.heading + ", " : ""}${d.items.map(p => `${p.title} ${p.score} out of 10`).join(", ")}` : `The picture: ${d.title}, ${d.score} out of 10`);
  await LNRated.show(cv, d, play && !reduce);
  const left = LNRated.missing(d), box = $("rpMiss"); if (!box || !PIC) return;
  box.hidden = !left; box.textContent = left ? `${d.items ? plural(left, "cover") : "This cover"} can’t be copied into a picture, so ${left > 1 ? "their titles are" : "the title is"} written instead.` : "";
}
const pictureCard = (media, head, body) => `<form method="dialog" class="lcard ucard rpic" style="--mc:${mcol(media)}${media === "Movie" ? ";--mt:#fff" : ""}"><div class="lc-tabs" id="rpTabs"><span class="utab">${esc(MKEY[media] || media)}</span></div>
  <div class="dh"><h3>${head}</h3><button class="x" value="cancel" aria-label="Close">×</button></div>
  <div class="db"><div class="rp-see"><canvas id="rpCard" width="540" height="960" role="img"></canvas><p class="empty-note" id="rpMiss" role="status" hidden></p></div><div class="rp-pick">${body}</div></div>
  <div class="df"><button type="button" class="btn act" id="rpSave">${LNRecap.canShare() ? "Share picture" : "Save picture"}</button></div></form>`;
const pictureShape = () => `<div><p class="lab" id="rpShapeLab">Shape</p><div class="seg" role="group" aria-labelledby="rpShapeLab">${[["tall", "Tall, for stories"], ["square", "Square, for posts"]].map(([k, l]) => `<button type="button" data-rpshape="${k}" aria-pressed="${k === picShape}">${l}</button>`).join("")}</div></div>`;
const pictureParts = (parts, note) => `<div><p class="lab" id="rpOnLab">What’s on it</p><div class="seg" role="group" aria-labelledby="rpOnLab">${parts.map(([k, l]) => `<button type="button" data-rppart="${k}" aria-pressed="true">${l}</button>`).join("")}</div>${note ? `<p class="empty-note" style="margin:10px 0 0">${note}</p>` : ""}</div>`;
function ratedDialog(e){
  if (!e || !canPicture(e)) return;
  PIC = {e, off: new Set(), items: new Map()}; const hid = e["Review"] && e["Review Spoilers"];
  openDlg(pictureCard(titleOf(e)["Media Type"], "Save a picture", pictureShape() + pictureParts([...(e["Review"] && !hid ? [["review", "My review"]] : []), ...(pictureDate(e) ? [["date", "The date"]] : []), ["name", "My name"]], hid ? "Your review has spoilers, so it stays off the picture." : "")));
  paintPicture(true);
}
function severalDialog(){
  const all = pictured(), these = medium() === "All" ? all : all.filter(e => titleOf(e)["Media Type"] === medium());
  PIC = {picks: (these.length ? these : all).slice(0, PIC_MOST).map(e => e["Entry ID"]), heading: "Rated lately", off: new Set(), items: new Map()};
  openDlg(pictureCard("Video Game", "Make a picture", `<div><label class="lab" for="rpHead">Heading</label><div class="f"><input id="rpHead" maxlength="24" autocomplete="off" value="Rated lately"></div></div>${pictureShape()}
   <div><p class="lab"><span id="rpCovLab">Up to nine ratings</span><b id="rpCount" role="status"></b></p>${all.length > PIC_SHOWN ? `<div class="f"><input id="rpFind" type="search" aria-label="Find a title" placeholder="Find a title" autocomplete="off" enterkeyhint="search"></div>` : ""}<ul class="rp-cov" id="rpCov" aria-labelledby="rpCovLab"></ul><p class="empty-note" id="rpMore" role="status"></p></div>${pictureParts([["name", "My name"]])}`));
  drawPictured(); paintPicture(true);
}
/* The covers to pick from. Without a search, the picked ones are always among them. */
function drawPictured(){
  const q = $("rpFind") ? $("rpFind").value.trim() : "", all = pictured().filter(e => !q || fitsWords(e, q)), shown = all.filter((e, i) => i < PIC_SHOWN || !q && PIC.picks.includes(e["Entry ID"]));
  $("rpCov").innerHTML = shown.map(e => { const t = titleOf(e), n = newestScore(e).score, id = e["Entry ID"]; return `<li><button type="button" data-rpick="${esc(id)}" aria-pressed="${PIC.picks.includes(id)}" aria-label="${esc(t["Title"])}, ${esc(n)} out of 10" style="--m:${mcol(t["Media Type"])}">${coverBox(t, "")}<small>${esc(n)}</small></button></li>`; }).join("");
  $("rpMore").textContent = !all.length ? "No rated titles match that search." : all.length > shown.length ? `Showing ${shown.length} of ${all.length} ratings. Search to find the rest.` : "";
  countPictured();
}
function countPictured(){
  const media = [...new Set(PIC.picks.map(id => titleOf(byId(id))["Media Type"]))];
  $("rpCount").textContent = `${PIC.picks.length} of ${PIC_MOST}`; $("rpSave").disabled = !PIC.picks.length;
  if (!media.length) return;
  $("rpTabs").innerHTML = media.map(m => `<span class="utab" style="background:${mcol(m)};color:${m === "Movie" ? "#fff" : "#091726"}">${esc(MKEY[m] || m)}</span>`).join(""); dlg.querySelector(".rpic").style.setProperty("--mc", mcol(media[0]));
}
function pickPictured(b){
  const id = b.dataset.rpick, had = PIC.picks.includes(id);
  if (!had && PIC.picks.length >= PIC_MOST) return toast("Nine is the most that fit. Take one off first.");
  PIC.picks = had ? PIC.picks.filter(x => x !== id) : [...PIC.picks, id]; b.setAttribute("aria-pressed", !had); countPictured(); paintPicture();
}
async function savePicture(btn){
  const d = pictureData(), slug = (d.items ? d.heading : d.title).normalize("NFKD").replace(/[^\w\s-]/g, "").trim().toLowerCase().replace(/[\s_]+/g, "-").slice(0, 60);
  btn.disabled = true;
  try { if (await LNRated.save(d, `log-notes-${slug || "ratings"}.png`) === "saved") toast("Picture saved to your downloads."); }
  catch (e) { toast("The picture didn’t save: " + errText(e)); }
  btn.disabled = false;
}

/* ---------- books: the pages of someone's own copy, and the series a book is in ---------- */
let pagesFor = "";   // the entry whose page box is open
const isBook = t => t["Media Type"] === "Book";
function pagesHTML(e){
  const cat = S.titles.get(e["Title ID"]) || {}, t = titleOf(e), n = num(cat["Total"]); if (!canEdit() || e.New || !isBook(t) || progUnit(t) !== "pages" || e["Status"] === "Finished") return "";
  if (pagesFor !== e["Entry ID"]) return `<button type="button" class="lnkpg" id="pagesOpen">${t["Total"] ? "My copy has a different number of pages" : "Add how many pages your copy has"}</button>`;
  return `<form class="pagefix" id="pagesForm"><div><label for="pagesIn">Pages in your copy</label><input id="pagesIn" inputmode="numeric" autocomplete="off" maxlength="5" value="${esc(t["Total"] || "")}"><button class="btn act">Save</button><button type="button" class="btn ghost" id="pagesNo">Cancel</button></div><p>This changes it only for you.${n ? ` The catalog says ${n}.` : ""}</p></form>`;
}
async function savePages(){
  const e = byId(pagesFor), box = $("pagesIn"), n = Math.round(num(box.value) || 0), cat = num((S.titles.get(e["Title ID"]) || {})["Total"]), was = e["Own Total"];
  if (!(n > 0 && n <= 100000) && !(box.value.trim() === "" && was)) { toast("Type the number of pages, such as 320."); return box.focus(); }
  if (n && e["Progress"] >= n) { toast(`You’re on page ${e["Progress"]}, so the total has to be more than that.`); return box.focus(); }
  try {
    await updateRow("Library", e["Entry ID"], {"Own Total": !n || n === cat ? null : n}); pagesFor = ""; render(); const b = $("pagesOpen"); if (b) b.focus({preventScroll: true});
    toast(n ? `Your copy has ${n} pages.` : "Back to the catalog’s number.", async () => { try { await updateRow("Library", e["Entry ID"], {"Own Total": was}); render(); } catch (err) { toast(errText(err)); } });
  } catch (err) { toast(errText(err)); }
}
/* The other books of the series, as Open Library has them (title_details.series). */
const bookIn = id => { for (const t of DB.tit.values()) if (t["Source"] === "Open Library" && t["Source ID"] === id) return t; return null; };
function seriesHTML(t){
  const x = isBook(t) && ABOUT.get(t["Title ID"]), s = x && x.series, all = s && s.books || []; if (all.length < 2) return `<section id="seriesBox" hidden></section>`;
  const here = all.findIndex(b => b.sourceId === t["Source ID"]), e = asEntry(t["Title ID"]), rows = all.map((b, i) => ({b, i, t: i === here ? t : bookIn(b.sourceId)})), whole = all.every(b => Number.isInteger(b.n));
  const at = here >= 0 && whole ? `${!canEdit() || e.New || !["In Progress", "On Hold"].includes(e["Status"]) ? "This is" : "You’re on"} book ${all[here].n} of ${Math.max(...all.map(b => b.n))}.` : plural(all.length, "book") + ".";
  const state = x => { if (!x) return canEdit() ? "Not in your log" : ""; const n = newestScore(x), p = progressText(x, titleOf(x)); return n ? stamp(n.score) : esc(x["Status"] === "Planned" ? "Up next" : ["In Progress", "On Hold"].includes(x["Status"]) && p !== "—" ? p : label(x["Status"], "Book")); };
  return `<section class="series" id="seriesBox"><h2>${esc(/\bseries\b/i.test(s.name) ? s.name : `The ${s.name} series`)}</h2><p>${at}</p><ol>${rows.map(({b, i, t: o}) => { const has = o && asEntry(o["Title ID"]), mineToo = has && !has.New ? has : null, stand = o || {"Title ID": "ol:" + b.sourceId, "Title": b.title, "Media Type": "Book", "Cover URL": b.coverUrl || ""};
    return `<li class="${i === here ? "here" : mineToo ? "" : "out"}"><button type="button" ${i === here ? `aria-current="true" disabled` : o ? `data-open="${esc(has["Entry ID"])}"` : canEdit() ? `data-seriesbook="${i}"` : "disabled"}>${coverBox(stand, `<span class="no">${esc(b.n ?? "")}</span>`)}<b>${esc(o ? o["Title"] : b.title)}</b><span class="s">${state(mineToo)}</span></button></li>`; }).join("")}</ol></section>`;
}
async function loadSeriesBooks(series, id){
  const need = (series && series.books || []).map(b => b.sourceId).filter(x => !bookIn(x)); if (!need.length) return;
  try { rowsOf(await catalog().eq("source", "Open Library").in("source_id", need)); const e = S.cur && pageOf(S.cur); if (e && e["Title ID"] === id && $("seriesBox")) $("seriesBox").outerHTML = seriesHTML(titleOf(e)); } catch (err) { console.warn("series", err); }
}
/* A book of the series that isn't in the catalog yet: Log It opens with it filled in. */
async function logSeriesBook(i){
  const t = titleOf(pageOf(S.cur)), s = ABOUT.get(t["Title ID"]).series, b = s.books[i];
  addDialog({title: b.title, media: "Book"}); hideSugg();
  if (!S.guest) await pickOutside({title: b.title, creator: b.creator || t["Creator"], year: b.year, releaseDate: null, genres: list(t["Genres"]), series: s.name, order: b.n, total: b.pages, unit: "pages", source: "Open Library", sourceId: b.sourceId, coverUrl: b.coverUrl});
}

/* ---------- profile ---------- */
const TOP_GROUPS = [["Games", ["Video Game"], "#77A3D8"], ["Movies, TV & anime", ["Movie","TV Series","Anime"], "#7964AE"], ["Books & manga", ["Book","Manga"], "#A1CCDB"]];
const TAPE = {"Video Game":"rgba(119,163,216,.8)","Movie":"rgba(121,100,174,.72)","TV Series":"rgba(222,143,132,.8)","Anime":"rgba(209,162,85,.78)","Book":"rgba(161,204,219,.85)","Manga":"rgba(125,184,143,.8)"};
/* Pace, worked out on the page: where you are against where an even spread would put you today. */
function paceOf(g){
  const s = goalStats(g), type = g["Goal Type"];
  if (s.future) return "Starts in " + s.yr;
  if (type === "Finish Count") { const t = s.target || 0, n = s.done.length; if (t && n >= t) return "Done"; if (s.past) return "Missed"; const at = Math.round(t * s.frac); return n >= at ? "On pace" : `Behind by ${at - n}`; }
  const b = goalBrief(g); if (b.t && b.n >= b.t) return "Done";
  /* A month without a finish can't be made up, and a title can't be made to have waited a year. Neither is called behind. */
  if (type === "One a Month") return !s.past && backlogGoal(g, s).kept ? "On pace" : "";
  if (type === "Oldest First" && !s.past && !backlogGoal(g, s).ripe) return "";
  if (s.past) return "Missed";
  return b.n >= Math.round(b.t * s.frac) ? "On pace" : "Behind";
}
function goalBrief(g){
  const s = goalStats(g), type = g["Goal Type"];
  const B = backlogGoal(g, s);
  let title = g["Goal"] || "", n = 0, t = 0, note = "";
  if (B) { n = B.n; t = B.t; title = title || B.full || B.title; note = n >= t ? "Goal met." : `${n} of ${t}.`; }
  else if (type === "Finish Count") { t = s.target || 0; n = s.done.length; title = title || `Finish ${t} titles`;
    const at = Math.round(t * s.frac); note = n >= t ? "Goal met." : s.past ? `Finished ${n} of ${t}.` : at > n ? `Behind by ${at - n}, with ${plural(s.daysLeft, "day")} left.` : `On pace, with ${plural(s.daysLeft, "day")} left.`; }
  else if (type === "Backlog Cleanup") { const {added, done} = backlogOf(s); t = s.target || 1; n = Math.max(0, done - added); title = title || "Finish more than you add";
    note = `${done} finished, ${added} added.`; }
  else if (type === "Challenge") { const names = pickedNames(g["Details"]); t = names.length;
    n = names.filter(nm => s.mineE.some(x => simple(titleOf(x)["Title"]) === simple(nm) && x["Status"] === "Finished")).length; title = title || `Finish ${plural(t, "picked title")}`; note = t - n ? `${t - n} to go.` : "Goal met."; }
  else if (type === "Variety") { const byMedia = String(g["Details"] || "").toLowerCase().includes("media");
    n = new Set(s.done.flatMap(e => byMedia ? [titleOf(e)["Media Type"]] : list(titleOf(e)["Genres"]))).size; t = s.target || n; title = title || `Try ${t} ${byMedia ? "media" : "genres"}`;
    note = n >= t ? "Goal met." : t - n === 1 ? "One more to go." : `${t - n} more to go.`; }
  else { title = title || type || "Goal"; note = g["Progress"] || ""; }
  const pct = t ? Math.min(100, n / t * 100) : 0;
  return {title, n, t, pct, note, color: pct >= 100 || /^on pace/i.test(g["Pace"] || "") ? "var(--good)" : "var(--primary)"};
}
const sinceWhen = (prof, all) => { const d = [prof["Since"], ...all.map(addedDay)].filter(Boolean).sort()[0]; return d ? new Date(d + "T12:00").toLocaleDateString(undefined, {month:"long", year:"numeric"}) : ""; };
const sinceText = (prof, all) => { const d = sinceWhen(prof, all); return d ? "Keeping notes since " + d + "." : "No notes yet."; };
const NOTES_SHOWN = 5;   // on the profile. The rest is on a page of its own
/* ----- the look of a profile and its public page. The first choice of each is the standard one ----- */
const PAGE = {
  tape: [["match", "Match the medium"], ["coral", "Coral"], ["gold", "Gold"], ["mint", "Mint"], ["kraft", "Kraft"]],
  paper: [["ruled", "Lined"], ["grid", "Grid"], ["dots", "Dots"], ["plain", "Plain"]],
  ink: [["violet", "Violet"], ["blue", "Blue"], ["green", "Green"], ["red", "Red"]],
  shape: [["round", "Round"], ["square", "Square"]]
};
const TAPES = {coral: "rgba(222,143,132,.86)", gold: "rgba(217,178,95,.86)", mint: "rgba(140,199,160,.86)", kraft: "rgba(190,159,119,.88)"};
const twoLetters = x => [...String(x || "").trim()].slice(0, 2).join("").toUpperCase();
/* What's saved, with the standard choice for anything missing or unknown. */
function pageStyle(saved, name){
  const x = saved && typeof saved === "object" ? saved : {}, out = {initials: twoLetters(x.initials) || twoLetters(String(name || "?").trim().charAt(0)) || "?"};
  for (const k in PAGE) out[k] = (PAGE[k].find(([v]) => v === x[k]) || PAGE[k][0])[0];
  return out;
}
const stampClass = st => `ink-${st.ink}${st.shape === "square" ? " sq" : ""}${st.initials.length > 1 ? " two" : ""}`;
const monoHTML = st => `<div class="mono ${stampClass(st)}" aria-hidden="true"><span>${esc(st.initials)}</span></div>`;
/* ----- favorites: up to four covers someone picks for the top of their profile, kept there as title ids, in order ----- */
const FAVS = 4;
/* Covers taped to the page, each a little crooked. */
const taped = (t, i, st) => `<span class="tilt" style="transform:rotate(${[-2, 1.5, -1, 2][i]}deg)">${t ? coverBox(t) : `<span class="pp"></span>`}<i class="tape" aria-hidden="true" style="background:${TAPES[st.tape] || (t && TAPE[t["Media Type"]]) || "rgba(207,213,222,.9)"};transform:rotate(${[-6, 5, -4, 6][i]}deg)"></i></span>`;
/* A title that has left the log leaves the favorites too. */
const favEntries = ids => (ids || []).map(id => mineAll().find(e => e["Title ID"] === id)).filter(Boolean).slice(0, FAVS);
function favsHTML(favs, st){
  return `<section class="favs" aria-labelledby="favsH"><div class="phd"><h2 id="favsH"><span class="hi">Favorites</span></h2><button class="lnk" id="editFavs"><span class="hi">Change favorites</span></button></div>
   <div class="favrow" data-row-key="favs">${favs.map((e, i) => `<button class="pc" data-open="${esc(e["Entry ID"])}">${taped(titleOf(e), i, st)}<span class="t"><span class="hi">${esc(titleOf(e)["Title"])}</span></span></button>`).join("")}${Array.from({length: FAVS - favs.length}, (_, i) => `<button class="none" data-favspot="${favs.length + i}">Tape a favorite here</button>`).join("")}</div></section>`;
}
/* The highest score on each shelf. It shows on the profile until there are favorites, and it's where the first favorites are suggested from. */
const scoreOf = e => { const x = newestScore(e); return x ? x.score : null; };
const topRated = () => TOP_GROUPS.map(([name, kinds, col]) => ({name, col, best: mineAll().filter(e => kinds.includes(titleOf(e)["Media Type"]) && scoreOf(e) != null)
  .sort((a, b) => scoreOf(b) - scoreOf(a) || String(b["Review Date"] || b["Finished"] || "").localeCompare(String(a["Review Date"] || a["Finished"] || "")))[0]}));
function topsHTML(tops, who, me, st){
  return `<div class="phd"><h2>Top rated</h2></div>
    <p style="margin:4px 0 0;font-size:15px;color:var(--muted)">${me ? "Your" : esc(who) + "’s"} highest score on each shelf.</p>
    <div class="tops" data-row-key="tops">${tops.map((x, i) => { const e = x.best, t = e && titleOf(e), m = t && t["Media Type"];
      return `<div style="min-width:0"><p class="grp"><i style="background:${x.col}" aria-hidden="true"></i>${esc(x.name)}</p>${e ? `<button class="pc" data-open="${esc(e["Entry ID"])}">${taped(t, i, st)}<span class="t">${esc(t["Title"])}</span><span class="row"><span>${esc(MKEY[m] || m)}</span>${stamp(scoreOf(e))}</span></button>` : `<div class="none">Nothing rated yet</div>`}</div>`; }).join("")}</div>
    ${me && mineAll().length ? `<div class="favask"><p>Pick up to four favorites to show here instead.</p><button class="btn" id="editFavs">Pick favorites</button></div>` : ""}`;
}
/* On a phone the four buttons are icons in a row, with a short name under each. The full name stays for screen readers. */
const PROF_ICONS = {
  share: '<path d="M12 15V3.6"/><path d="m7.8 7.6 4.2-4.2 4.2 4.2"/><path d="M7.5 11H6.2A1.7 1.7 0 0 0 4.5 12.7v6.6A1.7 1.7 0 0 0 6.2 21h11.6a1.7 1.7 0 0 0 1.7-1.7v-6.6a1.7 1.7 0 0 0-1.7-1.7h-1.3"/>',
  history: '<path d="M3.6 12a8.5 8.5 0 1 0 2.7-6.2L3.6 8.3"/><path d="M3.6 3.8v4.5h4.5"/><path d="M12 7.6V12l3 1.9"/>',
  edit: '<circle cx="9.5" cy="7.8" r="3.8"/><path d="M3 20.2c.2-3.7 2.8-6 6.5-6 .9 0 1.7.1 2.5.4"/><path d="m13.5 20.8.5-2.6 4.9-4.9a1.5 1.5 0 0 1 2.1 2.1l-4.9 4.9Z"/>',
  settings: '<path d="M4 7h7.5"/><path d="M16.5 7H20"/><circle cx="14" cy="7" r="2.4"/><path d="M4 16.8h3.5"/><path d="M12.5 16.8H20"/><circle cx="10" cy="16.8" r="2.4"/>'
};
const profIcon = (icon, attr, name) => `<button ${attr}><i><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PROF_ICONS[icon]}</svg></i><span>${name}</span></button>`;
function profButtons(me, any, small){
  if (!me) return !S.me && S.canWrite !== false && S.uid ? `<div class="plate-act"><button class="btn ink" id="joinBtn">Start your log</button></div>` : "";
  if (small) return `<div class="pacts">${profIcon("share", `id="openShare"`, `Share<span class="sr"> your log</span>`)}${any ? profIcon("history", `data-tab="history"`, `<span class="sr">Full </span>History`) : ""}${profIcon("edit", `id="editProf"`, `Edit<span class="sr"> profile</span>`)}${profIcon("settings", `id="openSet"`, "Settings")}</div>`;
  return `<div class="plate-act"><button class="btn ink" id="editProf">Edit profile</button><button class="btn" id="openSet">Settings</button><button class="btn" id="openShare">Share your log</button>${any ? `<button class="btn" data-tab="history">Full history</button>` : ""}</div>`;
}
/* Goals has no tab of its own on a phone, so the profile has a row that opens it. */
function goalsRow(){
  const yr = thisYear(), names = (S.goals || []).filter(g => g["Member"] === S.viewing && String(g["Year"]) === yr).map(g => goalBrief(g).title), low = s => s.charAt(0).toLowerCase() + s.slice(1);
  const say = !names.length ? "Nothing set yet" : names.length > 2 ? `${names[0]}, plus ${names.length - 1} more goals` : names.map((n, i) => i ? low(n) : n).join(", ");
  return `<button class="goalrow" data-tab="goals"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 21V4"/><path d="M5.5 4.6c4-2 6.5 1.7 13 .3l-2.5 4.5 2.5 4.5c-6.5 1.4-9-2.3-13-.3"/></svg><span><b>Goals for ${esc(yr)}</b><small>${esc(say)}</small></span><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button>`;
}
function renderProfile(){
  const who = S.viewing, all = mineAll(), me = who === S.me && canEdit();
  const prof = (S.profiles || []).find(p => p["Member"] === who) || {}, st = pageStyle(DB.prof && DB.prof.page_style, who);
  const counts = MEDIA.filter(([k]) => k !== "All").map(([k, l]) => [k, l, all.filter(e => titleOf(e)["Media Type"] === k).length]);
  const favs = favEntries(DB.prof && DB.prof.favorites), tops = favs.length ? [] : topRated();   // one or the other, so no cover shows twice
  const reviews = all.filter(e => e["Review"] || e["Rating"] != null);
  const notes = all.filter(e => linesOf(e).length).sort((a, b) => String(linesOf(b)[0].written_at || "").localeCompare(String(linesOf(a)[0].written_at || ""))), few = notes.slice(0, NOTES_SHOWN);
  const others = (S.set ? S.set.members : []).filter(m => m !== who);
  setCtx(favs.length ? favs : tops.filter(x => x.best).map(x => x.best));
  const small = phone.matches, acts = profButtons(me, all.length > 0, small), taping = me && favs.length ? favsHTML(favs, st) : "", since = sinceWhen(prof, all);   // on a phone the buttons and favorites come after the name, not next to it
  $("v-profile").innerHTML = `<div class="prof">
  <section class="plate" aria-label="Nameplate"><div class="plate-in paper-${st.paper}">
   ${monoHTML(st)}
   <div class="plate-tx"><p style="margin:0;font-size:15px;color:var(--muted)"><span class="hi">This log belongs to</span></p>
    <h1 class="h1${String(who || "").length > 13 ? " long" : ""}" style="font-size:52px;margin:2px 0 0"><span class="hi">${esc(who || "Nobody yet")}</span></h1>
    <div class="ruled">${small ? "" : `<div><span class="hi">${esc(sinceText(prof, all))}</span></div>`}${prof["Bio"] ? `<div class="bio"><span class="hi">${esc(prof["Bio"])}</span></div>` : me ? `<div style="font-style:italic"><span class="hi">Add a line about what you play, watch and read.</span></div>` : ""}</div></div>
   ${small ? "" : acts + taping}
  </div></section>
  ${small ? acts : ""}
  <section class="mcounts" aria-label="Titles by medium">${counts.map(([k, l, n]) => `<div class="${n ? "" : "zero"}" style="border-top-color:${mcol(k)}"><b>${n}</b><span>${esc(l)}</span></div>`).join("")}</section>
  ${small && me ? goalsRow() : ""}
  <div class="pcols">
   <div class="pmain">
    ${favs.length ? small ? taping : "" : topsHTML(tops, who, me, st)}
    <h2>${me ? "Your margin notes" : "Margin notes"}</h2>
    ${notes.length ? `<ul class="pnotes">${few.map(e => { const t = titleOf(e), [n] = linesOf(e), more = linesOf(e).length - 1; return `<li><button class="pc" data-open="${esc(e["Entry ID"])}" aria-label="Open ${esc(t["Title"])}">${coverBox(t)}</button><div><h3><button data-open="${esc(e["Entry ID"])}">${esc(t["Title"])}</button></h3><p>${n.quote ? `“${esc(n.line)}”` : esc(n.line)}</p><small>${esc([n.place, lineDay(n)].filter(Boolean).join(", "))}${more ? `, and ${plural(more, "more line", "more lines")}` : ""}</small></div></li>`; }).join("")}</ul>${me ? `<button class="lnk under" data-tab="notes">See all your margin notes</button>` : ""}` : `<p class="empty">No margin notes yet.${me ? " To add one, open a title and write a line." : ""}</p>`}
   </div>
   <aside class="pside">
    <section class="nums"><h2>By the numbers</h2><dl>
     ${small && since ? `<div><dt>Keeping notes since</dt><dd>${esc(since)}</dd></div>` : ""}
     <div><dt>Titles</dt><dd>${all.length}</dd></div>
     <div><dt>Finished</dt><dd>${all.filter(e => e["Status"] === "Finished").length}</dd></div>
     <div><dt>In progress</dt><dd>${all.filter(e => e["Status"] === "In Progress").length}</dd></div>
     <div><dt>Reviews</dt><dd>${reviews.length}</dd></div></dl>${me && finishes(all).length ? `<button class="lnk under" data-tab="stats">See all your stats</button>` : ""}</section>
    ${false ? `<section class="others"><h2>Also keeping notes here</h2>${others.map(m => `<button data-prof="${esc(m)}"><span class="av" aria-hidden="true">${esc(m.charAt(0).toUpperCase())}</span><span><b>${esc(m)}</b><small>Open ${m === S.me ? "your" : "their"} notebook</small></span></button>`).join("")}</section>` : ""}
   </aside>
  </div></div>`;
}
const shareLink = () => here() + "?log=" + encodeURIComponent(S.me);
function shareDialog(){
  const pub = DB.prof.is_public, link = shareLink();
  const text = S.guest ? "Guest logs are always private. To share yours, add an email to keep it first."
    : pub ? `Anyone with this link can see your ${andList(["library", "scores", "reviews", ...(DB.prof.notes_public ? ["notes"] : []), ...(S.lists.some(l => l.is_public) ? ["shared lists"] : [])])}.` : "Only you can see your log. Make it public to get a link for friends.";
  openDlg(`<form method="dialog">${dlgHead("Share your log")}
  <div class="db share"><div class="share-h"><p>${text}</p><span class="stamp">${pub ? "Public" : "Private"}</span></div>
   ${pub ? `<p class="share-link" id="shareLink">${esc(link.replace(/^https?:\/\//, ""))}</p><button type="button" class="lnk under" id="whoSees">Change who can see it</button>` : ""}</div>
  <div class="df">${pub ? `<a class="btn stay" href="${esc(link)}">See the page</a><button type="button" class="btn" id="copyLink">Copy link</button>`
    : S.guest ? `<button class="btn" value="cancel">Close</button>`
    : `<button class="btn ghost" value="cancel">Cancel</button><button type="button" class="btn" id="whoSees">Change who can see it</button>`}</div></form>`);
}
async function copyLink(){
  try { await navigator.clipboard.writeText(shareLink()); toast("Link copied."); }
  catch (e) { getSelection().selectAllChildren($("shareLink")); toast("The link couldn’t be copied for you. It’s selected, so you can copy it yourself."); }
}

/* ---------- before someone has a notebook ---------- */
function welcomeHTML(){
  if (S.loadFailed) return `<div class="welcome"><div role="alert"><h1 class="h1">Your log didn’t load</h1><p class="lede">${esc(S.loadFailed)}</p><button class="btn act" id="loadRetry" style="margin-top:20px">Try again</button></div></div>`;
  const covers = [...S.titles.values()].filter(t => artSrc(t)).slice(0, 3);
  const act = !S.loaded ? `<p class="muted" style="margin:24px 0 0">Opening Log Notes…</p>`
    : S.canWrite === false || !S.uid ? `<p style="margin:24px 0 0;max-width:52ch;color:var(--muted)">This page is view-only for you. To keep your own log here, ask the person who shared it to invite you as an Editor.</p>`
    : `<button class="btn ink" id="joinBtn" style="margin-top:28px">Start your log</button>`;
  return `<div class="welcome"><div>
   <h1 class="h1" style="font-size:52px">Your own log for everything you play, watch and read.</h1>
   <div class="ruled"><div>Log games, movies, TV, books, manga and anime.</div><div>Score them, review them, set goals.</div><div>It’s yours: nobody else’s notes mix in.</div></div>
   ${act}</div>
   <div class="stack" aria-hidden="true">${covers.map((t, i) => `<span style="left:${[10, 90, 40][i]}px;top:${[0, 40, 110][i]}px;transform:rotate(${[-6, 5, -2][i]}deg);background:var(--desk) url('${esc(artSrc(t))}') center/cover"></span>`).join("")}</div></div>`;
}
function render(){
  const had = ribbonLengths();
  renderHeader(); namePage();
  if (!S.me) { VIEWS.forEach(k => { $("v-" + k).innerHTML = ""; }); $("v-" + S.view).innerHTML = welcomeHTML(); $("main").classList.remove("first"); return; }
  if (S.view !== "home") { sendoff = null; NUDGE.thanks = ""; if (BACK && (BACK.said || BACK.ask.every(x => BACK.did[x] || !byId(x)))) BACK = null; }
  if (S.view === "home") renderHome(); else if (S.view === "library") renderLibrary(); else if (S.view === "browse") renderBrowse(); else if (S.view === "reviews") renderReviews(); else if (S.view === "profile") renderProfile(); else if (S.view === "recap") renderRecap(); else if (S.view === "history") renderHistory(); else if (S.view === "lists") renderLists(); else if (S.view === "list") renderList(); else if (S.view === "stats") renderStats(); else if (S.view === "notes") renderNotes(); else if (S.view === "best") renderBest(); else renderGoals();
  slideRibbons(had);
  if (S.cur) { const e = pageOf(S.cur); if (e) {
    const d = $("detail"), y = d.scrollTop, id = e["Entry ID"];
    if (id !== S.cur) { S.ctx = S.ctx.map(x => x === S.cur ? id : x); S.cur = id; route(true); }   // it's in the log now
    const back = keepCaret(), sp = $("lineNew-sp") && $("lineNew-sp").checked;
    paintTint(titleOf(e)); d.innerHTML = detailHTML(e); d.querySelector(".dsheet").classList.remove("dstep"); d.scrollTop = y;
    back();   // someone is writing
    if (sp && typed.get(id)) $("lineNew-sp").checked = true;
    readTrail(id);
  } }
  paintJot();
}
/* ---------- forms ---------- */
const dlg = $("dlg");
/* A window someone writes in names itself with data-keep on its form, so draft.js asks before it closes with something unsaved in it. */
const openDlg = h => { LNDraft.leave(); ["role", "aria-labelledby", "aria-describedby"].forEach(a => dlg.removeAttribute(a)); dlg.classList.remove("tall"); dlg.innerHTML = h; if (!dlg.open) { dlg.classList.remove("pulled"); dlg.showModal(); routeDlg(); } LNDraft.watch(dlg.querySelector("form[data-keep]")); };
/* "This has spoilers", under a review and under margin notes other people can read. The public page covers the words until a visitor asks for them.
   quiet: the box only shows once something is written. */
const notesShared = () => !!DB.prof && DB.prof.is_public && DB.prof.notes_public;
const withSpoil = (field, id, on, label, quiet) => `<div class="spoils${quiet ? " quiet" : ""}">${field}<label class="spoil"><input type="checkbox" id="${id}"${on ? " checked" : ""}><span><b>${label}</b><span>${DB.prof && DB.prof.is_public ? "On your public log" : "If you make your log public"}, the words stay covered until someone chooses to read them.</span></span></label></div>`;
const reviewField = (id, e, attrs) => withSpoil(`<label class="f">Your review<textarea id="${id}" ${attrs}>${esc(e ? e["Review"] : "")}</textarea></label>`, id + "-sp", e && e["Review Spoilers"], "This has spoilers", id !== "r-text");
/* One optional line in a window that's about something else. It's never folded away, so it's quick to add. */
const lineField = (id, label, said, text = "") => lineSpoil(`<label class="f">${label}<input class="typ" id="${id}" maxlength="${LINE_MOST}" autocomplete="off" enterkeyhint="done" placeholder="One line, if you like" value="${esc(text)}"></label>`, id) + `<p class="empty-note" id="${id}-at" style="margin:-6px 0 0">${said}</p>`;
const savedAt = e => `It’s saved as a margin note${atPlace(e) || `, marked “${placeOf(e)}”`}.`;
/* The mark for what was written in this field, or nothing if the window doesn't ask, so an old mark stays. */
const spoilVal = (key, id) => { const box = dlg.querySelector(`#${id}-sp`); return box ? {[key]: box.checked && !!v(id)} : {}; };
const spoilTag = on => on ? `<span class="spoil-tag">Has spoilers</span>` : "";
/* The less-used fields of a long form start folded away: on every screen in Log It, and only on a phone when updating a title. */
const more = (what, inner, always) => `<details class="more${always ? " always" : ""}" ${always || phone.matches ? "" : "open"}><summary>${esc(what)}</summary><div class="more-in">${inner}</div></details>`;
const closeDlg = () => { if (dlg.open) dlg.close(); };
/* Opens a window again by the name it has in data-keep. Nothing happens when what it was about is gone. fin: Update was opened with "Finish". */
function openKept(key, fin){
  const at = key.indexOf(":"), kind = at < 0 ? key : key.slice(0, at), id = key.slice(at + 1), e = byId(id);
  if (!S.me || !canEdit()) return;
  if (kind === "add") return addDialog();
  if (kind === "note") return noteDialog();
  if (kind === "profile") return profileDialog();
  if (kind === "wrong") return S.titles.has(id) && wrongDialog(S.titles.get(id));
  if (kind === "line") return lineById(id) && lineDialog(lineById(id));
  if (kind === "goal") { const g = (S.goals || []).find(x => x["Goal ID"] === id); return id === "new" ? goalDialog() : g && goalDialog(g); }
  if (kind === "list") return id.startsWith("new") ? listDialog(null, id.slice(4)) : listById(id) && listDialog(listById(id));
  if (key === "review:any") return reviewDialog(null);
  if (kind === "replay") { const [en, run] = id.split(":"), x = byId(en), r = S.replays.find(r => r["Replay ID"] === run); return x && (r || !run) && againDialog(x, r); }
  if (e) return {edit: () => editDialog(e, fin), review: () => reviewDialog(e), pic: () => picDialog(e), where: () => seasonsOf(titleOf(e)).length && whereDialog(e)}[kind]();
}
LNDraft.start({dlg, who: () => S.uid, open: openKept, place: () => place ? place.p : 0,
  movePlace: p => { place.season = showAt(place.t, p).season; place.p = p; drawPlace(".none"); place.picked(p, true); },
  typeTitle: txt => { dlg.querySelector("#a-title").value = txt; dlg.querySelector("#prev").innerHTML = prevHTML(null, txt); },
  /* The title picked in Log It: where it is in the catalog, or the details of one from outside. */
  picked: () => found ? {id: found["Title ID"]} : picked ? {d: {...picked, more: undefined}} : sugg.byHand ? {hand: true} : null,
  pickAgain: async (pick, still) => {
    hideSugg();
    if (pick.hand) { sugg.byHand = true; dlg.querySelector("#titleMore").open = true; }
    else if (pick.d) { await pickOutside(pick.d); if (still() && picked && picked.more) await picked.more; }
    else { await loadTitle(pick.id); if (still()) pickTitle(pick.id); }
  }});
/* The tour shows its stops on the real pages, with every filter off. It doesn't add steps to the browser's history. */
LNTour.start({who: () => S.uid, name: () => S.me, guest: () => S.guest, phone: () => phone.matches, say: toast, log: () => $("addBtn").click(),
  empty: () => !DB.ent.length, daysBack: n => dayOf(new Date(Date.now() - n * 864e5)),
  show: v => { S.view = v; rebuild(); cancelAnimationFrame(rq); render(); },
  clear: () => { const was = {media: S.media, filter: S.filter, narrow: S.narrow, q: S.q}; Object.assign(S, {media: "All", filter: "All", narrow: {}, q: ""}); return was; },
  back: was => { Object.assign(S, was); }});
/* The Log It and What’s next windows pull out of their buttons like an index card, and tuck back in when they close. */
const cardVars = (el, b, r) => { el.style.setProperty("--dx", (b.left + b.width / 2 - (r.left + r.width / 2)) + "px"); el.style.setProperty("--dy", (b.top + b.height / 2 - r.top) + "px"); };
function pullCard(btn, name = "Log It"){
  if (reduce || !dlg.open) return;
  let rect = dlg.getBoundingClientRect();
  cardVars(dlg, btn.getBoundingClientRect(), rect);
  /* Log It is a card already, so it comes out as itself and its lines fill in. What’s next shows the back of its card first. */
  const face = document.createElement("div");
  face.className = "cardface"; face.setAttribute("aria-hidden", "true"); face.innerHTML = `<p>${name}</p>`;
  if (!dlg.querySelector(".lcard")) dlg.append(face);
  dlg.classList.remove("pull"); void dlg.offsetWidth; dlg.classList.add("pull", "pulled");
  let ended = false;
  const done = () => { if (ended) return; ended = true; dlg.classList.remove("pull"); face.remove(); if (dlg.open) rect = dlg.getBoundingClientRect(); };
  dlg.addEventListener("animationend", function h(e){ if (e.target === dlg && e.animationName === "cardpull") { dlg.removeEventListener("animationend", h); done(); } });
  setTimeout(done, 1300);
  const keep = () => { if (dlg.open) rect = dlg.getBoundingClientRect(); };
  dlg.addEventListener("click", keep, true); dlg.addEventListener("keydown", keep, true);
  dlg.addEventListener("close", () => { done(); dlg.removeEventListener("click", keep, true); dlg.removeEventListener("keydown", keep, true); setTimeout(() => { if ($("post").hidden) tuckCard(btn.isConnected ? btn : $(btn.id) || btn, rect, name); }, 30); }, {once:true});
}
/* After a save the typewriter note takes the stage, so the card only tucks back on Cancel or Esc. */
function tuckCard(btn, r, name){
  if (reduce || btn.hidden || !btn.isConnected || !r.width) return;
  const g = document.createElement("div");
  const card = dlg.querySelector(".lcard");
  g.className = "ghostcard"; g.setAttribute("aria-hidden", "true"); g.inert = true;
  if (card) { const c = card.cloneNode(true); c.querySelectorAll("[id],[name]").forEach(x => { x.removeAttribute("id"); x.removeAttribute("name"); }); g.classList.add("as-card"); g.append(c); } else g.innerHTML = `<p>${name}</p>`;
  Object.assign(g.style, {left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px"});
  cardVars(g, btn.getBoundingClientRect(), r);
  document.body.append(g);
  const bye = () => g.remove(); g.addEventListener("animationend", bye); setTimeout(bye, 800);
}
/* multi: pick several. clear: pressing the picked one again unpicks it. */
const seg = (name, opts, sel, multi, clear) => `<div class="seg" data-seg="${name}" ${multi ? "data-multi" : ""} ${clear ? "data-clear" : ""}>${opts.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<button type="button" data-v="${esc(v)}" aria-pressed="${multi ? sel.includes(v) : sel === v}">${esc(l)}</button>`; }).join("")}</div>`;
/* "When did you finish?" Today, a date, just the year, or not sure (left blank). */
function whenMode(value, fallback){ const s = String(value || ""); return /^\d{4}-\d\d-\d\d/.test(s) ? "date" : /^\d{4}$/.test(s) ? "year" : isMonth(s) ? "month" : s ? "date" : fallback; }
function whenField(p, value, fallback, label, days = [["today","Today"],["date","On a date"],["year","Just the year"],["unknown","Not sure"]]){
  const mode = whenMode(value, fallback), s = String(value || "");
  return `<div class="when" data-when="${p}"${mode === "month" ? ` data-month="${esc(s)}"` : ""}><p class="lab">${esc(label || "When did you finish?")}</p>
   ${seg(p + "when", mode === "month" ? [["month", `In ${fmtDate(s)}`], ...days] : days, mode)}
   <div class="row2" style="margin-top:10px">
    <label class="f" data-when-show="date" ${mode === "date" ? "" : "hidden"}>Date<input id="${p}-date" type="date" max="${today()}" value="${esc(/^\d{4}-\d\d-\d\d/.test(s) ? s.slice(0,10) : "")}"></label>
    <label class="f" data-when-show="year" ${mode === "year" ? "" : "hidden"}>Year<input id="${p}-year" inputmode="numeric" maxlength="4" placeholder="e.g. 2019" value="${esc(/^\d{4}$/.test(s) ? s : "")}"></label>
   </div>
   <p class="empty-note" data-when-show="unknown" style="margin:8px 0 0" ${mode === "unknown" ? "" : "hidden"}>No date is saved. It still counts as finished, just not toward a year’s goals.</p></div>`;
}
function whenVal(p){
  const m = segVal(p + "when");
  if (m === "today") return today();
  if (m === "month") return dlg.querySelector(`[data-when="${p}"]`).dataset.month;
  if (m === "date") return v(p + "-date");
  if (m === "year") { const y = v(p + "-year"); return /^\d{4}$/.test(y) ? y : ""; }
  return "";
}
function showWhen(p){
  const box = dlg.querySelector(`[data-when="${p}"]`); if (!box) return;
  const m = segVal(p + "when");
  box.querySelectorAll("[data-when-show]").forEach(el => el.hidden = el.dataset.whenShow !== m);
}
const segVal = (name, multi) => { const b = [...dlg.querySelectorAll(`[data-seg="${name}"] [aria-pressed=true]`)].map(x => x.dataset.v); return multi ? b : (b[0] || ""); };
const v = id => { const el = dlg.querySelector("#" + id); return el ? el.value.trim() : ""; };
const opt = (arr, sel, blank = "—") => `<option value="">${esc(blank)}</option>` + arr.map(a => `<option ${a === sel ? "selected" : ""}>${esc(a)}</option>`).join("");
const TRASH = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5h11M6 4.5V2.8h4v1.7M4 4.5l.6 8.7h6.8l.6-8.7M6.7 7v3.8M9.3 7v3.8"/></svg>`;
const LN = size => `<svg class="lnmark" width="${size}" height="${size}" aria-hidden="true"><use href="#lnflat"/></svg>`;
const dlgHead = (h, p) => `<div class="dh"><h3>${h}</h3>${p ? `<p>${p}</p>` : ""}<button class="x" value="cancel" aria-label="Close">×</button></div>`;
/* The top of the card for one title: a file tab with its medium, its cover taped on, and its name. card.css draws it. */
const cardInk = t => `--mc:${mcol(t["Media Type"])}${t["Media Type"] === "Movie" ? ";--mt:#fff" : ""}`;
const cardTop = (t, say) => `<div class="lc-tabs"><span class="utab">${esc(MKEY[t["Media Type"]] || t["Media Type"])}</span></div>
  <div class="dh dh-cover"><div class="prev" aria-hidden="true">${prevHTML(t)}</div><div><h3${t["Title"].length > 20 ? ` class="long"` : ""}>${esc(t["Title"])}</h3>${say ? `<p>${say}</p>` : ""}</div><button class="x" value="cancel" aria-label="Close">×</button></div>`;
/* Tags offered for a medium: the ones marked "All" on the Settings tab plus the ones marked for that medium. */
const tagsFor = media => (S.set.tags || []).filter(tg => { const f = (S.set.tagFor || {})[tg] || ["All"]; return f.includes("All") || f.includes(media); });
const tagsField = (sel, media, typed = "") => { const all = [...new Set([...tagsFor(media), ...sel])];
  return `<div id="tagsBox"><p class="lab">Tags${media && media !== "All" ? " for " + esc(mediaWord(media)) : ""}</p>${seg("tags", all, sel, true)}<label class="f" style="margin-top:8px">Add your own tags, separated by commas<input id="x-tags" value="${esc(typed)}"></label></div>`; };
/* Redraws the tag chips for another medium, keeping what's already picked or typed. */
function refreshTags(media, sel){
  const box = dlg.querySelector("#tagsBox"); if (!box) return;
  const keep = sel || segVal("tags", true).filter(tg => !(tg in (S.set.tagFor || {})) || tagsFor(media).includes(tg));
  box.outerHTML = tagsField(keep, media, sel ? "" : v("x-tags"));
}
const tagsVal = () => [...new Set([...segVal("tags", true), ...list(v("x-tags"))])].join(", ");

function ownershipFields(e, media, status){
  return `<div class="row2">
    <label class="f">Format<select id="f-format">${opt((S.set.formats[media] || []), e["Format"] || "")}</select></label>
    <label class="f">Access<select id="f-access">${opt(S.set.access, e["Access"] || (status === "Wishlist" ? "Not Owned" : ""))}</select></label>
    <label class="f">Copy<select id="f-copy">${opt(S.set.copy, e["Copy"] || "")}</select></label>
    <label class="f">Store<input id="f-store" list="storeList" value="${esc(e["Store"] || "")}"><datalist id="storeList">${S.set.store.map(s => `<option value="${esc(s)}">`).join("")}</datalist></label>
    <label class="f">Target price (private)<input id="f-target" inputmode="decimal" value="${esc(e["Target Price"] ?? "")}"></label>
  </div>`;
}

/* ----- add ----- */
let found = null;
/* The small cover beside the title: the catalog cover when a title is picked, otherwise a stand-in. */
function prevHTML(t, typed){
  if (t) return `<span class="pp"><span class="pic" data-pic-of="${esc(t["Title ID"])}">${picHTML(t)}</span></span>`;
  return `<span class="pp"><span class="ph">${esc(typed || "Cover")}<small>${typed ? "Pick a match to see its cover" : "Pick a title to see it"}</small></span></span>`;
}
/* ----- the drop-down under the title box: matches from the catalog, then from the site that knows this medium ----- */
const outside = media => `${NOUN[media]} database`;   // what people see for TMDB, IGDB, AniList and Open Library
const inLog = t => S.entries.some(e => e["Member"] === S.me && e["Title ID"] === t["Title ID"]);
let picked = null;   // the title picked from outside the catalog: it's added to the catalog when it's logged
let sugg = {};       // {rows, at (the highlighted row), open, byHand (the person chose to fill it in themselves)}
let far = {};        // the outside search: {key, media, titles, state: "wait", "done", "busy" or "error"}
let farT = 0;
const farSeen = new Map();   // answers kept until the page is closed, so going back a letter doesn't search again
function searchOutside(q, media){
  const key = media + ":" + q.toLowerCase(); if (far.key === key) return;
  clearTimeout(farT);
  if (farSeen.has(key)) { far = {key, media, titles: farSeen.get(key), state: "done"}; return; }
  far = {key, media, titles: far.media === media ? far.titles : [], state: "wait"};   // earlier matches stay up while the new ones load
  farT = setTimeout(async () => {
    let next;
    try {
      const {data, error} = await SB.functions.invoke("lookup", {body: {search: q, media}});
      if (error || !data || data.error) throw error || new Error(data && data.error);
      next = data.wait ? {titles: [], state: "busy"} : {titles: data.titles || [], state: "done"};
      if (!data.wait) farSeen.set(key, next.titles);
    } catch (e) { console.warn("title search", e); next = {titles: [], state: "error"}; }
    if (far.key !== key) return;   // the text or the medium changed while this was loading
    far = {key: next.state === "done" ? key : "", media, ...next};   // after a failure, the same text can be searched again
    drawSugg();
  }, media === "Book" ? 500 : 350);
}
/* The catalog's copy of a title found elsewhere. Two titles from the same site with different numbers are never the same,
   and a remake shares its name with the original, so the year has to be close too. */
function inCatalog(d, media){
  if (d.id && S.titles.has(d.id)) return S.titles.get(d.id);
  const all = [...S.titles.values()].filter(t => t["Media Type"] === media);
  return all.find(t => d.sourceId && t["Source"] === d.source && t["Source ID"] === d.sourceId)
    || all.find(t => simple(t["Title"]) === simple(d.title) && simple(d.title) && !(d.sourceId && t["Source"] === d.source && t["Source ID"])
      && (!d.year || !t["Year"] || Math.abs(Number(t["Year"]) - Number(d.year)) < 2));
}
/* Does a word in the name start with what's typed? "it" finds "It Follows", not "Digital". Names without spaces, as in Japanese, match anywhere. */
function hasWord(name, s){
  const w = String(name || "").normalize("NFKD").toLowerCase().replace(/[\p{M}'’]/gu, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return w.some((_, i) => w.slice(i).join("").startsWith(s)) || !/[a-z0-9]/.test(s) && simple(name).includes(s);
}
/* Up to 8 rows, all of the picked medium: {t} is a catalog title, {d} is one from outside. A better-known title with exactly this name goes first;
   otherwise catalog titles keep their place at the top, so rows don't jump when the outside matches arrive. */
function suggRows(q, media){
  const s = simple(q), hits = [...S.titles.values()].filter(t => t["Media Type"] === media && s.length > 1 && hasWord(t["Title"], s));
  const near = t => simple(t["Title"]) === s ? 0 : simple(t["Title"]).startsWith(s) ? 1 : 2;
  const mine = hits.sort((a, b) => near(a) - near(b) || String(b["Year"]).localeCompare(String(a["Year"])));
  const out = far.media === media && !S.guest ? far.titles.filter(d => far.state === "done" || hasWord(d.title, s)).map(d => ({d, t: inCatalog(d, media)})) : [];
  const bare = x => simple(x.replace(/^(the|an?)\s+/i, "")), same = r => bare(r.t ? r.t["Title"] : r.d.title) === bare(q);
  const rows = [...(out[0] && same(out[0]) ? [out[0]] : []), ...mine.slice(0, out.length ? 4 : 6).map(t => ({t})), ...out], seen = new Set();
  return rows.map(r => r.t ? {t: r.t} : r).filter(r => !r.t || !seen.has(r.t["Title ID"]) && seen.add(r.t["Title ID"]))
    .filter((r, i, all) => all.indexOf(r) === i).slice(0, 8);
}
function suggRow(r, i){
  const t = r.t, d = r.d, pic = t ? thumbHTML(t) : d && d.thumb ? `<img src="${esc(d.thumb)}" alt="" decoding="async">` : "";
  if (r.byHand) return `<button type="button" role="option" tabindex="-1" id="sg-${i}" class="sg by" data-sugg="${i}"><span><b>Add “${esc(r.byHand)}” by hand</b><small>Fill in the details yourself</small></span></button>`;
  const facts = t ? [t["Year"], t["Creator"]] : [d.year || (d.releaseDate === "TBA" ? "No date yet" : ""), d.kind, d.creator];
  return `<button type="button" role="option" tabindex="-1" id="sg-${i}" class="sg" data-sugg="${i}"><span class="th">${pic}</span>
    <span><b>${esc(t ? t["Title"] : d.title)}</b><small>${esc(facts.filter(Boolean).join(" · "))}</small></span>${t && inLog(t) ? `<em>In your library</em>` : ""}</button>`;
}
function drawSugg(){
  const box = dlg.querySelector("#suggBox"), inp = dlg.querySelector("#a-title"); if (!box) return;
  const q = inp.value.trim(), media = segVal("media"), show = !!sugg.open && q.length > 1;
  const was = sugg.rows && sugg.rows[sugg.at], idOf = r => r && (r.t ? r.t["Title ID"] : r.d ? r.d.sourceId : "by hand");
  const rows = show ? suggRows(q, media) : [], site = "The " + outside(media), state = S.guest ? "done" : far.state, some = rows.length > 0;
  if (show && !S.guest && state !== "wait") rows.push({byHand: q});
  const at = was ? rows.findIndex(r => idOf(r) === idOf(was)) : -1;
  Object.assign(sugg, {rows, at});
  const list = box.querySelector("#sugg");
  list.innerHTML = rows.map(suggRow).join("");
  box.querySelector("#suggNote").textContent = !show ? "" : state === "wait" ? "Searching for matches…"
    : state === "busy" ? `${site} is busy. Try again in a minute.` : state === "error" ? `${site} isn’t answering right now.`
    : some ? "" : `No matches under ${mediaName(media)}. ` + (S.guest ? "Try another medium. Guests can only log titles already in the catalog." : "Try more of the title, or pick another medium." + (media === "TV Series" ? " For anime shows, choose Anime." : ""));
  box.classList.toggle("none", !some && state !== "wait");
  box.hidden = !show; inp.setAttribute("aria-expanded", show);
  fitSugg(); markSugg(at);
}
/* The list ends above the keyboard on phones, and above the bottom of the window everywhere else. */
function fitSugg(){
  const box = dlg.querySelector("#suggBox"), view = window.visualViewport; if (!box || box.hidden || !view) return;
  const room = view.offsetTop + view.height - dlg.querySelector("#a-title").getBoundingClientRect().bottom - 16;
  box.style.maxHeight = Math.max(170, Math.min(372, room)) + "px";
}
if (window.visualViewport) visualViewport.addEventListener("resize", fitSugg);
function markSugg(i){
  const inp = dlg.querySelector("#a-title"); sugg.at = i;
  dlg.querySelectorAll("#sugg .sg").forEach((b, k) => { b.setAttribute("aria-selected", k === i); if (k === i) b.scrollIntoView({block: "nearest"}); });
  if (i < 0) inp.removeAttribute("aria-activedescendant"); else inp.setAttribute("aria-activedescendant", "sg-" + i);
}
function showSugg(){
  const inp = dlg.querySelector("#a-title"), q = inp.value.trim(), first = !sugg.open;
  sugg.open = q.length > 1;
  if (sugg.open && first && phone.matches) dlg.classList.add("tall");
  if (sugg.open) { searchCatalog(q, segVal("media")); if (!S.guest) searchOutside(q, segVal("media")); }
  drawSugg();
  if (sugg.open && first && phone.matches) { inp.closest(".f").scrollIntoView({block: "start"}); fitSugg(); }   // leaves room for the list above the keyboard
}
function hideSugg(){ sugg.open = false; sugg.at = -1; drawSugg(); }
function pickSugg(i){
  const r = (sugg.rows || [])[i]; if (!r) return;
  hideSugg();
  if (phone.matches) dlg.querySelector("#a-title").blur();   // puts the keyboard away
  if (r.t) return pickTitle(r.t["Title ID"]);
  if (r.d) return pickOutside(r.d);
  sugg.byHand = true;
  const more = dlg.querySelector("#titleMore"); more.open = true;
  dlg.querySelector("#found").innerHTML = `<div class="found">Fill in what you know under Title details. Only the title is needed.</div>`;
  if (!phone.matches) dlg.querySelector("#a-creator").focus();
}
/* Typing after a pick starts over, so a new title never keeps the last one's cover or details. */
function clearPick(){
  if (!found && !picked) return;
  found = picked = null; S.lk = null;
  fillTitle({}); setSoon(""); refreshStatuses(segVal("media")); addPlace();
  dlg.querySelector("#found").innerHTML = "";
}
function fillTitle(d){
  const set = (id, val) => { dlg.querySelector("#" + id).value = Array.isArray(val) ? val.join(", ") : val ?? ""; };
  set("a-creator", d.creator); set("a-year", d.year); set("a-release", d.releaseDate); set("a-genres", d.genres); set("a-series", d.series);
  dlg.querySelector("#a-total").readOnly = !!(d.seasons && d.seasons.length);   // the seasons add up to it
  set("a-order", d.order); set("a-part", d.part); set("a-total", d.total); set("a-source", d.source); set("a-sid", d.sourceId); set("a-img", d.coverUrl);
}
/* A title that isn't out yet is marked Coming Soon. Picking another one puts the status back. */
let soonFrom = "";
function setSoon(release){
  const days = daysUntil(release), soon = release === "TBA" || (days != null && days > 0), now = segVal("status");
  const press = s => dlg.querySelectorAll('[data-seg="status"] button').forEach(x => x.setAttribute("aria-pressed", x.dataset.v === s));
  if (soon && now !== "Coming Soon") { soonFrom = now; press("Coming Soon"); }
  else if (!soon && soonFrom) { if (now === "Coming Soon") press(soonFrom); soonFrom = ""; }
}
/* A match from outside the catalog. A search doesn't say who directed a movie, how long a game is or how many seasons a show has, so those are fetched now. */
async function pickOutside(d){
  const media = segVal("media"), ex = d.id ? await loadTitle(d.id) : inCatalog(d, media);
  if (ex) return pickTitle(ex["Title ID"]);
  const more = ["Movie", "TV Series", "Video Game"].includes(media), mine = {...d};
  found = null; picked = mine;
  const say = (msg, warn) => { dlg.querySelector("#found").innerHTML = `<div class="found${warn ? " warn" : ""}">${esc(msg)}</div>`; };
  const show = x => {
    fillTitle(x); setSoon(x.releaseDate); refreshStatuses(media, x.ended);
    S.lk = {"Hours (Main)": x.hoursMain ?? null, "Hours (100%)": x.hoursFull ?? null, "Length Source": x.lengthSource || "",
      ...(media === "TV Series" ? {"Seasons": x.seasons || [], "Aired": x.aired ?? null, "Ended": x.ended ?? null} : {}), ...(x.next ? {"Next Episode": x.next} : {})};
    addPlace();
  };
  const ready = x => `From the ${outside(media)}${x.creator ? ": " + x.creator : ""}${x.year ? ", " + x.year : ""}. ${x.coverUrl ? "Cover and details are ready." : "Details are ready, but it has no cover."}`;
  dlg.querySelector("#a-title").value = d.title;
  dlg.querySelector("#prev").innerHTML = d.coverUrl ? `<span class="pp"><span class="pic"><img src="${esc(d.coverUrl)}" alt="Cover of ${esc(d.title)}"></span></span>` : prevHTML(null, d.title);
  show(d); say(more ? "Getting the details…" : ready(d));
  if (!more) return;
  mine.more = (async () => {
    let full = null;
    try {
      const {data, error} = await SB.functions.invoke("lookup", {body: {sourceId: d.sourceId, media}});
      if (error || !data || !data.found) throw error || new Error(data && data.error);
      full = data.found;
      if (data.existingId && picked === mine) { await loadTitle(data.existingId); if (picked === mine) return pickTitle(data.existingId); }
    } catch (e) { console.warn("title details", e); }
    if (picked !== mine) return;
    if (full) show(full);
    say(full ? ready(full) : `Some details didn’t load from the ${outside(media)}. You can log it now, or add them under Title details.`, !full);
  })();
}
/* The medium changed while adding a title, or a show was picked: use its status names, and keep the picked status if it's still offered. */
function refreshStatuses(media, over){
  const w = dlg.querySelector("#stWrap"), st = segVal("status"); if (!w) return;
  w.innerHTML = statusSeg(media, st === "Caught Up" && !canCatchUp(media, "", over) ? "In Progress" : st, over);
}
function pickTitle(id){
  const t = S.titles.get(id); if (!t) return;
  found = t; picked = null; S.lk = null;
  const media = t["Media Type"];
  if (segVal("media") !== media) {
    dlg.querySelectorAll('[data-seg="media"] button').forEach(b => b.setAttribute("aria-pressed", b.dataset.v === media));
    dlg.querySelector("#own").innerHTML = ownershipFields({}, media, segVal("status"));
    refreshTags(media);
  }
  refreshStatuses(media, t["Ended"]);
  dlg.querySelector("#a-title").value = t["Title"];
  fillTitle({creator: t["Creator"], year: t["Year"], releaseDate: t["Release Date"], genres: t["Genres"], series: t["Series"], order: t["Series Order"], part: t["Part Type"], total: t["Total"], seasons: t["Seasons"]});
  dlg.querySelector("#prev").innerHTML = prevHTML(t); fetchArt(t);
  setSoon(t["Release Date"]); addPlace();
  dlg.querySelector("#found").innerHTML = `<div class="found">${inLog(t) ? "This one is already in your library." : `From the catalog${t["Creator"] ? ": " + esc(t["Creator"]) : ""}${t["Year"] ? ", " + esc(t["Year"]) : ""}. Cover and details are ready.`}</div>`;
}
/* Log It asks "When did you finish?" starting from Today. Someone logging old titles one after another keeps "Not sure" or "Just the year" until the page reloads. */
let finishedWhen = "today";
function addDialog(prefill){
  if (!S.set) return toast("The library is still loading.");
  found = picked = null; sugg = {}; soonFrom = autoFrom = ""; numberAt = null; S.lk = null;
  const pick = prefill && prefill.pick && S.titles.get(prefill.pick), media = pick ? pick["Media Type"] : prefill && prefill.media || (S.media === "All" ? "Video Game" : S.media);
  openDlg(`<form method="dialog" class="lcard" data-keep="add"${prefill && (prefill.title || pick) ? " data-fresh" : ""}><div class="lc-tabs" role="group" aria-label="Medium">${seg("media", MEDIA.slice(1), media)}</div>
  <div class="dh dh-logo">${LN(52)}<div><h3>Log It</h3><p>Adds to ${esc(S.me)}'s library</p></div><button class="x" value="cancel" aria-label="Close">×</button></div>
  <div class="db">
   <div class="lpick">
    <div class="prev" id="prev">${prevHTML(null, prefill && prefill.title || "")}</div>
    <div class="pickr">
     <div class="combo">
      <label class="f">Title<input id="a-title" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search" role="combobox" aria-autocomplete="list" aria-controls="sugg" aria-expanded="false" value="${esc(prefill && prefill.title || "")}" placeholder="Start typing a title"></label>
      <div class="sugg" id="suggBox" hidden><div id="sugg" role="listbox" aria-label="Matching titles"></div><p id="suggNote" role="status"></p></div>
     </div>
     <div id="found"></div>
    </div>
   </div>
   <div><p class="lab">Status</p><div id="stWrap">${statusSeg(media, "Planned")}</div></div>
   <div class="lc-note">${lineField("a-line", "Margin note", "It’s kept with the date and where you are.")}</div>
   <div id="placeWrap"></div>
   <div id="doneExtra" hidden>
    <p class="empty-note" style="margin:0 0 8px">Already done? Add what you remember. Every field here is optional.</p>
    <div id="finWrap">${whenField("af", "", finishedWhen)}</div>
    <div style="margin-top:12px">${scoreField("")}</div>
    <div style="margin-top:12px"><p class="lab">Do you recommend it?</p>${seg("arec", [["Recommended","Recommended"],["Not Recommended","Not recommended"]], "")}</div>
    <div style="margin-top:12px">${reviewField("a-review", null, `placeholder=" "`)}</div>
   </div>
   ${more("Format, store and tags", `<div id="own">${ownershipFields({}, media, "Planned")}</div>
   ${tagsField([], media)}`, true)}
   <details id="titleMore"><summary>Title details (filled in when you pick a match)</summary><div class="row2" style="margin-top:10px">
    <label class="f">Creator<input id="a-creator"></label><label class="f">Year<input id="a-year" inputmode="numeric"></label>
    <label class="f">Release date<input id="a-release" placeholder="YYYY-MM-DD or TBA"></label><label class="f">Genres<input id="a-genres" placeholder="RPG, Adventure"></label>
    <label class="f">Series<input id="a-series"></label><label class="f">Series order<input id="a-order" inputmode="decimal"></label>
    <label class="f">Part type<select id="a-part">${opt(S.set.partTypes, "")}</select></label><label class="f">Total (chapters, episodes or minutes)<input id="a-total" inputmode="numeric"></label>
    <label class="f">Source<select id="a-source">${opt(["IGDB","Steam","TMDB","AniList","Open Library"], "")}</select></label><label class="f">Source ID<input id="a-sid"></label>
    <label class="f">Picture link (optional)<input id="a-img" type="url" placeholder="https://…jpg"></label>
   </div></details>
  </div>
  <div class="df"><button class="btn ghost" value="cancel">Cancel</button><button type="button" class="btn" id="saveAdd">Log It</button></div></form>`);
  const inp = dlg.querySelector("#a-title");
  inp.addEventListener("input", () => {
    clearPick(); sugg.byHand = false;
    dlg.querySelector("#prev").innerHTML = prevHTML(null, inp.value.trim());
    showSugg();
  });
  const reopen = () => { if (!sugg.open && !found && !picked && !sugg.byHand) showSugg(); };
  inp.addEventListener("click", reopen);
  inp.addEventListener("keydown", ev => {
    if (ev.isComposing) return;   // the keyboard is still building a word, such as a Japanese one, and Enter only accepts it
    const n = (sugg.rows || []).length;
    if (ev.key === "Enter") {
      ev.preventDefault();
      if (!sugg.open) return reopen();
      pickSugg(sugg.at >= 0 ? sugg.at : sugg.rows.findIndex(r => !r.byHand));
    } else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      if (!sugg.open) return reopen();
      if (n) markSugg(ev.key === "ArrowDown" ? (sugg.at + 1) % n : (sugg.at <= 0 ? n : sugg.at) - 1);
    } else if (ev.key === "Escape" && sugg.open) { ev.preventDefault(); ev.stopPropagation(); hideSugg(); }
    else if (ev.key === "Tab" && sugg.open) hideSugg();
  });
  const box = dlg.querySelector("#suggBox");
  box.addEventListener("mousedown", ev => ev.preventDefault());   // typing can go on after scrolling the list with a mouse
  dlg.querySelector("form").addEventListener("pointerdown", ev => { if (sugg.open && !ev.target.closest(".combo")) hideSugg(); });
  if (pick) { pickTitle(pick["Title ID"]); return dlg.querySelector('[data-seg="status"] [aria-pressed=true]').focus(); }
  inp.focus();
  if (prefill && prefill.title) showSugg();
}
/* ----- saving: the cover is taped onto a notebook page, then the entry types itself in -----
   A tap, Enter, Space or Esc ends it early. o.saving: the save, if it's still going on. The finished note then stays until that's done, but never longer than the animation would. */
async function postAnimation(o){
  const post = $("post"), pg = $("notePg"), cv = $("noteCv"), tape = $("noteTape"), A = $("noteA"), B = $("noteB"), C = $("noteC"), car = $("noteCar"), done = $("noteDone"), row = done.parentNode, pic = $("notePic");
  const media = o.media || "Video Game", t = o.t || {"Title ID": "", "Title": o.title, "Media Type": media};
  const d = new Date().toLocaleDateString(undefined, {month:"short", day:"numeric"});
  const a = `${d}, ${o.kind}`, b = o.title;
  const GOOD = ["var(--good)", "var(--gtint)"], VIOLET = ["var(--accent)", "var(--atint)"];
  const stamps = [];   // finishing and rating at once lands both on the same note
  if (o.kind === "finished") stamps.push(["Finished", ...GOOD]);
  if (o.score != null) stamps.push([`${o.score}/10`, ...VIOLET]);
  else if (o.kind === "reviewed") stamps.push([o.rec || "Reviewed", ...GOOD]);
  const cTxt = stamps.length ? "" : label(o.status || "Planned", media);
  $("noteImg").innerHTML = `<span class="pp">${o.t ? `<span class="pic">${picHTML(t)}</span>` : `<span class="ph">${esc(b)}</span>`}</span>`;
  tape.style.background = TAPE[media] || "rgba(207,213,222,.9)";
  done.textContent = o.kind === "reviewed" ? "Review saved." : o.waited ? lastWords() : o.kind === "finished" ? (o.score != null || o.rated ? "Stamped and scored." : "Marked finished.") : "Added to your log, in ink.";
  const stampEl = ([txt, ink, tint]) => `<span class="note-st" style="color:${ink};border-color:${ink};background:${tint}">${esc(txt)}</span>`;
  const els = [post, pg, cv, tape, C, row, car]; let wants = false; pic.hidden = o.score == null;
  els.forEach(n => n.getAnimations().forEach(x => x.cancel()));
  post.hidden = false;
  /* Everything on the note at once, for someone who prefers less motion and for an early end. */
  const whole = () => { A.textContent = a; B.textContent = b; C.innerHTML = stamps.length ? stamps.map(stampEl).join("") : `<span class="typed">${esc(cTxt)}</span>`; car.style.visibility = "hidden"; row.style.visibility = ""; };
  const since = Date.now(), ears = new AbortController(); let over = false;
  const ended = new Promise(end => {
    const stop = () => { if (Date.now() - since > 300) { over = true; end(); } };   // the second tap of a double tap on the button isn't meant for the note
    pic.addEventListener("click", () => { wants = over = true; end(); }, {signal: ears.signal});
    post.addEventListener("click", stop, {signal: ears.signal});
    ["keydown", "keyup"].forEach(k => addEventListener(k, ev => {
      if (!["Enter", " ", "Escape"].includes(ev.key) || ev.target === pic && ev.key !== "Escape") return;   // the button is pressed like any other
      ev.preventDefault(); ev.stopPropagation(); if (k === "keydown" && !ev.repeat) stop();
    }, {capture: true, signal: ears.signal}));
  });
  const pause = ms => new Promise(go => setTimeout(() => { if (!over) go(); }, ms));   // after an early end, the rest never plays
  async function play(){
    A.textContent = ""; B.textContent = ""; C.innerHTML = ""; car.style.visibility = "hidden"; row.style.visibility = "hidden";
    const ease = "cubic-bezier(.2,.8,.3,1)";
    post.animate([{opacity:0}, {opacity:1}], {duration:200, easing:"ease-out"});
    pg.animate([{opacity:0, transform:"translateY(14px)"}, {opacity:1, transform:"none"}], {duration:220, easing:"ease-out"});
    cv.animate([{opacity:0, transform:"translate(-10px,-70px) rotate(-14deg)"}, {opacity:1, transform:"translate(0,4px) rotate(-2deg)", offset:.7}, {opacity:1, transform:"rotate(-3deg)"}], {duration:420, delay:150, easing:ease, fill:"backwards"});
    tape.animate([{opacity:0, transform:"translateY(-18px) rotate(-14deg) scale(1.18)"}, {opacity:1, transform:"translateY(2px) rotate(-7deg) scale(.98)", offset:.6}, {opacity:1, transform:"rotate(-7deg)"}], {duration:240, delay:520, easing:ease, fill:"backwards"});
    await pause(780);
    const type = async (el, txt, per) => { for (let k = 1; k <= txt.length; k++) { el.textContent = txt.slice(0, k); await pause(per); } };
    await type(A, a, 28);
    await pause(80); car.style.visibility = "visible";
    await type(B, b, Math.max(18, Math.min(42, 1100 / Math.max(1, b.length))));
    car.animate([{opacity:1}, {opacity:0}], {duration:500, iterations:4, easing:"steps(1)"});
    await pause(140);
    for (const st of stamps) { C.insertAdjacentHTML("beforeend", stampEl(st)); C.lastChild.animate([{opacity:0, transform:"scale(1.7) rotate(-10deg)"}, {opacity:1, transform:"scale(.94) rotate(-3deg)", offset:.7}, {opacity:1, transform:"rotate(-3deg)"}], {duration:280, easing:ease}); await pause(300); }
    if (cTxt) { C.innerHTML = `<span class="typed"></span>`; await type(C.firstChild, cTxt, 26); }
    await pause(320);
    row.style.visibility = ""; row.animate([{opacity:0, transform:"translateY(6px)"}, {opacity:1, transform:"none"}], {duration:260, easing:"ease-out"});
    await pause(pic.hidden ? 900 : 2600);   // long enough to reach the button. A tap anywhere else ends it
  }
  if (reduce) whole();
  await Promise.race([reduce ? wait(pic.hidden ? 1400 : 4000) : play(), ended]);
  if (over) {
    whole(); els.forEach(n => n.getAnimations().forEach(x => x.finish()));
    if (o.saving) await Promise.race([o.saving.catch(() => {}), wait((reduce ? 1400 : 3500) - (Date.now() - since))]);
  }
  if (!reduce) await post.animate([{opacity:1}, {opacity:0}], {duration: over ? 140 : 240, easing:"ease-in", fill:"forwards"}).finished;
  post.hidden = true; car.style.visibility = "hidden"; ears.abort();
  els.forEach(n => n.getAnimations().forEach(x => x.cancel()));
  return wants;   // whoever asked for the note opens the picture window, once everything is saved
}
/* What someone typed as a release date. The database takes a whole date or TBA, so "2019" or "2019-05" only gives the year. Nothing back for anything else. */
function releaseOf(text, year){
  const s = text.trim(), y = (s.match(/^(\d{4})(-\d\d?)?$/) || [])[1];
  if (!s || /^\d{4}-\d\d-\d\d$/.test(s)) return {release: s, year};
  if (/^tba$/i.test(s)) return {release: "TBA", year};
  return y ? {release: y > thisYear() ? "TBA" : "", year: year || y} : null;
}
async function saveAdd(){
  if (picked && picked.more) {   // the director or the length is still on its way
    const b = dlg.querySelector("#saveAdd"), form = b.closest("form"), was = b.textContent;
    b.disabled = true; b.textContent = "Getting the details…"; await picked.more; b.disabled = false; b.textContent = was;
    if (!form.isConnected || !dlg.open) return;
  }
  const title = v("a-title"); if (!title) return toast("An entry needs a title.");
  const media = segVal("media") || "Video Game"; let status = segVal("status") || "Planned";
  const out = releaseOf(v("a-release"), v("a-year")); if (!out) return toast("Type the release date like 2027-03-15, or TBA if it isn’t known yet.");
  const {release, year} = out, days = daysUntil(release);
  if ((release === "TBA" || (days != null && days > 0)) && (status === "Wishlist" || status === "Planned")) status = "Coming Soon";
  const wrong = progWrong() || (status === "Finished" ? whenWrong("af") : ""); if (wrong) return toast(wrong);
  const ex = found || inCatalog(picked || {title, year}, media);
  if (ex && S.entries.some(e => e["Member"] === S.me && e["Title ID"] === ex["Title ID"])) return toast(`“${ex["Title"]}” is already in your library.`);
  const titleId = ex ? ex["Title ID"] : rid("", 16);
  const entry = {"Entry ID": rid("e-", 6), "Member": S.me, "Title ID": titleId, "Format": v("f-format"), "Access": v("f-access"), "Copy": v("f-copy"),
    "Store": v("f-store"), "Target Price": num(v("f-target")), "Status": status, "Tags": tagsVal(),
    "Added": new Date().toISOString(), "Started": status === "In Progress" ? today() : ""};
  const show = {"Media Type": media, ...(ex || S.lk)};
  if (status === "Caught Up" && outNow(show)) entry["Progress"] = outNow(show);
  if (PLACED.includes(status) && dlg.querySelector("#place") && place.p) entry["Progress"] = place.p;
  if (num(v("d-prog")) != null) Object.assign(entry, {"Progress": num(v("d-prog")), ...(segVal("punit") === "hours" ? {"Progress Unit": "hours"} : {})});
  if (status === "Finished" || status === "Dropped") {
    const rating = scoreVal();
    if (status === "Finished") finishedWhen = ["unknown", "year"].includes(segVal("afwhen")) ? segVal("afwhen") : "today";
    const fin = status === "Finished" ? whenVal("af") : "", rec = segVal("arec"), review = v("a-review");
    const total = media === "Video Game" ? 100 : outNow(show) || (ex ? ex["Total"] : num(v("a-total")));
    Object.assign(entry, {"Finished": fin, "Rating": rating, "Recommended": rec, "Review": review, ...spoilVal("Review Spoilers", "a-review"),
      "Review Date": rating != null || rec || review ? (fin || today()) : "", ...(status === "Finished" && total ? {"Progress": total} : {})});
  }
  if (!ex && S.guest) return toast("Guests can log titles already in the catalog. Pick one from the list, or sign up to add new titles.");
  let cover = v("a-img");   // from the match, or a link they typed, which has to open a picture
  if (!ex && cover && cover !== (picked && picked.coverUrl)) {
    const b = dlg.querySelector("#saveAdd"), form = b.closest("form"), was = b.textContent, link = pictureLink(cover);
    b.disabled = true; b.textContent = "Checking the picture…"; const ok = !!link && await opensPicture(link); b.disabled = false; b.textContent = was;
    if (!form.isConnected || !dlg.open) return;
    if (!ok) { dlg.querySelector("#titleMore").open = true; dlg.querySelector("#a-img").focus(); return toast(NO_PICTURE, null, 12000); }
    cover = link;
  }
  const line = lineRow(entry, dlg.querySelector("#a-line"), show), kept = LNDraft.hold(); closeDlg();
  const save = (async () => {
    if (!ex) {
      const unit = S.set.units[media] || "", src = v("a-source"), sid = v("a-sid");
      await appendRow("Titles", {"Title ID": titleId, "Title": title, "Media Type": media, "Creator": v("a-creator"), "Year": year,
        "Release Date": release, "Genres": v("a-genres"), "Series": v("a-series"), "Series Order": num(v("a-order")), "Part Type": v("a-part"),
        "Total": media === "Video Game" ? (S.set.defTotal[media] || 100) : num(v("a-total")), "Unit": unit, "Source": sid ? src : "", "Source ID": sid,
        "Cover URL": /^https:\/\//.test(cover) ? cover : "", "Added": new Date().toISOString(), ...(S.lk || {})});
    }
    await appendRow("Library", entry, line);
  })();
  const kind = status === "Finished" ? "finished" : "logged";
  const [res, note] = await Promise.allSettled([save, postAnimation({t: ex, title, media, kind, status, score: entry["Rating"] ?? null, saving: save})]);
  if (res.status === "rejected") return toast(`“${title}” wasn’t saved. We kept what you entered, so open Log It to try again. ${errText(res.reason)}`);
  LNDraft.forget(kept);
  toast(`“${title}” is in your library.${line && typed.has(line.entry_id) ? " Your line didn’t save, so it’s waiting on the title’s page." : ""}`);
  const picture = () => { if (note.value) ratedDialog(byId(entry["Entry ID"])); };
  if (S.cur && pageOf(S.cur)["Title ID"] === titleId) { await load(); return picture(); }   // it was logged from its own page, which stays open
  S.filter = (GROUPS.find(g => g[1].includes(status)) || GROUPS[0])[0]; S.narrow = {}; S.q = ""; S.view = "library"; S.userFilter = true;
  if (S.media !== "All" && S.media !== media) { S.media = "All"; try { localStorage.setItem("ln-media", "All"); } catch {} }   // or the new title wouldn't show
  route();
  await load(); picture();
}

/* ----- a score from 1 to 10, with an optional half point; pressing the picked number again clears it ----- */
function scoreField(val, label = "Score out of 10"){
  const n = num(val);
  return `<div id="scoreBox" data-value="${esc(val ?? "")}"><p class="lab" id="scoreLab">${label}</p>
   <div class="score10" role="group" aria-labelledby="scoreLab">${Array.from({length: 10}, (_, i) => `<button type="button" data-score="${i + 1}" aria-pressed="${n != null && Math.floor(n) === i + 1}">${i + 1}</button>`).join("")}</div>
   <div class="halfrow seg"><button type="button" id="halfPt" aria-pressed="${n != null && n % 1 !== 0}"${n == null || n >= 10 ? " disabled" : ""}>Add a half point</button><output id="scoreOut">${n == null ? "" : esc(n) + "/10"}</output></div></div>`;
}
const scoreVal = () => { const b = dlg.querySelector("#scoreBox"); return b ? num(b.dataset.value) : null; };
function paintScore(){
  const n = scoreVal(), half = dlg.querySelector("#halfPt");
  dlg.querySelectorAll("[data-score]").forEach(b => b.setAttribute("aria-pressed", n != null && Number(b.dataset.score) === Math.floor(n)));
  half.disabled = n == null || n >= 10; half.setAttribute("aria-pressed", n != null && n % 1 !== 0);
  dlg.querySelector("#scoreOut").textContent = n == null ? "" : n + "/10";
}
function pickScore(btn){
  const n = scoreVal(), whole = n == null ? null : Math.floor(n), box = dlg.querySelector("#scoreBox");
  if (btn.id === "halfPt") box.dataset.value = n % 1 ? whole : whole + 0.5;
  else { const k = Number(btn.dataset.score); box.dataset.value = k === whole ? "" : k; }
  paintScore(); paintFinish();
}

/* ----- amend, with the automatic status rules ----- */
let autoFrom = "";   // the status to go back to if the progress that finished the title is lowered again
/* Reaching the end finishes the title when it's saved, so show the finish and rating fields as soon as it's typed. */
function autoFinish(){
  const f = dlg.querySelector("#d-prog"), p = num(f.value), end = num(f.dataset.end), st = segVal("status");
  const set = s => { dlg.querySelectorAll('[data-seg="status"] button').forEach(b => b.setAttribute("aria-pressed", b.dataset.v === s)); doneFields(s); };
  const out = num(f.dataset.out), to = p == null ? "" : end && p >= end ? "Finished" : out && p >= out && st !== "Finished" ? "Caught Up" : "";
  if (to) { if (st !== to && !(st === "Dropped" && dlg.querySelector("#placeWrap"))) { autoFrom = st; set(to); } }   // in Log It, Dropped was only just picked
  else if (autoFrom) { set(autoFrom); autoFrom = ""; }
  else if (dlg.querySelector("#place") && ["Caught Up", "Finished"].includes(st)) set("In Progress");   // back to a show that has more to watch
}
/* The slider on a phone and the progress box are the same number. --at is how far along it is, for the colored part of the line. */
const paintSlide = sl => sl.style.setProperty("--at", Math.round(sl.value / sl.max * 1000) / 10 + "%");
function slideProgress(el){
  const box = dlg.querySelector("#d-prog"), sl = dlg.querySelector("#d-slide"); if (!box || !sl) return;
  if (el === box) sl.value = num(box.value) ?? 0;
  if (el === sl) { box.value = sl.value; autoFinish(); paintFinish(); }
  paintSlide(sl);
}
function paintFinish(){
  const b = dlg.querySelector("#saveEdit"); if (!b) return;
  const fin = segVal("status") === "Finished", rate = dlg.querySelector("#scoreBox");
  dlg.querySelector("#dfWrap").hidden = !fin; paintSeen();
  b.textContent = !fin || !rate ? "Save" : scoreVal() != null || segVal("frec") || v("d-review") ? "Finish and rate" : "Finish";
}
/* ----- where someone is in a show: the season, and the last episode they watched -----
   The same field is in its own window (whereDialog), in Update and in Log It. p counts every episode watched, as in "TV shows" above.
   Many seasons get a drop-down, and a very long season a box to type in, because a button for each would fill the window. */
const SEASON_BUTTONS = 12, EPISODE_BUTTONS = 30;
let place = null;   // {t, p, season, was, picked}. picked: what to do with the new number
const placeField = (t, p, picked) => { place = {t, p: p || 0, was: p || 0, season: showAt(t, p).season, picked}; return `<div class="place" id="place">${placeHTML()}</div>`; };
function placeHTML(){
  const {t, p, season} = place, c = seasonsOf(t), of = c[season - 1], before = episodesTo(t, season, 0), here = Math.max(0, p - before), now = String(season), names = c.map((_, i) => String(i + 1));
  const out = outNow(t) ? outNow(t) - before : of, soon = Math.max(0, out) + 1;
  return `${c.length < 2 ? "" : c.length <= SEASON_BUTTONS ? `<div role="group" aria-labelledby="d-slab"><p class="lab" id="d-slab">Season</p>${seg("season", names, now)}</div>`
    : `<label class="f">Season<select id="d-season">${names.map(n => `<option${n === now ? " selected" : ""}>${n}</option>`).join("")}</select></label>`}
   ${of > EPISODE_BUTTONS ? `<label class="f">Last episode you watched (of ${of})<input id="d-ep" inputmode="numeric" value="${here && here <= of ? here : ""}"></label>`
    : `<div role="group" aria-labelledby="d-elab"><p class="lab" id="d-elab">Last episode you watched</p>
    <div class="eps">${Array.from({length: of}, (_, i) => i + 1).map(n => `<button type="button" data-ep="${n}" class="${n <= here ? "seen" : ""}${n >= soon ? " soon" : ""}" aria-pressed="${n === here}" aria-label="Episode ${n}${n >= soon ? ", not out yet" : ""}">${n}</button>`).join("")}</div></div>`}
   ${soon > of ? "" : `<p class="empty-note">${soon === 1 ? "This season isn’t out yet." : soon === of ? `Episode ${of} isn’t out yet.` : `Episodes ${soon} to ${of} aren’t out yet.`}</p>`}`;
}
function drawPlace(focus){
  dlg.querySelector("#place").innerHTML = placeHTML();
  const to = dlg.querySelector(`#place ${focus}`); if (to) to.focus({preventScroll: true});
}
/* Another season on its own counts the seasons before it. Going back to the first one brings its episode back. */
function pickSeason(n){
  const back = n === showAt(place.t, place.was).season;
  place.season = n;
  if (!dlg.querySelector(".wherewin")) place.p = back ? place.was : episodesTo(place.t, n, 0);
  drawPlace(dlg.querySelector("#d-season") ? "#d-season" : `[data-seg=season] [data-v="${n}"]`); place.picked(place.p, true);
}
/* Pressing the picked episode again unpicks it. */
function pickEpisode(n){
  const {t, season, p} = place, to = episodesTo(t, season, n), off = to === p && !dlg.querySelector(".wherewin");
  place.p = off ? episodesTo(t, season, 0) : to;
  drawPlace(`[data-ep="${n}"]`); place.picked(place.p);
}
function typeEpisode(box){
  const of = seasonsOf(place.t)[place.season - 1], n = Math.min(of, Math.max(0, Math.floor(num(box.value) || 0)));
  if (n === of) box.value = of;
  place.p = episodesTo(place.t, place.season, n); place.picked(place.p, true);
}
/* The window behind "Set episode". Picking an episode saves it, so there's no Save button, except where the number is typed. */
function whereDialog(e){
  const t = titleOf(e), id = e["Entry ID"], box = () => dlg.querySelector("#w-line"), long = () => dlg.querySelector("#d-ep") || v("w-line"), now = () => ({...e, "Progress": place.p, "Status": "In Progress"});
  const paint = () => { dlg.querySelector("#saveWhere").hidden = !long(); dlg.querySelector("#w-line-at").textContent = v("w-line") ? savedAt(now()) : ""; };
  const save = () => setEpisode(e, place.p, lineRow(now(), box()));
  openDlg(`<form method="dialog" class="lcard ucard wherewin" style="${cardInk(t)}" data-keep="where:${esc(id)}">${cardTop(t, "Where are you? Your pick saves right away, unless you write a line.")}
  <div class="db"><div class="uprog"><p class="lab">Progress</p><div>${placeField(t, e["Progress"], (p, wait) => { if (wait || v("w-line")) paint(); else setEpisode(e, p); })}</div></div>
   <div class="lc-note">${lineField("w-line", "How’s it going?", "", typed.get(id))}</div></div>
  <div class="df"><button type="button" class="lnk first" data-edit="${esc(id)}">Change the status or details</button><button type="button" class="btn" id="saveWhere" hidden>Save</button></div></form>`);
  box().addEventListener("input", paint);
  dlg.querySelector("#saveWhere").onclick = save;
  dlg.querySelector(".first").addEventListener("click", () => { typed.set(id, v("w-line")); LNDraft.forget("where:" + id); });
  paint();
}
/* How far along someone is, as a number: in Update, and in Log It. A game can count hours instead (hrs). */
const PERCENT = "percent complete";
const progUnit = t => t["Unit"] || S.set.units[t["Media Type"]] || "";
function progField(t, p, hrs){
  const unit = progUnit(t), end = unit === "%" ? 100 : stillOn(t) ? null : num(t["Total"]);
  return `<label class="f unum"><span class="sr">Progress, </span><input id="d-prog" inputmode="decimal" data-unit="${hrs ? "" : "%"}" data-end="${esc(end ?? "")}" data-out="${esc(outNow(t) ?? "")}" value="${esc(p ?? "")}"><span id="d-plab">${esc(unit === "%" ? PERCENT : (t["Total"] ? `of ${t["Total"]} ` : "") + unit)}</span></label>
     ${end ? `<input class="ph-only" id="d-slide" type="range" min="0" max="${esc(end)}" step="${end % 1 ? 0.1 : 1}" value="${esc(hrs ? 0 : num(p) ?? 0)}" aria-label="Progress">` : ""}
     ${t["Media Type"] === "Video Game" ? `<div><p class="lab">Track progress by</p>${seg("punit", [["%","Percentage"],["hours","Hours played"]], hrs ? "hours" : "%")}</div>
     <p class="empty-note" id="d-hours" hidden>${t["Hours (Main)"] ? `The main story takes about ${esc(t["Hours (Main)"])} hours. ` : ""}Set the status to Finished when you’re done.</p>` : ""}`;
}
/* The same fields while a title is being logged, once it has been started: the episode for a show, a number for everything else. */
const PLACED = ["In Progress", "On Hold", "Dropped"];
let numberAt = null;   // the number typed in Log It, kept while its field is away: {media, title, p, hrs}
function addPlace(){
  const box = dlg.querySelector("#placeWrap"); if (!box) return;
  const t = {"Media Type": segVal("media"), "Title": v("a-title"), ...(found || {...S.lk, "Total": num(v("a-total"))})}, st = segVal("status");
  if (!isTV(t)) return addNumber(box, t);
  numberAt = null;
  const same = place && dlg.querySelector("#place") && place.t["Title"] === t["Title"] && String(place.t["Seasons"]) === String(t["Seasons"]);
  if (same && (PLACED.includes(st) || atEnd(place) === st)) return;
  place = null; box.innerHTML = seasonsOf(t).length && PLACED.includes(st) ? placeField(t, 0, addPicked) : "";
}
function addNumber(box, t){
  const media = t["Media Type"], title = found ? found["Title ID"] : picked ? "new:" + picked.title : "", field = dlg.querySelector("#d-prog");
  place = null;
  if (field) numberAt = {...numberAt, p: field.value, hrs: segVal("punit") === "hours"};
  if (numberAt && (numberAt.media !== media || numberAt.title && numberAt.title !== title)) {   // another title starts over
    numberAt = null; if (autoFrom) { dlg.querySelectorAll('[data-seg="status"] button').forEach(b => b.setAttribute("aria-pressed", b.dataset.v === autoFrom)); doneFields(autoFrom); autoFrom = ""; }
  }
  numberAt = {p: "", hrs: false, ...numberAt, media, title};
  const st = segVal("status"), about = [title, media, t["Total"], t["Unit"]].join("|");
  if (!PLACED.includes(st) && st !== "Caught Up" && !autoFrom) { box.innerHTML = ""; return; }
  if (field && field.dataset.about === about) return;
  const {p, hrs} = numberAt, typing = !!field && field === document.activeElement;   // details can come in while someone is typing
  box.innerHTML = `<div class="uprog"><p class="lab">Progress</p><div>${progField(t, p, hrs)}</div></div>`;
  dlg.querySelector("#d-prog").dataset.about = about;
  if (hrs) paintUnit("hours"); else autoFinish();
  if (dlg.querySelector("#d-slide")) paintSlide(dlg.querySelector("#d-slide"));
  if (typing) dlg.querySelector("#d-prog").focus({preventScroll: true});
}
/* The question sits below the margin note, so on a small screen it scrolls into view when the status brings it up. */
function showPlace(){ const box = dlg.querySelector("#placeWrap"); if (box && box.firstChild) box.scrollIntoView({block: "nearest", behavior: reduce ? "auto" : "smooth"}); }
const atEnd = ({t, p}) => p && p >= (outNow(t) || t["Total"]) ? stillOn(t) ? "Caught Up" : "Finished" : "";
/* The last episode finishes the show, as it does in Update. An earlier one takes that back. */
function addPicked(){
  const st = segVal("status"), to = atEnd(place) || (["Caught Up", "Finished"].includes(st) ? "In Progress" : st);
  if (to === st || st === "Dropped") return;
  dlg.querySelectorAll('[data-seg="status"] button').forEach(b => b.setAttribute("aria-pressed", b.dataset.v === to)); doneFields(to);
}
function doneFields(status){
  const x = dlg.querySelector("#doneExtra"); if (!x) return;
  x.hidden = !["Finished", "Dropped"].includes(status); dlg.querySelector("#finWrap").hidden = status !== "Finished";
}
function paintSeen(){
  const line = dlg.querySelector("#d-seen"); if (!line) return;
  const e = byId(dlg.querySelector("#saveEdit").dataset.id), t = titleOf(e), st = segVal("status"), p = num(v("d-prog")) || 0, out = outNow(t);
  line.textContent = ["Caught Up", "Finished"].includes(st) && st !== e["Status"] && p < (out || t["Total"]) ? `Saving marks all ${out || t["Total"]} episodes${out && out < t["Total"] ? " that are out" : ""} as watched.`
    : `${p} of ${plural(t["Total"], "episode")} watched.`;
}
/* finishing: opened by a Finish button, so it only asks how it was. The other fields are there but out of sight, and keep their values. */
function editDialog(e, finishing){
  const t = titleOf(e), media = t["Media Type"], was = e["Status"] === "Finished", show = seasonsOf(t).length > 0, hrs = inHours(e, t);
  const when = whenField("df", e["Status"] === "In Progress" ? "" : e["Finished"], was ? "unknown" : "today", {"Movie":"When did you watch it?","TV Series":"When did you finish watching?","Anime":"When did you finish watching?","Book":"When did you finish reading?","Manga":"When did you finish reading?"}[media]);
  autoFrom = "";
  const place = show ? `${placeField(t, e["Progress"], p => { dlg.querySelector("#d-prog").value = p; autoFinish(); paintFinish(); })}<input type="hidden" id="d-prog" data-end="${esc(stillOn(t) ? "" : num(t["Total"]) ?? "")}" data-out="${esc(outNow(t) ?? "")}" value="${esc(e["Progress"] ?? "")}">
     <p class="empty-note" id="d-seen" role="status"></p>` : progField(t, e["Progress"], hrs);
  openDlg(`<form method="dialog" class="lcard ucard${finishing ? " justfin" : ""}" style="${cardInk(t)}" data-keep="edit:${esc(e["Entry ID"])}">${cardTop(t, finishing ? "" : was ? "Edit details" : "Update progress")}
  <div class="db">
   <div class="uprog"><p class="lab">Progress</p><div>${place}</div></div>
   <div class="ustat"><p class="lab">Status</p>${statusSeg(media, finishing ? "Finished" : e["Status"], t["Ended"])}</div>
   ${was ? "" : `<section class="fin" id="dfWrap" aria-labelledby="finHead" hidden>
    <div><h4 id="finHead">Finished! How was it?</h4><p class="empty-note" style="margin:4px 0 0">All optional. Leave it blank to rate it later.</p></div>
    ${scoreField(e["Rating"])}
    <div><p class="lab">Do you recommend it?</p>${seg("frec", [["Recommended","Recommended"],["Not Recommended","Not recommended"]], e["Recommended"], false, true)}</div>
    ${reviewField("d-review", e, `placeholder="A few words, if you like"`)}
    ${when}</section>`}
   ${was ? `<div id="dfWrap">${when}</div>` : ""}
   <div class="lc-note">${lineField("d-line", was ? "Margin note" : "How’s it going?", "", finishing ? "" : typed.get(e["Entry ID"]))}</div>
   ${more("Start date, format, store and tags", `<label class="f">Started<input id="d-start" type="date" value="${esc(String(e["Started"]).slice(0,10))}"></label>
   ${ownershipFields(e, media, e["Status"])}
   ${tagsField(list(e["Tags"]), media)}
   ${media === "Video Game" ? `<label class="f">DLC &amp; expansions<input id="d-dlc" value="${esc(e["DLC & Expansions"])}" placeholder="e.g. Shadow of the Erdtree: finished"></label>` : ""}`, !was)}
  </div>
  <div class="df"><button class="btn ghost" value="cancel">Cancel</button><button type="button" class="btn" id="saveEdit" data-id="${esc(e["Entry ID"])}">Save</button></div></form>`);
  if (hrs) paintUnit("hours");
  if (dlg.querySelector("#d-slide")) paintSlide(dlg.querySelector("#d-slide"));
  paintSeen(); paintLineAt(e);
  ["input", "click"].forEach(k => dlg.querySelector("form").addEventListener(k, () => setTimeout(paintLineAt, 0, e)));
  if (finishing) paintFinish();
}
/* What the window says right now about where someone is, as it would be saved. */
const editNow = (e, t = titleOf(e)) => applyRules(e, {"Progress": num(v("d-prog")), "Status": segVal("status"), "Started": v("d-start"), ...(t["Media Type"] === "Video Game" ? {"Progress Unit": segVal("punit") === "hours" ? "hours" : ""} : {})}, t);
function paintLineAt(e){ const p = dlg.querySelector("#d-line-at"); if (p) p.textContent = savedAt({...e, ...editNow(e)}); }
/* Percentage or hours. A percentage can't be turned into hours, so each keeps its own number until the window closes. */
function paintUnit(unit){
  const box = dlg.querySelector("#d-prog"), sl = dlg.querySelector("#d-slide"), hrs = unit === "hours";
  if (box.dataset.unit === unit) return;
  if (box.dataset.unit) [box.value, box.dataset.other] = [box.dataset.other || "", box.value];
  box.dataset.unit = unit;
  dlg.querySelector("#d-plab").textContent = hrs ? "hours played" : PERCENT;
  dlg.querySelector("#d-hours").hidden = !hrs;
  box.dataset.end = hrs ? "" : 100;
  if (sl) { sl.classList.toggle("ph-only", !hrs); sl.style.display = hrs ? "none" : ""; if (!hrs) { sl.value = num(box.value) ?? 0; paintSlide(sl); } }
  autoFinish(); paintFinish();
}
function applyRules(before, after, t){
  const p = after["Progress"], total = endOf(after, t), out = outNow(t), now = s => after["Status"] === s && before["Status"] !== s;
  if (p != null && p !== before["Progress"]) {
    if (p > 0 && ["", "Planned", "Wishlist", "On Hold"].includes(after["Status"]) && after["Status"] === before["Status"]) after["Status"] = "In Progress";
    if (total && p >= total) after["Status"] = "Finished";
    if (out && p >= out && after["Status"] !== "Finished") after["Status"] = "Caught Up";
  }
  if (after["Status"] === "In Progress" && !after["Started"]) after["Started"] = today();
  /* A show that was already finished may have new episodes, and those haven't been watched. */
  if (after["Status"] === "Finished" && total && (!isTV(t) || now("Finished"))) after["Progress"] = total;   // the finish date is whatever the person chose, even none
  if (out && (now("Caught Up") || now("Finished"))) after["Progress"] = Math.max(out, p || 0);
  return after;
}
/* Is this title one of the covers or rows on Home right now, with nothing on top of it? */
const onDesk = e => S.view === "home" && !S.cur && e["Status"] === "In Progress" && !!document.querySelector(`#v-home [data-finish="${CSS.escape(e["Entry ID"])}"],#v-home [data-catchup="${CSS.escape(e["Entry ID"])}"]`);
/* The note has been typed, so the title on the desk gets its stamp. If there's more of its series (parts, on its way since the save), a window about
   that comes next, but not before the stamp has been seen, and not when the person has gone somewhere else meanwhile. */
async function afterNote(t, parts){
  const mark = sendoff, since = Date.now(), here = S.view + S.cur;
  if (mark) { mark.landed = true; render(); }
  const more = await Promise.race([parts, wait(3000).then(() => [])]); if (!more.length) return;
  if (mark) await wait(1600 - (Date.now() - since));
  if (sendoff === mark && S.view + S.cur === here && !dlg.open) partsDialog(t, more);
}
const progWrong = () => v("d-prog") && !((num(v("d-prog")) ?? -1) >= 0) ? "Type your progress as a number, such as 12." : "";
async function saveEdit(e){
  const wrong = progWrong() || (segVal("status") === "Finished" ? whenWrong("df") : ""); if (wrong) return toast(wrong);
  const t = titleOf(e), pu = t["Media Type"] === "Video Game" ? {"Progress Unit": segVal("punit") === "hours" ? "hours" : ""} : {}, total = endOf(pu, t);
  const after = applyRules(e, {...pu, "Status": segVal("status"), "Progress": num(v("d-prog")), "Started": v("d-start"), "Finished": segVal("status") === "Finished" || (num(v("d-prog")) != null && num(v("d-prog")) >= (total || Infinity)) ? whenVal("df") : e["Finished"],
    "Format": v("f-format"), "Access": v("f-access"), "Copy": v("f-copy"), "Store": v("f-store"), "Target Price": num(v("f-target")),
    "Tags": tagsVal(), ...(dlg.querySelector("#d-dlc") ? {"DLC & Expansions": v("d-dlc")} : {})}, t);
  const done = after["Status"] === "Finished" && e["Status"] !== "Finished";
  if (done) {
    const rating = scoreVal(), rec = segVal("frec"), review = v("d-review");
    Object.assign(after, {"Rating": rating, "Recommended": rec, "Review": review, ...spoilVal("Review Spoilers", "d-review"), "Review Date": rating != null || rec || review ? (e["Review Date"] || (isMonth(after["Finished"]) ? "" : after["Finished"]) || today()) : ""});
  }
  const b = dlg.querySelector("#saveEdit"), waited = done && inBacklog(e), kept = LNDraft.key(); b.disabled = true; b.textContent = "Saving…";
  if (done && onDesk(e)) sendoff = {id: e["Entry ID"], before: backlogNow(mine()), landed: false, slam: true};
  try {
    await updateRow("Library", e["Entry ID"], after, lineRow({...e, ...after}, dlg.querySelector("#d-line")));
    Object.assign(e, after); LNDraft.forget(kept); typed.delete(e["Entry ID"]); render();
    if (done) { const parts = laterParts(t); closeDlg(); const pic = await postAnimation({t, title: t["Title"], media: t["Media Type"], kind: "finished", score: after["Rating"], rated: !!after["Review Date"], waited: waited && !sendoff}); await afterNote(t, pic ? [] : parts); if (pic) ratedDialog(byId(e["Entry ID"])); }
    else { toast("Saved."); closeDlg(); }
  } catch (err) { sendoff = null; toast(errText(err)); b.disabled = false; paintFinish(); }
}

/* ----- reviews ----- */
function reviewDialog(e){
  const pick = !e, opts = mine().slice().sort((a, b) => titleOf(a)["Title"].localeCompare(titleOf(b)["Title"]));
  if (pick && !opts.length) return toast("Add a title first, then try again.");
  e = e || opts[0];
  const written = !pick && (e["Review"] || e["Recommended"] || newestScore(e));
  openDlg(`<form method="dialog" data-keep="review:${esc(pick ? "any" : e["Entry ID"])}">${dlgHead(pick ? "Write a review" : "Review: " + esc(titleOf(e)["Title"]), "Score it, recommend it, say a few words")}
  <div class="db">
   ${pick ? `<label class="f">Title<select id="r-entry">${opts.map(o => `<option value="${esc(o["Entry ID"])}">${esc(titleOf(o)["Title"])}</option>`).join("")}</select></label>` : `<input type="hidden" id="r-entry" value="${esc(e["Entry ID"])}">`}
   ${scoreField(e["Rating"], runsOf(e).length ? "Score out of 10, the first time" : undefined)}
   <div><p class="lab">Do you recommend it?</p>${seg("rec", [["Recommended","Recommended"],["Not Recommended","Not recommended"]], e["Recommended"])}</div>
   <label class="f">Date filed<input id="r-date" type="date" max="${today()}" value="${esc(String(e["Review Date"] || today()).slice(0,10))}"></label>
   ${reviewField("r-text", e, `style="min-height:140px"`)}
   ${tagsField(list(e["Tags"]), titleOf(e)["Media Type"])}
   <label id="r-finl" style="display:flex;gap:10px;align-items:center;min-height:44px${e["Status"] === "Finished" ? ";display:none" : ""}"${e["Status"] === "Finished" ? " hidden" : ""}><input type="checkbox" id="r-fin" style="width:20px;height:20px"> Mark as finished</label>
  </div>
  <div class="df">${written ? `<button type="button" class="lnk del first" data-delreview="${esc(e["Entry ID"])}">${TRASH}Remove review</button>` : ""}<button class="btn ghost" value="cancel">Cancel</button><button type="button" class="btn" id="saveRev">Save review</button></div></form>`);
  if (pick) { const sel = dlg.querySelector("#r-entry"); sel.onchange = () => { const o = S.entries.find(i => i["Entry ID"] === sel.value); dlg.querySelector("#scoreBox").dataset.value = o["Rating"] ?? ""; paintScore(); dlg.querySelector("#r-text").value = o["Review"]; dlg.querySelector("#r-text-sp").checked = !!o["Review Spoilers"]; refreshTags(titleOf(o)["Media Type"], list(o["Tags"]));
    dlg.querySelectorAll('[data-seg="rec"] button').forEach(b => b.setAttribute("aria-pressed", b.dataset.v === o["Recommended"])); dlg.querySelector("#r-date").value = String(o["Review Date"] || today()).slice(0, 10);
    const done = dlg.querySelector("#r-finl"); done.hidden = o["Status"] === "Finished"; done.style.display = done.hidden ? "none" : "flex"; dlg.querySelector("#r-fin").checked = false; }; }
}
async function saveReview(btn){
  const e = S.entries.find(i => i["Entry ID"] === v("r-entry")); if (!e) return;
  const rec = segVal("rec"), rating = scoreVal();
  if (!rec && rating == null && !v("r-text")) return toast("Give a verdict, a score or a few words.");
  const finishing = dlg.querySelector("#r-fin").checked && e["Status"] !== "Finished", had = e["Review Date"] || "", day = v("r-date") || (/^\d{4}$/.test(had) ? had : today());   // the box can't show just a year, so one that's left empty keeps it
  if (day > today() && (finishing || day !== had)) return toast("Pick a day that isn’t in the future.");
  let fields = {"Recommended": rec, "Rating": rating, "Review": v("r-text"), ...spoilVal("Review Spoilers", "r-text"), "Review Date": day, "Tags": tagsVal()};
  const waited = finishing && inBacklog(e), kept = LNDraft.key();
  if (finishing) {
    const t = titleOf(e), r = applyRules(e, {...e, "Status": "Finished"}, t);
    fields = {...fields, "Status": "Finished", "Finished": (e["Status"] !== "In Progress" && r["Finished"]) || fields["Review Date"], "Progress": r["Progress"]};   // the day it's filed, so it counts for the year
  }
  btn.disabled = true; btn.textContent = "Saving…";
  try {
    await updateRow("Library", e["Entry ID"], fields); Object.assign(e, fields); LNDraft.forget(kept); render();
    closeDlg();
    const t = titleOf(e), sc = newestScore(e), parts = finishing ? laterParts(t) : null;
    const pic = await postAnimation({t, title: t["Title"], media: t["Media Type"], kind: finishing ? "finished" : "reviewed", score: rating ?? (sc ? sc.score : null), rec, rated: true, waited});
    if (finishing) await afterNote(t, pic ? [] : parts);
    if (pic) ratedDialog(byId(e["Entry ID"]));
  } catch (err) { toast(errText(err)); btn.disabled = false; btn.textContent = "Save review"; }
}

/* ----- removing: asks first. Undo puts it back right away, and "Recently removed" in Settings does for 30 days. ----- */
let onDelete = null;
function askDelete(o){
  onDelete = o;
  openDlg(`<form method="dialog"><div class="dh" style="border-bottom:0;padding-bottom:4px"><h3 id="delHead">${esc(o.title)}</h3></div>
  <div class="db" style="padding-top:8px"><p id="delBody" style="margin:0">${esc(o.body)}</p>${o.keep ? `<p class="muted" style="margin:0;font-size:15px">${esc(o.keep)}</p>` : ""}</div>
  <div class="df"><button class="btn stay" value="cancel" autofocus>Keep it</button><button type="button" class="btn danger" id="yesDelete">${esc(o.yes)}</button></div></form>`);
  dlg.setAttribute("role", "alertdialog"); dlg.setAttribute("aria-labelledby", "delHead"); dlg.setAttribute("aria-describedby", "delBody");
}
async function runDelete(btn){
  const o = onDelete; if (!o) return;
  btn.disabled = true; btn.textContent = "Removing…";
  try { const copy = await removeRow(o.what, o.id); if (o.after) o.after(); onDelete = null; closeDlg(); if (o.then) o.then(); else render(); toast(o.done, () => putBack(copy, o.what, o.name), 20000); }
  catch (err) { toast(errText(err)); btn.disabled = false; btn.textContent = o.yes; }
}
function askDeleteEntry(e){
  const name = titleOf(e)["Title"], id = e["Entry ID"], runs = runsOf(e).map(r => r["Replay ID"]);
  askDelete({what: "title", id, name, title: `Remove ${name}?`, yes: "Remove it", done: `${name} removed.`,
    body: `Your score, review, notes${runsOf(e).length ? ", " + againWords(titleOf(e)["Media Type"])[3] : ""} and dates go with it. For 30 days, you can put it back from Settings.`,
    after: () => { LNDraft.forget("edit:" + id, "review:" + id, ...["", ...runs].map(r => againKey(id, r)), "pic:" + id, "where:" + id, ...linesOf(byId(id) || {}).map(n => "line:" + n.id)); typed.delete(id); S.ctx = S.ctx.filter(x => x !== id); if (S.cur === id) closeEntry(); }});
}
function askDeleteReview(e){
  const name = titleOf(e)["Title"], id = e["Entry ID"], scored = runsOf(e).filter(r => r["Updated Rating"] != null).length, word = againWords(titleOf(e)["Media Type"]);
  askDelete({what: "review", id, name, title: `Remove your review of ${name}?`, yes: "Remove review", done: "Review removed.",
    body: `Your score, recommendation and what you wrote go with it${scored ? `, and so ${scored === 1 ? `does the score from your ${word[2]}` : `do the scores from your ${word[3]}`}` : ""}. For 30 days, you can put it back from Settings.`,
    keep: `${name} stays in your library with its status, dates and notes.`,
    after: () => LNDraft.forget("review:" + id)});
}
function askDeleteGoal(id, name){
  askDelete({what: "goal", id, name, title: `Remove “${name}”?`, yes: "Remove goal", done: "Goal removed.",
    body: "For 30 days, you can put it back from Settings.", keep: "The titles that counted toward it stay in your library.",
    after: () => LNDraft.forget("goal:" + id)});
}
function askDeleteList(l){
  askDelete({what: "list", id: l.id, name: l.name, title: `Remove “${l.name}”?`, yes: "Remove list", done: "List removed.",
    body: "For 30 days, you can put it back from Settings.", keep: "The titles on it stay in your library.",
    after: () => LNDraft.forget("list:" + l.id), then: () => setView("lists")});
}
/* Puts back what removeRow took out. Says how it went, and gives back whether it's there again. */
async function putBack(copy, what, name){
  try {
    const {data, error} = await SB.rpc("put_back", {copy});
    if (error) throw error.code === "23503" ? {code:"tool_error", message:`${name} isn’t in the catalog anymore, so it can’t be put back.`} : error;
    if (data === "done") { await saved(); toast(what === "goal" ? "Your goal is back." : what === "review" ? `Your review of ${name} is back.` : `${name} is back.`); return true; }
    toast(data === "no title" ? `${name} isn’t in your library. Put the title back first, then its review.`
      : data === "gone" ? "This was already put back or deleted."
      : what === "review" ? `${name} has a newer review. Remove that one first, then put this one back.`
      : `${name} is already in your library. Remove that one first, then put this one back.`);
  } catch (err) { toast(errText(err)); }
  return false;
}

/* ----- recently removed, from Settings ----- */
const KEEP_DAYS = 30;   // the database deletes older copies every day
let RM = [];   // the rows in the window: {id, what, name, head, sub}
const daysLeft = x => KEEP_DAYS - Math.floor((Date.now() - Date.parse(x)) / 864e5);
function removedRow(r){
  const left = `${plural(daysLeft(r.removed_at), "day")} left`, d = r.data, name = d.name || "";
  if (r.kind === "review") return {id: r.id, what: "review", name, head: `Your review of ${name}`, sub: left};
  if (r.kind === "goal") { const goal = goalBrief(fromRow(G_MAP, d.goals[0])).title; return {id: r.id, what: "goal", name: goal, head: `Goal: ${goal}`, sub: left}; }
  if (r.kind === "list") return {id: r.id, what: "list", name, head: name, sub: "List. " + left};
  const e = (d.entries || [{}])[0], had = [e.rating != null && "score", e.review && "review", (e.notes || (d.margin_notes || []).length) && "notes"].filter(Boolean);
  return {id: r.id, what: r.kind, name, head: name, sub: (had.length ? `With your ${andList(had)}. ` : "") + left};
}
async function removedDialog(){
  openDlg(`<form method="dialog">${dlgHead("Recently removed", "Each one is deleted for good 30 days after you removed it.")}
  <div class="db"><div id="rmRows" aria-live="polite"><p class="empty-note" style="margin:0">Loading…</p></div></div>
  <div class="df" id="rmFoot"><button class="btn" value="cancel">Done</button></div></form>`);
  try {
    const rows = await allRows(() => SB.from("removed").select("id, kind, data, removed_at", EXACT).eq("profile_id", DB.prof.id).order("removed_at", {ascending: false}));
    RM = rows.filter(r => daysLeft(r.removed_at) > 0).map(removedRow);
    drawRemoved();
  } catch (err) { if ($("rmRows")) $("rmRows").innerHTML = `<p class="empty-note" style="margin:0">${esc(errText(err))}</p>`; }
}
/* asking: the question about deleting everything takes the place of the buttons */
function drawRemoved(asking){
  if (!$("rmRows")) return;   // the window was closed meanwhile
  $("rmRows").innerHTML = RM.map(r => `<div class="set-row"><p><b>${esc(r.head)}</b>${esc(r.sub)}</p><button type="button" class="btn" data-putback="${esc(r.id)}" aria-label="Put back ${esc(r.head)}">Put back</button></div>`).join("")
    || `<p class="empty-note" style="margin:0">Nothing here. Titles, reviews, goals and lists you remove wait here first.</p>`;
  $("rmFoot").innerHTML = asking ? `<p class="first rm-ask" id="rmAsk">Delete these for good? This can’t be undone.</p><button type="button" class="btn stay" id="rmKeep">Keep them</button><button type="button" class="btn danger" id="rmYes" aria-describedby="rmAsk">Delete them</button>`
    : `${RM.length ? `<button type="button" class="lnk del first" id="rmAll">${TRASH}Delete all now</button>` : ""}<button class="btn" value="cancel">Done</button>`;
}
const focusRemoved = i => { const all = dlg.querySelectorAll("[data-putback]"), b = all[Math.min(i, all.length - 1)] || dlg.querySelector("#rmFoot .btn"); if (b) b.focus(); };
async function putRowBack(btn){
  const i = RM.findIndex(r => r.id === btn.dataset.putback), r = RM[i];
  btn.disabled = true; btn.textContent = "Putting back…";
  if (await putBack(r.id, r.what, r.name)) { RM = RM.filter(x => x !== r); drawRemoved(); focusRemoved(i); }
  else { btn.disabled = false; btn.textContent = "Put back"; }
}
async function emptyRemoved(btn){
  btn.disabled = true; btn.textContent = "Deleting…";
  const {error} = await SB.from("removed").delete().in("id", RM.map(r => r.id));
  if (error) { toast(errText(error)); btn.disabled = false; btn.textContent = "Delete them"; return; }
  RM = []; drawRemoved(); focusRemoved(0);
}

/* ----- series: what came out after a title that was just finished -----
   The catalog knows which series most games and movies belong to, but hardly ever their order, so the release date decides.
   Side stories count too: that's why the window says "More from" and not "next". Gives back up to three titles that aren't in the log yet. */
const outDay = t => t["Release Date"] === "TBA" ? "9999" : t["Release Date"] || String(t["Year"] || "");
async function laterParts(t){
  if (!t["Series"] || !outDay(t)) return [];
  try {
    const had = new Set(mineAll().map(e => e["Title ID"])), order = x => x["Series Order"];
    const all = rowsOf(await catalog().eq("media_type", t["Media Type"]).eq("series", t["Series"]).order("release_date").order("id").limit(300)).map(id => DB.tit.get(id));
    return all.filter(x => !had.has(x["Title ID"]) && simple(x["Title"]) !== simple(t["Title"]) && (order(x) != null && order(t) != null ? order(x) > order(t) : outDay(x) > outDay(t)))
      .sort((a, b) => outDay(a).localeCompare(outDay(b))).slice(0, 3);
  } catch (err) { console.warn("series", err); return []; }   // the title is finished and saved without this too
}
function partsDialog(t, parts){
  openDlg(`<form method="dialog">${dlgHead("More from " + esc(t["Series"]), `You finished ${esc(t["Title"])}.`)}
  <div class="db"><ul class="wn-l">${parts.map(x => { const day = x["Release Date"], soon = notOut(x);
    return `<li><span class="th">${thumbHTML(x)}</span><span class="tx"><b>${esc(x["Title"])}</b><small>${esc(!soon ? x["Year"] || day.slice(0, 4) : day === "TBA" ? "No date yet" : `Out ${fmtDate(day)}`)}</small></span><span class="acts"><button type="button" class="btn stay" data-part="${esc(x["Title ID"])}" aria-label="Add ${esc(x["Title"])} to ${soon ? "Coming soon" : "Planned"}">Add to ${soon ? "Coming soon" : "Planned"}</button></span></li>`; }).join("")}</ul></div>
  <div class="df"><button class="btn" value="cancel">Done</button></div></form>`);
}
async function addPart(btn){
  const t = DB.tit.get(btn.dataset.part), said = btn.textContent; if (!t) return;
  btn.disabled = true; btn.textContent = "Adding…";
  try {
    await appendRow("Library", {"Entry ID": rid("e-", 6), "Member": S.me, "Title ID": t["Title ID"], "Status": notOut(t) ? "Coming Soon" : "Planned", "Added": new Date().toISOString()});
    render();
    if (!btn.isConnected) return;
    const held = btn === document.activeElement || document.activeElement === document.body, next = [...dlg.querySelectorAll("[data-part]")].find(x => x !== btn) || dlg.querySelector(".df .btn");
    btn.outerHTML = `<span class="stamp" role="status">Added</span>`;
    if (held) next.focus({preventScroll: true});
  } catch (err) { toast(errText(err)); btn.disabled = false; btn.textContent = said; }
}

/* ----- Rewatch, Reread or Replay -----
   r: the time to change. Without it, the one that's going on, or a new one. */
const againKey = (entryId, runId) => "replay:" + entryId + (runId ? ":" + runId : "");
function againDialog(e, r = runsOf(e).find(x => x["Status"] === "In Progress")){
  const t = titleOf(e), media = t["Media Type"], word = againWords(media), st = r ? r["Status"] : "Finished", film = media === "Movie" && st === "Finished";
  const opts = r ? [["In Progress", `Still ${ING[media] || "watching"}`], ["Finished", "Finished it"], ["Dropped", "Stopped partway"]] : [["Finished", "Finished it"], ["In Progress", "Just started"]];
  const sub = [e["Review"] && "Your first review stays.", (e["Review"] || e["Rating"] != null) && "The page shows your newest score."].filter(Boolean).join(" ");
  openDlg(`<form method="dialog" data-keep="${esc(againKey(e["Entry ID"], r && r["Replay ID"]))}">${dlgHead(`${r ? `Your ${word[2]} of` : word[0]} ${esc(t["Title"])}`, sub)}
  <div class="db">
   ${film ? "" : `<div><p class="lab">Where are you?</p>${seg("rstatus", opts, st)}</div>`}
   <div data-run-when="Finished"${st === "Finished" ? "" : " hidden"}>${whenField("ag", r && r["Finished"], "today", film ? "When did you watch it?" : "When did you finish it?", AGAIN_DAYS)}</div>
   <div data-run-when="In Progress"${st === "In Progress" ? "" : " hidden"}>${whenField("as", r && r["Started"], "today", "When did you start?", AGAIN_DAYS.slice(0, 2))}</div>
   ${scoreField(r ? r["Updated Rating"] : null, "Score this time (optional)")}
   <label class="f">A few words (optional)<textarea id="p-how" rows="3">${esc(r ? r["How It's Going"] : "")}</textarea></label>
  </div>
  <div class="df">${r ? `<button type="button" class="lnk del first" id="dropRun">${TRASH}Remove</button>` : ""}<button class="btn ghost" value="cancel">Cancel</button><button type="button" class="btn" id="saveRun" data-entry="${esc(e["Entry ID"])}" data-rid="${esc(r ? r["Replay ID"] : "")}">Save</button></div></form>`);
}
const AGAIN_DAYS = [["today", "Today"], ["date", "Another day"], ["year", "Just the year"]];
/* What's wrong with a day that was picked, or "" */
function whenWrong(p){
  const m = segVal(p + "when"), day = v(p + "-date"), y = v(p + "-year");
  return m === "date" ? !day ? "Pick a day first." : day > today() ? "Pick a day that isn’t in the future." : "" : m === "year" ? !/^(19|20)\d\d$/.test(y) ? "Type the year with four numbers." : y > thisYear() ? "Pick a year that isn’t in the future." : "" : "";
}
async function saveRun(b){
  const e = byId(b.dataset.entry), id = b.dataset.rid; if (!e) return;
  const st = segVal("rstatus") || "Finished", fin = st === "Finished", was = id && S.replays.find(r => r["Replay ID"] === id)["Status"], wrong = fin ? whenWrong("ag") : st === "In Progress" ? whenWrong("as") : "", word = againWords(titleOf(e)["Media Type"]);
  if (wrong) return toast(wrong);
  const fields = {"Status": st, "Finished": fin ? whenVal("ag") : "", "Updated Rating": scoreVal(), "How It's Going": v("p-how")}, kept = LNDraft.key();
  if (st === "In Progress") fields["Started"] = whenVal("as");
  b.disabled = true; b.textContent = "Saving…";
  try {
    if (id) await updateRow("Replays", id, fields);
    else await appendRow("Replays", {"Replay ID": rid("r-", 6), "Entry ID": e["Entry ID"], "Run #": Math.max(1, ...runsOf(e).map(r => r["Run #"] || 1)) + 1, "Added": new Date().toISOString(), ...fields});
    LNDraft.forget(kept); closeDlg(); render(); toast(was === "Finished" || id && !fin ? "Saved." : fin ? `${word[1]}. It’s in your log.` : "Enjoy it again.");
  } catch (err) { toast(errText(err)); b.disabled = false; b.textContent = "Save"; }
}
/* A single time goes without a question first, because Undo brings it back. */
async function dropRun(){
  const {rid: id, entry} = dlg.querySelector("#saveRun").dataset, r = S.replays.find(x => x["Replay ID"] === id), word = againWords(titleOf(byId(entry))["Media Type"]);
  try {
    const {error} = await SB.from("replays").delete().eq("id", id); if (error) throw error;
    LNDraft.forget(againKey(entry, id)); await saved(); closeDlg(); render();
    toast(`${word[0]} removed.`, async () => { try { await appendRow("Replays", r); render(); toast(`Your ${word[2]} is back.`); } catch (err) { toast(errText(err)); } }, 20000);
  } catch (err) { toast(errText(err)); }
}

/* ----- notes to the person who runs Log Notes -----
   "Leave a note" (Settings and the bottom of the page) and "Something wrong?" (under a title's cover). send_feedback() in the database
   checks and saves both; the site can't read them back. */
const NOTE_KINDS = {"Bug": "What went wrong?", "Idea": "What would you like to see?", "Just saying hi": "Say hello"};
const WRONG = ["Wrong or missing cover", "Wrong details", "Duplicate title", "Something else"];
const NOTE = {kind: "Idea", text: "", back: false};   // what's written so far, so closing the card by accident doesn't lose it. back: opened from Settings.
function noteDialog(back = false){
  NOTE.back = back;
  openDlg(`<form method="dialog" class="wn" data-keep="note">${dlgHead("Leave a note")}
  <div class="db">${seg("nkind", Object.keys(NOTE_KINDS), NOTE.kind)}
   <label class="f">Your note<textarea id="n-text" rows="5" maxlength="2000" placeholder="${NOTE_KINDS[NOTE.kind]}">${esc(NOTE.text)}</textarea></label>
   <p class="empty-note" style="margin:0">Only the person who runs Log Notes reads these. Your log name goes with the note.</p></div>
  <div class="df"><button ${back ? `type="button" id="openSet"` : `value="cancel"`} class="btn ghost">Cancel</button><button type="button" class="btn" id="sendNote">Send note</button></div></form>`);
  if (!phone.matches) $("n-text").focus();
}
function wrongDialog(t){
  NOTE.back = false;
  openDlg(`<form method="dialog" class="wn" data-keep="wrong:${esc(t["Title ID"])}">${dlgHead("Something wrong?", "About: " + esc(t["Title"]))}
  <div class="db"><fieldset class="vis"><legend class="sr">What’s wrong?</legend><div class="vis-row one">${WRONG.map((x, i) => visRadio("n-wrong", x, !i, x)).join("")}</div></fieldset>
   <label class="f"><span id="n-ask">Anything else? (optional)</span><input id="n-more" maxlength="500" autocomplete="off"></label>
   <p class="empty-note" style="margin:0">Only the person who runs Log Notes reads these. Your log name goes with the report.</p></div>
  <div class="df"><button class="btn ghost" value="cancel">Cancel</button><button type="button" class="btn" id="sendWrong" data-title="${esc(t["Title ID"])}">Send report</button></div></form>`);
}
const wrongPicked = () => (dlg.querySelector("input[name=n-wrong]:checked") || {}).value;
dlg.addEventListener("input", ev => { if (ev.target.id === "n-text") NOTE.text = ev.target.value; });
dlg.addEventListener("change", ev => { if (ev.target.name === "n-wrong") $("n-ask").textContent = wrongPicked() === "Something else" ? "What’s wrong?" : "Anything else? (optional)"; });
async function sendFeedback(btn){
  const report = btn.id === "sendWrong", box = $(report ? "n-more" : "n-text"), kind = report ? wrongPicked() : segVal("nkind"), words = box.value.trim(), says = btn.textContent, kept = LNDraft.key();
  if (!words && (!report || kind === "Something else")) { toast(report ? "Say what’s wrong first." : "Write your note first."); return box.focus(); }
  btn.disabled = true; btn.textContent = "Sending…";
  try {
    const {data, error} = await SB.rpc("send_feedback", {kind, note: words || null, title_id: report ? btn.dataset.title : null});
    if (error) throw error;
    if (data !== "sent") throw {code: "tool_error", message: "You’ve sent a few already. Please try again later."};
    LNDraft.forget(kept);
    if (!report) { NOTE.text = ""; NOTE.kind = "Idea"; }
    if (dlg.open && btn.isConnected) sentCard(report); else toast(report ? "Report sent." : "Note sent.");
  } catch (err) { toast(errText(err)); if (btn.isConnected) { btn.disabled = false; btn.textContent = says; } }
}
function sentCard(report){
  $("toast").hidden = true;   // an earlier try may have failed
  openDlg(`<form method="dialog" class="wn">${dlgHead(report ? "Something wrong?" : "Leave a note")}
  <div class="db n-sent">${report ? "" : `<span class="cleared slam" aria-hidden="true">Sent</span>`}<p class="type" id="n-said">${report ? "Reported. Thanks for keeping the shelf tidy." : "Thanks. It’s in the margin."}</p></div>
  <div class="df"><button type="button" class="btn" id="fbDone" aria-describedby="n-said">Done</button></div></form>`);
  $("fbDone").focus();
}

/* ----- a title's cover -----
   What someone picks shows in their log only, and the catalog's cover stays. Movies and TV shows have other posters to pick from, and
   any title takes a link to a picture. */
let CV = null;   // the open window: {id, title, first: the catalog's cover, own: theirs so far, poster: the one they tapped, url: a link that works, link: its check, more: every poster shows}
const POSTERS = new Map(), LINK_MOST = 2000;   // title id -> the posters TMDB has
const coverPick = () => CV.url || CV.poster, coverFile = url => url.split("/").pop();
const hasPosters = t => ["Movie", "TV Series"].includes(t["Media Type"]);
function picDialog(e){
  const t = titleOf(e), first = "First Cover" in t ? t["First Cover"] : t["Cover URL"], own = e["Own Cover"] || "";
  CV = {id: e["Entry ID"], title: t["Title ID"], first, own, poster: own || first, url: "", link: null, more: false};
  openDlg(`<form method="dialog" class="lcard ucard cvr" style="${cardInk(t)}" data-keep="pic:${esc(e["Entry ID"])}"><div class="lc-tabs"><span class="utab">${esc(MKEY[t["Media Type"]] || t["Media Type"])}</span></div>
  <div class="dh"><h3>Change cover</h3><button class="x" value="cancel" aria-label="Close">×</button></div>
  <div class="db"><div class="cv-see"><div class="cv-stay"><div class="cv-big"><span class="pp"><span class="pic" id="cvPic"></span></span></div><div class="cv-say"><b>${esc(t["Title"])}</b><p>The new cover shows in your log only.</p>${own ? `<button type="button" class="btn" id="cvReset">Reset cover</button>` : ""}</div></div></div>
   <div id="cvPosters"></div>
   <div><label class="f">${hasPosters(t) ? "Or paste a picture link" : "A picture link"}<input id="c-url" type="url" inputmode="url" autocomplete="off" placeholder="https://"></label><p class="cv-said" id="cvSaid" role="status"></p></div></div>
  <div class="df"><button type="button" class="btn act" id="savePic">Save cover</button></div></form>`);
  showCover(); drawPosters();
  if (watchable(t) && !POSTERS.has(CV.title)) loadPosters(CV.title);
}
function showCover(){
  const t = S.titles.get(CV.title), url = coverPick();
  $("cvPic").innerHTML = picHTML({...t, "Cover URL": url, "First Cover": ""}, 200);
  document.querySelectorAll("#cvPosters [data-cover]").forEach(b => b.setAttribute("aria-pressed", b.dataset.cover === url));
}
async function loadPosters(id){
  let got = null;
  try { const {data} = await SB.functions.invoke("lookup", {body: {posters: id}}); got = data && "posters" in data ? data.posters || [] : null; } catch (err) { console.warn("posters", err); }
  if (got) POSTERS.set(id, got);
  if (CV && CV.title === id) { CV.failed = !got; drawPosters(); }
}
/* The original comes first, then the one they picked before, then the rest, each once. */
function drawPosters(){
  const box = $("cvPosters"), t = S.titles.get(CV.title), got = POSTERS.get(CV.title), media = t["Media Type"]; if (!box) return;
  if (!hasPosters(t)) { box.innerHTML = `<p class="empty-note">Other posters are available for movies and TV shows only. For ${media === "Video Game" ? "a game" : media === "Book" ? "a book" : mediaWord(media)}, paste a link to a picture.</p>`; return; }
  const row = phone.matches ? 8 : 10, files = new Set(), all = [CV.first, CV.own, ...(got || [])].filter(u => u && !files.has(coverFile(u)) && files.add(coverFile(u))), shown = CV.more ? all : all.slice(0, row), left = all.length - shown.length;
  const note = !watchable(t) || got && !got.length ? "There are no other posters for this title." : got ? "" : CV.failed ? `The other posters didn’t load. <button type="button" class="lnk" id="cvAgain">Try again</button>` : "Getting other posters…";
  box.innerHTML = `<p class="lab">Posters${watchable(t) ? "<span>From TMDB</span>" : ""}</p>${shown.length ? `<ul class="cv-grid">${shown.map((u, i) => `<li><button type="button" data-cover="${esc(u)}" aria-label="${u === CV.first ? "Original cover" : `Poster ${i + 1}`}"><img ${artAttrs({"Cover URL": u}, 92)} alt="" loading="lazy" decoding="async"></button>${u === CV.first ? "<small aria-hidden=\"true\">Original</small>" : ""}</li>`).join("")}</ul>` : ""}
   ${note ? `<p class="empty-note" role="status">${note}</p>` : ""}${left > 0 ? `<button type="button" class="btn" id="cvMore">Show ${left} more</button>` : ""}`;
  showCover();
}
function pickCover(b){ CV.poster = b.dataset.cover; CV.url = ""; CV.link = null; $("c-url").value = ""; sayLink(""); showCover(); }
/* The link as it gets saved, or nothing when it can't be a picture on the web. A result from Google's picture search has the picture's own link inside. */
function pictureLink(text){
  let u; try { u = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : "https://" + text); } catch { return ""; }
  const inside = /(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.searchParams.get("imgurl"); if (inside) return pictureLink(inside);
  if (u.protocol === "http:") u.protocol = "https:";
  u.hash = "";
  const link = u.href.replace(/'/g, "%27").replace(/\\/g, "%5C");
  return u.protocol === "https:" && u.hostname.includes(".") && link.length <= LINK_MOST ? link : "";
}
/* A web page with a picture on it isn't a picture, so the browser has to be able to open the link as one before it's saved. */
const opensPicture = url => new Promise(done => { const i = new Image(), stop = setTimeout(() => done(false), 15000), end = ok => { clearTimeout(stop); done(ok); }; i.onload = () => end(true); i.onerror = () => end(false); i.src = url; });
const NO_PICTURE = "That link doesn’t open a picture. It may be a web page with the picture on it. Open the picture by itself, then copy that link.";
const sayLink = (text, bad) => { const p = $("cvSaid"); p.textContent = text; p.classList.toggle("bad", !!bad); };
function typeLink(){
  const cv = CV, text = v("c-url"); if (!cv) return;
  cv.url = ""; cv.link = null; sayLink(""); showCover();
  if (!text) return;
  const check = cv.link = wait(400).then(async () => {
    const still = () => CV === cv && cv.link === check && !!$("cvSaid"); if (!still()) return;
    const url = pictureLink(text); sayLink(url ? "Checking the link…" : "");
    const ok = !!url && await opensPicture(url); if (!still()) return;
    cv.url = ok ? url : ""; sayLink(ok ? "That works. Save it to use it." : NO_PICTURE, !ok); showCover();
  });
}
async function savePic(btn, reset){
  const cv = CV, said = btn.textContent; if (!cv) return;
  const open = () => CV === cv && btn.isConnected && dlg.open, back = () => { btn.disabled = false; btn.textContent = said; };
  btn.disabled = true;
  for (let seen = null; !reset && seen !== cv.link;) { seen = cv.link; btn.textContent = "Checking…"; await seen; if (!open()) return; }
  if (!reset && v("c-url") && !cv.url) { back(); return $("c-url").focus(); }
  const pick = coverPick(), own = reset || pick === cv.first ? "" : pick, was = cv.own, kept = "pic:" + cv.id;
  if (own === was) { LNDraft.forget(kept); return closeDlg(); }
  btn.textContent = reset ? "Resetting…" : "Saving…";
  const put = async url => { await updateRow("Library", cv.id, {"Own Cover": url}); render(); };
  try {
    await put(own); LNDraft.forget(kept); if (open()) closeDlg();
    toast(own ? "Cover changed." : "The original cover is back.", async () => { try { await put(was); } catch (err) { toast(errText(err)); } }, 12000);
  } catch (err) { toast(errText(err)); if (btn.isConnected) back(); }
}
/* ----- profile ----- */
/* Who can see the log, and the notes in it. The Settings window shows this. */
const visRadio = (name, val, on, title, text = "") => `<label><input type="radio" name="${name}" value="${val}"${on ? " checked" : ""}><span><b>${title}</b>${text ? `<span>${text}</span>` : ""}</span></label>`;
function visHTML(){
  const pub = DB.prof.is_public, notes = DB.prof.notes_public;
  return `<fieldset class="vis"><legend>Who can see your log?</legend><div class="vis-row stack">
     ${visRadio("p-vis", "public", pub, "Public", "Anyone can see your library, scores, reviews and any lists you share. Goals and target prices stay private.")}
     ${visRadio("p-vis", "private", !pub, "Private", "Only you can see it. Links you’ve already shared stop working.")}</div></fieldset>
   <fieldset class="vis" id="visNotes"${pub ? "" : " hidden"}><legend>Who can see your margin notes?</legend><div class="vis-row">
     ${visRadio("p-notes", "me", !notes, "Only you")}
     ${visRadio("p-notes", "anyone", notes, "Anyone")}</div><p class="empty-note" style="margin:10px 0 0">This covers the margin notes on all your titles.</p></fieldset>`;
}
const visVals = () => { const on = n => (dlg.querySelector(`input[name=${n}]:checked`) || {}).value; return on("p-vis") ? {"Public": on("p-vis") === "public", "Notes Public": on("p-notes") === "anyone"} : {}; };
/* What changed, in words, once it's saved. */
function visSaid(was){
  const now = DB.prof;
  if (now.is_public !== was.is_public) return !now.is_public ? "Your log is now private." : now.notes_public ? "Your log is now public, including your notes." : "Your log is now public.";
  if (now.is_public && now.notes_public !== was.notes_public) return now.notes_public ? "Anyone can now see your notes." : "Only you can see your notes now.";
  return "";
}
const setRow = (text, id, label, kind = "") => `<div class="set-row"><p>${text}</p><button type="button" class="btn${kind}" id="${id}">${label}</button></div>`;
/* The settings window: who can see the log, light or dark, a copy of the log to download, and the way to the account.
   sharing: opened from the Share window, so saving goes back there. */
function settingsDialog(sharing){
  openDlg(`<form method="dialog">${dlgHead("Settings")}
  <div class="db">${S.guest ? `<p class="empty-note" style="margin:0">Guest logs are always private. To make yours public, add an email to keep it first.</p>` : visHTML()}
   ${matHTML()}
   ${lookHTML()}
   <div>${setRow("<b>Tour</b>Four quick stops around the site.", "startTour", "Start")}
   ${setRow(`<b>Where you watch</b>${myServices().length ? esc(plural(myServices().length, "service", "services")) + `, ${esc(countryName(myCountry()))}.` : "Pick the streaming services you have."}`, "openServices", myServices().length ? "Change" : "Pick")}
   ${setRow("<b>Recently removed</b>Put back anything from the last 30 days.", "openGone", "Open")}
   ${setRow("<b>Your data</b>Keep a copy of your log.", "getData", "Download")}
   ${setRow(`<b>Bring in a log</b>${S.guest ? "To import one, sign up first. This log comes with you." : "From another app or a backup."}`, "getLog", S.guest ? "Sign up" : "Import")}
   ${setRow(`<b>Paperback</b>${S.guest ? "To log manga as you read, sign up first." : "Log manga chapters as you read them."}`, "openPb", S.guest ? "Sign up" : "Connect")}
   ${setRow("<b>Leave a note</b>Report a bug, share an idea or say hi.", "setNote", "Write")}
   ${setRow(S.guest ? "<b>Guest log</b>Sign up, log out or delete this log." : `<b>Account</b>You’re logged in as ${esc(S.me)}.`, "openAcc", "Manage")}</div></div>
  <div class="df"><button class="btn ghost" value="cancel">Cancel</button><button type="button" class="btn" id="saveSet"${sharing ? " data-sharing" : ""}>Save changes</button></div></form>`);
}
/* ----- Paperback: a manga reader for iPhone and iPad that can log the chapters someone reads (paperback/ and supabase/functions/paperback).
   It opens from Settings, or from the address #paperback. ----- */
let PB = null;   // what the window shows, once connected
const pbAt = () => new URL("paperback", here()).href;
async function pbAsk(what){ const {data, error} = await SB.rpc(what); if (error) throw error; return data; }
/* A key that Paperback has never used can't be shown again, so opening the window makes a new one. */
async function paperbackDialog(){
  if (S.guest) return keepDialog();
  openDlg(`<form method="dialog" id="pbWin">${dlgHead("Paperback")}<div class="db"><p class="empty-note" style="margin:0" role="status">Loading…</p></div></form>`);
  try {
    const now = await pbAsk("paperback_status"), key = now && now.used ? "" : await pbAsk("make_paperback_key");
    if (!$("pbWin")) return;   // the window was closed meanwhile
    if (key) drawPbKey(key); else drawPbOn(now);
  } catch (err) { if ($("pbWin")) dlg.querySelector("#pbWin .db").innerHTML = `<p class="auth-msg bad" role="alert">${esc(errText(err))}</p>`; }
}
function drawPbKey(key){
  const step = (head, body) => `<li><h4>${head}</h4>${body}</li>`;
  $("pbWin").innerHTML = `${dlgHead("Connect Paperback")}
  <div class="db"><ol class="pb-steps">
   ${step("Copy your key", `<p>It’s only shown now. If you lose it, make a new one.</p><p class="share-link" id="pbKey">${esc(key)}</p><button type="button" class="btn stay" id="pbCopy">Copy key</button>`)}
   ${step("Add Log Notes to Paperback", `<p>This opens Paperback on this iPhone or iPad.</p><a class="btn stay" id="pbOpen" href="paperback://addRepo?displayName=Log%20Notes&amp;url=${encodeURIComponent(pbAt())}">Open Paperback</a><p class="pb-alt">Or add this address there yourself: <span>${esc(pbAt().replace(/^https?:\/\//, ""))}</span></p>`)}
   ${step("Paste the key", "<p>In Paperback, install the Log Notes extension, open its settings and paste the key.</p>")}</ol>
   <p class="empty-note pb-safe">The key only works for manga. It can’t delete anything, or see your email or password.</p></div>
  <div class="df"><button type="button" class="btn" id="pbDone">Done</button></div>`;
  $("pbCopy").focus();
}
const pbWhen = at => { const d = Math.round((new Date(new Date().toDateString()) - new Date(new Date(at).toDateString())) / 864e5); return d < 1 ? "Today" : d === 1 ? "Yesterday" : fmtDate(dayOf(new Date(at))); };
const pbSaid = r => r.finished ? "Finished" : r.from != null && r.from < r.to ? `Chapter ${r.from} to ${r.to}` : `Chapter ${r.to}`;
function drawPbOn(now, asking){
  $("pbWin").innerHTML = `${dlgHead("Paperback")}
  <div class="db"><p class="pb-on"><span class="stamp">Connected</span> Since ${esc(fmtDate(dayOf(new Date(now.made))))}</p>
   <div><h4 class="pb-h">Latest from Paperback</h4>${now.latest.length ? `<ul class="pb-list">${now.latest.map(r => `<li><span><b>${esc(r.title)}</b>${esc(pbSaid(r))}</span><small>${esc(pbWhen(r.at))}</small></li>`).join("")}</ul>`
    : `<p class="empty-note" style="margin:0">Nothing yet. Open a manga in Paperback, link it to Log Notes, and read a chapter.</p>`}</div></div>
  <div class="df">${asking ? `<p class="first rm-ask" id="pbAsk">Disconnect Paperback? Your log stays as it is, but new chapters won’t be added.</p><button type="button" class="btn stay" id="pbKeep">Keep it connected</button><button type="button" class="btn danger" id="pbYes" aria-describedby="pbAsk">Disconnect</button>`
    : `<button type="button" class="lnk del first" id="pbOff">Disconnect</button><button class="btn" value="cancel">Done</button>`}</div>`;
  PB = now; if (asking) $("pbKeep").focus();
}
async function pbCopy(){
  try { await navigator.clipboard.writeText($("pbKey").textContent); $("pbCopy").textContent = "Copied"; }
  catch (e) { getSelection().selectAllChildren($("pbKey")); toast("The key couldn’t be copied for you. It’s selected, so you can copy it yourself."); }
}
/* Shows the connection if Paperback has used the key by now. */
async function pbDone(btn){
  btn.disabled = true;
  let now = null; try { now = await pbAsk("paperback_status"); } catch {}
  if (!$("pbWin")) return;
  if (now && now.used) drawPbOn(now); else closeDlg();
}
async function pbDrop(btn){
  btn.disabled = true; btn.textContent = "Disconnecting…";
  try { await pbAsk("drop_paperback_key"); if ($("pbWin")) closeDlg(); toast("Paperback is disconnected."); }
  catch (err) { toast(errText(err)); if (btn.isConnected) { btn.disabled = false; btn.textContent = "Disconnect"; } }
}
/* ----- the account: email, password, logging out and deleting. Guests have only the last two, and a way to sign up. -----
   said: what was just done, shown at the top. */
const myEmail = () => (S.session && S.session.user.email) || "";
function accountDialog(said = ""){
  openDlg(`<form method="dialog">${S.guest ? dlgHead("Your guest log", "Only this browser can open it.") : dlgHead("Account")}
  <div class="db">${said ? `<p class="auth-msg good" role="status">${esc(said)}</p>` : ""}<div>
   ${setRow(`<b>Username</b>${esc(S.me)}`, "accName", "Change")}
   ${S.guest ? setRow("<b>Keep it</b>Sign up to open it on any device.", "accKeep", "Sign up")
    : setRow(`<b>Email</b>${esc(myEmail())}`, "accMail", "Change") + setRow("<b>Password</b>Pick one you don’t use anywhere else.", "accPass", S.needsPass ? "Set" : "Change")}
   ${setRow(`<b>Log out</b>${S.guest ? "You can’t get back into a guest log after this." : "Only on this device. Your log stays saved."}`, "logoutBtn", "Log out")}
   ${S.guest ? "" : setRow("<b>Log out everywhere</b>For a lost phone or a shared computer.", "outAll", "Log out all")}
   ${setRow(S.guest ? "<b>Delete this log</b>Removes everything in it for good." : "<b>Delete account</b>Removes your log, email and password for good.", "accGone", "Delete", " del")}</div></div>
  <div class="df"><button type="button" class="btn ghost" id="openSet">Back to Settings</button></div></form>`);
}
const accWrong = txt => { const p = $("accMsg"); p.textContent = txt; p.hidden = !txt; };
const passField = (id, label, auto, hint = "") => `<div class="af"><label for="${id}">${label}</label>${passBox(id, auto)}${hint ? `<span class="hint">${hint}</span>` : ""}</div>`;
const accFoot = (id, label) => `<div class="df"><button type="button" class="btn ghost" id="openAcc">Cancel</button><button type="button" class="btn" id="${id}">${label}</button></div>`;
const nameErr = (error, name) => !error ? "" : error.code === "23505" ? takenTxt(name) : error.code === "23514" ? NAME_RULE : errText(error);
function nameDialog(){
  const pub = DB.prof.is_public;
  openDlg(`<form method="dialog" class="acc">${dlgHead("Change your username", "Now: " + esc(S.me))}
  <div class="db"><div class="af"><label for="n-new">New username</label>${nameBox("n-new")}<span class="hint">Letters, numbers and underscores.</span></div>
   <p class="empty-note" style="margin:0">${S.guest ? "Your log stays as it is." : (pub ? "Your public page gets a new link, and the old one stops working. " : "") + "You can log in with the new name straight away. Someone else can then take the old one."}</p>
   <p class="auth-msg bad" id="accMsg" role="alert" hidden></p></div>${accFoot("saveName", "Save username")}</form>`);
  $("n-new").focus();
}
async function saveName(btn){
  const name = nameIn("n-new"), label = btn.textContent;
  if (name === S.me) return accWrong("That’s already your username.");
  btn.disabled = true; btn.textContent = "Saving…"; accWrong("");
  let wrong = await nameWrong(name);
  if (!wrong) try { await saveMember({"Username": name}); } catch (err) { wrong = nameErr(err, name); }
  if (!btn.isConnected) return toast(wrong || `Your username is now ${name}.`);   // the window was closed meanwhile
  if (wrong) { btn.disabled = false; btn.textContent = label; return accWrong(wrong); }
  accountDialog(`Your username is now ${name}.`);
}
function mailDialog(){
  openDlg(`<form method="dialog" class="acc">${dlgHead("Change your email", "Now: " + esc(myEmail()))}
  <div class="db"><div class="af"><label for="m-new">New email</label><div class="box"><input id="m-new" type="email" autocomplete="email" maxlength="254"></div></div>
   ${passField("m-pass", "Your password", "current-password", "So nobody else can change it on a device you left open.")}
   <p class="empty-note" style="margin:0">We’ll send a link to your new address and one to your old address. Your email changes once you’ve opened both.</p>
   <p class="auth-msg bad" id="accMsg" role="alert" hidden></p></div>${accFoot("saveMail", "Send the links")}</form>`);
  $("m-new").focus();
}
function newPassDialog(){
  openDlg(`<form method="dialog" class="acc">${dlgHead("Change your password")}
  <div class="db">${passField("p-old", "Current password", "current-password")}${passField("p-new", "New password", "new-password", "At least 8 characters.")}
   <p class="auth-msg bad" id="accMsg" role="alert" hidden></p></div>${accFoot("saveNewPass", "Save password")}</form>`);
  $("p-old").focus();
}
/* Asks for the password again before changing how someone gets in. Gives back what went wrong, if anything. */
async function checkPass(password){
  const {error} = await SB.auth.signInWithPassword({email: myEmail(), password});
  return !error ? "" : /invalid login credentials/i.test(error.message || "") ? "That’s not your current password." : authErr(error);
}
async function saveAccount(btn){
  const mail = btn.id === "saveMail", now = $(mail ? "m-pass" : "p-old").value, next = $(mail ? "m-new" : "p-new").value, label = btn.textContent;
  const email = next.trim();
  if (mail && !/^\S+@\S+\.\S+$/.test(email)) return accWrong("That email doesn’t look right.");
  if (mail && email.toLowerCase() === myEmail().toLowerCase()) return accWrong("That’s already your email.");
  if (!now) return accWrong(mail ? "Type your password too." : "Type your current password first.");
  if (!mail && next.length < 8) return accWrong("Pick a longer password: at least 8 characters.");
  if (!mail && next === now) return accWrong("Pick a password that’s different from the current one.");
  btn.disabled = true; btn.textContent = mail ? "Sending…" : "Saving…"; accWrong("");
  let wrong = await checkPass(now);
  if (!wrong) {
    const {error} = await (mail ? SB.auth.updateUser({email}, {emailRedirectTo: here()}) : SB.auth.updateUser({password: next}));
    wrong = !error ? "" : /already|exists|registered/i.test(error.message || "") && mail ? "That email already has a Log Notes account." : authErr(error);
  }
  if (!btn.isConnected) return toast(wrong || (mail ? "We sent the links." : "Password changed."));   // the window was closed meanwhile
  if (wrong) { btn.disabled = false; btn.textContent = label; return accWrong(wrong); }
  accountDialog(mail ? `We sent the links. Your email stays ${myEmail()} until you’ve opened both.` : "Password changed.");
}
/* Deleting asks for the name of the log, so nobody does it by accident. */
function outDialog(){
  openDlg(`<form method="dialog" class="acc">${dlgHead("Log out everywhere?", "This covers every phone and computer, including this one.")}
  <div class="db"><ul class="pts"><li>This device logs out right away.</li><li>Other devices log out within an hour.</li><li>Your log stays saved. Log in again any time.</li></ul>
   <p class="auth-msg bad" id="accMsg" role="alert" hidden></p></div>
  <div class="df"><button type="button" class="btn ghost" id="openAcc">Cancel</button><button type="button" class="btn" id="yesOut">Log out everywhere</button></div></form>`);
}
/* scope: "local" is only this browser, "global" is every device. Another device notices when its pass runs out, which takes up to an hour.
   The page then starts again, so nothing from the log stays behind, and the log-in page says what happened. */
const LOGGED_OUT = {local: "You’re logged out on this device. Your other devices stay logged in.", global: "You’re logged out here. Your other devices will follow within an hour."};
async function logOut(btn, scope){
  const label = btn.textContent, guest = S.guest; btn.disabled = true; btn.textContent = "Logging out…"; A.leaving = true;
  const {error} = await SB.auth.signOut({scope}), still = error && (await SB.auth.getSession()).data.session;   // without a connection, this browser can still forget its own log-in
  if (still) { A.leaving = false; btn.disabled = false; btn.textContent = label; return dlg.open && $("accMsg") ? accWrong(errText(error)) : toast(errText(error)); }
  LNLook.keep(); LNDraft.forgetAll();
  history.replaceState(null, "", guest ? location.pathname : "#login");
  if (error) { A.leaving = false; return showAuth(guest ? "front" : "login", guest ? "" : LOGGED_OUT.local, "good"); }   // reloading would only show that there's no connection
  try { if (!guest) sessionStorage.setItem("ln-out", scope); } catch {}
  location.reload();
}
function goneDialog(){
  const n = S.entries.filter(e => e["Member"] === S.me).length, what = n === 1 ? "The title in your log" : n ? `All ${n} titles in your log` : "Your log";
  openDlg(`<form method="dialog" class="acc">${dlgHead(S.guest ? "Delete this log?" : "Delete your account?", "This can’t be undone.")}
  <div class="db"><div class="goes"><div><h4>What goes</h4><ul><li>${what}, with your scores, reviews, notes and goals</li>${S.guest ? "" : "<li>Your public page and its link</li><li>Your email and password</li>"}</ul></div>
    <div><h4>What stays</h4><ul>${S.guest ? "" : "<li>Titles you added to the shared catalog, without your name</li>"}<li>Notes you sent us, without your name</li></ul></div></div>
   <div>${setRow("<b>Want a copy first?</b>You can add it to a new log later.", "getData", "Download")}</div>
   <label class="f">Type ${esc(S.me)} to confirm<input id="g-name" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="40"></label>
   <p class="auth-msg bad" id="accMsg" role="alert" hidden></p></div>
  <div class="df"><button type="button" class="btn ghost" id="openAcc">${S.guest ? "Keep this log" : "Keep my account"}</button><button type="button" class="btn danger" id="saveGone" disabled>${S.guest ? "Delete this log" : "Delete my account"}</button></div></form>`);
}
const nameTyped = () => v("g-name").trim().replace(/^@/, "").toLowerCase() === S.me.trim().toLowerCase();
async function deleteAccount(btn){
  if (!nameTyped()) return;
  const label = btn.textContent; btn.disabled = true; btn.textContent = "Deleting…";
  const {error} = await SB.rpc("delete_my_account");
  if (error) { if (!btn.isConnected) return toast(errText(error)); btn.disabled = false; btn.textContent = label; return accWrong(errText(error)); }
  A.gone = S.guest ? "guest" : "account"; A.email = A.who = "";
  closeDlg(); LNLook.keep(); LNDraft.forgetAll(); try { localStorage.removeItem("ln-later"); } catch {}
  await SB.auth.signOut({scope: "local"});   // the log-in is gone on the server, so only this browser has to forget it
}
dlg.addEventListener("input", ev => { if (ev.target.id === "g-name") $("saveGone").disabled = !nameTyped(); });
dlg.addEventListener("keydown", ev => {
  if (ev.key !== "Enter" || !ev.target.matches("#a-line,#d-line,#w-line,#m-place") || ev.isComposing) return;
  ev.preventDefault(); const b = dlg.querySelector("#saveAdd,#saveEdit,#saveWhere,#saveLine"); if (!b.disabled && !b.hidden) b.click();
});
/* Enter saves. Without this it would press the first button in the window, which closes it. */
dlg.addEventListener("keydown", ev => {
  if (ev.key !== "Enter" || !ev.target.matches(".acc input,#l-name,#l-about") || ev.isComposing) return;
  ev.preventDefault(); const btn = dlg.querySelector("#saveName,#saveJoin,#saveMail,#saveNewPass,#saveGone,#saveList"); if (!btn.disabled) btn.click();
});
/* The material of the whole site, saved with the account. Picking one shows it straight away, like light and dark below. */
function matHTML(){
  const now = LNLook.known(DB.prof.page_style), pick = (name, v, on, label, i) => `<label><input type="radio" name="${name}" value="${v}"${on ? " checked" : ""}>${i}${label}</label>`;
  return `<fieldset class="vis"><legend>What should Log Notes look like?</legend>
    <div class="mats">${[["", "Standard", "plain"], ["cloth", "Cloth", "cloth"], ["paper", "Paper", "paper"], ["print", "Print", "print"]].map(([v, l, k]) => pick("p-mat", v, now.look === v, l, `<i class="mat-${k}"></i>`)).join("")}</div></fieldset>
   <fieldset class="vis" id="dyes"${now.look ? "" : " hidden"}>${dyesHTML(now)}</fieldset>
   <p class="empty-note" style="margin:0">With Cloth, Paper or Print, a title’s page takes its color from the cover. Your public page keeps the standard look.</p>`;
}
/* The colors of the material that's picked. */
const dyesHTML = m => m.look ? `<legend>${{cloth: "Cloth", paper: "Paper", print: "Ink"}[m.look]} color</legend>
    <div class="dyes">${Object.entries(LNLook.COLORS[m.look]).map(([k, c]) => `<label><input type="radio" name="p-dye" value="${k}"${m.cloth === k ? " checked" : ""}><i class="dye-${m.look}" style="--dye:${c}"></i>${k[0].toUpperCase() + k.slice(1)}</label>`).join("")}</div>` : "";
const matPicked = () => { const on = n => (dlg.querySelector(`input[name=${n}]:checked`) || {}).value; return LNLook.known({look: on("p-mat"), cloth: on("p-dye")}); };
const matChanged = () => { if (!dlg.querySelector("[name=p-mat]")) return false; const a = matPicked(), b = LNLook.known(DB.prof.page_style); return a.look !== b.look || a.cloth !== b.cloth; };
/* The page's style with another material in it. The standard one isn't written down. */
const withMaterial = (style, m) => { const {look, cloth, ...rest} = style || {}; return {...rest, ...(m.look ? {look: m.look, cloth: m.cloth} : {})}; };
/* Light or dark, kept in this browser. Picking one shows it straight away; closing without saving puts the saved one back. */
function lookHTML(){
  const now = LNLook.saved(), pick = (val, title) => visRadio("p-look", val, now === val, title);
  return `<fieldset class="vis"><legend>Light or dark?</legend><div class="vis-row three">${pick("light", "Light")}${pick("dark", "Dark")}${pick("auto", "Auto")}</div><p class="empty-note" style="margin:10px 0 0">Auto matches your device. Your choice is saved in this browser only.</p></fieldset>`;
}
const lookPicked = () => (dlg.querySelector("input[name=p-look]:checked") || {value: LNLook.saved()}).value;
const settingsChanged = () => visChanged() || matChanged() || lookPicked() !== LNLook.saved();   // another window would lose these
dlg.addEventListener("change", ev => {
  if (ev.target.name === "p-look") LNLook.show(ev.target.value);
  if (!/^p-(mat|dye)$/.test(ev.target.name)) return;
  if (ev.target.name === "p-mat") {   // back on the saved look, its saved color is picked again
    const was = DB.prof.page_style || {}; $("dyes").innerHTML = dyesHTML(LNLook.known(was.look === ev.target.value ? was : {look: ev.target.value}));
  }
  const m = matPicked(); $("dyes").hidden = !m.look;
  if (m.look) LNMove.spread(ev.target.closest("label").querySelector("i"), () => LNLook.wear(m)); else { LNMove.clearCloth(); LNLook.wear(m); }
});
dlg.addEventListener("close", () => { LNMove.clearCloth(); LNLook.show(LNLook.saved()); if (!$("app").hidden) LNLook.wear(LNLook.keptMaterial()); });
/* Whether the window holds a choice that hasn't been saved. */
const visChanged = () => { const x = visVals(); return "Public" in x && (x["Public"] !== !!DB.prof.is_public || (x["Public"] && x["Notes Public"] !== !!DB.prof.notes_public)); };
async function saveSettings(btn){
  const done = () => "sharing" in btn.dataset ? shareDialog() : closeDlg();
  LNLook.save(lookPicked());
  const vis = visChanged(), mat = matChanged();
  if (!vis && !mat) return done();
  const was = DB.prof; btn.disabled = true; btn.textContent = "Saving…";
  try { await saveMember({...(vis ? visVals() : {}), ...(mat ? {"Page Style": withMaterial(was.page_style, matPicked())} : {})}); done(); const said = visSaid(was); if (said) toast(said); }
  catch (err) { toast(errText(err)); btn.disabled = false; btn.textContent = "Save changes"; }
}
function profileDialog(){
  const p = (S.profiles || []).find(x => x["Member"] === S.me) || {}, st = pageStyle(DB.prof.page_style, S.me);
  const pick = (k, title, sw) => `<fieldset class="vis"><legend>${title}</legend><div class="swt">${PAGE[k].map(([v, l]) => `<label><input type="radio" name="s-${k}" value="${v}"${st[k] === v ? " checked" : ""}>${sw(v)}${l}</label>`).join("")}</div></fieldset>`;
  openDlg(`<form method="dialog" data-keep="profile">${dlgHead("Edit profile")}
  <div class="db"><label class="f">About you<textarea id="p-bio" maxlength="240" placeholder="What you play, watch and read. It shows under your name." style="min-height:84px;font-family:var(--type)">${esc(p["Bio"] || "")}</textarea></label>
   <div class="looks"><div id="lookPrev" aria-hidden="true"></div>
    ${pick("tape", "Tape color", v => `<i class="tp" style="background:${TAPES[v] || "linear-gradient(90deg,#77A3D8 0 33%,#7964AE 33% 66%,#DE8F84 66%)"}"></i>`)}
    ${pick("paper", "Card paper", v => `<i class="pa paper-${v}"></i>`)}
    ${pick("ink", "Stamp color", v => `<i class="dot ink-${v}"></i>`)}
    <div class="swt-row"><label class="f">Initials<input id="s-initials" maxlength="2" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(st.initials)}"></label>${pick("shape", "Stamp shape", v => `<i class="dot ${v === "square" ? "sq" : ""}"></i>`)}</div>
    <button type="button" class="lnk under" id="resetLook">Reset card styles</button></div></div>
  <div class="df"><button class="btn ghost" value="cancel">Cancel</button><button type="button" class="btn" id="saveProf">Save profile</button></div></form>`);
  drawLook();
}
/* The choices in the window. Only what differs from the standard look is kept. */
function lookChoices(){
  const out = {}, first = pageStyle({}, S.me).initials, ini = twoLetters(v("s-initials"));
  for (const k in PAGE) { const x = dlg.querySelector(`input[name=s-${k}]:checked`); if (x && x.value !== PAGE[k][0][0]) out[k] = x.value; }
  if (ini && ini !== first) out.initials = ini;
  return withMaterial(out, LNLook.known(DB.prof.page_style));   // the material is picked in Settings, so it stays
}
/* A small copy of the page that follows each choice. */
function drawLook(){
  const st = pageStyle(lookChoices(), S.me), some = [...favEntries(DB.prof.favorites), ...mineAll()].slice(0, 2).map(titleOf);
  $("lookPrev").innerHTML = `<div class="plate-in paper-${st.paper}">${monoHTML(st)}<b class="hi">${esc(S.me)}</b><span class="lp">${(some.length ? some : [null]).map((t, i) => taped(t, i, st)).join("")}</span></div>`;
}
dlg.addEventListener("change", ev => { if (/^s-/.test(ev.target.name)) drawLook(); });
async function saveProfile(btn){
  const bio = v("p-bio").replace(/\s+\n/g, "\n").trim(), kept = LNDraft.key();
  btn.disabled = true; btn.textContent = "Saving…";
  try {
    await saveMember({"Bio": bio, "Page Style": lookChoices()});
    LNDraft.forget(kept); closeDlg(); toast("Profile saved.");
  } catch (err) { toast(errText(err)); btn.disabled = false; btn.textContent = "Save profile"; }
}

/* The window for picking favorites: four spots on top, the whole log below. A title goes into the chosen spot. */
let FV = null;   // {spots: title ids or null, at: the chosen spot, list: the log, best first}
const FAV_SHOWN = 24;
function favsDialog(at){
  const saved = favEntries(DB.prof.favorites), tips = saved.length ? [] : topRated().map(x => x.best).filter(Boolean), score = e => scoreOf(e) ?? -1;
  const ids = (saved.length ? saved : tips).map(e => e["Title ID"]), spots = Array.from({length: FAVS}, (_, i) => ids[i] || null);
  FV = {spots, at: at ?? (saved.length ? 0 : spots.indexOf(null)), list: mineAll().sort((a, b) => score(b) - score(a) || String(b["Finished"] || "").localeCompare(String(a["Finished"] || "")) || titleOf(a)["Title"].localeCompare(titleOf(b)["Title"]))};
  openDlg(`<form method="dialog">${dlgHead("Pick your favorites", tips.length ? "These are your top rated. Change any you like, then save." : DB.prof.is_public ? "Up to four, at the top of your profile and your public page." : "Up to four, at the top of your profile. Your log is private, so only you see them.")}
  <div class="db favpick"><div class="spots" id="favSpots" role="group" aria-label="Your four spots"></div>
   <div class="phd"><p class="lab" id="favSay" aria-live="polite"></p><button type="button" class="lnk" id="favOff">Remove from favorites</button></div>
   <label><span class="sr">Search your log</span><input id="favQ" type="search" placeholder="Search your log" autocomplete="off" enterkeyhint="search"></label>
   ${FV.list.some(e => scoreOf(e) != null) ? `<p class="empty-note" id="favHint">Your highest scores come first.</p>` : ""}
   <div class="favgrid" id="favGrid" role="group" aria-label="Titles in your log"></div><p class="empty-note" id="favMore" role="status"></p></div>
  <div class="df"><button class="btn ghost" value="cancel">Cancel</button><button type="button" class="btn" id="saveFavs">Save favorites</button></div></form>`);
  dlg.classList.add("tall"); drawSpots(); drawFavGrid();
}
function drawSpots(){
  const {spots, at} = FV, name = id => S.titles.get(id)["Title"];
  $("favSpots").innerHTML = spots.map((id, i) => `<button type="button" data-spot="${i}" aria-pressed="${i === at}" aria-label="Spot ${i + 1}: ${id ? esc(name(id)) : "empty"}">${id ? coverBox(S.titles.get(id)) : `<span class="none" aria-hidden="true">${i + 1}</span>`}</button>`).join("");
  $("favSay").textContent = spots[at] ? `Replace ${name(spots[at])} with` : `Pick a title for spot ${at + 1}`;
  $("favOff").hidden = !spots[at];
  dlg.querySelectorAll("[data-fav]").forEach(b => b.setAttribute("aria-pressed", spots.includes(b.dataset.fav)));
}
function drawFavGrid(){
  const q = $("favQ").value.trim().toLowerCase();
  const hits = FV.list.filter(e => { const t = titleOf(e); return !q || [t["Title"], t["Creator"], t["Series"]].some(x => String(x || "").toLowerCase().includes(q)); });
  $("favGrid").innerHTML = hits.slice(0, FAV_SHOWN).map(e => { const t = titleOf(e), id = t["Title ID"]; return `<button type="button" class="pc" data-fav="${esc(id)}" aria-pressed="${FV.spots.includes(id)}">${coverBox(t)}<span class="t">${esc(t["Title"])}</span></button>`; }).join("");
  if ($("favHint")) $("favHint").hidden = !!q;
  $("favMore").textContent = !hits.length ? "No titles match that search." : hits.length > FAV_SHOWN ? `Showing ${FAV_SHOWN} of ${hits.length} titles. Search to find the rest.` : "";
}
/* Tapping a picked title takes it off. Any other goes into the chosen spot, and the next empty spot is up. */
function pickFav(id){
  const had = FV.spots.indexOf(id);
  if (had >= 0) { FV.spots[had] = null; FV.at = had; }
  else { FV.spots[FV.at] = id; const next = FV.spots.indexOf(null); if (next >= 0) FV.at = next; }
  drawSpots();
}
async function saveFavs(btn){
  btn.disabled = true; btn.textContent = "Saving…";
  const had = favEntries(DB.prof.favorites).map(e => e["Entry ID"]);
  try {
    await saveMember({"Favorites": FV.spots.filter(Boolean)}); closeDlg(); toast("Favorites saved.");
    requestAnimationFrame(() => LNMove.tapeDown([...document.querySelectorAll("#v-profile .favrow .pc")].filter(x => !had.includes(x.dataset.open))));   // right after the profile is drawn again
  }
  catch (err) { toast(errText(err)); btn.disabled = false; btn.textContent = "Save favorites"; }
}

/* ----- a copy of the log to keep ----- */
function downloadDialog(){
  openDlg(`<form method="dialog">${dlgHead("Download your log")}
  <div class="db"><fieldset class="vis"><legend>What would you like?</legend><div class="vis-row">
    <label><input type="radio" name="d-kind" value="csv" checked><span><b>Spreadsheet</b><span>One row per title. Opens in Excel, Numbers or Google Sheets.</span></span></label>
    <label><input type="radio" name="d-kind" value="json"><span><b>Full backup</b><span>Everything in one file, including rewatches, goals and lists.</span></span></label></div></fieldset>
   <p class="empty-note" style="margin:0">Keep this file private. It includes your notes and target prices.</p></div>
  <div class="df"><button class="btn ghost" value="cancel">Cancel</button><button type="button" class="btn" id="saveData">Download</button></div></form>`);
}
async function saveData(btn){
  const csv = dlg.querySelector("input[name=d-kind]:checked").value === "csv", id = DB.prof.id;
  btn.disabled = true; btn.textContent = "Preparing…";
  try {
    const [entries, margin_notes, goals, lists, replays, progress_steps, stories, best_of] = await Promise.all([
      allRows(() => SB.from("entries").select("*, titles(*), entry_private(target_price)", EXACT).eq("profile_id", id).order("id")),
      allRows(() => SB.from("margin_notes").select("*, entries!inner(profile_id)", EXACT).eq("entries.profile_id", id).order("id")),
      csv ? [] : allRows(() => SB.from("goals").select("*", EXACT).eq("profile_id", id).order("id")),
      csv ? [] : allRows(() => SB.from("lists").select("*", EXACT).eq("profile_id", id).order("added_at").order("id")),
      csv ? [] : allRows(() => SB.from("replays").select("*, entries!inner(profile_id)", EXACT).eq("entries.profile_id", id).order("id")),
      csv ? [] : allRows(() => SB.from("progress_steps").select("*, entries!inner(profile_id)", EXACT).eq("entries.profile_id", id).order("entry_id").order("saved_at")),
      csv ? [] : allRows(() => SB.from("stories").select("*", EXACT).eq("profile_id", id).order("added_at").order("id")),
      csv ? [] : allRows(() => SB.from("best_of").select("*", EXACT).eq("profile_id", id).order("year"))]);
    const bare = ({entries: _, ...r}) => r, log = {profile: DB.prof, entries, goals, lists, replays: replays.map(bare), margin_notes: margin_notes.map(bare), progress_steps: progress_steps.map(bare), stories, best_of};
    const name = `log-notes-${(S.me.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-").replace(/^-$/, "")}${today()}.${csv ? "csv" : "json"}`;
    LNDownload.save(name, csv ? LNDownload.spreadsheet(log) : LNDownload.backup(log), csv ? "text/csv;charset=utf-8" : "application/json");
    closeDlg(); toast(csv ? "Spreadsheet downloaded." : "Backup downloaded.");
  } catch (err) { toast(errText(err)); btn.disabled = false; btn.textContent = "Download"; }
}
/* ----- bring in a log: pick the app, choose the file, check what was found, add it ----- */
const IMPORTS = {
  "Goodreads": {what: "Books", noun: "book", files: ".csv", how: ["On a computer, open My Books on Goodreads and choose Import and export.", "Choose Export Library, then save the file when its link appears.", "Come back here and choose that file."]},
  "Letterboxd": {what: "Movies", noun: "movie", files: ".zip,.csv", many: true, fills: true, note: "Have separate files instead? Choose any of them, such as ratings.csv or reviews.csv. Movies already in your log get only what’s missing.", how: ["On the Letterboxd website, open Settings, then Data.", "Choose Export Your Data and save the zip file.", "Come back here and choose that file. There’s no need to unzip it."]},
  "MyAnimeList": {what: "Anime and manga", noun: "title", files: ".xml,.gz", many: true, btn: "Choose files", how: ["On the MyAnimeList website, open the export page for your lists.", "Export your anime list, your manga list, or both. Each one is its own file.", "Come back here and choose one or both files."]},
  "Log Notes": {what: "A full backup you downloaded here", noun: "title", files: ".json", how: ["Find the full backup you downloaded from Log Notes. Its name ends in .json.", "Choose that file here."]}
};
const LOOKUPS = {"Movie": 20, "Book": 15, "Anime": 50, "Manga": 50};   // how many titles the look-up takes at once
const chunks = (a, n) => Array.from({length: Math.ceil(a.length / n)}, (_, i) => a.slice(i * n, i * n + n));
let IM = null;   // the import in the open window: {id, source, items, goals, lists}. Closing the window stops it.
dlg.addEventListener("close", () => { IM = null; });
function importDialog(source = "Goodreads"){
  openDlg(`<form method="dialog">${dlgHead("Import your log")}
  <div class="db"><fieldset class="vis"><legend>Where is your log now?</legend><div class="vis-row stack">${Object.entries(IMPORTS).map(([k, x]) =>
    `<label><input type="radio" name="i-from" value="${k}"${k === source ? " checked" : ""}><span><b>${k}</b><span>${x.what}</span></span></label>`).join("")}</div></fieldset></div>
  <div class="df"><button type="button" class="btn ghost" id="openSet">Back</button><button type="button" class="btn" id="impNext">Continue</button></div></form>`);
}
function importSteps(source, problem = ""){
  const x = IMPORTS[source]; IM = null;
  openDlg(`<form method="dialog">${dlgHead("Import from " + source)}
  <div class="db">${problem ? `<p class="imp-bad" role="alert">${esc(problem)}</p>` : ""}<ol class="imp-how">${x.how.map(h => `<li>${h}</li>`).join("")}</ol>
   ${x.note ? `<p style="margin:0">${x.note}</p>` : ""}
   <p class="empty-note" style="margin:0">Nothing is added until you’ve checked it.</p>
   <input type="file" id="impFile" data-from="${source}" accept="${x.files}"${x.many ? " multiple" : ""} hidden></div>
  <div class="df"><button type="button" class="btn ghost" id="impBack" data-from="${source}">Back</button><button type="button" class="btn" id="impPick">${x.btn || "Choose file"}</button></div></form>`);
}
async function importFiles(source, files){
  const im = IM = {id: crypto.randomUUID(), source, noun: IMPORTS[source].noun, items: [], goals: [], lists: [], stories: [], best: []};
  importProgress(im);
  try { Object.assign(im, await LNImport.read(source, files)); }
  catch (err) { if (IM === im) importSteps(source, err.code ? errText(err) : "That file didn’t open. Download it again, then choose the new one."); return; }
  await importMatch(im);
}
function importProgress(im, stopped){
  const n = im.items.filter(x => x.checked).length, all = im.items.length;
  openDlg(`<form method="dialog">${dlgHead("Import from " + im.source)}
  <div class="db"><div><p class="imp-now" role="status">${stopped ? "The look-up stopped" : all ? `Looking up your ${im.noun}s` : "Opening your file"}</p>
    <span class="hl" role="progressbar" aria-label="Looked up" aria-valuemin="0" aria-valuemax="${all}" aria-valuenow="${n}"><i style="width:${all ? n / all * 100 : 0}%"></i></span>
    ${all ? `<p class="empty-note" style="margin:10px 0 0">${n} of ${all}</p>` : ""}</div>
   <p class="empty-note" style="margin:0">${stopped ? `${esc(stopped)} Nothing has been added yet.` : "Keep this window open. A long list can take a few minutes."}</p></div>
  <div class="df"><button class="btn stay" value="cancel">Cancel</button>${stopped ? `<button type="button" class="btn" id="impRetry">Carry on</button>` : ""}</div></form>`);
}
/* Finds each title in the catalog or on the site its details come from. After a problem, it carries on with the ones that are left. */
async function importMatch(im){
  importProgress(im);
  try {
    if (im.source === "Log Notes") await matchBackup(im);
    else for (const media of Object.keys(LOOKUPS)) for (const some of chunks(im.items.filter(x => x.media === media && !x.checked), LOOKUPS[media])) {
      const got = await lookupBatch(im, media, some);
      if (IM !== im) return;
      some.forEach((x, i) => Object.assign(x, got[i], {checked: true}));
      importProgress(im);
    }
  } catch (err) { if (IM === im) importProgress(im, errText(err)); return; }
  if (IM === im) importCheck(im);
}
async function lookupBatch(im, media, some){
  const items = some.map(({title, year, author, isbn, malId}) => ({title, year, author, isbn, malId}));
  for (let tries = 1; ; tries++) {
    const {data, error} = await SB.functions.invoke("lookup", {body: {media, items}});
    if (IM !== im || (data && data.results)) return data && data.results;
    if (tries === 5) throw {code:"tool_error", message:"The look-up isn’t answering. Try again in a few minutes."};
    if (error) console.warn("lookup", error);
    await wait(data && data.wait ? data.wait * 1000 : tries * 2000);
  }
}
/* A backup already has every detail, so its titles only need finding in the catalog. */
async function matchBackup(im){
  const find = async (column, items, value) => (await Promise.all(chunks(items, 100).map(async some => {
    const {data, error} = await SB.from("titles").select("id,media_type,source,source_id").in(column, some.map(value)); if (error) throw error; return data;
  }))).flat();
  const have = new Set((await find("id", im.items, x => x.titleId)).map(t => t.id)), left = im.items.filter(x => !have.has(x.titleId) && x.row.source_id);
  const same = new Map((await find("source_id", left, x => x.row.source_id)).map(t => [sourceKey(t), t.id]));
  im.items.forEach(x => { x.match = {id: have.has(x.titleId) ? x.titleId : same.get(sourceKey(x.row))}; });
}
const sourceKey = t => [t.media_type, t.source, t.source_id].join("|");

/* Letterboxd keeps scores, reviews and dates in files of their own, so they can arrive one at a time.
   This is what the file has that a finished title in the log is still missing, or null if there's nothing. */
function importGaps(im, x, e){
  const f = x.entry, runs = x.runs || [], fields = {};
  if (!IMPORTS[im.source].fills || f.status !== "Finished" || e["Status"] !== "Finished") return null;
  if (f.review && !e["Review"]) fields.review = f.review;
  if (f.rating != null && !newestScore(e)) fields.rating = f.rating;
  if (f.review_date && !e["Review Date"] && (fields.review || fields.rating)) fields.review_date = f.review_date;
  if (f.finished && !e["Finished"]) fields.finished = f.finished;
  const again = runs.length && !runsOf(e).length && (!e["Finished"] || e["Finished"] < runs[0].finished) ? runs : [];
  return again.length || Object.keys(fields).length ? {id: e["Entry ID"], fields, runs: again.map(r => ({...r, id: rid("r-", 6), entry_id: e["Entry ID"]}))} : null;
}
const andList = a => a.length > 1 ? a.slice(0, -1).join(", ") + " and " + a[a.length - 1] : a.join("");
const gapParts = items => [["review", "review"], ["rating", "score"], ["finished", "watch date"], ["runs", "rewatch", "rewatches"]]
  .map(([k, ...names]) => [items.reduce((n, x) => n + (k === "runs" ? x.gets.runs.length : k in x.gets.fields ? 1 : 0), 0), ...names]).filter(([n]) => n).map(p => plural(...p));

/* Sorts what was found: added as it is, needs a choice, already in the log (with or without something missing), in the file twice, or not found. */
function importSort(im){
  const log = new Map(S.entries.map(e => [e["Title ID"], e])), taken = new Set();
  const key = (x, m) => m.id || (m.sourceId ? m.sourceId : x.titleId);
  [...im.items].sort((a, b) => (b.entry.status === "Finished") - (a.entry.status === "Finished")).forEach(x => {   // of two copies, the finished one is kept
    const pick = x.choices && x.picked != null ? x.choices[x.picked] : null, m = x.match || pick, mine = m && log.get(m.id);
    /* A choice that's in the log settles it only if it has the name in the file. Otherwise it may just be another book by the same author. */
    const known = (x.choices || []).filter(c => log.has(c.id)), same = known.some(c => simple(c.title) === simple(x.title));
    x.use = x.gets = null;
    if (mine) { x.gets = taken.has(m.id) ? null : importGaps(im, x, mine); x.kind = x.gets ? "fill" : "have"; taken.add(m.id); }
    else if (same && !known.some(c => importGaps(im, x, log.get(c.id)))) x.kind = "have";
    else if (x.choices && !pick) x.kind = "pick";
    else if (!m) x.kind = "none";
    else if (taken.has(key(x, m))) x.kind = "twice";
    else { taken.add(key(x, m)); x.kind = x.choices ? "pick" : "ready"; x.use = m; }
  });
  return kind => im.items.filter(x => x.kind === kind);
}
function addLabel(im){
  const n = im.items.filter(x => x.use).length, fill = im.items.filter(x => x.gets), parts = gapParts(fill);
  if (n) return `Add ${plural(n, im.noun)}${fill.length ? `, update ${fill.length}` : ""}`;
  return fill.length ? parts.length === 1 ? `Add ${parts[0]}` : `Update ${plural(fill.length, im.noun)}` : alsoIn(im) ? `Add ${alsoIn(im)}` : "Nothing to add";
}
/* What a backup has besides titles, in words. */
const alsoIn = im => andList([im.goals.length && plural(im.goals.length, "goal"), im.lists.length && plural(im.lists.length, "list"), im.stories.length && plural(im.stories.length, "linked story", "linked stories"), im.best.length && plural(im.best.length, "best of the year", "bests of the year")].filter(Boolean));
const nothingToAdd = im => !im.items.some(x => x.use || x.gets) && !alsoIn(im);
function importCheck(im){
  const have = S.goals.map(goalKey); im.goals = im.goals.filter(g => !have.includes(goalKey(fromRow(G_MAP, g))));
  const named = S.lists.map(l => fold(l.name)); im.lists = im.lists.filter(l => !named.includes(fold(l.name)));   // one with the same name stays as it is
  im.best = im.best.filter(x => !DB.bes.some(y => y.year === x.year)); im.stories = im.stories.filter(x => !DB.sto.some(y => y.titles.some(t => x.titles.includes(t))));
  const of = importSort(im), pick = of("pick"), none = of("none"), fill = of("fill"), inLog = new Set(S.entries.map(e => e["Title ID"]));
  const count = (n, text) => n ? `<div class="imp-n"><b>${n}</b><span>${text}</span></div>` : "";
  openDlg(`<form method="dialog">${dlgHead("Check your import")}
  <div class="db"><p style="margin:0">We found <b>${plural(im.items.length, im.noun)}</b> in your file.</p>
   <div>${count(of("ready").length, "ready to add")}
    ${count(pick.length, pick.length === 1 ? "needs you to pick the right one" : "need you to pick the right one")}
    ${count(fill.length, `already in your log. ${fill.length === 1 ? "It gets" : "They get"} only what’s missing: ${andList(gapParts(fill))}.`)}
    ${count(of("have").length, of("have").length === 1 ? "already in your log, so it stays as it is" : "already in your log, so they stay as they are")}
    ${count(of("twice").length, "listed more than once in your file. Each title is added once.")}
    ${count(none.length, "not found. You can add " + (none.length === 1 ? "it" : "them") + " by hand later.")}
    ${count(im.goals.length, im.goals.length === 1 ? "goal to add too" : "goals to add too")}
    ${count(im.lists.length, im.lists.length === 1 ? "list to add too" : "lists to add too")}</div>
   ${none.length ? `<details><summary>See what wasn’t found</summary><ul class="imp-none">${none.map(x => `<li>${esc(x.title)}${x.year ? ` (${esc(x.year)})` : ""}</li>`).join("")}</ul></details>` : ""}
   ${pick.map(x => { const i = im.items.indexOf(x), card = (v, b, d) => `<label><input type="radio" name="i-pick-${i}" data-item="${i}" value="${v}"><span><b>${b}</b>${d ? `<span>${d}</span>` : ""}</span></label>`;
     return `<fieldset class="vis"><legend>Which ${im.noun} is ${esc(x.title)}${x.year ? ` (${esc(x.year)})` : ""}?</legend><div class="vis-row">${x.choices.map((c, n) => card(n, esc(c.title), esc([c.year, c.creator].filter(Boolean).join(", ") + (inLog.has(c.id) ? " (already in your log)" : "")))).join("")}${card("", "None of these", "Leave it out")}</div></fieldset>`; }).join("")}</div>
  <div class="df"><button class="btn ghost" value="cancel">Cancel</button><button type="button" class="btn" id="impAdd"${nothingToAdd(im) ? " disabled" : ""}>${addLabel(im)}</button></div></form>`);
}
function importPick(input){
  IM.items[input.dataset.item].picked = input.value === "" ? null : Number(input.value);
  importSort(IM);
  const b = dlg.querySelector("#impAdd"); b.textContent = addLabel(IM); b.disabled = nothingToAdd(IM);
}
const goalKey = g => [g["Year"], g["Goal Type"], g["Media Type"], g["Target"], g["Details"], g["Goal"]].join("|");

/* Every row here is skipped if it's already saved, so no row in the log is replaced and a stopped import can simply be run again. */
async function saveNew(table, rows, conflict){
  for (const some of chunks(rows, 200)) {
    const {error} = await SB.from(table).upsert(some, {onConflict: conflict, ignoreDuplicates: true, defaultToNull: false});
    if (error) throw error;
  }
}
async function importTitles(use){
  const fresh = use.filter(x => !x.use.id);
  const rows = fresh.map(({titleId, row, media, series, order, use: d}) => ({id: titleId || rid("", 16), created_by: S.uid, ...(row || {title: d.title, media_type: media, creator: d.creator, year: d.year, release_date: d.releaseDate, genres: d.genres,
    series: d.series || series, series_order: order ?? d.order, total: d.total, unit: d.unit, length_source: d.lengthSource, source: d.source, source_id: d.sourceId, cover_url: d.coverUrl})}));
  await saveNew("titles", rows.filter(r => r.source_id), "media_type,source,source_id");
  await saveNew("titles", rows.filter(r => !r.source_id), "id");
  /* Someone else may have added the same title in the meantime, so ask which rows are really there. */
  const ids = new Map();
  for (const some of chunks(rows.filter(r => r.source_id), 100)) {
    const {data, error} = await SB.from("titles").select("id,media_type,source,source_id").in("source_id", some.map(r => r.source_id));
    if (error) throw error;
    data.forEach(t => ids.set(sourceKey(t), t.id));
  }
  fresh.forEach((x, i) => { x.use.id = rows[i].source_id ? ids.get(sourceKey(rows[i])) : rows[i].id; });
}
/* A title already in the log gets only the parts that are still blank, even if it was changed on another device in the meantime. */
async function importFill(fill){
  for (const some of chunks(fill.filter(x => !x.filled), 10)) await Promise.all(some.map(async x => {
    const {id, fields} = x.gets, names = Object.keys(fields);
    if (names.length) {
      const {data, error} = await names.reduce((q, k) => q.is(k, null), SB.from("entries").update(fields).eq("id", id)).select("id");
      if (error) throw error;
      if (!data.length) return;
    }
    x.filled = true;
  }));
  await saveNew("replays", fill.filter(x => x.filled).flatMap(x => x.gets.runs), "entry_id,run_no");
}
async function importAdd(btn){
  const im = IM, use = im.items.filter(x => x.use), fill = im.items.filter(x => x.gets), by = {profile_id: DB.prof.id, import_id: im.id};
  im.at = im.at || new Date().toISOString();
  btn.disabled = true; btn.textContent = "Adding…"; dlg.querySelectorAll("[data-item]").forEach(x => { x.disabled = true; });
  try {
    await importTitles(use);
    await saveNew("entries", use.map(x => {
      const e = x.entry, d = x.use, days = daysUntil(d.releaseDate); x.id = x.id || rid("e-", 6);
      return {...e, id: x.id, title_id: d.id, ...by, imported_at: im.at,
        ...(e.status === "Planned" && (d.releaseDate === "TBA" || days > 0) ? {status: "Coming Soon"} : {}),
        ...(e.status === "Finished" && d.total ? {progress: d.total} : {})};   // sites count chapters differently, and finished means all of it
    }), "profile_id,title_id");
    const added = new Set((await allRows(() => SB.from("entries").select("id", EXACT).eq("profile_id", by.profile_id).eq("import_id", im.id).order("id"))).map(r => r.id)), mine = use.filter(x => added.has(x.id));
    await saveNew("replays", mine.flatMap(x => (x.runs || []).map(r => ({...r, entry_id: x.id}))), "entry_id,run_no");
    await saveNew("margin_notes", mine.flatMap(x => (x.lines || []).map(n => ({...n, id: n.id = n.id || rid("n-", 6), entry_id: x.id}))), "id");
    await saveNew("progress_steps", mine.flatMap(x => (x.steps || []).map(s => ({...s, entry_id: x.id}))), "entry_id,saved_at");
    await saveNew("entry_private", mine.filter(x => x.price != null).map(x => ({entry_id: x.id, target_price: x.price})), "entry_id");
    await saveNew("goals", im.goals.map(g => ({...g, id: g.id = g.id || rid("g-", 6), ...by})), "id");
    const now = new Map(im.items.map(x => [x.titleId, x.match && x.match.id]));   // a title can have another id in the catalog by now
    await saveNew("lists", im.lists.map(l => ({...l, id: l.id = l.id || rid("l-", 6), titles: [...new Set(l.titles.map(t => now.get(t) || t))], ...by})), "id");
    /* A title here that already has a story of its own keeps that one, and so does a year that already has its list. */
    const told = new Set(DB.sto.flatMap(x => x.titles));
    im.told = im.stories.map(x => ({id: x.id = x.id || rid("s-", 6), profile_id: by.profile_id, titles: [...new Set(x.titles.map(t => now.get(t) || t))]})).filter(x => x.titles.length > 1 && !x.titles.some(t => told.has(t))); await saveNew("stories", im.told, "id");
    im.years = im.best.filter(x => !DB.bes.some(y => y.year === x.year)).map(x => ({...x, profile_id: by.profile_id, picks: x.picks.map(p => ({...p, id: now.get(p.id) || p.id}))})); await saveNew("best_of", im.years, "profile_id,year");
    await importFill(fill);
    const filled = fill.filter(x => x.filled), parts = gapParts(filled);
    im.added = mine.length;
    im.done = mine.length ? `${plural(mine.length, im.noun)} added${filled.length ? `, ${filled.length} updated` : ""}` : parts.length === 1 ? `${parts[0]} added`
      : filled.length ? `${plural(filled.length, im.noun)} updated` : alsoIn(im) ? `${alsoIn(im)} added` : `0 ${im.noun}s added`;
    await saved();
    if (IM === im) importDone(im); else toast(`${im.done}.`, () => undoImport(im));
  } catch (err) {
    toast("The import stopped partway: " + errText(err));
    if (IM === im) { btn.disabled = false; btn.textContent = "Carry on"; }
  }
}
function importDone(im){
  const filled = im.items.filter(x => x.filled), one = filled.length === 1;
  openDlg(`<form method="dialog">${dlgHead(im.done)}
  <div class="db">${filled.length ? `<p style="margin:0">${plural(filled.length, im.noun)} already in your log got what ${one ? "it was" : "they were"} missing: ${andList(gapParts(filled))}. Nothing else about ${one ? "it" : "them"} changed.</p>` : ""}
   ${im.added || !filled.length ? `<p style="margin:0">Scores and dates came with ${filled.length ? "the new ones" : "them"} wherever your file had them.</p>` : ""}
   <p class="empty-note" style="margin:0">Changed your mind? Undo removes only what this import added.</p></div>
  <div class="df"><button type="button" class="btn ghost" id="impUndo">Undo import</button><button class="btn" value="cancel">Done</button></div></form>`);
}
async function undoImport(im, btn){
  if (btn) { btn.disabled = true; btn.textContent = "Undoing…"; }
  try {
    for (const table of ["entries", "goals", "lists"]) { const {error} = await SB.from(table).delete().eq("profile_id", DB.prof.id).eq("import_id", im.id); if (error) throw error; }
    if (im.told.length) { const {error} = await SB.from("stories").delete().in("id", im.told.map(x => x.id)); if (error) throw error; }
    if (im.years.length) { const {error} = await SB.from("best_of").delete().eq("profile_id", DB.prof.id).in("year", im.years.map(x => x.year)); if (error) throw error; }
    const filled = im.items.filter(x => x.filled);
    for (const some of chunks(filled.flatMap(x => x.gets.runs.map(r => r.id)), 100)) { const {error} = await SB.from("replays").delete().in("id", some); if (error) throw error; }
    for (const some of chunks(filled.filter(x => Object.keys(x.gets.fields).length), 10)) await Promise.all(some.map(async x => {
      const {error} = await SB.from("entries").update(Object.fromEntries(Object.keys(x.gets.fields).map(k => [k, null]))).eq("id", x.gets.id);
      if (error) throw error;
      x.filled = false;
    }));
    await saved(); closeDlg(); toast("Import undone.");
  } catch (err) { toast(errText(err)); if (btn) { btn.disabled = false; btn.textContent = "Undo import"; } }
}

/* ----- what's next: a drawn card with things to carry on with, things from the queue, and something new ----- */
const TIMES = [["tonight", "Tonight"], ["weekend", "This weekend"], ["long", "Long haul"]];
let WN = {time: "weekend", media: "All", turn: 0, going: [], planned: [], fresh: []};
/* A rough number of hours left, or null if the length isn't known. An anime episode counts as 24 minutes, a TV episode as 45, a manga chapter as 10 and a page of a book as a minute and a half. A book that is still counted in chapters gets half an hour for each. */
const HOURS = {"Movie": 1 / 60, "TV Series": .75, "Anime": .4, "Manga": 1 / 6, "Book": .025};
function hoursLeft(t, e){
  const at = (e && e["Progress"]) || 0;
  if (t["Media Type"] === "Video Game") { const h = t["Hours (Main)"]; return h ? Math.max(0, e && inHours(e, t) ? h - at : h * (1 - at / 100)) : null; }
  const end = outNow(t) || t["Total"];
  return end ? Math.max(0, end - at) * (t["Media Type"] === "Book" && progUnit(t) === "chapters" ? .5 : HOURS[t["Media Type"]]) : null;
}
/* Tonight: about four hours or less, something already started, or something that comes in episodes or chapters. This weekend: up to 20 hours. Long haul: 12 or more. */
function fitsTime(time, t, e){
  const h = hoursLeft(t, e), m = t["Media Type"], started = !!e && e["Status"] === "In Progress";
  if (time === "tonight") return started || CAUGHT_UP.includes(m) || (h == null ? m !== "Book" : h <= 4);
  if (time === "weekend") return h == null || h <= 20;
  return h == null ? m !== "Movie" : h >= 12;
}
const kindOf = t => { const m = t["Media Type"], n = m === "Video Game" ? "game" : NOUN[m] || "title", len = lengthText(t); return n[0].toUpperCase() + n.slice(1) + (len !== "—" ? ", " + len[0].toLowerCase() + len.slice(1) : ""); };

/* Something new comes from the shared catalog, picked by what this person liked: a score of 8 or more, or recommended. */
const SAME = {"Movie": "Same director as", "TV Series": "Same creator as", "Video Game": "From the makers of", "Book": "Same author as", "Manga": "Same creator as", "Anime": "Same studio as"};
async function freshPicks(time, media){
  const own = mineAll(), scoreOf = e => (newestScore(e) || {score: 0}).score, loved = own.filter(e => scoreOf(e) >= 8 || e["Recommended"] === "Recommended");
  const liked = (loved.length ? loved : own.filter(e => ["In Progress", "Caught Up", "Finished"].includes(e["Status"]) && !scoreOf(e))).sort((a, b) => scoreOf(b) - scoreOf(a)).slice(0, 40).map(e => ({e, t: titleOf(e), genres: list(titleOf(e)["Genres"])}));
  const kinds = media === "All" ? MEDIA.slice(1).map(m => m[0]) : [media], names = k => [...new Set(liked.map(x => x.t[k]).filter(n => n && !n.includes('"')))];
  const ask = () => SB.from("titles").select("*").in("media_type", kinds).limit(100), from = rid("", 1);   // ids are random, so starting partway gives other titles each time
  const [series, makers, genres] = [names("Series"), names("Creator"), [...new Set(liked.flatMap(x => x.genres))].filter(g => !/["{}\\]/.test(g))];
  const got = await Promise.all([series.length && ask().in("series", series), makers.length && ask().in("creator", makers),
    ...(genres.length ? [ask().overlaps("genres", genres).gte("id", from).order("id"), ask().overlaps("genres", genres).lt("id", from).order("id", {ascending: false})] : [ask().gte("id", from).order("id"), ask().lt("id", from).order("id", {ascending: false})])].filter(Boolean));
  for (const r of got) if (r.error) throw r.error;
  const have = new Set(own.map(e => e["Title ID"])), picks = new Map();
  got.flatMap(r => r.data).forEach(row => {
    const t = fromRow(T_MAP, row), out = t["Release Date"];
    if (have.has(row.id) || picks.has(row.id) || out === "TBA" || daysUntil(out) > 0 || !fitsTime(time, t)) return;
    DB.tit.set(row.id, DB.tit.get(row.id) || t);
    let best = {rank: 0, why: "Something different to try"};
    liked.forEach(x => {
      const s = scoreOf(x.e), shared = list(t["Genres"]).filter(g => x.genres.includes(g)).length, name = x.t["Title"];
      const [rank, why] = t["Series"] && t["Series"] === x.t["Series"] ? [30, `Same series as ${name}`] : t["Creator"] && t["Creator"] === x.t["Creator"] && t["Media Type"] === x.t["Media Type"] ? [20, `${SAME[t["Media Type"]]} ${name}`]
        : shared ? [shared * 3 + (t["Media Type"] === x.t["Media Type"] ? 2 : 0), s ? `Because you rated ${name} ${s}/10` : x.e["Recommended"] === "Recommended" ? `Because you recommended ${name}` : `Because you logged ${name}`] : [0, ""];
      if (rank && rank + s / 10 > best.rank) best = {rank: rank + s / 10, why};
    });
    picks.set(row.id, {id: row.id, ...best});
  });
  return [...picks.values()].sort((a, b) => b.rank - a.rank).slice(0, 12);
}
function nextDialog(btn){
  openDlg(`<form method="dialog" class="wn">${dlgHead("What’s next?")}
  <div class="db"><div><p class="lab">How much time do you have?</p>${seg("wtime", TIMES, WN.time)}</div>
   <div><p class="lab">What are you in the mood for?</p>${seg("wmed", MEDIA.map(([k, l]) => [k, k === "All" ? "Anything" : l]), WN.media)}</div></div>
  <div class="df"><button class="btn ghost" value="cancel">Cancel</button><button type="button" class="btn" id="wnDraw">Draw a card</button></div></form>`);
  if (btn) pullCard(btn, "What’s next?");
}
async function drawCard(btn){
  const time = segVal("wtime"), media = segVal("wmed"), fits = e => (media === "All" || titleOf(e)["Media Type"] === media) && fitsTime(time, titleOf(e), e), ids = l => l.filter(fits).map(e => e["Entry ID"]);
  btn.disabled = true; btn.textContent = "Drawing…";
  const now = WN = {time, media, turn: 0, going: ids(deskOf(mineAll())), planned: ids(queueOf(mineAll())), fresh: []};
  try { now.fresh = await freshPicks(time, media); } catch (err) { console.warn("suggestions", err); }   // the rest of the card works without them
  if (WN === now && btn.isConnected) { cardDialog(); deal(); }
}
/* What this turn of the card shows. Drawing again moves on to the next ones, and starts over at the end. */
const shareOf = () => { const known = Math.min(2, WN.going.length) + Math.min(2, WN.planned.length); return {going: 2, planned: 2, fresh: known < 4 ? 2 : 1}; };
const drawn = k => { const l = WN[k], n = Math.min(shareOf()[k], l.length); return Array.from({length: n}, (_, i) => l[(WN.turn * n + i) % l.length]); };
function cardDialog(){
  const first = queueOf(mineAll())[0], logged = id => mineAll().find(e => e["Title ID"] === id);
  const row = (t, meta, acts) => `<li><span class="th">${thumbHTML(t)}</span><span class="tx"><b>${esc(t["Title"])}</b><small>${esc(meta)}</small></span><span class="acts">${acts}</span></li>`;
  const put = (e, attr) => e && e === first ? `<span class="stamp">First in Up next</span>` : `<button type="button" class="btn stay" ${attr}>Put first in Up next</button>`;
  const groups = [
    ["Keep going", drawn("going").map(byId).filter(Boolean).map(e => row(titleOf(e), `${kindOf(titleOf(e)).split(",")[0]}, ${deskSaid(e).toLowerCase()}`, `<button type="button" class="btn act" data-open="${esc(e["Entry ID"])}" data-shut>Continue</button>`))],
    ["From your list", drawn("planned").map(byId).filter(Boolean).map(e => row(titleOf(e), kindOf(titleOf(e)), `${put(e, `data-first="${esc(e["Entry ID"])}"`)}<button type="button" class="btn act" data-begin="${esc(e["Entry ID"])}">Start it</button>`))],
    ["Something new?", drawn("fresh").map(p => row(DB.tit.get(p.id), `${kindOf(DB.tit.get(p.id))}. ${p.why}`, put(logged(p.id), `data-firstnew="${esc(p.id)}"`)))]].filter(g => g[1].length);
  const more = ["going", "planned", "fresh"].some(k => WN[k].length > shareOf()[k]);
  openDlg(`<form method="dialog" class="wn">${dlgHead("Your card", `${TIMES.find(x => x[0] === WN.time)[1]}, ${WN.media === "All" ? "anything" : mediaWord(WN.media)}`)}
  <div class="db">${groups.map(([h, l]) => `<section><h4>${h}</h4><ul class="wn-l">${l.join("")}</ul></section>`).join("") || `<p class="type" style="margin:0">Nothing fits that yet. Try more time or another medium.</p>`}</div>
  <div class="df"><button type="button" class="btn ghost first" id="wnAsk">Change my answers</button><button class="btn stay" value="cancel">Close</button>${more ? `<button type="button" class="btn" id="wnAgain">Draw again</button>` : ""}</div></form>`);
}
const deal = () => { dlg.classList.remove("deal"); void dlg.offsetWidth; dlg.classList.add("deal"); };
dlg.addEventListener("close", () => dlg.classList.remove("deal"));

/* ----- the queue: planned titles in the order the person chose, then by when they were added -----
   Titles from before the queue window may still have a priority. It can't be set any more, but it keeps their place until they're moved. */
const PRIO = {"High": 0, "Medium": 1, "Low": 2};
const deskOf = (all, also) => all.filter(e => e["Status"] === "In Progress" || e["Entry ID"] === also).sort((a, b) => String(b["Started"]).localeCompare(String(a["Started"])));
const queueOf = all => all.filter(e => e["Status"] === "Planned").sort((a, b) => (a["Up Next"] ?? Infinity) - (b["Up Next"] ?? Infinity) || (PRIO[a["Priority"]] ?? 3) - (PRIO[b["Priority"]] ?? 3) || String(a["Added"]).localeCompare(String(b["Added"])));
/* Numbers the queue from the top, as far down as the order was chosen by hand. The rest keeps sorting itself. */
async function saveQueue(ids, changed){
  const chosen = ids.findLastIndex(id => { const e = byId(id); return e && e["Up Next"] != null; });
  const {error} = await SB.rpc("save_queue", {ids: ids.slice(0, Math.max(changed, chosen) + 1)});
  if (error) throw error;
  await saved();
}
async function putFirst(btn, id, titleId){
  btn.disabled = true; btn.textContent = "Moving…";
  try {
    if (titleId) { id = rid("e-", 6); await appendRow("Library", {"Entry ID": id, "Member": S.me, "Title ID": titleId, "Status": "Planned", "Added": new Date().toISOString()}); }
    await saveQueue([id, ...queueOf(mineAll()).map(e => e["Entry ID"]).filter(x => x !== id)], 0);
    if (btn.isConnected) cardDialog();
    toast(`“${titleOf(byId(id))["Title"]}” is first in Up next.`);
  } catch (err) { toast(errText(err)); if (btn.isConnected) cardDialog(); }
}
async function beginTitle(btn){
  const e = byId(btn.dataset.begin), id = e["Entry ID"], back = {"Status": e["Status"], "Started": e["Started"], "Up Next": e["Up Next"]};
  const said = btn.textContent; if (btn === document.activeElement && $("v-home").contains(btn)) startedHere = id;
  btn.disabled = true; btn.textContent = "Starting…";
  try {
    await updateRow("Library", id, {"Status": "In Progress", "Started": e["Started"] || today(), "Up Next": null});
    closeDlg(); toast(`“${titleOf(e)["Title"]}” is on the desk.`, () => updateRow("Library", id, back).catch(err => toast(errText(err))));
  } catch (err) { startedHere = ""; toast(errText(err)); btn.disabled = false; btn.textContent = said; }
}
const queueRows = () => [...dlg.querySelectorAll(".qlist>li")];
let QU = null;   // the open queue window: how far down the order has changed, and the save that is due
function queueDialog(){
  const next = queueOf(mineAll()), grip = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 4h12M2 8h12M2 12h12"/></svg>`;
  openDlg(`<form method="dialog">${dlgHead("Your whole queue", "Drag a title by its handle to change its place. With a keyboard, use the arrow keys on a handle.")}
  <div class="db"><ol class="qlist">${next.map((e, i) => { const t = titleOf(e); return `<li data-entry="${esc(e["Entry ID"])}"><button type="button" class="grip" data-name="${esc(t["Title"])}" aria-label="Move ${esc(t["Title"])}, number ${i + 1}">${grip}</button><span class="no">${i + 1}</span><span class="th">${thumbHTML(t)}</span><span class="tx"><b>${esc(t["Title"])}</b><small>${esc(kindOf(t))}</small></span></li>`; }).join("")}</ol><p class="sr" role="status" id="qSaid"></p></div>
  <div class="df"><button type="button" class="btn" id="qDone">Done</button></div></form>`);
  QU = {changed: -1, due: 0};
}
function moveRow(li, to){
  const all = queueRows(), from = all.indexOf(li); if (to === from || to < 0 || to >= all.length) return;
  li.parentElement.insertBefore(li, all[to + (to > from ? 1 : 0)] || null);
  queueRows().slice(Math.min(from, to), Math.max(from, to) + 1).forEach((x, i) => { const n = Math.min(from, to) + i + 1, g = x.querySelector(".grip"); x.querySelector(".no").textContent = n; g.setAttribute("aria-label", `Move ${g.dataset.name}, number ${n}`); });
  $("qSaid").textContent = `${li.querySelector(".grip").dataset.name} is now number ${to + 1} of ${all.length}.`;
  QU.changed = Math.max(QU.changed, to); QU.ids = queueRows().map(x => x.dataset.entry);
  clearTimeout(QU.due); QU.due = setTimeout(flushQueue, 700);
}
let queueSaves = Promise.resolve();   // one at a time, so an older order can't land after a newer one
function flushQueue(){
  if (!QU || QU.changed < 0) return;
  const {ids, changed} = QU; clearTimeout(QU.due); QU.changed = -1;
  queueSaves = queueSaves.then(() => saveQueue(ids, changed)).catch(err => { toast("The new order wasn’t saved: " + errText(err)); });
}
dlg.addEventListener("close", () => { flushQueue(); QU = null; });
/* Dragging: the picked-up row follows the finger or mouse, the others make room, and the list changes when it is let go. */
function dragRow(ev, li){
  const box = dlg.querySelector(".db"), all = queueRows(), from = all.indexOf(li), high = li.offsetHeight, mids = all.map(x => x.offsetTop + x.offsetHeight / 2);
  const y0 = ev.clientY, top0 = box.scrollTop, pointer = ev.pointerId; let y = y0, to = from, tick = 0;
  const place = () => {
    const by = Math.max(mids[0] - mids[from], Math.min(mids[mids.length - 1] - mids[from], y - y0 + box.scrollTop - top0)), at = mids[from] + by, was = to;
    while (to < all.length - 1 && at > (to >= from ? mids[to + 1] - high / 2 : mids[to] + high / 2)) to++;
    while (to > 0 && at < (to <= from ? mids[to - 1] + high / 2 : mids[to] - high / 2)) to--;
    for (let i = Math.min(from, to, was); i <= Math.max(from, to, was); i++) if (i !== from) all[i].style.transform = i > from && i <= to ? `translateY(${-high}px)` : i < from && i >= to ? `translateY(${high}px)` : "";
    li.style.transform = `translateY(${by}px)`;
  };
  const roll = () => {   // near an edge, the list scrolls along
    if (!li.isConnected || !dlg.open) return drop();
    const r = box.getBoundingClientRect(), pull = y < r.top + 50 ? y - r.top - 50 : y > r.bottom - 50 ? y - r.bottom + 50 : 0;
    if (pull) { box.scrollTop += Math.max(-14, Math.min(14, pull / 3)); place(); }
    tick = requestAnimationFrame(roll);
  };
  const move = e => { if (e.pointerId === pointer) { y = e.clientY; place(); } };
  const drop = e => {
    if (e && e.pointerId !== pointer) return;
    cancelAnimationFrame(tick); removeEventListener("pointermove", move); removeEventListener("pointerup", drop); removeEventListener("pointercancel", drop);
    li.classList.remove("held"); all.forEach(x => { x.style.transform = ""; });
    if (e && e.type === "pointerup" && li.isConnected) moveRow(li, to);
  };
  li.classList.add("held"); li.querySelector(".grip").focus({preventScroll: true});
  addEventListener("pointermove", move); addEventListener("pointerup", drop); addEventListener("pointercancel", drop);
  tick = requestAnimationFrame(roll);
}
dlg.addEventListener("pointerdown", ev => {
  const li = ev.target.closest(".qlist>li"); if (!li || ev.button || (ev.pointerType !== "mouse" && !ev.target.closest(".grip"))) return;   // a finger elsewhere on the row scrolls the list
  ev.preventDefault(); dragRow(ev, li);
});
dlg.addEventListener("keydown", ev => {
  const g = ev.target.closest(".grip"), by = {ArrowUp: -1, ArrowDown: 1}[ev.key]; if (!g || !by) return;
  ev.preventDefault(); const li = g.closest("li"); moveRow(li, queueRows().indexOf(li) + by); g.focus(); li.scrollIntoView({block: "nearest"});
});

/* ----- lists: make one, change it, and put titles on it ----- */
const ARROW = way => `<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${way < 0 ? "M4 11.5 9 6.5l5 5" : "m4 6.5 5 5 5-5"}"/></svg>`;
/* l: the list to change, or nothing for a new one. first: a title id that starts off a new list. The order is in a hidden box, so
   closing the window without saving asks first, and a reload brings it back like the other fields. */
function listDialog(l, first = ""){
  const key = l ? l.id : first ? "new:" + first : "new", pub = !!l && l.is_public;
  openDlg(`<form method="dialog" data-keep="list:${esc(key)}">${dlgHead(l ? "Edit list" : "New list")}
  <div class="db">
   <label class="f">Name<input id="l-name" maxlength="80" autocomplete="off" placeholder="Best of ${thisYear()}" value="${esc(l ? l.name : "")}"></label>
   <label class="f">A line about it (optional)<input id="l-about" maxlength="200" autocomplete="off" value="${esc(l && l.about || "")}"></label>
   <input id="l-ids" hidden value="${esc((l ? l.titles : first ? [first] : []).join(" "))}">
   <div id="l-rows"></div><p class="sr" role="status" id="l-said"></p>
   <label class="keep"><input type="checkbox" id="l-num"${l && l.numbered ? " checked" : ""}><b>Number the titles</b></label>
   <fieldset class="vis"><legend>Who can see this list?</legend><div class="vis-row">${visRadio("l-vis", "me", !pub, "Only you")}${visRadio("l-vis", "any", pub, "Anyone who can see your log")}</div>
    ${DB.prof.is_public ? "" : `<p class="empty-note" style="margin:10px 0 0">Your log is private right now, so only you can see this list either way.</p>`}</fieldset>
  </div>
  <div class="df">${l ? `<button type="button" class="lnk del first" data-dellist="${esc(l.id)}">${TRASH}Remove list</button>` : ""}<button class="btn ghost" value="cancel">Cancel</button><button type="button" class="btn" id="saveList" data-id="${esc(l ? l.id : "")}">${l ? "Save list" : "Create list"}</button></div></form>`);
  drawListRows(); if (!l) $("l-name").focus();
}
const listIds = () => $("l-ids").value.split(" ").filter(Boolean);
function drawListRows(){
  const log = logByTitle(), rows = listIds().map(id => log.get(id)).filter(Boolean);
  $("l-rows").innerHTML = !rows.length ? "" : `<p class="lab">${rows.length > 1 ? "Titles, in order" : "Title"}</p><ol class="lrows">${rows.map((e, i) => { const t = titleOf(e), n = esc(t["Title"]), id = esc(t["Title ID"]);
    return `<li><span class="no">${i + 1}</span><span class="th">${thumbHTML(t)}</span><b>${n}</b><span class="mv"><button type="button" data-lmove="-1" data-id="${id}" aria-label="Move ${n} up"${i ? "" : " disabled"}>${ARROW(-1)}</button><button type="button" data-lmove="1" data-id="${id}" aria-label="Move ${n} down"${i < rows.length - 1 ? "" : " disabled"}>${ARROW(1)}</button><button type="button" data-loff="${id}" aria-label="Take ${n} off the list">×</button></span></li>`; }).join("")}</ol>`;
}
function setListIds(ids, said){
  const box = $("l-ids"); box.value = ids.join(" "); box.dispatchEvent(new Event("input", {bubbles: true})); $("l-said").textContent = said;
}
/* Past the next title that shows. The ones that aren't in the log stay where they are. */
function moveOnList(b){
  const ids = listIds(), id = b.dataset.id, by = Number(b.dataset.lmove), log = logByTitle(), shown = ids.filter(x => log.has(x)), to = shown.indexOf(id) + by, other = shown[to]; if (!other) return;
  const a = ids.indexOf(id), z = ids.indexOf(other); ids[a] = other; ids[z] = id;
  setListIds(ids, `${titleOf(log.get(id))["Title"]} is now number ${to + 1} of ${shown.length}.`);
  const mine = [...dlg.querySelectorAll(`[data-lmove][data-id="${CSS.escape(id)}"]`)], next = mine.find(x => x.dataset.lmove === b.dataset.lmove && !x.disabled) || mine.find(x => !x.disabled);
  if (next) { next.focus({preventScroll: true}); next.closest("li").scrollIntoView({block: "nearest"}); }
}
function takeOff(b){
  const id = b.dataset.loff, at = [...dlg.querySelectorAll("[data-loff]")].indexOf(b);
  setListIds(listIds().filter(x => x !== id), `${titleOf(logByTitle().get(id))["Title"]} is off the list.`);
  const left = dlg.querySelectorAll("[data-loff]"); (left[Math.min(at, left.length - 1)] || $("l-num")).focus();
}
async function saveList(btn){
  const id = btn.dataset.id, name = v("l-name"), said = btn.textContent, kept = LNDraft.key();
  if (!name) { toast("Give the list a name first."); return $("l-name").focus(); }
  const row = {name, about: v("l-about") || null, titles: listIds(), numbered: $("l-num").checked, is_public: dlg.querySelector("[name=l-vis]:checked").value === "any"}, at = id || rid("l-", 6);
  btn.disabled = true; btn.textContent = "Saving…";
  try {
    await listSaves;   // titles just added from the other window are saved first, so they can't land on top of this
    const {data, error} = await (id ? SB.from("lists").update(row).eq("id", id) : SB.from("lists").insert({...row, id: at, profile_id: DB.prof.id})).select("id");
    if (error) throw error;
    if (!data.length) throw {code:"tool_error", message:"This list isn’t here anymore. It may have been removed on another device."};
    LNDraft.forget(kept); await saved(); closeDlg(); S.list = at; setView("list"); toast(id ? "List saved." : "Your list is ready.");
  } catch (err) { toast(errText(err)); btn.disabled = false; btn.textContent = said; }
}
/* Adding and taking off outside that window shows at once and saves one after another, so an older order can't land after a newer one. */
let listSaves = Promise.resolve();
function putOnList(l, titleId, on){
  if (on && l.titles.length >= LIST_MOST) { toast(`A list can have up to ${LIST_MOST.toLocaleString()} titles.`); return false; }
  const was = l.titles, now = l.titles = [...was.filter(x => x !== titleId), ...(on ? [titleId] : [])];
  render();
  listSaves = listSaves.then(async () => {
    const {data, error} = await SB.from("lists").update({titles: l.titles}).eq("id", l.id).select("id");
    if (error) throw error;
    if (!data.length) throw {code:"tool_error", message:"This list isn’t here anymore. It may have been removed on another device."};
    S.lastSave = Date.now(); liveLine();
  }).catch(err => {
    l.titles = l.titles === now ? was : on ? l.titles.filter(x => x !== titleId) : [...l.titles, titleId];   // only this change is taken back
    const box = dlg.querySelector(`[data-onlist="${CSS.escape(l.id)}"][data-id="${CSS.escape(titleId)}"]`); if (box) { box.checked = !on; box.closest("label").querySelector("span span").textContent = listSays(l); }
    render(); drawListAdd(); toast(`${l.name} didn’t change: ${errText(err)}`); });
  return true;
}
const LADD_SHOWN = 40;
let LA = null;   // the open window for adding titles to a list: which list
function listAddDialog(l){
  LA = l.id;
  openDlg(`<form method="dialog">${dlgHead("Add to " + esc(l.name), mineAll().length ? "From the titles in your library" : "Your library is empty. Log a title first, then add it here.")}
  <div class="db ladd">${mineAll().length ? `<input id="laddQ" type="search" aria-label="Find a title" placeholder="Find a title" autocomplete="off" enterkeyhint="search">` : ""}<ul class="wn-l" id="laddRows"></ul><p class="empty-note" id="laddMore" role="status"></p></div>
  <div class="df"><button class="btn" value="cancel">Done</button></div></form>`);
  dlg.classList.add("tall"); drawListAdd();
}
dlg.addEventListener("close", () => { LA = ST2 = null; });
dlg.addEventListener("close", () => { PIC = CV = null; });
dlg.addEventListener("input", ev => { if (ev.target.id === "rpHead") { PIC.heading = ev.target.value; paintPicture(); } if (ev.target.id === "rpFind") drawPictured(); if (ev.target.id === "c-url") typeLink(); });
function drawListAdd(){
  const l = LA && listById(LA), box = $("laddQ"); if (!l || !box) return;
  const q = box.value.trim(), all = q ? findIn(q).titles : mineAll().sort((a, b) => String(b["Added"]).localeCompare(String(a["Added"])));
  $("laddRows").innerHTML = all.slice(0, LADD_SHOWN).map(e => { const t = titleOf(e), on = l.titles.includes(t["Title ID"]);
    return `<li><span class="th">${thumbHTML(t)}</span><span class="tx"><b>${esc(t["Title"])}</b><small>${esc(whatIs(e))}</small></span><button type="button" class="btn${on ? " stay" : " act"}" data-ladd="${esc(t["Title ID"])}" aria-pressed="${on}" aria-label="${on ? "Added" : "Add"}: ${esc(t["Title"])}">${on ? "Added" : "Add"}</button></li>`; }).join("");
  $("laddMore").textContent = !all.length ? "No titles match that search." : all.length > LADD_SHOWN ? `Showing ${LADD_SHOWN} of ${all.length} titles. Search to find the rest.` : "";
}
function flipOnList(b){
  const l = listById(LA), id = b.dataset.ladd; if (!l || !putOnList(l, id, b.getAttribute("aria-pressed") !== "true")) return;
  drawListAdd(); dlg.querySelector(`[data-ladd="${CSS.escape(id)}"]`).focus({preventScroll: true});
}
/* From a title's page: the lists it can go on. Without any lists yet, straight to making one. */
function pickListDialog(e){
  const id = e["Title ID"]; if (!S.lists.length) return listDialog(null, id);
  openDlg(`<form method="dialog">${dlgHead(`Add ${esc(titleOf(e)["Title"])} to a list`)}
  <div class="db onlists">${S.lists.map(l => `<label><input type="checkbox" data-onlist="${esc(l.id)}" data-id="${esc(id)}"${l.titles.includes(id) ? " checked" : ""}><span><b>${esc(l.name)}</b><span>${listSays(l)}</span></span></label>`).join("")}
   <button type="button" class="lnk under" data-newlist="${esc(id)}">New list</button></div>
  <div class="df"><button class="btn" value="cancel">Done</button></div></form>`);
}
function tickList(box){
  const l = listById(box.dataset.onlist); if (!l) return;
  if (!putOnList(l, box.dataset.id, box.checked)) { box.checked = false; return; }
  box.closest("label").querySelector("span span").textContent = listSays(l);
}

/* ----- who you are: a signed-in person without a notebook picks a name ----- */
async function joinDialog(){
  if (!S.uid || S.me) return;
  const name = (S.session && S.session.user.user_metadata && S.session.user.user_metadata.username) || "";
  openDlg(`<form method="dialog" class="acc">${dlgHead("Start your log", "Pick the name your log goes by. Your library, reviews, goals and profile live under it.")}
  <div class="db">
   <div class="af"><label for="j-name">Username</label>${nameBox("j-name", name)}<span class="hint">Letters, numbers and underscores.</span></div>
   ${name ? `<p class="empty-note" style="margin:0">Someone else has “${esc(name)}” now. Try another, or add an initial.</p>` : ""}
   ${S.guest ? `<p class="empty-note" style="margin:0">Guest logs are private, so only you can see this one.</p>` : ""}
   <p class="auth-msg bad" id="accMsg" role="alert" hidden></p></div>
  <div class="df"><button class="btn ghost" value="cancel">Later</button><button type="button" class="btn" id="saveJoin">Start my log</button></div></form>`);
  $("j-name").select();
}
async function saveJoin(btn){
  const name = nameIn("j-name"), pub = !S.guest && !(S.session && S.session.user.user_metadata && S.session.user.user_metadata.is_public === false);
  accWrong(""); btn.disabled = true; btn.textContent = "Starting…";
  let wrong = await nameWrong(name);
  if (!wrong) { const {error} = await SB.from("profiles").insert({user_id: S.uid, username: name, is_public: pub}); wrong = nameErr(error, name); }
  if (wrong) { if (!btn.isConnected) return toast(wrong); btn.disabled = false; btn.textContent = "Start my log"; return accWrong(wrong); }
  await refresh();
  closeDlg(); S.view = "home"; route(); render();
  if (!greet()) toast("Your log is ready. Log your first title!");
}
/* ----- guests: a notebook without an email, kept by adding one ----- */
function paintGuestBar(){
  const bar = $("guestBar"); if (!bar) return;
  bar.hidden = !(S.guest || S.needsPass);
  bar.innerHTML = S.guest
    ? `<span><b>You’re trying Log Notes as a guest.</b> Only this browser can open your log, and it may be deleted after 30 days without a visit. Sign up to keep it.</span><span class="acts"><button class="btn" id="guestLogin">Log in</button><button class="btn act" id="keepBtn">Sign up</button></span>`
    : S.needsPass ? `<span><b>Last step:</b> set a password so you can log in to your log on any device.</span><button class="btn act" id="setPassBtn">Set a password</button>` : "";
}
function keepDialog(){
  openDlg(`<form method="dialog">${dlgHead("Sign up and keep your log", "Add your email. We’ll send a link to confirm it, then you’ll set a password.")}
  <div class="db"><label class="f">Email<input id="k-email" type="email" autocomplete="email" placeholder="you@example.com"></label>
   <p class="empty-note" style="margin:0">Everything you’ve logged stays. Your log stays private until you choose otherwise.</p>${hasAgreed() ? "" : agreeBox()}</div>
  <div class="df"><button class="btn ghost" value="cancel">Not now</button><button type="button" class="btn" id="saveKeep">Send the link</button></div></form>`);
}
/* A guest signs up by adding an email to the log they have. A new account would leave that log behind. Gives back what went wrong, if anything. */
async function keepWith(email){
  const {error} = await SB.auth.updateUser({email, data: {needs_password: true, terms: TERMS}}, {emailRedirectTo: here()});
  return !error ? "" : /already|exists|registered/i.test(error.message || "") ? "That email already has a Log Notes account. A guest log can’t be added to it."
    : authErr(error) + (noMail(error) ? " Your guest log is still here in the meantime." : "");
}
async function saveKeep(btn){
  const email = v("k-email").trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) return toast("That email doesn’t look right.");
  if (!A.agreed && !hasAgreed()) return toast(NOT_AGREED);
  btn.disabled = true; btn.textContent = "Sending…";
  const wrong = await keepWith(email);
  if (wrong) { btn.disabled = false; btn.textContent = "Send the link"; return toast(wrong); }
  closeDlg(); toast("Check your email and open the link to keep your log.");
}
function passDialog(){
  openDlg(`<form method="dialog">${dlgHead("Set a password", "You’ll use it with your email to log in on any device.")}
  <div class="db"><label class="f">New password<input id="np-pass" type="password" autocomplete="new-password" minlength="8"></label>
   <p class="empty-note" style="margin:0">At least 8 characters.</p></div>
  <div class="df"><button class="btn ghost" value="cancel">Later</button><button type="button" class="btn" id="savePass">Save password</button></div></form>`);
}
async function savePass(btn){
  const pass = $("np-pass").value;   // as typed: a space at either end is part of it
  if (pass.length < 8) return toast("Pick a longer password: at least 8 characters.");
  btn.disabled = true; btn.textContent = "Saving…";
  const {error} = await SB.auth.updateUser({password: pass, data: {needs_password: false}});
  if (error) { btn.disabled = false; btn.textContent = "Save password"; return toast(authErr(error)); }
  S.needsPass = false; paintGuestBar(); closeDlg(); toast("Password saved. Your log is yours to keep.");
}
/* ----- goals ----- */
function goalDialog(g){
  if (!S.set) return toast("The library is still loading.");
  const yr = g ? g["Year"] : new Date().getFullYear(), name = g && goalBrief(g).title, is = (k, val) => g && g[k] === val ? " selected" : "";
  openDlg(`<form method="dialog" data-keep="goal:${esc(g ? g["Goal ID"] : "new")}">${g ? dlgHead("Edit goal", esc(name)) : dlgHead("New goal", "For " + esc(S.me) + ", saved on the Goals tab")}
  <div class="db">
   ${g ? `<label class="f">Kind of goal<select id="g-type">${GOAL_TYPES.map(([k, l]) => `<option value="${esc(k)}"${is("Goal Type", k)}>${esc(l)}</option>`).join("")}</select></label>`
    : `<fieldset class="vis"><legend>Kind of goal</legend><div class="vis-row stack kinds">${GOAL_TYPES.map(([k, l, d], i) => `<label><input type="radio" name="g-kind" value="${esc(k)}"${i ? "" : " checked"}><span><b>${esc(l)}</b><span>${esc(d)}</span></span></label>`).join("")}</div></fieldset>`}
   <label class="f" id="g-seriesWrap" hidden>Series<select id="g-series">${seriesOpts(g)}</select></label>
   <div class="row2">
    <label class="f">Year<input id="g-year" inputmode="numeric" maxlength="4" value="${esc(yr)}"></label>
    <label class="f" id="g-mediaWrap">Medium<select id="g-media"><option value="All">Any medium</option>${MEDIA.slice(1).map(([k, l]) => `<option value="${esc(k)}"${is("Media Type", k)}>${esc(l)}</option>`).join("")}</select></label>
    <label class="f" id="g-targetWrap"><span id="g-targetLab">How many to finish</span><input id="g-target" inputmode="numeric" value="${esc(g ? g["Target"] ?? "" : 24)}"></label>
   </div>
   <label class="f" id="g-detailsWrap" hidden><span id="g-detailsLab">Titles, separated by semicolons</span><input id="g-details" placeholder="Dave the Diver; Persona 5 Royal" value="${esc(g ? g["Details"] || "" : "")}"></label>
   <p class="empty-note" id="g-help" style="margin:0"></p>
  </div>
  <div class="df">${g ? `<button type="button" class="lnk del first" data-delgoal="${esc(g["Goal ID"])}" data-name="${esc(name)}">${TRASH}Remove goal</button>` : ""}<button class="btn ghost" value="cancel">Cancel</button><button type="button" class="btn" id="saveGoal"${g ? ` data-id="${esc(g["Goal ID"])}"` : ""}>Save goal</button></div></form>`);
  goalTypeFields();
}
const goalKind = () => v("g-type") || (dlg.querySelector("[name=g-kind]:checked") || {}).value;
const NEEDS_NUMBER = ["Finish Count", "Backlog Cleanup", "Variety", "Oldest First", "Quick Wins"];
/* Series with at least two titles in the log and one left to finish, the ones nearest their end first. */
function seriesOpts(g){
  const by = new Map(), now = g && g["Goal Type"] === "Finish the Series" ? g["Details"] : "";
  mineAll().forEach(e => { const n = titleOf(e)["Series"], k = simple(n); if (!k || !inSeries(e, n)) return; const x = by.get(k) || by.set(k, {name: n, all: 0, done: 0}).get(k); x.all++; if (e["Status"] === "Finished") x.done++; });
  const rows = [...by.values()].filter(x => x.all > 1 && x.done < x.all || simple(x.name) === simple(now)).sort((a, b) => !b.done - !a.done ? !a.done - !b.done : (a.all - a.done) - (b.all - b.done) || a.name.localeCompare(b.name));
  if (now && !rows.some(x => simple(x.name) === simple(now))) rows.unshift({name: now, all: 0, done: 0});
  return rows.map(x => `<option value="${esc(x.name)}"${simple(x.name) === simple(now) ? " selected" : ""}>${esc(x.name)}${x.all ? ` (${x.done} of ${x.all} finished)` : ""}</option>`).join("");
}
/* What a backlog goal would count today, for the year and medium in the window. */
function goalHelp(type){
  const id = (dlg.querySelector("#saveGoal") || {dataset: {}}).dataset.id, was = id && S.goals.find(x => x["Goal ID"] === id), yr = v("g-year"), t = num(v("g-target")) || 5;
  const g = {"Goal Type": type, "Year": /^\d{4}$/.test(yr) ? yr : thisYear(), "Media Type": v("g-media"), "Target": t, "Details": v("g-series"), "Member": S.me, "Added": was ? was["Added"] : new Date().toISOString(), "Count Repeats": was ? was["Count Repeats"] : true};
  const s = goalStats(g), b = backlogGoal(g, s), many = s.media ? MNOUN[s.media][1] : "titles", so = s.future || !b.n ? "" : ` You have ${b.n} in ${s.yr} so far.`;
  if (type === "Oldest First") {
    const end = s.yr + "-12-31", ready = s.mineE.filter(e => inBacklog(e) && addedDay(e) && nextYear(addedDay(e)) <= end).length;
    return `Counts ${many} you finish after more than a year in your log.${so} ${ready ? `${ready} waiting now ${ready === 1 ? "reaches" : "reach"} that by the end of ${s.yr}.` : `Nothing waiting now reaches that by the end of ${s.yr}.`}`;
  }
  if (type === "One a Month") return `Counts the months with something finished${b.t === 1 ? `. Only December is left in ${s.yr}, so ${Number(s.yr) + 1} may suit this goal better.` : b.t < 12 ? `, from ${monthName(13 - b.t)} to December.` : "."}`;
  if (type === "Finish the Series") return v("g-series") ? "Counts every title from the series that’s in your log, except ones you dropped or that aren’t out yet." : NO_SERIES;
  return `Counts ${s.media === "Movie" ? "every movie" : s.media ? `${many} that take under 10 hours` : "movies, and anything that takes under 10 hours"}.${so}`;
}
const NO_SERIES = "This needs a series with at least two titles in your log and one left to finish.";
/* picked: the kind of goal was just changed, so a number nobody typed becomes the usual one for that kind. */
function goalTypeFields(picked){
  const type = goalKind(), series = type === "Finish the Series", show = (id, on) => { const el = dlg.querySelector("#" + id); if (el) el.hidden = !on; };
  const again = " Rewatches, rereads and replays count too, unless you turn that off on the goal.";
  const help = {"Finish Count": "Counts titles you finish with a date in that year." + again, "Backlog Cleanup": "Compares what you finish with what you add that year. The number is how many more to finish than add.",
    "Challenge": "Name the titles to finish. Ones already in your library get checked off as you finish them.", "Variety": "Counts different genres you finish. Type media in the box to count different media instead." + again}[type];
  show("g-targetWrap", NEEDS_NUMBER.includes(type)); show("g-mediaWrap", !series); show("g-seriesWrap", series && !!v("g-series")); show("g-detailsWrap", type === "Challenge" || type === "Variety");
  dlg.querySelector("#g-targetLab").textContent = {"Finish Count":"How many to finish","Backlog Cleanup":"How many more than you add","Variety":"How many different"}[type] || "How many to finish";
  dlg.querySelector("#g-detailsLab").textContent = type === "Variety" ? "Genres or media (optional)" : "Titles, separated by semicolons";
  dlg.querySelector("#g-details").placeholder = type === "Variety" ? "Leave blank for genres, or type: media" : "Dave the Diver; Persona 5 Royal";
  const tgt = dlg.querySelector("#g-target"), usual = {"Finish Count": "24", "Backlog Cleanup": "1", "Variety": "5", "Oldest First": "5", "Quick Wins": "5"};
  if (picked && usual[type] && Object.values(usual).includes(tgt.value)) tgt.value = usual[type];
  dlg.querySelector("#g-help").textContent = help || goalHelp(type) + (["One a Month", "Quick Wins"].includes(type) ? again : "");
}
async function saveGoal(b){
  const type = goalKind(), year = v("g-year"), target = num(v("g-target")), series = type === "Finish the Series", details = series ? v("g-series") : ["Challenge", "Variety"].includes(type) ? v("g-details") : "";
  if (!/^\d{4}$/.test(year)) return toast("Type a four-digit year.");
  if (series && !details) return toast(NO_SERIES);
  if (NEEDS_NUMBER.includes(type) && !(target > 0)) return toast("The goal needs a number above zero.");
  if (type === "Challenge" && !details.trim()) return toast("Name at least one title for the challenge.");
  const row = {"Year": year, "Goal Type": type, "Media Type": !series && v("g-media") || "All", "Target": type === "Challenge" ? pickedNames(details).length : NEEDS_NUMBER.includes(type) ? target : null, "Details": details}, kept = LNDraft.key();
  b.disabled = true; b.textContent = "Saving…";
  try {
    if (b.dataset.id) await updateRow("Goals", b.dataset.id, row);
    else await appendRow("Goals", {...row, "Goal ID": rid("g-", 6), "Member": S.me, "Visibility": "Private"});
    LNDraft.forget(kept); S.goalYear = year; closeDlg(); S.view = "goals"; route(); render();
    toast("Goal saved.");
  } catch (e) { toast(errText(e)); b.disabled = false; b.textContent = "Save goal"; }
}
/* ---------- events ---------- */
function setView(v){ if (S.view === "best") { keepWhy(); BO = {on: "", edit: false}; } if (v === "history") HIST.from = S.view === "profile" ? "profile" : ""; S.view = v; hideEntry(); route(); render(); window.scrollTo({top:0, behavior: reduce ? "auto" : "smooth"}); }
document.addEventListener("click", ev => {
  const row = ev.target.closest("tr[data-row]"); if (row) return openEntry(row.dataset.row, 0, row);
  const t = ev.target.closest("button,[data-open]"); if (!t) return;
  const d = t.dataset;
  if (t.id === "saveRun") return saveRun(t);
  if (t.id === "dropRun") return dropRun();
  if (t.id === "savePic") return savePic(t);
  if (t.id === "cvReset") return savePic(t, true);
  if (d.cover) return pickCover(t);
  if (t.id === "cvMore") { const n = $("cvPosters").querySelectorAll("li").length; CV.more = true; drawPosters(); return $("cvPosters").querySelectorAll("[data-cover]")[n].focus({preventScroll: true}); }
  if (t.id === "cvAgain") { CV.failed = false; drawPosters(); return loadPosters(CV.title); }
  if (d.part) return addPart(t);
  if (d.sugg) return pickSugg(Number(d.sugg));
  if (d.open) {
    if ("shut" in d) closeDlg();
    const strip = t.closest("[data-row-key]");
    if (strip) setCtx((strip.dataset.rowKey === "found" ? S.found : S.rows && S.rows[strip.dataset.rowKey]) || []);
    return openEntry(d.open, 0, "shut" in d ? null : t);
  }
  if (d.media) { S.media = phone.matches && d.media === S.media ? "All" : d.media; try { localStorage.setItem("ln-media", S.media); } catch {} render(); return; }
  if (d.filter) { S.filter = d.filter; S.userFilter = true; renderLibrary(); return; }
  if (d.see) { S.filter = (GROUPS.find(g => g[1].includes(d.see)) || ["All"])[0]; S.narrow = {}; S.q = ""; return setView("library"); }
  if ("widen" in d) return widen(d.widen);
  if (d.tab) {
    const tabs = !!t.closest(".libtabs"); setView(d.tab);
    if (tabs) $("v-" + d.tab).querySelector(".libtabs [aria-pressed=true]").focus({preventScroll: true});   // it was drawn again
    return;
  }
  if (d.list) { if ("shut" in d) closeDlg(); S.list = d.list; return setView("list"); }
  if ("newlist" in d) return listDialog(null, d.newlist);
  if (t.id === "editList") return listDialog(listById(S.list));
  if (t.id === "addToList") return listAddDialog(listById(S.list));
  if (d.pick) { const e = byId(d.pick); if (e) pickListDialog(e); return; }
  if (d.lmove) return moveOnList(t);
  if (d.loff) return takeOff(t);
  if (d.ladd) return flipOnList(t);
  if (d.dellist) return askDeleteList(listById(d.dellist));
  if (t.id === "saveList") return saveList(t);
  if (d.year) { S.goalYear = d.year; renderGoals(); return; }
  if (d.best) { S.bestYear = d.best; BO = {on: "", edit: !bestRow(d.best)}; return setView("best"); }
  if (d.rank) { keepWhy(); BO = {on: BO.on === d.rank ? "" : d.rank, edit: true}; return redrawBest(`[data-rank="${CSS.escape(d.rank)}"]`); }
  if (d.bmove) return moveBest(Number(d.bmove));
  if (t.id === "bestOff") return dropBest();
  if (t.id === "bestDone") { keepWhy(); const yr = bestYear(); if (!bestRow(yr)) saveBest(yr, bestPicks(yr)); BO = {on: "", edit: false}; renderBest(); window.scrollTo(0, 0); return $("bestEdit").focus({preventScroll: true}); }
  if (t.id === "bestEdit") { BO = {on: "", edit: true}; renderBest(); window.scrollTo(0, 0); return document.querySelector("[data-rank]").focus({preventScroll: true}); }
  if (t.id === "bestAdd") { keepWhy(); return bestAddDialog(); }
  if (t.id === "bestPic") return bestPicture(t);
  if (d.rated) return ratedDialog(byId(d.rated));
  if ("several" in d) return severalDialog();
  if (d.rpshape) { picShape = d.rpshape; t.parentNode.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x === t)); return paintPicture(true); }
  if (d.rppart) { const on = PIC.off.has(d.rppart); PIC.off[on ? "delete" : "add"](d.rppart); t.setAttribute("aria-pressed", on); return paintPicture(); }
  if (d.rpick) return pickPictured(t);
  if (t.id === "rpSave") return savePicture(t);
  if (d.bestold || d.bestpick) { keepWhy(); const e = byId(d.bestold || d.bestpick); if (e) { t.disabled = true; addBest(e, !e["Finished"]).finally(() => { t.disabled = false; }); } return; }
  if (d.story) { const e = asEntry(d.story); if (!e.New) storyDialog(e); return; }
  if (d.storypick) return pickStory(t);
  if (d.linkit) { if (linkStory(titleOf(byId(S.cur))["Title ID"], d.linkit, true)) { const x = document.querySelector("#storyBox button"); if (x) x.focus({preventScroll: true}); } return; }
  if (d.nolink) { noStory.add(titleOf(byId(S.cur))["Title ID"], d.nolink); $("sameBox").remove(); return toast("Okay. You can still link them later."); }
  if (t.id === "pagesOpen") { pagesFor = S.cur; render(); $("pagesIn").focus({preventScroll: true}); return $("pagesIn").select(); }
  if (t.id === "pagesNo") { pagesFor = ""; render(); return $("pagesOpen").focus({preventScroll: true}); }
  if (d.seriesbook) return logSeriesBook(Number(d.seriesbook));
  if ("nkind" in d) { NP.kind = d.nkind; NP.most = 0; return renderNotes(); }
  if (t.id === "notesMore") { NP.most = document.querySelectorAll(".sheetn li").length + NOTES_ROWS; const n = document.querySelectorAll(".sheetn li").length; renderNotes(); const x = document.querySelectorAll(".sheetn li")[n]; if (x) x.querySelector(".bd button").focus({preventScroll: true}); return; }
  if (d.showline) { uncovered.add(d.showline); renderNotes(); const x = document.querySelector(`[data-line="${CSS.escape(d.showline.slice(5))}"]`); if (x) x.focus({preventScroll: true}); return; }
  if (d.firstline) { openEntry(d.firstline); const x = $("lineNew"); if (x) { x.scrollIntoView({block: "center"}); x.focus({preventScroll: true}); } return; }
  if (t.id === "backSame") { BACK.said = true; endBack(); render(); const x = [...document.querySelectorAll("#v-home .quick .btn")].find(x => x.offsetParent); if (x) x.focus({preventScroll: true}); return; }
  if (d.backdid) return backChoice(t);
  if ("backwhen" in d) return backWhen(t);
  if (d.recap) { S.recapYear = d.recap; if (S.view !== "recap") return setView("recap"); route(); return renderRecap(); }
  if (t.id === "saveCard") return saveCard(t);
  if (t.id === "newGoal") return goalDialog();
  if (d.editgoal) { const g = S.goals.find(g => g["Goal ID"] === d.editgoal); if (g) goalDialog(g); return; }
  if (t.id === "saveGoal") return saveGoal(t);
  if (d.lognew) return addDialog({pick: d.lognew});
  if (d.waitnew) return waitFor(t);
  if (t.id === "aboutMore") {
    const x = titleOf(pageOf(S.cur)); aboutOpen = aboutOpen === x["Title ID"] ? "" : x["Title ID"];
    $("aboutBox").outerHTML = aboutHTML(x); return $("aboutMore").focus({preventScroll: true});
  }
  if (t.id === "brClear") { Object.assign(BR, BR_ANY, {grid: null}); renderBrowse(); return $("br-medium").focus({preventScroll: true}); }
  if (t.id === "brMore") return browseMore(t);
  if (t.id === "loadRetry") return loadLog(true);
  if (t.id === "brRetry") { BR.wrong = false; return renderBrowse(); }
  if (d.edit) { const e = byId(d.edit); if (e) editDialog(e); return; }
  if (d.line) { const n = lineById(d.line); if (n) lineDialog(n); return; }
  if (d.day) { FIX = FIX && FIX.key === d.day ? null : startFix(d.day); return paintTrail(FIX ? "fixTo" : `[data-day="${CSS.escape(d.day)}"]`); }
  if (t.id === "fixNo") { const k = FIX && FIX.key; FIX = null; return paintTrail(`[data-day="${CSS.escape(k || "")}"]`); }
  if (t.id === "fixSave") return saveDay(t);
  if (t.id === "fixGone") return saveDay(t, true);
  if (d.lkind) { quoting = d.lkind === "q"; paintTrail("lineNew"); return; }
  if (d.delline) return removeLine(t);
  if (t.id === "saveLine") return saveLineEdit(t);
  if (t.id === "allLines") { allLines = S.cur; const at = $("detail").scrollTop; $("lines").outerHTML = linesHTML(byId(S.cur)); $("detail").scrollTop = at; return document.querySelectorAll("#lines .mlines li")[LINES_SHOWN].querySelector("button").focus({preventScroll: true}); }
  if (d.where) { const e = byId(d.where); if (e) whereDialog(e); return; }
  if (d.ep) return pickEpisode(Number(d.ep));
  if (d.step) { const e = byId(d.step); if (e) stepProgress(e); return; }
  if (d.finish) { const e = byId(d.finish); if (e) editDialog(e, true); return; }
  if (d.later) return nudgeLater(d.later);
  if (d.catchup) { const e = byId(d.catchup); if (e) catchUp(e); return; }
  if (d.review) { const e = byId(d.review); if (e) reviewDialog(e); return; }
  if (d.delentry) { const e = byId(d.delentry); if (e) askDeleteEntry(e); return; }
  if (d.delreview) { const e = byId(d.delreview); if (e) askDeleteReview(e); return; }
  if (d.delgoal) return askDeleteGoal(d.delgoal, d.name);
  if (t.id === "yesDelete") return runDelete(t);
  if (d.score || t.id === "halfPt") return pickScore(t);
  if (d.replay) { const e = byId(d.replay); if (e) againDialog(e); return; }
  if (d.run) { const r = S.replays.find(x => x["Replay ID"] === d.run), e = r && byId(r["Entry ID"]); if (e) againDialog(e, r); return; }
  if (d.pic) { const e = byId(d.pic); if (e) picDialog(e); return; }
  if (d.wrong) { const x = S.titles.get(d.wrong); if (x) wrongDialog(x); return; }
  if (t.id === "footNote") return noteDialog();
  if (t.id === "sendNote" || t.id === "sendWrong") return sendFeedback(t);
  if (t.id === "fbDone") return NOTE.back ? settingsDialog() : closeDlg();
  if (t.id === "dClose") return closeEntry();
  if (t.id === "dPrev") return stepEntry(-1);
  if (t.id === "dNext") return stepEntry(1);
  if (t.id === "addBtn") { addDialog(); pullCard(t); return; }
  if ("find" in d) return findDialog();
  if (t.id === "findLog") return addDialog({title: $("findQ").value.trim()});
  if (t.id === "findAll") { Object.assign(S, {q: $("findQ").value.trim(), filter: "All", narrow: {}, media: "All"}); closeDlg(); return setView("library"); }
  if (t.id === "histMore") { HIST.most = S.ctx.length ? $("v-history").querySelectorAll(".d").length + 2 * HIST_ROWS : 0; return renderHistory(); }
  if (t.id === "nextBtn") return nextDialog(t);
  if (t.id === "queueBtn") return queueDialog();
  if (t.id === "wnDraw") return drawCard(t);
  if (t.id === "wnAsk") return nextDialog();
  if (t.id === "wnAgain") { WN.turn++; cardDialog(); return deal(); }
  if (t.id === "qDone") return closeDlg();
  if (d.first) return putFirst(t, d.first);
  if (d.firstnew) return putFirst(t, "", d.firstnew);
  if (d.begin) return beginTitle(t);
  if (t.id === "keepBtn") return keepDialog();
  if (t.id === "saveKeep") return saveKeep(t);
  if (t.id === "setPassBtn") return passDialog();
  if (t.id === "savePass") return savePass(t);
  if (t.id === "writeBtn") return reviewDialog(null);
  if (t.id === "saveAdd") return saveAdd();
  if (t.id === "saveEdit") return saveEdit(byId(d.id));
  if (t.id === "saveRev") return saveReview(t);
  if (t.id === "meBtn" || t.id === "joinBtn") return joinDialog();
  if (t.id === "saveJoin") return saveJoin(t);
  if (t.id === "pBtn" || t.id === "t-profile") { if (!S.me && S.loaded) return joinDialog(); return setView("profile"); }
  if (t.id === "editProf") return profileDialog();
  if (t.id === "saveProf") return saveProfile(t);
  if (t.id === "resetLook") { for (const k in PAGE) dlg.querySelector(`input[name=s-${k}]`).checked = true; $("s-initials").value = pageStyle({}, S.me).initials; return drawLook(); }
  if (t.id === "editFavs") return favsDialog();
  if (d.favspot) return favsDialog(Number(d.favspot));
  if (d.spot) { FV.at = Number(d.spot); drawSpots(); dlg.querySelector(`[data-spot="${d.spot}"]`).focus(); return; }
  if (d.fav) return pickFav(d.fav);
  if (t.id === "favOff") { FV.spots[FV.at] = null; drawSpots(); dlg.querySelector(`[data-spot="${FV.at}"]`).focus(); return; }
  if (t.id === "saveFavs") return saveFavs(t);
  if ("add" in d) return $("addBtn").click();
  if ("import" in d) return importDialog();
  if (t.id === "openSet") return settingsDialog();
  if (t.id === "openShare") return shareDialog();
  if (t.id === "whoSees") return settingsDialog(true);
  if (t.id === "saveSet") return saveSettings(t);
  if (t.id === "copyLink") return copyLink();
  if (t.id === "openServices") return servicesDialog(!!t.closest("dialog"));
  if (t.id === "saveServices") return saveServices(t);
  if (t.id === "startTour") {
    if (settingsChanged()) { toast("Save your changes first, then start the tour."); return $("saveSet").focus(); }
    closeDlg(); S.view = "home"; route(); return LNTour.begin();
  }
  if (t.id === "getData") {
    if (settingsChanged()) { toast("Save your changes first, then download."); return $("saveSet").focus(); }
    return downloadDialog();
  }
  if (t.id === "saveData") return saveData(t);
  if (t.id === "openPb") {
    if (settingsChanged()) { toast("Save your changes first, then open this."); return $("saveSet").focus(); }
    return paperbackDialog();
  }
  if (t.id === "pbCopy") return pbCopy();
  if (t.id === "pbDone") return pbDone(t);
  if (t.id === "pbOff" || t.id === "pbKeep") { drawPbOn(PB, t.id === "pbOff"); if (t.id === "pbKeep") $("pbOff").focus(); return; }
  if (t.id === "pbYes") return pbDrop(t);
  if (t.id === "openAcc" || t.id === "openGone") {
    if (settingsChanged()) { toast("Save your changes first, then open this."); return $("saveSet").focus(); }
    return t.id === "openAcc" ? accountDialog() : removedDialog();
  }
  if (d.putback) return putRowBack(t);
  if (t.id === "rmAll") { drawRemoved(true); return $("rmKeep").focus(); }
  if (t.id === "rmKeep") { drawRemoved(); return $("rmAll").focus(); }
  if (t.id === "rmYes") return emptyRemoved(t);
  if (t.id === "accKeep") return keepDialog();
  if (t.id === "accName") return nameDialog();
  if (t.id === "saveName") return saveName(t);
  if (t.id === "accMail") return S.needsPass ? toast("Set a password first.") : mailDialog();
  if (t.id === "accPass") return S.needsPass ? passDialog() : newPassDialog();
  if (t.id === "accGone") return goneDialog();
  if (t.id === "outAll") return outDialog();
  if (t.id === "yesOut") return logOut(t, "global");
  if (t.id === "saveMail" || t.id === "saveNewPass") return saveAccount(t);
  if (t.id === "saveGone") return deleteAccount(t);
  if (t.id === "setNote") {
    if (settingsChanged()) { toast("Save your changes first, then leave a note."); return $("saveSet").focus(); }
    return noteDialog(true);
  }
  if (t.id === "getLog") {
    if (settingsChanged()) { toast(`Save your changes first, then ${S.guest ? "sign up" : "import"}.`); return $("saveSet").focus(); }
    return S.guest ? keepDialog() : importDialog();
  }
  if (t.id === "impNext") return importSteps(dlg.querySelector("input[name=i-from]:checked").value);
  if (t.id === "impBack") return importDialog(d.from);
  if (t.id === "impPick") return $("impFile").click();
  if (t.id === "impRetry") return importMatch(IM);
  if (t.id === "impAdd") return importAdd(t);
  if (t.id === "impUndo") return undoImport(IM, t);
  if (t.id === "m-grid" || t.id === "m-list") { S.mode = t.id.slice(2); try { localStorage.setItem("ln-mode", S.mode); } catch {} renderLibrary(); return; }
  if (t.id === "t-home" || t.id === "t-library" || t.id === "t-reviews" || t.id === "t-goals" || t.id === "t-logo") return setView(t.id === "t-logo" ? "home" : t.id.slice(2));
  const sg = t.closest(".seg");
  if (sg && d.v !== undefined) {
    if (sg.hasAttribute("data-multi")) t.setAttribute("aria-pressed", t.getAttribute("aria-pressed") !== "true");
    else { const off = sg.hasAttribute("data-clear") && t.getAttribute("aria-pressed") === "true"; sg.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b === t && !off)); }
    if (sg.dataset.seg === "media") { const own = dlg.querySelector("#own"); if (own) own.innerHTML = ownershipFields({}, d.v, segVal("status")); refreshStatuses(d.v); refreshTags(d.v); if (dlg.querySelector("#sugg")) { clearPick(); addPlace(); if (!sugg.byHand) showSugg(); } }
    if (sg.dataset.seg === "status" && dlg.querySelector("#own") && d.v === "Wishlist") { const a = dlg.querySelector("#f-access"); if (a && !a.value) a.value = "Not Owned"; }
    if (sg.dataset.seg === "rstatus") dlg.querySelectorAll("[data-run-when]").forEach(x => { x.hidden = x.dataset.runWhen !== d.v; });
    if (sg.dataset.seg === "punit") paintUnit(d.v);
    if (sg.dataset.seg === "mkind") $("m-byWrap").hidden = d.v !== "q";
    if (sg.dataset.seg === "nkind") { NOTE.kind = d.v; $("n-text").placeholder = NOTE_KINDS[d.v]; }
    if (sg.dataset.seg === "season") return pickSeason(Number(d.v));
    if (sg.dataset.seg.endsWith("when")) showWhen(sg.dataset.seg.slice(0, -4));
    if (sg.dataset.seg === "status") { autoFrom = ""; doneFields(d.v); addPlace(); showPlace(); }
    if (dlg.querySelector("#saveEdit")) paintFinish();
  }
});
dlg.addEventListener("change", ev => { const t = ev.target; if (t.id === "impFile" && t.files.length) importFiles(t.dataset.from, [...t.files]); if (t.dataset.item) importPick(t); if (t.dataset.onlist) tickList(t); if (t.id === "d-season") pickSeason(Number(t.value)); if (t.id === "a-total") addPlace(); });
document.addEventListener("change", ev => { if (ev.target.dataset.countagain) return countAgain(ev.target); if (ev.target.id === "sortSel" || ev.target.id === "phSort") { S.sort = ev.target.value; renderLibrary(); } if (ev.target.dataset.browse) { BR[ev.target.dataset.browse] = ev.target.value; renderBrowse(); } if (ev.target.id === "sv-country" && SVC) { SVC.country = ev.target.value; loadServices(); } if (ev.target.dataset.service && SVC) SVC.have[ev.target.checked ? "add" : "delete"](ev.target.dataset.service); if (ev.target.dataset.stat) { ST[ev.target.dataset.stat] = ev.target.value; renderStats(); } if (ev.target.dataset.narrow) { S.narrow[ev.target.dataset.narrow] = ev.target.value; renderLibrary(); } if (ev.target.id === "h-year" || ev.target.id === "h-kind") { HIST[ev.target.id.slice(2)] = ev.target.value; HIST.most = 0; renderHistory(); } if (ev.target.id === "phStatus") { S.filter = ev.target.value; S.userFilter = true; renderLibrary(); } if (ev.target.id === "g-type" || ev.target.name === "g-kind") goalTypeFields(true); if (["g-media", "g-series"].includes(ev.target.id)) goalTypeFields(); if (ev.target.name === "p-vis") $("visNotes").hidden = ev.target.value !== "public"; });
/* In the search window, the arrow keys go through what was found, and Enter opens the first one. */
dlg.addEventListener("keydown", ev => {
  if (!dlg.querySelector(".finder")) return;
  const rows = [...dlg.querySelectorAll(".fr")], at = rows.indexOf(document.activeElement), box = document.activeElement.id === "findQ";
  if (ev.key === "Enter" && box) { ev.preventDefault(); if (rows[0] && !ev.isComposing) rows[0].click(); return; }
  const to = ev.key === "ArrowDown" ? at + 1 : ev.key === "ArrowUp" ? at - 1 : null; if (to == null || at < 0 && !box) return;
  ev.preventDefault(); if (to < 0) $("findQ").focus(); else if (rows[to]) rows[to].focus();
});
/* Enter in a box saves, like the window's main button. The browser would press the first button there is, which is the one that closes the window. */
dlg.addEventListener("keydown", ev => {
  const el = ev.target; if (ev.key !== "Enter" || ev.isComposing || ev.defaultPrevented || el.tagName !== "INPUT") return;
  ev.preventDefault(); if (["search", "checkbox", "radio", "range", "file"].includes(el.type)) return;
  const b = dlg.querySelector(".df:not([hidden]) .btn[type=button]:not(.ghost,.stay,.danger,[hidden],:disabled)"); if (b) b.click();
});
dlg.addEventListener("submit", ev => { if (!ev.submitter || ev.submitter.value !== "cancel") ev.preventDefault(); });
phone.addEventListener("change", () => { if (S.loaded) render(); });
dlg.addEventListener("input", ev => { slideProgress(ev.target); if (ev.target.id === "d-ep") typeEpisode(ev.target); if (ev.target.id === "d-prog") autoFinish(); if (ev.target.id === "d-prog" || ev.target.id === "d-review") paintFinish(); if (ev.target.id === "favQ") drawFavGrid(); if (ev.target.id === "findQ") drawFound(); if (ev.target.id === "laddQ") drawListAdd(); if (ev.target.id === "stQ") drawStories(); if (ev.target.id === "bestQ") drawBestAdd(); if (ev.target.id === "l-ids") drawListRows(); if (ev.target.id === "s-initials") drawLook(); if (ev.target.id === "g-year") goalTypeFields(); });
document.addEventListener("input", ev => { if (ev.target.id !== "lq") return; S.q = ev.target.value; renderLibrary(); });
document.addEventListener("focusout", ev => { if (ev.target.id === "bestWhy") keepWhy(); });
document.addEventListener("keydown", ev => { if (ev.target.id === "bestWhy" && ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); keepWhy(); BO.on = ""; redrawBest(); } if (FIX && ev.target.dataset && ev.target.dataset.fix && ev.key === "Enter") { ev.preventDefault(); saveDay($("fixSave")); } });
document.addEventListener("keydown", ev => {
  const r = ev.target.closest && ev.target.closest("tr[data-row]");
  if (r && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); return openEntry(r.dataset.row, 0, r); }
  if (ev.key === "/" && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !$("app").hidden && canEdit() && !document.querySelector("dialog[open]") && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { ev.preventDefault(); return findDialog(); }
  if (dlg.open || $("detail").hidden || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  if (ev.key === "Escape") { ev.preventDefault(); closeEntry(); }
  if (ev.key === "ArrowRight") { ev.preventDefault(); stepEntry(1); }
  if (ev.key === "ArrowLeft") { ev.preventDefault(); stepEntry(-1); }
});

/* ---------- signing up and logging in ---------- */
const AUTH_SIDE = `<aside class="auth-side">
 <div class="auth-card"><span class="tape" aria-hidden="true"></span><p>What a log looks like</p>
  <div class="auth-rows">
   <div class="d">Dec 18</div><div class="e">Watched <b>The Drama</b> <span class="stamp">8/10</span></div>
   <div class="d">Dec 16</div><div class="e">Wishlisted <b>Fire Emblem Awakening</b></div>
   <div class="d">Dec 15</div><div class="e">Finished <b>Red Dead 2</b> <span class="stamp">10/10</span></div>
   <div class="d">Dec 14</div><div class="e">Started <b>Dave the Diver</b></div>
  </div></div>
 <ul class="auth-chips" aria-label="Mediums you can track"><li class="m-Game">Games</li><li class="m-Movie">Movies</li><li class="m-TV">TV</li><li class="m-Book">Books</li><li class="m-Manga">Manga</li><li class="m-Anime">Anime</li></ul>
 <p>Track progress, rate what you finish, set yearly goals, and share your shelf with friends.</p>
</aside>`;
const here = () => location.origin + location.pathname;
const passBox = (id, auto, val = "") => `<div class="box"><input id="${id}" type="password" autocomplete="${auto}" value="${esc(val)}" required minlength="8"><button type="button" class="peek" data-peek="${id}" aria-pressed="false">Show</button></div>`;
/* A username, with a check while it's being typed: see the "input" listener below. */
const NAME_OK = /^[A-Za-z0-9_]{1,40}$/, NAME_RULE = "Use only letters, numbers and underscores.";
const nameBox = (id, val = "") => `<div class="box"><span class="at" aria-hidden="true">@</span><input id="${id}" data-name autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="40" value="${esc(val)}" required><span class="ok" id="${id}-ok" aria-live="polite"></span></div>`;
const nameSays = (id, kind, txt) => { const ok = $(id + "-ok"); ok.className = "ok " + kind; ok.textContent = txt; };
const nameIn = id => $(id).value.trim().replace(/^@/, "");
const takenTxt = name => `“${name}” is taken. Try another one.`;
/* What's wrong with a username, if anything. When the check itself fails, the database still has the last word. */
async function nameWrong(name){
  if (!name) return "Type a username.";
  if (!NAME_OK.test(name)) return NAME_RULE;
  const {data: taken} = await SB.rpc("name_in_use", {name});
  return taken ? takenTxt(name) : "";
}
const authMsg = (txt, kind = "bad") => txt ? `<p class="auth-msg ${kind}" role="${kind === "bad" ? "alert" : "status"}">${esc(txt)}</p>` : "";
const A = {view: "login", email: "", who: "", msg: "", kind: "bad", user: "", agreed: false};
const TERMS = "2026-12-31";   // the later of the dates on terms.html and privacy.html, saved with the account of whoever accepts them
const agreeBox = () => `<label class="agree"><input type="checkbox" id="agree"${A.agreed ? " checked" : ""}><span>I’m 16 or older and I accept the <a href="terms.html" target="_blank" rel="noopener">terms of use</a>. The <a href="privacy.html" target="_blank" rel="noopener">privacy notice</a> says what we keep.</span></label>`;
const NOT_AGREED = "Tick the box to say you’re 16 or older and accept the terms.";
const hasAgreed = () => !!(S.session && S.session.user.user_metadata && S.session.user.user_metadata.terms);
/* The pages before logging in have addresses, so Back works. */
const AUTH_AT = ["login", "signup", "guest", "forgot"];
const authFromURL = () => { const h = location.hash.slice(1); return AUTH_AT.includes(h) ? h : "front"; };
function goAuth(view){
  if (!S.uid && view !== A.view) history.pushState({auth: view}, "", view === "front" ? location.pathname : "#" + view);
  showAuth(view); window.scrollTo(0, 0);
}

function showAuth(view, msg = "", kind = "bad"){
  A.view = view; A.msg = msg; A.kind = kind;
  $("app").hidden = true; $("auth").hidden = false; namePage(); LNLook.wear();   // the log-in pages keep the standard look
  const sw = $("authSwitch"), body = $("authBody");
  /* A guest can go back to their log from here, and signing up keeps it. */
  const guest = S.guest && !!S.uid, newHere = `<button type="button" class="ghostbtn guestbtn" data-auth="signup">New here? Sign up</button>`;
  sw.innerHTML = guest ? `<button class="auth-link" id="guestBack">Back to my guest log</button>`
    : view === "front" ? `<button class="auth-link" data-auth="login">Log in</button><button class="btn act" data-auth="signup">Start your log</button>`
    : view === "gone" ? "" : view === "guest" ? `Already have a log? <button class="auth-link" data-auth="login">Log in</button>`
    : view === "signup" ? `Already have a log? <button class="auth-link" data-auth="login">Log in</button>`
    : view === "forgot" ? `New here? <button class="auth-link" data-auth="signup">Sign up</button>` : "";
  if (view === "front") return LNFront.show(body);
  if (view === "guest") body.innerHTML = `<main class="auth-solo"><div class="auth-note"><span class="tape" aria-hidden="true"></span>
   <h1>Try it as a guest</h1>
   <p>No email needed. Only this browser can open a guest log, and it may be deleted after 30 days without a visit. Sign up later to keep it.</p>
   <form id="fGuest" novalidate>${agreeBox()}
    ${authMsg(A.msg, A.kind)}
    <div class="row"><button class="go" type="submit">Start my guest log</button><button type="button" class="ghostbtn" data-auth="signup">Sign up instead</button></div></form></div></main>`;
  else if (view === "gone") body.innerHTML = `<main class="auth-solo"><div class="auth-note"><span class="tape" aria-hidden="true"></span>
   <h1>${A.gone === "guest" ? "Your guest log is deleted" : "Your account is deleted"}</h1>
   <p>${A.gone === "guest" ? "Everything in it is gone. Thanks for trying Log Notes." : "Your log, email and password are gone. Thanks for using Log Notes."}</p>
   <div class="row"><a class="ghostbtn" style="text-decoration:none" href="./">Go to the front page</a></div></div></main>`;
  else if (view === "signup" && guest) body.innerHTML = `<main class="auth-sheet"><section class="auth-form"><div class="margin"></div><div class="auth-body">
   <p class="auth-kick">Page 1</p><h1>Sign up and keep your log</h1>
   <p class="lede">Everything you’ve logged as a guest stays, and you can open it on any device.</p>
   <form class="auth-fields" id="fKeep" novalidate>
    <div class="af"><label for="ke-email">Email</label><div class="box"><input id="ke-email" type="email" autocomplete="email" placeholder="you@example.com" value="${esc(A.email)}" required></div></div>
    ${hasAgreed() ? "" : agreeBox()}
    ${authMsg(A.msg, A.kind)}
    <button class="go" type="submit">Send the link</button>
    <p class="auth-small">We’ll email you a link to confirm your address. Then you’ll set a password.</p>
   </form>
   <div class="guest-or"><span>or</span></div>
   <button type="button" class="ghostbtn guestbtn" data-auth="login">Already have an account? Log in</button></div></section>${AUTH_SIDE}</main>`;
  else if (view === "signup") body.innerHTML = `<main class="auth-sheet"><section class="auth-form"><div class="margin"></div><div class="auth-body">
   <p class="auth-kick">Page 1</p><h1>Start your log</h1>
   <p class="lede">One log for the games, movies, TV shows, books, manga and anime you play, watch and read.</p>
   <form class="auth-fields" id="fSignup" novalidate>
    <div class="af"><label for="su-user">Username</label>
     ${nameBox("su-user", A.user)}
     <span class="hint">Your public name. Letters, numbers and underscores.</span></div>
    <div class="af"><label for="su-email">Email</label><div class="box"><input id="su-email" type="email" autocomplete="email" placeholder="you@example.com" value="${esc(A.email)}" required></div></div>
    <div class="af"><label for="su-pass">Password</label>${passBox("su-pass", "new-password")}<span class="hint">At least 8 characters.</span></div>
    <fieldset class="af vis"><legend>Who can see your log?</legend><div class="vis-row">
     <label><input type="radio" name="vis" value="public" checked><span><b>Public</b><span>Anyone can see your library, scores and reviews. Goals and target prices stay private.</span></span></label>
     <label><input type="radio" name="vis" value="private"><span><b>Private</b><span>Only you can see it. You can change this later.</span></span></label></div></fieldset>
    ${agreeBox()}
    ${authMsg(A.msg, A.kind)}
    <button class="go" type="submit">Create my log</button>
    <p class="auth-small">We’ll email you a link to confirm your address.</p>
   </form>
   <div class="guest-or"><span>or</span></div>
   <button type="button" class="ghostbtn guestbtn" data-auth="guest">Try it as a guest</button></div></section>${AUTH_SIDE}</main>`;
  else if (view === "login") body.innerHTML = `<main class="auth-sheet"><section class="auth-form"><div class="margin"></div><div class="auth-body">
   <p class="auth-kick">${esc(new Date().toLocaleDateString(undefined, {month:"short", day:"numeric", year:"numeric"}))}</p><h1>${guest ? "Log in" : "Welcome back"}</h1>
   <p class="lede">${guest ? "For people who already have an account." : "Pick up where you left off."}</p>
   <form class="auth-fields" id="fLogin" novalidate>
    <div class="af"><label for="li-who">Username or email</label><div class="box"><input id="li-who" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" value="${esc(A.who || A.email)}" required></div></div>
    <div class="af"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px"><label for="li-pass">Password</label><button type="button" class="auth-link" style="font-size:14px" data-auth="forgot">Forgot password?</button></div>${passBox("li-pass", "current-password")}</div>
    ${guest && (S.entries.length || S.goals.length) ? `<p class="guestnote"><b>Your guest log won’t come with you.</b> Once you log in to your account, you can’t get back into it.</p>` : ""}
    ${authMsg(A.msg, A.kind)}
    <button class="go" type="submit">Log in</button>
   </form>
   <div class="guest-or"><span>or</span></div>
   ${newHere}
   ${guest ? `<p class="auth-small">Your guest log comes with you when you sign up.</p>` : `<button type="button" class="ghostbtn guestbtn" data-auth="guest">Try it as a guest</button>`}</div></section>
   <aside class="auth-side"><p style="font:15px var(--type);color:var(--muted)">Left on your desk</p>
    <p>Your library, reviews and goals are saved to your account, so they follow you to any device.</p>
    <ul class="auth-chips" aria-hidden="true"><li class="m-Game">Games</li><li class="m-Movie">Movies</li><li class="m-TV">TV</li><li class="m-Book">Books</li><li class="m-Manga">Manga</li><li class="m-Anime">Anime</li></ul></aside></main>`;
  else if (view === "forgot") body.innerHTML = `<main class="auth-sheet"><section class="auth-form"><div class="margin"></div><div class="auth-body">
   <p class="auth-kick">Lost the key</p><h1>Reset your password</h1>
   <p class="lede">Type the email you signed up with. We’ll send a link to set a new password.</p>
   <form class="auth-fields" id="fForgot" novalidate>
    <div class="af"><label for="fp-email">Email</label><div class="box"><input id="fp-email" type="email" autocomplete="email" placeholder="you@example.com" value="${esc(A.email)}" required></div></div>
    ${authMsg(A.msg, A.kind)}
    <button class="go" type="submit">Send the link</button>
    <button type="button" class="auth-link" data-auth="login">Back to log in</button>
   </form></div></section>${AUTH_SIDE}</main>`;
  else if (view === "reset") body.innerHTML = `<main class="auth-sheet"><section class="auth-form"><div class="margin"></div><div class="auth-body">
   <p class="auth-kick">New page</p><h1>Set a new password</h1>
   <form class="auth-fields" id="fReset" novalidate>
    <div class="af"><label for="rp-pass">New password</label>${passBox("rp-pass", "new-password")}<span class="hint">At least 8 characters.</span></div>
    ${authMsg(A.msg, A.kind)}
    <button class="go" type="submit">Save password</button>
   </form></div></section>${AUTH_SIDE}</main>`;
  else if (view === "check") body.innerHTML = `<div class="auth-solo"><div class="auth-note"><span class="tape" aria-hidden="true"></span>
   <svg width="56" height="44" viewBox="0 0 56 44" aria-hidden="true"><rect x="2" y="2" width="52" height="40" rx="5" style="fill:var(--white);stroke:var(--ink)" stroke-width="2"/><path d="M4 6l24 19L52 6" fill="none" style="stroke:var(--accent)" stroke-width="2.2" stroke-linejoin="round"/></svg>
   <h1>Check your email</h1>
   <p>We sent a confirmation link to <b class="type">${esc(A.email)}</b>.${guest ? " Open it to keep your log, then set a password." : A.user ? ` Open it to finish setting up <b>@${esc(A.user)}</b>.` : ""}</p>
   <p style="font-size:15px;color:var(--muted)">Nothing after a few minutes? Check spam, or send it again.</p>
   ${authMsg(A.msg, A.kind)}
   <div class="row"><button class="go" id="resendBtn">Resend link</button><button class="ghostbtn" data-auth="signup">Use a different email</button></div>
   ${guest ? "" : `<p style="font-size:15px"><button class="auth-link" data-auth="login">Already confirmed? Log in</button></p>`}
  </div></div>`;
  const first = body.querySelector("input:not([type=radio])"); if (first && view !== "check") first.focus();
}
function hideAuth(){ $("auth").hidden = true; $("app").hidden = false; namePage(); LNLook.wear(LNLook.keptMaterial()); }

function authErr(e){
  const m = String((e && e.message) || "");
  if (/invalid login credentials/i.test(m)) return "That email and password don’t match.";
  /* The emails go out through Gmail, which can refuse one. Supabase limits how many go out in an hour, and its own sender only writes to some addresses. */
  if (/error sending/i.test(m)) return "We couldn’t send that email. Try again in a few minutes.";
  if (/not authorized/i.test(m)) return "Log Notes can’t send email to that address yet.";
  if (/email rate limit/i.test(m)) return "Log Notes can only send a few emails an hour, and it has reached that limit. Try again in an hour.";
  if (/email not confirmed/i.test(m)) return "Confirm your email first. We sent you a link when you signed up.";
  if (/already registered|already exists/i.test(m)) return "There’s already an account with that email. Log in instead.";
  if (/password/i.test(m) && /least|short|weak/i.test(m)) return "Pick a longer password: at least 8 characters.";
  if (/rate limit|too many|only request this/i.test(m)) return "Too many tries. Wait a minute, then try again.";
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "Couldn’t reach Log Notes. Check your connection.";
  return m || "Something went wrong. Please try again.";
}
/* Logs in with a username. The login function finds the email that belongs to it and never sends it back. Gives back what went wrong, if anything. */
async function loginByName(username, password){
  const {data, error} = await SB.functions.invoke("login", {body: {username, password}});
  if (error) return error.name === "FunctionsFetchError" ? "Couldn’t reach Log Notes. Check your connection." : "Something went wrong. Try your email instead.";
  if (data.error) return data.error === "match" ? "That username and password don’t match."
    : data.error === "confirm" ? authErr({message: "Email not confirmed"})
    : data.error === "wait" ? "Too many tries. Wait an hour, or log in with your email."
    : "Something went wrong. Try your email instead.";
  const {error: late} = await SB.auth.setSession(data);
  return late ? authErr(late) : "";
}
const noMail = e => /error sending|not authorized|email rate limit/i.test((e && e.message) || "");
const busy = (f, on, txt) => { const b = f.querySelector(".go"); if (!b) return; if (on) { b.dataset.t = b.textContent; b.textContent = txt; } else b.textContent = b.dataset.t || b.textContent; b.disabled = on; };

let uT = 0;
document.addEventListener("input", ev => {
  const i = ev.target; if (!i.matches("[data-name]")) return;
  const name = nameIn(i.id), show = (kind, txt) => nameSays(i.id, kind, txt), old = i.form.querySelector(".auth-msg.bad");
  if (old) old.hidden = true;   // it was about what they typed before
  if (i.id === "su-user") A.user = name;
  clearTimeout(uT); show("", "");
  if (!name || name === S.me) return;
  if (!NAME_OK.test(name)) return show("no", "Letters, numbers, _");
  uT = setTimeout(async () => {
    const {data: taken, error} = await SB.rpc("name_in_use", {name});
    if (!error && i.isConnected && nameIn(i.id) === name) show(taken ? "no" : "yes", taken ? "Taken" : "Available");
  }, 300);
});
document.addEventListener("click", async ev => {
  const a = ev.target.closest("[data-auth]"); if (a) { ev.preventDefault(); return goAuth(a.dataset.auth); }
  const pk = ev.target.closest("[data-peek]");
  if (pk) { const i = $(pk.dataset.peek), show = i.type === "password"; i.type = show ? "text" : "password"; pk.textContent = show ? "Hide" : "Show"; pk.setAttribute("aria-pressed", show); return; }
  if (ev.target.id === "resendBtn") {
    const b = ev.target; b.disabled = true;
    const wrong = S.guest && S.uid ? await keepWith(A.email) : await SB.auth.resend({type: "signup", email: A.email, options: {emailRedirectTo: here()}}).then(({error}) => error ? authErr(error) : "");
    if (wrong) showAuth("check", wrong); else { b.textContent = "Sent again"; }
    return;
  }
  if (ev.target.id === "guestLogin") { A.switching = true; showAuth("login"); return window.scrollTo(0, 0); }
  if (ev.target.id === "guestBack") { A.switching = false; return hideAuth(); }
  if (ev.target.closest("#logoutBtn")) {
    if (S.guest && !confirm("You’re using a guest log. If you log out, you can’t get back into it. Log out anyway?")) return;
    return logOut($("logoutBtn"), "local");
  }
});
document.addEventListener("change", ev => { if (ev.target.id === "agree") A.agreed = ev.target.checked; });
document.addEventListener("submit", async ev => {
  const f = ev.target; if (!f.id || !/^f(Signup|Keep|Guest|Login|Forgot|Reset)$/.test(f.id)) return;
  ev.preventDefault();
  if (f.id === "fGuest") {
    if (!A.agreed) return showAuth("guest", NOT_AGREED);
    busy(f, true, "Starting…");
    const {error} = await SB.auth.signInAnonymously({options: {data: {terms: TERMS}}});
    if (error) showAuth("guest", /anonymous/i.test(error.message || "") ? "Guest mode isn’t switched on yet. Sign up or log in for now." : authErr(error));
    return;
  }
  if (f.id === "fSignup") {
    const user = nameIn("su-user"), email = $("su-email").value.trim(), pass = $("su-pass").value;
    const pub = (f.querySelector("input[name=vis]:checked") || {}).value !== "private";
    A.user = user; A.email = email; A.who = "";
    const again = txt => { showAuth("signup", txt); $("su-pass").value = pass; if (!pub) $("fSignup").querySelector("[value=private]").checked = true; };   // keeps what they filled in
    if (!NAME_OK.test(user)) return again(user ? NAME_RULE : "Pick a username.");
    if (!/^\S+@\S+\.\S+$/.test(email)) return again("That email doesn’t look right.");
    if (pass.length < 8) return again("Pick a longer password: at least 8 characters.");
    if (!A.agreed) return again(NOT_AGREED);
    busy(f, true, "Creating…");
    const taken = await nameWrong(user);
    if (taken) { again(taken); if (taken === takenTxt(user)) nameSays("su-user", "no", "Taken"); return $("su-user").select(); }
    const {data, error} = await SB.auth.signUp({email, password: pass, options: {data: {username: user, is_public: pub, terms: TERMS}, emailRedirectTo: here()}});
    if (error) return again(authErr(error) + (noMail(error) ? " You can try it as a guest in the meantime." : ""));
    if (data.session) return;          // email confirmation is off: onAuthStateChange opens the notebook
    if (data.user && Array.isArray(data.user.identities) && !data.user.identities.length) return again("There’s already an account with that email. Log in instead.");
    return showAuth("check");
  }
  if (f.id === "fKeep") {
    const email = $("ke-email").value.trim(); A.email = email; A.who = "";
    if (!/^\S+@\S+\.\S+$/.test(email)) return showAuth("signup", "That email doesn’t look right.");
    if (!A.agreed && !hasAgreed()) return showAuth("signup", NOT_AGREED);
    busy(f, true, "Sending…");
    const wrong = await keepWith(email);
    return wrong ? showAuth("signup", wrong) : showAuth("check");
  }
  if (f.id === "fLogin") {
    const who = $("li-who").value.trim().replace(/^@/, ""), pass = $("li-pass").value, isEmail = who.includes("@");
    A.who = who; if (isEmail) A.email = who;
    if (!who || !pass) return showAuth("login", "Type your username or email, and your password.");
    busy(f, true, "Logging in…");
    const wrong = isEmail ? await SB.auth.signInWithPassword({email: who, password: pass}).then(({error}) => error ? authErr(error) : "") : await loginByName(who, pass);
    if (wrong) return showAuth("login", wrong);
    return;
  }
  if (f.id === "fForgot") {
    const email = $("fp-email").value.trim(); A.email = email; A.who = "";
    if (!/^\S+@\S+\.\S+$/.test(email)) return showAuth("forgot", "That email doesn’t look right.");
    busy(f, true, "Sending…");
    const {error} = await SB.auth.resetPasswordForEmail(email, {redirectTo: here()});
    return error ? showAuth("forgot", authErr(error)) : showAuth("forgot", "If that email has an account, a reset link is on its way.", "good");
  }
  if (f.id === "fReset") {
    const pass = $("rp-pass").value;
    if (pass.length < 8) return showAuth("reset", "Pick a longer password: at least 8 characters.");
    busy(f, true, "Saving…");
    const {error} = await SB.auth.updateUser({password: pass, data: {needs_password: false}});   // a guest who signed up can set their first one here too
    if (error) return showAuth("reset", authErr(error));
    A.recovering = false; toast("Password saved."); const {data} = await SB.auth.getSession(); if (data.session) openNotebook(data.session);
  }
});

/* ---------- start ---------- */
async function openNotebook(session){
  if (A.recovering) return;
  const firstTime = S.uid !== session.user.id;
  if (A.switching && !firstTime && session.user.is_anonymous) return;   // a guest is on the log-in page; coming back to the tab shouldn't close it, unless the email was confirmed in another one
  A.switching = false;
  const before = S.uid || A.last; A.last = session.user.id;   // A.last: whose log is still in this page after a log-out in another tab
  if (firstTime && before && before !== session.user.id) { DB.prof = null; DB.ent = []; DB.rep = []; DB.goa = []; DB.lis = []; DB.sto = []; DB.bes = []; TRAIL.clear(); BACK = null; S.loaded = false; S.view = "home"; S.list = ""; S.pendingOpen = ""; S.q = ""; S.narrow = {}; Object.assign(BR, BR_ANY, {shelves: null, grid: null}); hideEntry(); routeStart(true); rebuild(); }   // someone else's log was open here
  S.session = session; S.uid = session.user.id; S.canWrite = true; S.sample = true;
  S.guest = !!session.user.is_anonymous;
  S.needsPass = !S.guest && !!(session.user.user_metadata && session.user.user_metadata.needs_password);
  paintGuestBar();
  hideAuth();
  if (!firstTime) return;
  if (!S.routed) { S.routed = true; routeStart(); }
  loadLog();
}
/* again: from the Try again button, on the page that says the log didn't load. */
async function loadLog(again){
  const who = S.uid; S.loadFailed = ""; render(); $("syncLine").textContent = "Loading…";
  try {
    if (!S.set) { const {data, error} = await SB.from("settings").select("key,value"); if (error) throw error; S.set = buildSet(Object.fromEntries(data.map(r => [r.key, r.value]))); }
    await refresh();
    S.loaded = true; liveLine(); render(); afterLoad();
  } catch (e) {
    if (who !== S.uid) return;   // someone else has logged in here since
    console.error("log", e); S.loadFailed = noNet(e) ? "Check your connection, then try again." : "Everything in it is still saved. Try again in a minute.";
    $("syncLine").textContent = "Not loaded"; render();
    if (again && $("loadRetry")) $("loadRetry").focus();
  }
}
/* ---------- a shared log ---------- */
/* ?log=name shows someone's public log in place of the app. It's read only, needs no log-in, and has only what shared_log() in the database gives back. */
const SHARED = new URLSearchParams(location.search).get("log");
const SHARED_ORDER = ["In Progress", "Caught Up", "Finished", "On Hold", "Dropped", "Planned", "Coming Soon", "Wishlist"];
async function openShared(){
  const bots = document.createElement("meta"); bots.name = "robots"; bots.content = "noindex"; document.head.append(bots);
  $("auth").hidden = true; $("shared").hidden = false; S.media = "All";
  SB.auth.getSession().then(({data}) => { if (data.session) { $("sharedAsk").hidden = true; document.querySelectorAll("#shared [href='./#signup']").forEach(a => { a.textContent = "Go to your log"; a.href = "./"; }); } }).catch(() => {});
  try {
    const [set, log] = await Promise.all([SB.from("settings").select("key,value"), SB.rpc("shared_log", {name: SHARED})]);
    if (set.error || log.error) throw set.error || log.error;
    S.set = buildSet(Object.fromEntries(set.data.map(r => [r.key, r.value])));
    if (!log.data) return sharedSay("This log isn’t available", "The link may have a typo, or the log may be private.");
    const {username, bio, since, entries, favorites, lists, page_style} = log.data;
    S.viewing = username; S.sharedBio = bio || ""; S.sharedSince = since || ""; S.sharedFavs = favorites || []; S.sharedStyle = pageStyle(page_style, username);
    S.titles = new Map(entries.map(e => [e.title_id, fromRow(T_MAP, e.titles)]));
    S.entries = entries.map(e => ({...fromRow(E_MAP, e), "Member": username}));
    S.lines = byEntry(entries.flatMap(e => (e.margin_notes || []).map(n => ({...n, entry_id: e.title_id}))));
    S.replays = entries.flatMap(e => e.replays.map(r => fromRow(R_MAP, r)));
    S.lists = (lists || []).filter(l => l.titles.length);
    $("sharedWho").textContent = `You’re reading ${username}’s public log`;
    drawShared(); addEventListener("hashchange", drawShared);
  } catch (e) { sharedSay("The log didn’t load", "Check your connection, then try again.", true); }
}
function sharedSay(head, text, retry){
  $("sharedBody").innerHTML = `<h1 class="h1">${head}</h1><p class="lede">${text}</p>${retry ? `<button class="btn" id="sharedRetry" style="margin-top:18px">Try again</button>` : ""}`;
}
function sharedMeta(e, t){
  const ns = newestScore(e), st = e["Status"], p = progressText(e, t);
  if (ns) return stamp(ns.score);
  return `<span class="muted">${esc((st === "In Progress" || st === "On Hold") && p !== "—" ? p : label(st, t["Media Type"]))}</span>`;
}
/* Each shared list has a page of its own, at #list/ and its id. Going back to the log goes back to the same place on it. */
let sharedAt = 0;
function drawShared(){
  const l = location.hash.startsWith("#list/") && listById(location.hash.slice(6)), name = S.viewing + "’s log on Log Notes", was = !!$("sharedBody").querySelector(".slist");
  document.title = l ? l.name + ": " + name : name;
  if (l) { if (!was) sharedAt = scrollY; renderSharedList(l); scrollTo(0, 0); } else { renderShared(); if (was) scrollTo(0, sharedAt); }
}
function renderSharedList(l){
  $("sharedBody").innerHTML = `<div class="slist"><a class="btn plain" href="#">Back to ${esc(S.viewing)}’s log</a><h1 class="h1">${esc(l.name)}</h1>${l.about ? `<p class="lede">${esc(l.about)}</p>` : ""}<p class="lsay">${plural(l.titles.length, "title")}.</p>
   <ul class="sshelf">${onList(l).map((e, i) => { const t = titleOf(e); return `<li>${coverBox(t, placeOn(l, i))}<span class="t">${esc(t["Title"])}</span>${sharedMeta(e, t)}</li>`; }).join("")}</ul></div>`;
}
/* A review or a margin note on the public page. If it's marked, the words aren't on the page at all until the visitor asks for them.
   key: "review:" and the title's id, or "line:" and the line's. */
const uncovered = new Set();
function saidHTML(key){
  const at = key.indexOf(":"), id = key.slice(at + 1), line = key.startsWith("line:"), n = line && [...S.lines.values()].flat().find(x => x.id === id), e = S.entries.find(x => x["Title ID"] === (line ? n.entry_id : id));
  const text = line ? n.line : e["Review"], open = uncovered.has(key), words = `<p class="txt">${esc(text)}</p>`;
  if (!text || !(line ? n.spoilers : e["Review Spoilers"])) return text ? words : "";
  const say = open ? "Cover it" : "Read it anyway";
  return `<div class="said">${open ? words : `<div class="hid" aria-hidden="true">${"<i></i>".repeat(Math.min(3, Math.ceil(text.length / 60)))}</div>`}
   <div class="hidrow"><span class="muted">${open ? "Spoilers are showing." : `This ${line ? "line" : "review"} has spoilers.`}</span><button class="lnk" data-uncover="${esc(key)}" aria-label="${say}: ${esc(titleOf(e)["Title"])}">${say}</button></div></div>`;
}
const SHARED_LINES = 3, wholeNotes = new Set();   // of each title, until "Show all" is chosen
function sharedLines(e){
  const all = linesOf(e), few = wholeNotes.has(e["Title ID"]) ? all : all.slice(0, SHARED_LINES);
  return `<ul class="mlines" data-lines="${esc(e["Title ID"])}">${few.map(n => `<li${n.quote ? ` class="qt"` : ""}><div><span class="at">${esc(n.place || "")}</span> <div class="tx">${saidHTML("line:" + n.id)}</div> <small>${esc(lineDay(n))}${n.said_by ? `<span>Said by ${esc(n.said_by)}</span>` : ""}</small></div></li>`).join("")}</ul>${few.length < all.length ? `<button class="lnk" data-morelines="${esc(e["Title ID"])}" aria-label="Show all ${all.length} lines about ${esc(titleOf(e)["Title"])}">Show all ${all.length} lines</button>` : ""}`;
}
function renderShared(){
  const all = mineAll().sort((a, b) => SHARED_ORDER.indexOf(a["Status"]) - SHARED_ORDER.indexOf(b["Status"]) || b["Added"].localeCompare(a["Added"]));
  const kindOf = e => titleOf(e)["Media Type"], kinds = MEDIA.filter(([k]) => k !== "All" && all.some(e => kindOf(e) === k));
  const shown = all.filter(e => S.media === "All" || kindOf(e) === S.media), count = mediaCount(all);
  const newest = e => String(linesOf(e)[0].written_at || ""), notes = shown.filter(e => linesOf(e).length).sort((a, b) => newest(b).localeCompare(newest(a))), reviews = shown.filter(e => e["Review"] || e["Recommended"]).sort((a, b) => b["Review Date"].localeCompare(a["Review Date"]));
  const favs = favEntries(S.sharedFavs), st = S.sharedStyle;
  const row = (e, words) => { const t = titleOf(e); return `<article class="srow">${coverBox(t)}<div><h3>${esc(t["Title"])}</h3>${words}</div></article>`; };
  $("sharedBody").innerHTML = `<div class="plate"><div class="plate-in paper-${st.paper}">${monoHTML(st)}
    <div class="plate-tx"><h1 class="h1"><span class="hi">${esc(S.viewing)}’s log</span></h1>
     <p class="lede"><span class="hi">${esc(sinceText({"Since": S.sharedSince}, all))}${all.length ? " " + esc(count[0].toUpperCase() + count.slice(1)) + "." : ""}</span></p>${S.sharedBio ? `<p class="sbio"><span class="hi">${esc(S.sharedBio)}</span></p>` : ""}</div>
    ${favs.length ? `<section class="favs"><h2><span class="hi">Favorites</span></h2><ul class="favrow">${favs.map((e, i) => `<li>${taped(titleOf(e), i, st)}<span class="t"><span class="hi">${esc(titleOf(e)["Title"])}</span></span></li>`).join("")}</ul></section>` : ""}</div></div>
   ${S.lists.length ? `<h2>Lists</h2><div class="lcards">${S.lists.map(l => `<a class="lcard" href="#list/${esc(l.id)}">${fanHTML(onList(l).map(titleOf))}<b>${esc(l.name)}</b><span>${plural(l.titles.length, "title")}</span></a>`).join("")}</div><h2>Library</h2>` : ""}
   ${kinds.length > 1 ? `<div class="schips" role="group" aria-label="Show one medium">${[["All", "All"], ...kinds].map(([k, l]) => `<button class="chip" data-shared="${esc(k)}" aria-pressed="${S.media === k}">${esc(l)}<span class="n">${k === "All" ? all.length : all.filter(e => kindOf(e) === k).length}</span></button>`).join("")}</div>` : ""}
   ${shown.length ? `<ul class="sshelf" aria-label="Library">${shown.map(e => { const t = titleOf(e); return `<li>${coverBox(t)}<span class="t">${esc(t["Title"])}</span>${sharedMeta(e, t)}</li>`; }).join("")}</ul>` : `<p class="empty">Nothing logged yet.</p>`}
   ${notes.length ? `<h2>Margin notes</h2>${notes.map(e => row(e, sharedLines(e))).join("")}` : ""}
   ${reviews.length ? `<h2>Reviews</h2>${reviews.map(e => { const ns = newestScore(e); return row(e, `${saidHTML("review:" + e["Title ID"])}<p class="smeta">${ns ? stamp(ns.score) : ""}${e["Recommended"] ? `<span class="badge ${e["Recommended"] === "Recommended" ? "b-good" : "b-plain"}">${e["Recommended"] === "Recommended" ? "Recommended" : "Not recommended"}</span>` : ""}</p>`); }).join("")}` : ""}`;
}
$("sharedBody").addEventListener("click", ev => {
  const chip = ev.target.closest("[data-shared]");
  if (chip) { S.media = chip.dataset.shared; renderShared(); $("sharedBody").querySelector(`[data-shared="${S.media}"]`).focus(); }
  const cover = ev.target.closest("[data-uncover]");
  if (cover) {
    const key = cover.dataset.uncover;
    if (!uncovered.delete(key)) uncovered.add(key);
    cover.closest(".said").outerHTML = saidHTML(key); $("sharedBody").querySelector(`[data-uncover="${CSS.escape(key)}"]`).focus();
  }
  const more = ev.target.closest("[data-morelines]");
  if (more) {
    const id = more.dataset.morelines; wholeNotes.add(id); renderShared();
    const at = $("sharedBody").querySelectorAll(`[data-lines="${CSS.escape(id)}"] li`)[SHARED_LINES];
    at.tabIndex = -1; at.focus({preventScroll: true});
  }
  if (ev.target.id === "sharedRetry") location.reload();
});

const h0 = location.hash.slice(1);
if (viewIn(h0)) { S.view = viewIn(h0).v; setPart(viewIn(h0).y); S.wantSet = ["settings", "paperback"].includes(h0) ? h0 : ""; }
S.pendingOpen = titleIn(h0) || "";
if (history.state && VIEWS.includes(history.state.v) && (S.pendingOpen || history.state.v === S.view)) { S.view = history.state.v; if (history.state.y) setPart(history.state.y); }   // after a reload
if (/type=recovery/.test(location.hash)) A.recovering = true;
watchTop();
if (SHARED !== null) openShared();
else SB.auth.onAuthStateChange((event, session) => {
  if (event === "PASSWORD_RECOVERY") { A.recovering = true; return setTimeout(() => showAuth("reset"), 0); }
  if (event === "SIGNED_OUT") { LNTour.stop(true); LNDraft.forgetAll(); closeDlg(); typed.clear(); closeJot(); S.uid = ""; if (A.leaving) return; return setTimeout(() => showAuth(A.gone ? "gone" : "login"), 0); }
  const half = event === "INITIAL_SESSION" && /(^|&)message=Confirmation/.test(h0) ? "That’s one of two. Now open the link we sent to your other address." : "";   // changing an email takes two links
  const oldLink = event === "INITIAL_SESSION" && /(^|&)error=/.test(h0) ? "That link has expired or was already used." : "";
  if (session && (event === "SIGNED_IN" || event === "INITIAL_SESSION")) setTimeout(() => { openNotebook(session); if (half || oldLink) toast(half || oldLink); }, 0);
  else if (event === "INITIAL_SESSION" && !session) setTimeout(() => {
    if (A.recovering) return showAuth("reset");
    if (half) return showAuth("login", half, "good");
    let out = ""; try { out = sessionStorage.getItem("ln-out"); sessionStorage.removeItem("ln-out"); } catch {}
    if (LOGGED_OUT[out]) return showAuth("login", LOGGED_OUT[out], "good");
    if (/(^|&)error=/.test(h0)) return showAuth("login", "That link has expired or was already used. Try logging in, or ask for a new one.");
    showAuth(viewIn(h0) || titleIn(h0) ? "login" : authFromURL());   // a link to somewhere in the log asks for a log-in first
  }, 0);
});
document.addEventListener("visibilitychange", () => { if (!document.hidden && S.loaded && !document.querySelector("dialog[open]")) refresh().then(() => render()).catch(() => {}); });
}
/* A cover that fails to load is hidden (done here, because the security policy blocks inline onerror handlers). */
document.addEventListener("error", e => { const el = e.target; if (!(el instanceof HTMLImageElement)) return;
  if (el.hasAttribute("srcset")) return el.removeAttribute("srcset");   // the smaller copy failed: try the stored link
  if (el.dataset.first) { const first = el.dataset.first; delete el.dataset.first; el.src = first; return; }   // a cover someone picked is gone from its site: back to the catalog's
  if (el.hasAttribute("data-hide-broken")) el.style.visibility = "hidden"; }, true);
