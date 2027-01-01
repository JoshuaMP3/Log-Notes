/* Log Notes: reads the file someone brings from another app, or their own Log Notes backup.
   Everything here runs in the browser. The file itself is never sent anywhere: only titles, authors, years and book or
   list numbers go to the look-up that matches them to the catalog.
   read(source, files) gives back {items, goals, lists}. Each item has what the look-up needs, and "entry" and "runs" ready for the database. */
window.LNImport = (() => {
  const sorry = message => ({code: "tool_error", message});

  /* ---------- opening files ---------- */
  const inflate = async (bytes, kind) => {
    if (!window.DecompressionStream) throw sorry("This browser can’t open zipped files. Update it, or unzip the file first and choose what’s inside.");
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream(kind))).arrayBuffer());
  };
  /* A zip lists its files at the very end; each one is then found from that list. */
  async function unzip(bytes){
    const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = [];
    let end = bytes.length - 22;
    while (end >= 0 && d.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw sorry("That zip file didn’t open. Download it again, then choose the new one.");
    for (let n = d.getUint16(end + 10, true), at = d.getUint32(end + 16, true); n > 0; n--) {
      const how = d.getUint16(at + 10, true), size = d.getUint32(at + 20, true), nameLen = d.getUint16(at + 28, true), from = d.getUint32(at + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
      if (/\.csv$/i.test(name)) {
        const start = from + 30 + d.getUint16(from + 26, true) + d.getUint16(from + 28, true), part = bytes.subarray(start, start + size);
        out.push({name, bytes: how ? await inflate(part, "deflate-raw") : part});
      }
      at += 46 + nameLen + d.getUint16(at + 30, true) + d.getUint16(at + 32, true);
    }
    return out;
  }
  /* What a file is comes from its first bytes, because browsers and phones often rename downloads. */
  async function open(files){
    const out = [];
    for (const f of files) {
      let bytes = new Uint8Array(await f.arrayBuffer());
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = await inflate(bytes, "gzip");
      if (bytes[0] === 0x50 && bytes[1] === 0x4b) out.push(...await unzip(bytes)); else out.push({name: f.name, bytes});
    }
    return out.map(f => ({name: f.name, text: new TextDecoder().decode(f.bytes)}));   // TextDecoder also drops the mark some apps put first
  }

  /* ---------- small readers ---------- */
  function csv(text){
    const rows = []; let row = [], cell = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++; } else quoted = false; }
      else if (c === '"') quoted = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
      else if (c !== "\r") cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    const head = (rows.shift() || []).map(h => h.trim());
    return {head, rows: rows.filter(r => r.length > 1).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || "").trim()])))};
  }
  /* Reviews come with web formatting. Only the words are kept. */
  const plain = html => {
    if (!html) return null;
    const doc = new DOMParser().parseFromString(html.replace(/<br\s*\/?>|<\/p>/gi, "\n"), "text/html");
    return doc.body.textContent.replace(/\n{3,}/g, "\n\n").trim() || null;
  };
  const day = s => { const m = /^(\d{4})[-/](\d\d)[-/](\d\d)/.exec(s || ""); return m && m[2] !== "00" && m[3] !== "00" ? `${m[1]}-${m[2]}-${m[3]}` : null; };
  const dayOrYear = s => day(s) || (/^[1-9]\d{3}/.test(s || "") ? s.slice(0, 4) : null);
  const addedOn = s => day(s) ? day(s) + "T12:00:00Z" : undefined;
  const whole = s => /^\d+$/.test(s || "") ? Number(s) : null;
  const score = (s, by) => Number(s) > 0 ? Math.min(10, Number(s) * by) : null;

  /* ---------- Goodreads: one CSV ---------- */
  const BINDING = [[/audio|audible/i, "Audiobook"], [/kindle|ebook|nook/i, "Ebook"], [/hardcover|library binding/i, "Hardcover"], [/paperback/i, "Paperback"]];
  function goodreads(files){
    const f = files.map(x => csv(x.text)).find(x => x.head.includes("Book Id") && x.head.includes("Exclusive Shelf"));
    if (!f) throw sorry("That doesn’t look like a Goodreads export. The file is usually called goodreads_library_export.csv.");
    return f.rows.filter(r => r["Title"]).map(r => {
      /* "Dune Messiah (Dune, #2)": the series is part of the title */
      const [, title, series, order] = /^(.+?)\s*\(([^()]+?),?\s+#(\d+(?:\.\d+)?)[^()]*\)$/.exec(r["Title"]) || [null, r["Title"], null, null];
      const shelf = r["Exclusive Shelf"], finished = day(r["Date Read"]), rating = score(r["My Rating"], 2), review = plain(r["My Review"]);
      const status = shelf === "read" ? "Finished" : shelf === "currently-reading" ? "In Progress" : /dnf|did-?not-?finish|abandon|gave-?up/i.test(shelf) ? "Dropped"
        : /hold|pause/i.test(shelf) ? "On Hold" : finished ? "Finished" : "Planned";
      return {media: "Book", title, author: r["Author"], year: whole(r["Original Publication Year"]) || whole(r["Year Published"]), series, order,
        isbn: [r["ISBN13"], r["ISBN"]].map(x => (x || "").replace(/[^\dX]/gi, "")).filter(Boolean),
        entry: {status, finished: status === "Finished" ? finished : null, rating, review, review_date: rating || review ? finished : null,
          format: (BINDING.find(([like]) => like.test(r["Binding"])) || [])[1] || null, notes: plain(r["Private Notes"]), added_at: addedOn(r["Date Added"])}};
    });
  }

  /* ---------- Letterboxd: several CSVs in a zip ---------- */
  function letterboxd(files){
    const part = {};
    /* The zip also has films the person deleted, and their lists and likes, in folders of their own. */
    files.filter(f => !/(^|\/)(deleted|orphaned|likes|lists)\//i.test(f.name)).forEach(f => {
      const kind = /(?:^|\/)(watched|watchlist|ratings|diary|reviews)\b[^/]*$/i.exec(f.name), t = kind && csv(f.text);
      if (t && t.head.includes("Letterboxd URI") && t.head.includes("Name")) part[kind[1].toLowerCase()] = t.rows;
    });
    if (!Object.keys(part).length) throw sorry("That doesn’t look like a Letterboxd export. Choose the zip file, or the CSV files from inside it.");
    const films = new Map();
    const film = r => {
      const id = r["Name"] + "|" + r["Year"];
      if (!films.has(id)) films.set(id, {title: r["Name"], year: whole(r["Year"]), watched: false, dates: [], days: []});
      const f = films.get(id); if (day(r["Date"])) f.dates.push(day(r["Date"]));
      return f;
    };
    (part.watchlist || []).forEach(film);
    (part.watched || []).forEach(r => { film(r).watched = true; });
    (part.ratings || []).forEach(r => { const f = film(r); f.watched = true; f.rating = score(r["Rating"], 2); });
    (part.diary || []).forEach(r => { const f = film(r); f.watched = true; f.days.push({on: day(r["Watched Date"]) || day(r["Date"]), again: r["Rewatch"] === "Yes", rating: score(r["Rating"], 2)}); });
    (part.reviews || []).forEach(r => { const f = film(r); f.watched = true; f.rating ??= score(r["Rating"], 2); f.review = plain(r["Review"]); f.reviewed = day(r["Date"]); });
    return [...films.values()].filter(f => f.title).map(f => {
      const days = f.days.sort((a, b) => a.on < b.on ? -1 : 1), first = days.length && !days[0].again ? days.shift() : null;
      const rating = first && days.length ? first.rating ?? f.rating : f.rating ?? (first && first.rating), last = days[days.length - 1];
      /* The score on the film's page is the newest one, so it belongs to the latest rewatch. */
      if (last && f.rating) last.rating = f.rating;
      return {media: "Movie", title: f.title, year: f.year,
        entry: f.watched ? {status: "Finished", finished: first && first.on, rating: rating ?? null, review: f.review || null, review_date: f.review ? f.reviewed : rating ? first && first.on : null, added_at: addedOn(f.dates.sort()[0])}
          : {status: "Planned", added_at: addedOn(f.dates.sort()[0])},
        runs: days.map((d, i) => ({run_no: i + 2, status: "Finished", finished: d.on, updated_rating: d.rating, added_at: addedOn(d.on)}))};
    });
  }

  /* ---------- MyAnimeList: an XML file for anime, another for manga ---------- */
  const MAL_STATUS = {"watching": "In Progress", "reading": "In Progress", "1": "In Progress", "completed": "Finished", "2": "Finished", "on-hold": "On Hold", "3": "On Hold", "dropped": "Dropped", "4": "Dropped"};
  function myanimelist(files){
    const lists = files.map(f => new DOMParser().parseFromString(f.text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ""), "text/xml")).filter(d => d.documentElement.nodeName === "myanimelist");
    if (!lists.length) throw sorry("That doesn’t look like a MyAnimeList export. The file’s name usually starts with animelist or mangalist.");
    const read = (doc, tag, media, id, name, count, books) => [...doc.getElementsByTagName(tag)].map(el => {
      const get = k => { const x = el.getElementsByTagName(k)[0]; return x ? x.textContent.trim() : ""; };
      const status = MAL_STATUS[get("my_status").toLowerCase()] || "Planned", finished = dayOrYear(get("my_finish_date")), rating = score(get("my_score"), 1);
      const volumes = books && status !== "Finished" && !whole(get(count)) && whole(get(books));   // progress here is in chapters, so a volume count goes in the notes
      return {media, title: get(name), malId: whole(get(id)),
        entry: {status, progress: whole(get(count)) || null, started: day(get("my_start_date")), finished: status === "Finished" ? finished : null, rating,
          review_date: rating ? finished : null, notes: [get("my_comments"), volumes ? `Read ${volumes} volume${volumes === 1 ? "" : "s"}.` : ""].filter(Boolean).join("\n\n") || null}};
    }).filter(x => x.malId);
    return lists.flatMap(d => [...read(d, "anime", "Anime", "series_animedb_id", "series_title", "my_watched_episodes"), ...read(d, "manga", "Manga", "manga_mangadb_id", "manga_title", "my_read_chapters", "my_read_volumes")]);
  }

  /* ---------- a Log Notes backup, made by download.js ---------- */
  const pick = (row, keys) => Object.fromEntries(keys.filter(k => row[k] != null).map(k => [k, row[k]]));
  const TITLE = ["title", "media_type", "creator", "year", "release_date", "genres", "series", "series_order", "part_type", "total", "unit", "length", "hours_main", "hours_full", "length_source", "source", "source_id", "cover_url", "seasons", "aired", "ended"];
  const ENTRY = ["status", "priority", "progress", "progress_unit", "own_total", "own_cover", "up_next", "started", "finished", "format", "access", "copy", "store", "tags", "notes", "dlc_expansions", "rating", "recommended", "review", "review_date", "review_spoilers", "notes_spoilers", "added_at"];
  const LINE = ["place", "line", "spoilers", "quote", "said_by", "written_at"];
  const STEP = ["saved_at", "before", "after", "unit", "status"];
  const RUN = ["run_no", "status", "format", "started", "finished", "how_its_going", "updated_rating", "added_at"];
  const GOAL = ["year", "goal_type", "media_type", "target", "details", "goal", "visibility", "count_repeats", "added_at"];
  const LIST = ["name", "about", "titles", "numbered", "is_public", "added_at"];
  /* "notes" in an entry, here and from the other apps, is one note without a date. The database turns it into the title's first margin note.
     Backups from before December 25, 2026 have it, and newer ones have margin_notes instead. */
  function backup(files){
    let d = null;
    for (const f of files) try { const x = JSON.parse(f.text); if (x && x.app === "Log Notes" && Array.isArray(x.entries)) d = x; } catch { /* not a backup: said below */ }
    if (!d) throw sorry("That doesn’t look like a Log Notes backup. Choose the full backup, with a name that ends in .json. The spreadsheet can’t be imported.");
    if (d.version !== 1) throw sorry("This backup was made by a newer version of Log Notes. Reload the page, then try again.");
    const items = d.entries.filter(e => e.title && e.title.title).map(e => ({media: e.title.media_type, title: e.title.title, year: e.title.year, titleId: e.title_id, row: pick(e.title, TITLE),
      entry: pick(e, ENTRY), price: e.target_price, runs: (d.replays || []).filter(r => r.entry_id === e.id).map(r => pick(r, RUN)),
      lines: (d.margin_notes || []).filter(n => n.entry_id === e.id && n.line).map(n => pick(n, LINE)),
      steps: (d.progress_steps || []).filter(s => s.entry_id === e.id && s.saved_at && s.after != null).map(s => pick(s, STEP))}));   // backups from before December 31, 2026 have none
    return {items, goals: (d.goals || []).map(g => pick(g, GOAL)), lists: (d.lists || []).map(l => pick(l, LIST)),
      stories: (d.stories || []).filter(x => Array.isArray(x.titles)).map(x => pick(x, ["titles"])), best: (d.best_of || []).filter(x => x.year && Array.isArray(x.picks)).map(x => pick(x, ["year", "picks"]))};   // backups from before December 24, 2026 have no lists
  }

  const READERS = {"Goodreads": goodreads, "Letterboxd": letterboxd, "MyAnimeList": myanimelist, "Log Notes": backup};
  async function read(source, files){
    const got = READERS[source](await open(files)), log = {goals: [], lists: [], ...(Array.isArray(got) ? {items: got} : got)};
    if (!log.items.length) throw sorry("There’s nothing to import in that file. Check that you chose the right one.");
    return log;
  }
  return {read};
})();
