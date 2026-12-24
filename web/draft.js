/* What someone typed and hasn't saved yet. app.js opens the windows and tells this file what it needs to know about them, in start().
   This file asks before a window closes with changes in it, and keeps a copy in this browser in case the page reloads (an iPhone can't
   warn about that) or the window closes some other way.
   A form takes part when it has data-keep, such as "review:e-12": the kind of window, then what it's about.
   The copy is deleted when the window is saved or discarded, when the person logs out, or after 30 days. It is never sent anywhere. */
window.LNDraft = (() => {
  const SAVED = "ln-draft", OPEN = "ln-open", MONTH = 30 * 864e5, MOST = 10;
  let app = null, dlg = null;   // from start()
  let win = null;   // the window that's open: {form, key, kind, base, touched, timer, asking, from}
  /* Windows that keep their text by themselves close without a question. */
  const QUIET = ["note"];
  /* Picks that aren't worth a question on their own: looking up a title in Log It, or choosing which kind of goal or title it's about. */
  const LIGHT = {add: ["#a-title", "seg:media", "seg:status"], review: ["#r-entry"], wrong: ["=n-wrong"], goal: ["=g-kind"], note: ["seg:nkind"], where: ["place"]};

  /* ----- the copy in this browser: {u: whose, d: {key: {t: when, f: [[field, value]], typed, fin, pick}}} ----- */
  function read(){
    let all = null; try { all = JSON.parse(localStorage.getItem(SAVED)); } catch {}
    if (!all || all.u !== app.who() || !all.d) return {u: app.who(), d: {}};
    for (const k in all.d) if (Date.now() - all.d[k].t > MONTH) delete all.d[k];
    return all;
  }
  function write(all){
    const keys = Object.keys(all.d).sort((a, b) => all.d[b].t - all.d[a].t);
    keys.slice(MOST).forEach(k => delete all.d[k]);
    try { if (keys.length) localStorage.setItem(SAVED, JSON.stringify(all)); else localStorage.removeItem(SAVED); } catch {}
  }

  /* ----- what's in the window right now, one value for each field ----- */
  const nameOf = el => el.type === "radio" ? "=" + el.name : el.id === "d-slide" ? "#d-prog" : el.id === "d-ep" || el.id === "d-season" ? "place" : el.id ? "#" + el.id : "";
  function values(form){
    const now = new Map();
    form.querySelectorAll("input,select,textarea").forEach(el => {
      const k = nameOf(el); if (!k || k === "place" || el.id === "d-slide" || ["hidden", "file", "password"].includes(el.type)) return;
      if (el.type !== "radio") now.set(k, el.type === "checkbox" ? el.checked : el.value); else if (el.checked) now.set(k, el.value);
    });
    form.querySelectorAll("[data-seg]").forEach(s => { if (s.dataset.seg !== "season") now.set("seg:" + s.dataset.seg, [...s.querySelectorAll("[aria-pressed=true]")].map(b => b.dataset.v).join("\n")); });
    const score = form.querySelector("#scoreBox"); if (score) now.set("score", score.dataset.value);
    if (form.querySelector("#place")) now.set("place", app.place() || "");
    return now;
  }
  /* The fields the person changed themselves. Ones the page filled in, such as the year of a title they picked, don't count. */
  function changed(){
    if (!win) return [];
    const now = values(win.form);
    return [...win.touched].filter(k => now.has(k) && String(now.get(k)) !== String(win.base.get(k) ?? "")).map(k => [k, now.get(k)]);
  }
  const heavy = list => list.filter(([k]) => !(LIGHT[win.kind] || []).includes(k));
  const isText = ([k, val]) => { const el = k[0] === "#" && win.form.querySelector(k); return !!el && !el.hidden && !!String(val).trim() && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" && !["date", "checkbox"].includes(el.type)); };

  function store(held){
    if (!win || win.held) return;
    clearTimeout(win.timer);
    const f = changed(), all = read(), some = heavy(f);
    if (win.kind === "add" && (some.length || held)) { const now = values(win.form); LIGHT.add.forEach(k => { if (!f.some(x => x[0] === k)) f.push([k, now.get(k)]); }); some.push(...f); }
    if (!some.length) { if (win.kept) { delete all.d[win.key]; win.kept = false; write(all); } return; }
    all.d[win.key] = {t: Date.now(), f, typed: some.some(isText), fin: win.form.classList.contains("justfin"), pick: win.kind === "add" ? app.picked() : null};
    win.kept = true; write(all);
  }
  /* Log It closes before it has saved, so the page it's written on can play. Whatever is in it is kept until the save has worked. */
  function hold(){ if (!win) return ""; store(true); win.held = true; return win.key; }

  /* ----- opening and closing ----- */
  /* Called whenever the window's contents change. The fields are read once the code that opened it is done with them. */
  function watch(form){
    leave();
    if (!form) return;
    const key = form.dataset.keep, w = win = {form, key, kind: key.split(":")[0], base: new Map(), touched: new Set(), own: new Set()};
    try { sessionStorage.setItem(OPEN, key); } catch {}
    queueMicrotask(() => { if (win === w) { w.base = values(form); if (QUIET.includes(w.kind)) keepAll(w); if (!("fresh" in form.dataset)) restore(w); } });
  }
  /* A note is kept until it's sent, also the part written before the window was last closed. */
  function keepAll(w){ w.base.forEach((val, k) => { if (k === "#n-text") { w.base.set(k, ""); w.touched.add(k); } }); }
  function leave(){
    if (!win) return;
    store(); win = null; removeEventListener("beforeunload", warn);
    try { sessionStorage.removeItem(OPEN); } catch {}
  }
  /* Saved, sent or deleted: there's nothing left to keep. */
  function forget(...keys){
    if (win && keys.includes(win.key)) { clearTimeout(win.timer); win = null; removeEventListener("beforeunload", warn); try { sessionStorage.removeItem(OPEN); } catch {} }
    const all = read(); keys.forEach(k => { delete all.d[k]; }); write(all);
  }
  function forgetAll(){
    if (win) { clearTimeout(win.timer); win = null; removeEventListener("beforeunload", warn); }
    try { localStorage.removeItem(SAVED); sessionStorage.removeItem(OPEN); } catch {}
  }
  /* byHand: the person did it, not the code that brings the text back. */
  function touch(key, byHand){
    if (!win || !key) return;
    win.touched.add(key);
    if (byHand) { win.own.add(key); if (win.asking) stay(false); }
    if (!QUIET.includes(win.kind)) addEventListener("beforeunload", warn);
    clearTimeout(win.timer); win.timer = setTimeout(() => store(), 300);
  }
  /* Computers warn before the page reloads or closes. Phones often can't, and that's what the copy is for. */
  function warn(ev){ store(); if (win && dlg.open && heavy(changed()).length) { ev.preventDefault(); ev.returnValue = true; } }

  /* ----- the question ----- */
  /* True when the window has to stay open because something in it isn't saved. The question then takes the place of its buttons. */
  function stop(){
    if (!win || !dlg.open || QUIET.includes(win.kind)) return false;
    const some = heavy(changed()); if (!some.length) return false;
    if (win.asking) return true;
    const typed = some.some(isText), foot = win.form.querySelector(".df:not(.ask)");
    win.from = document.activeElement; foot.hidden = true;
    win.form.insertAdjacentHTML("beforeend", `<div class="df ask" role="alertdialog" aria-labelledby="askHead" aria-describedby="askBody"><p><b id="askHead">Close without saving?</b> <span id="askBody">What you ${typed ? "typed" : "changed"} will be lost.</span></p>
     <div><button type="button" class="btn del" data-drop>Discard</button><button type="button" class="btn" data-stay>Keep ${typed ? "writing" : "editing"}</button></div></div>`);
    win.form.querySelector("[data-stay]").focus({preventScroll: true});
    win.asking = foot;   // after the focus has moved: leaving a text box counts as a change to it, and a change puts the buttons back
    store();
    return true;
  }
  function stay(back = true){
    if (!win || !win.asking) return;
    win.asking.hidden = false; win.asking = null; win.form.querySelector(".ask").remove();
    if (back && win.from && win.from.isConnected && win.form.contains(win.from)) win.from.focus({preventScroll: true});
  }

  /* ----- bringing the text back ----- */
  const FIRST = {"#r-entry": 0, "seg:media": 0, "=g-kind": 0, "#g-type": 0, "seg:punit": 1, "seg:status": 3, place: 4};
  const press = (form, name, want) => { const on = want.split("\n"); form.querySelectorAll(`[data-seg="${name}"] button`).forEach(b => { if ((b.getAttribute("aria-pressed") === "true") !== on.includes(b.dataset.v) && (on.includes(b.dataset.v) || b.parentElement.hasAttribute("data-multi") || !want)) b.click(); }); };
  function put(form, key, val){
    if (key.startsWith("seg:")) return press(form, key.slice(4), val);
    if (key === "place") { if (!form.querySelector("#place")) return; touch(key); return app.movePlace(Number(val) || 0); }
    if (key === "score") {
      const box = form.querySelector("#scoreBox"), num = x => x === "" || x == null ? null : Number(x), n = num(val), had = num(box.dataset.value), whole = n == null ? Math.floor(had) : Math.floor(n);
      if (n == null || had == null || Math.floor(had) !== whole) form.querySelector(`[data-score="${whole}"]`).click();
      if (n != null && (n % 1 !== 0) !== (num(box.dataset.value) % 1 !== 0)) form.querySelector("#halfPt").click();
      return;
    }
    if (key[0] === "=") { const r = [...form.querySelectorAll(`input[name="${key.slice(1)}"]`)].find(x => x.value === val); if (!r) return; r.checked = true; return r.dispatchEvent(new Event("change", {bubbles: true})); }
    const el = form.querySelector(key); if (!el) return;
    if (key === "#a-title") { touch(key); return app.typeTitle(val); }   // without searching again
    if (el.type === "checkbox") el.checked = val; else el.value = val;
    el.dispatchEvent(new Event("input", {bubbles: true})); el.dispatchEvent(new Event("change", {bubbles: true}));
  }
  /* Some fields show up or change with another, so the ones that aren't right yet get a second turn. */
  function fill(w, f){
    const order = f.filter(([k]) => !w.own.has(k)).sort((a, b) => (FIRST[a[0]] ?? 2) - (FIRST[b[0]] ?? 2));
    for (let turn = 0; turn < 3; turn++) {
      const now = values(w.form), left = order.filter(([k, val]) => String(now.get(k) ?? "") !== String(val));
      if (!left.length) break;
      left.forEach(([k, val]) => put(w.form, k, val));
    }
  }
  async function restore(w){
    const d = read().d[w.key]; if (!d) return;
    w.kept = true;
    const before = [...values(w.form)].join("|"), body = w.form.querySelector(".db");
    fill(w, d.f);
    if ([...values(w.form)].join("|") === before) return;
    body.insertAdjacentHTML("afterbegin", `<div class="kept" role="status"><p>We kept what you ${d.typed ? "typed" : "changed"} ${whenSaid(d.t)}.</p><button type="button" class="lnk" data-over>Start over</button></div>`);
    body.scrollTop = dlg.scrollTop = 0;
    if (d.pick && w.kind === "add") {
      await app.pickAgain(d.pick, () => win === w);
      if (win === w) fill(w, d.f);   // the title brought its own details and episodes
    }
  }
  function whenSaid(t){
    const d = new Date(t), at = d.toLocaleTimeString(undefined, {hour: "numeric", minute: "2-digit"}), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5);
    return days === 0 ? `today at ${at}` : days === 1 ? `yesterday at ${at}` : `on ${d.toLocaleDateString(undefined, {month: "long", day: "numeric"})} at ${at}`;
  }
  /* After a reload, the window that was open comes back with its text. Called once the log is open, which is also when old copies go. */
  function reopen(){
    write(read());
    let key = ""; try { key = sessionStorage.getItem(OPEN) || ""; sessionStorage.removeItem(OPEN); } catch {}
    const d = key && read().d[key]; if (d && !dlg.open) app.open(key, d.fin);
  }

  /* o: {dlg, who() (whose log this is), open(key, fin) (opens a window by its name), and what Log It and the episode picker have right now:
     place(), movePlace(p), typeTitle(text), picked(), pickAgain(pick, still)} */
  function start(o){
    app = o; dlg = o.dlg;
    dlg.addEventListener("input", ev => touch(nameOf(ev.target), ev.isTrusted));
    dlg.addEventListener("change", ev => {
      if (ev.target.id === "r-entry" && win) { const first = win.base.get("#r-entry"); win.base = values(win.form).set("#r-entry", first); }   // another title brings its own score and review
      touch(nameOf(ev.target), ev.isTrusted);
    });
    dlg.addEventListener("click", ev => {
      const b = ev.target.closest("button"); if (!b || !win) return;
      if ("stay" in b.dataset) return stay();
      if ("drop" in b.dataset) { forget(win.key); return dlg.close(); }
      if ("over" in b.dataset) { const {key, form} = win; forget(key); app.open(key, form.classList.contains("justfin")); const x = dlg.querySelector(".x"); if (x && !dlg.querySelector("#a-title")) x.focus(); return; }
      const s = b.closest("[data-seg]");
      if (b.dataset.score || b.id === "halfPt") touch("score", ev.isTrusted); else if (b.dataset.ep || s && s.dataset.seg === "season") touch("place", ev.isTrusted); else if (s) touch("seg:" + s.dataset.seg, ev.isTrusted);
      else if (b.id === "resetLook") win.base.forEach((_, k) => { if (/^(=s-|#s-)/.test(k)) touch(k, true); });
    });
    /* The ways to close a window: its own buttons, Esc, and a phone's Back gesture (the browser's Back button is in app.js, with the rest of the history). */
    dlg.addEventListener("click", ev => { if (ev.target.closest('[value="cancel"]') && stop()) ev.preventDefault(); }, true);
    dlg.addEventListener("keydown", ev => { if (ev.key !== "Escape" || ev.defaultPrevented || !win) return; if (win.asking) { ev.preventDefault(); stay(); } else if (stop()) ev.preventDefault(); });
    dlg.addEventListener("cancel", ev => { if (ev.target === dlg && stop()) ev.preventDefault(); });
    dlg.addEventListener("close", () => { if (!dlg.open) leave(); });
    addEventListener("pagehide", () => store());
    document.addEventListener("visibilitychange", () => { if (document.hidden) store(); });
  }
  return {start, watch, leave, stop, hold, forget, forgetAll, reopen, key: () => win ? win.key : ""};
})();
