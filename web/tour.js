/* The first-time tour: a card that asks, then four stops around the page. It never starts by itself. app.js tells this file what it needs
   in start(), and draws the pages behind it.
   The part being shown stays lit through a hole in a dark sheet. The sheet is a window over the whole page, so nothing under it can be
   pressed until the tour ends.
   An empty log has nothing to show, so then the pages have the example titles below. They're never saved, and go away with the tour. */
window.LNTour = (() => {
  const SEEN = "ln-tour";   // who was asked in this browser
  let app = null, box = null;   // from start()
  let at = null;   // the stop: 0 is the card that asks, null is no tour
  let ex = false, again = false, had = null;   // example titles? started from Settings? the filters to put back

  const T = (id, title, media, creator, year, cover, more) => ({"Title ID": "ex-" + id, "Title": title, "Media Type": media, "Creator": creator, "Year": String(year), "Cover URL": cover, "Genres": "", ...more});
  const steam = n => `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${n}/library_600x900.jpg`, tmdb = s => `https://image.tmdb.org/t/p/w780/${s}.jpg`;
  const GAME = h => ({"Unit": "%", "Total": 100, "Hours (Main)": h});
  const TITLES = [T("p5", "Persona 5 Royal", "Video Game", "ATLUS", 2022, steam(1687950), GAME(118)), T("dave", "Dave the Diver", "Video Game", "MINTROCKET", 2023, steam(1868140), GAME(28)),
    T("drama", "The Drama", "Movie", "Kristoffer Borgli", 2026, tmdb("rnIOUhzwJDfgQakx8EjoNyItKgs"), {"Unit": "minutes", "Total": 105}),
    T("rdr", "Red Dead Redemption 2", "Video Game", "Rockstar Games", 2018, steam(1174180), GAME(89.5)),
    T("sv", "Sentimental Value", "Movie", "Joachim Trier", 2025, tmdb("AcbS8VMysrTpG9r4dgK1oyLsKYn"), {"Unit": "minutes", "Total": 133})];
  const playing = (id, h) => ({"Title ID": "ex-" + id, "Status": "In Progress", "Progress": h, "Progress Unit": "hours", "Started": app.daysBack(id === "p5" ? 15 : 20)}), done = (id, n) => ({"Title ID": "ex-" + id, "Status": "Finished", "Rating": n});
  const entries = () => [playing("p5", 42), playing("dave", 8), done("drama", 8), done("rdr", 9.5), done("sv", 9)]
    .map((e, i) => ({"Entry ID": e["Title ID"], "Progress": null, "Rating": null, "Finished": "", "Started": "", "Added": new Date(Date.now() - i * 6e4).toISOString(), ...e, Example: true}));

  /* ----- the words ----- */
  const STOPS = () => [null,
    {of: "desk", page: "home", h: "What you’re in the middle of", p: "Anything you mark In Progress sits on your desk. Update it from here, or press Finish when you’re done." + (ex ? " The example titles go away after the tour." : "")},
    {of: "lib", page: "library", h: "Everything you’ve logged", p: "Your Library keeps every title and score. Search it, or show only games, movies, TV, books, manga or anime."},
    {of: "pro", page: "library", h: "Your profile and settings", p: app.guest() ? "Change how the site looks here. When you want to keep your log, press Sign up at the top and it comes with you." : "Change how the site looks, bring in a log from another app, or share yours with a link."},
    {of: "log", page: "library", ...(app.guest() || ex ? {h: "Now log your first title", p: app.guest() ? "Type a title and pick it from the list. The cover and details fill in for you." : "Pick a game, movie, TV show, book, manga or anime. The cover and details fill in for you."}
      : {h: "Add something new", p: "Log It is on every page. Pick the medium, type the title, and the cover and details fill in."})}];
  const LAST = 4;

  /* ----- drawing ----- */
  const $ = s => box.querySelector(s), page = s => [...document.querySelectorAll(s)].find(x => x.offsetWidth);
  const parts = () => ({desk: page("#v-home .ph-lead") || page("#v-home .desk") || page("#v-home .going") || page("#v-home .firsts") || page("#v-home .home-in>.empty"), lib: page("#t-library"), pro: page("#pBtn") || page("#t-profile"), log: page("#addBtn")});
  function draw(){
    const s = STOPS()[at];
    box.className = at ? "at-" + s.of : "asks";
    box.innerHTML = at === 0 ? `<section class="tr-card"><span class="tr-tape" aria-hidden="true"></span><svg class="lnmark" width="56" height="56" aria-hidden="true"><use href="#lnflat"/></svg>
      <h2 id="trH"></h2><p id="trP">Want a quick look around? It’s four short stops, and the last one helps you log your first title.</p>
      <div class="tr-row"><button type="button" class="btn act tr-go" data-go="next">Show me around</button><button type="button" class="btn stay" data-go="stop">Not now</button></div></section>`
     : `<div class="tr-lit"></div><section class="tr-note"><span class="tr-tape" aria-hidden="true"></span><i class="tr-arr" aria-hidden="true"></i><h2 id="trH">${s.h}</h2><p id="trP">${s.p}</p>
      <div class="tr-ft"><span class="tr-n">${at} of ${LAST}</span>${at > 1 ? `<button type="button" class="btn stay" data-go="back">Back</button>` : ""}<button type="button" class="btn act tr-go" data-go="next" aria-describedby="trH trP">${at < LAST ? "Next" : "Log a title"}</button></div>
      <button type="button" class="lnk" data-go="stop">${at < LAST ? "Skip the tour" : "Close the tour"}</button></section>`;
    if (at === 0) $("h2").textContent = app.guest() || !app.name() ? "Welcome to Log Notes" : "Welcome, " + app.name();
    if (!box.open) box.showModal();
    if (at) { reveal(); place(); }
    $(".tr-go").focus({preventScroll: true});
  }
  /* What's lit: the part itself, without the empty space next to a row of covers. Of a long list, only the first rows that fit. */
  function lit(){
    const el = parts()[STOPS()[at].of]; if (!el) return null;
    const r = el.getBoundingClientRect(), rows = el.matches(".desk,.going") ? [...el.children].map(x => x.getBoundingClientRect()) : [], room = app.phone() ? noteTop() - 52 : innerHeight - 120;
    const some = el.matches(".going") ? rows.filter((x, i) => !i || x.bottom - r.top <= room) : rows;
    return {l: r.left, t: r.top, r: el.matches(".desk") ? Math.max(...rows.map(x => x.right)) : r.right, b: some.length ? Math.max(...some.map(x => x.bottom)) : r.bottom};
  }
  const EDGE = {desk: 14, lib: 5, pro: 7, log: 7};
  /* The page moves so that the lit part and its note both fit on the screen. */
  function reveal(){
    window.scrollTo(0, 0);
    const r = lit(); if (!r) return;
    const of = STOPS()[at].of, small = app.phone(), end = small && of === "desk" ? noteTop() - 26 : innerHeight - 24;
    if (of !== "desk") {   // on a phone held sideways, the page moves up to make room for the note under the lit part
      const over = r.b + 24 + $(".tr-note").offsetHeight - (innerHeight - 14);
      if (!small && over > 0) window.scrollTo(0, Math.max(0, Math.min(over, r.t - 26)));
      return;
    }
    if (r.b > end) window.scrollTo(0, Math.max(0, small ? r.b - end : Math.min(r.b - end, r.t - 26)));   // on a short phone the top of the cover may go, never the buttons
  }
  const noteTop = () => $(".tr-note").getBoundingClientRect().top;
  function place(){
    if (!at) return;
    const r = lit(), hole = $(".tr-lit"), note = $(".tr-note"), arr = $(".tr-arr"), of = STOPS()[at].of, pad = EDGE[of], small = app.phone();
    hole.hidden = !r; note.style.cssText = arr.style.cssText = ""; note.classList.remove("free");
    if (!r) return note.classList.add("free");
    Object.assign(hole.style, {left: r.l + "px", top: r.t + "px", width: r.r - r.l + "px", height: r.b - r.t + "px"});
    const w = note.offsetWidth, h = note.offsetHeight, mid = (r.l + r.r) / 2, fit = (x, most) => Math.max(14, Math.min(most, x));
    const put = (x, y) => { note.style.left = x + "px"; note.style.top = y + "px"; note.style.right = note.style.bottom = "auto"; };
    const point = (x, up) => { arr.style.left = Math.max(18, Math.min(w - 38, mid - x - 10)) + "px"; arr.style[up ? "top" : "bottom"] = "-9px"; };
    if (small) return of === "desk" ? note.classList.add("free") : point(note.getBoundingClientRect().left, false);   // the note's own place, above the bar at the bottom
    if (of !== "desk") { const x = fit(of === "lib" ? r.l : r.r + 2 - w, innerWidth - w - 14); put(x, fit(r.b + 24, innerHeight - h - 14)); return point(x, true); }
    if (r.r + pad + 26 + w <= innerWidth - 14) { put(r.r + pad + 26, fit(r.t + 36, innerHeight - h - 14)); arr.style.left = "-9px"; arr.style.top = "44px"; return; }
    note.classList.add("free"); put(fit(r.r + 20 - w, innerWidth - w - 14), fit(r.b - 60, innerHeight - h - 14));   // no room beside it, so the note covers a corner
  }

  /* ----- moving through it ----- */
  function go(n){
    if (at === null || at === 0) { ex = app.empty(); had = app.clear(); }
    at = n; app.show(STOPS()[n].page); draw();
  }
  /* Returns whether there was a tour to end. quiet: without saying where to find it again. */
  function stop(quiet){
    if (at === null) return false;
    const touring = at > 0; at = null; ex = false;
    if (box.open) box.close();
    box.innerHTML = "";
    if (touring) { app.back(had); app.show("home"); window.scrollTo(0, 0); }
    if (!quiet && !again) app.say("You can take the tour any time from Settings.");
    return true;
  }
  /* Asks once in each browser, and only someone whose log is still empty. Returns whether it asked. */
  function greet(){
    let seen = ""; try { seen = localStorage.getItem(SEEN); } catch {}
    if (at !== null || seen === app.who() || !app.empty()) return false;
    try { localStorage.setItem(SEEN, app.who()); } catch {}
    again = false; at = 0; draw();
    return true;
  }
  const begin = () => { again = true; go(1); };
  function start(given){
    app = given; box = document.createElement("dialog"); box.id = "tour";
    box.setAttribute("aria-labelledby", "trH"); box.setAttribute("aria-describedby", "trP"); document.body.append(box);
    box.addEventListener("click", ev => {
      const b = ev.target.closest("[data-go]"); if (!b) return;
      ev.stopPropagation();
      if (b.dataset.go === "stop") return stop();
      if (b.dataset.go === "back") return go(at - 1);
      if (at < LAST) return go(at + 1);
      stop(true); app.log();
    });
    box.addEventListener("keydown", ev => {
      if (!at || ev.altKey || ev.ctrlKey || ev.metaKey) return;
      if (ev.key === "ArrowRight" && at < LAST) go(at + 1); else if (ev.key === "ArrowLeft" && at > 1) go(at - 1);
    });
    box.addEventListener("cancel", ev => { ev.preventDefault(); stop(); });   // Esc, and Back on Android
    box.addEventListener("close", () => stop(true));
    addEventListener("scroll", () => { if (at) requestAnimationFrame(place); }, {passive: true});
    addEventListener("resize", () => { if (at) requestAnimationFrame(() => { if (at) { reveal(); place(); } }); });
  }
  return {start, greet, begin, stop, examples: () => ex ? {titles: TITLES, entries: entries()} : null};
})();
