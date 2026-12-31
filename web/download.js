/* Log Notes: turns someone's log into a file they can keep. The file is made in the browser, so nothing is sent anywhere.
   Both kinds are built from the database rows: entries (each with its title and target price), margin notes, replays, goals, lists, linked stories and
   the best of each year.
   Only the backup has every change of progress (progress_steps). */
window.LNDownload = (() => {
  const KIND = {"Video Game": "Game", "TV Series": "TV"};
  const UNIT = {"%": "percent"};
  const COLUMNS = [
    ["Title", e => e.titles.title], ["Medium", e => KIND[e.titles.media_type] || e.titles.media_type], ["Creator", e => e.titles.creator], ["Year", e => e.titles.year],
    ["Series", e => e.titles.series], ["Status", e => e.status], ["Progress", e => e.progress],
    ["Progress unit", e => { const u = e.progress_unit || e.titles.unit; return e.progress == null ? "" : UNIT[u] || u; }],
    ["Score", e => e.rating], ["Recommended", e => e.recommended], ["Review", e => e.review], ["Review date", e => e.review_date],
    ["Started", e => e.started], ["Finished", e => e.finished], ["Margin notes", e => lines(e)], ["Tags", e => (e.tags || []).join(", ")],
    ["Format", e => e.format], ["Access", e => e.access], ["Physical or digital", e => e.copy], ["Store", e => e.store], ["Priority", e => e.priority], ["Up next", e => e.up_next],
    ["Target price", e => target(e)], ["DLC and expansions", e => e.dlc_expansions], ["Added", e => String(e.added_at || "").slice(0, 10)]];
  /* Every line in one cell, oldest first: "2026-12-19, 41%: The farm is a whole second game." */
  let notes = [];
  const lines = e => notes.filter(n => n.entry_id === e.id).sort((a, b) => String(a.written_at || "").localeCompare(String(b.written_at || "")))
    .map(n => { const at = [String(n.written_at || "").slice(0, 10), n.place].filter(Boolean).join(", "); return (at ? at + ": " : "") + (n.quote ? `“${n.line}”` + (n.said_by ? `, ${n.said_by}` : "") : n.line); }).join("\n");
  const target = e => { const p = Array.isArray(e.entry_private) ? e.entry_private[0] : e.entry_private; return p ? p.target_price : null; };

  /* A spreadsheet runs text that starts with one of these as a formula, so an apostrophe goes in front to keep it as text. */
  const cell = x => {
    if (x == null) return "";
    const s = typeof x === "string" && /^[=+\-@\t\r]/.test(x) ? "'" + x : String(x);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const byTitle = (a, b) => a.titles.title.localeCompare(b.titles.title);
  /* The mark at the front tells Excel the file holds accented letters. */
  const spreadsheet = d => (notes = d.margin_notes, "\ufeff") + [COLUMNS.map(c => c[0]), ...[...d.entries].sort(byTitle).map(e => COLUMNS.map(c => c[1](e)))].map(r => r.map(cell).join(",")).join("\r\n") + "\r\n";

  const without = (row, ...keys) => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));
  /* version: raise it when the shape changes, so a later import knows what it is reading. */
  const backup = d => JSON.stringify({app: "Log Notes", version: 1, exported_at: new Date().toISOString(),
    profile: {username: d.profile.username, bio: d.profile.bio, is_public: d.profile.is_public, since: d.profile.since, favorites: d.profile.favorites, page_style: d.profile.page_style, country: d.profile.country, services: d.profile.services},
    entries: d.entries.map(e => ({...without(e, "profile_id", "titles", "entry_private", "notes", "notes_spoilers"), target_price: target(e), title: without(e.titles, "created_by", "cover_drive_file_id")})),
    margin_notes: d.margin_notes, progress_steps: d.progress_steps, replays: d.replays, goals: d.goals.map(g => without(g, "profile_id")), lists: d.lists.map(l => without(l, "profile_id", "import_id")),
    stories: d.stories.map(x => without(x, "profile_id")), best_of: d.best_of.map(x => without(x, "profile_id"))}, null, 2);

  function save(name, text, type){
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], {type})); a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  return {spreadsheet, backup, save};
})();
