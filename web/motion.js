/* Log Notes: the small movements. Each one answers something the person did, is over in about half a second, and never holds up the
   next tap. None of them run when the device asks for less motion. app.js says what moved; this file only does the moving. */
window.LNMove = (() => {
  const still = matchMedia("(prefers-reduced-motion: reduce)"), EASE = "cubic-bezier(.3,.9,.3,1)", main = document.getElementById("main");
  const on = () => !still.matches && document.visibilityState === "visible";
  const play = (el, frames, opts) => el.animate(frames, {easing: EASE, fill: "backwards", ...opts});
  const shows = x => x.checkVisibility ? x.checkVisibility() : x.getClientRects().length > 0;   // Safari has checkVisibility since 17.4
  const ended = (x, fn) => x.finished.then(fn, () => {});

  /* ----- covers ----- */
  const inside = r => r.width > 0 && r.bottom > 24 && r.top < innerHeight - 24 && r.right > 0 && r.left < innerWidth;
  const picture = box => box.querySelector("img");
  /* Where a cover is right now and the picture it shows. Nothing when it isn't on the screen. */
  function spot(box){
    if (!on() || !box || !shows(box)) return null;
    const r = box.getBoundingClientRect(), pic = picture(box);
    return inside(r) ? {x: r.left, y: r.top, w: r.width, src: pic && pic.complete && pic.naturalWidth ? pic.currentSrc : ""} : null;
  }
  /* The cover of a title on the page behind. near: what was tapped, which comes first. */
  function coverOf(id, near){
    const key = CSS.escape(id), all = [...main.querySelectorAll(`[data-open="${key}"],tr[data-row="${key}"]`)];
    if (near && near.isConnected) all.unshift(near, near.closest("article,li") || near);
    return all.map(x => x.querySelector(".pp,.th")).find(x => x && shows(x) && inside(x.getBoundingClientRect())) || null;
  }
  const openCover = box => [...box.querySelectorAll(".dposter>.pp,.ph-head>.pp")].find(x => shows(x)) || null;
  const lift = page => { const pic = page && openCover(page); if (pic) pic.style.visibility = "hidden"; };   // its cover is on the way already
  let flights = [];
  const land = () => { flights.splice(0).forEach(f => f()); };
  /* A copy of the cover travels from where it was to where it is now. Both real covers keep still, so nothing else on the page shifts. */
  const LOOKS = ["background", "border", "borderRadius", "boxShadow", "color", "font", "padding", "overflow", "inset", "position", "display", "objectFit"];
  function fly(from, box, ms){
    if (!from || !box || !shows(box)) return;
    const to = box.getBoundingClientRect(); if (!to.width) return;
    const shade = getComputedStyle(box).boxShadow, copy = box.cloneNode(true), real = [box, ...box.querySelectorAll("*")];
    [copy, ...copy.querySelectorAll("*")].forEach((c, i) => { const s = getComputedStyle(real[i]); LOOKS.forEach(k => { c.style[k] = s[k]; }); });
    copy.className = "fly"; copy.setAttribute("aria-hidden", "true"); copy.querySelectorAll("img").forEach(x => { x.alt = ""; x.loading = "eager"; x.style.width = x.style.height = "100%"; });
    Object.assign(copy.style, {position: "fixed", inset: "auto", left: to.left + "px", top: to.top + "px", width: to.width + "px", height: to.height + "px", margin: 0, boxShadow: shade});
    /* The large picture may still be loading, so the small one stays underneath until it's there. */
    if (from.src) [copy, box].forEach(x => { const pic = picture(x); if (pic) pic.style.background = `url("${CSS.escape(from.src)}") center/cover`; });
    document.body.append(copy);
    const whole = box.closest(".cv") || box;   // the ribbon waits for its cover
    whole.style.visibility = "hidden";
    const run = play(copy, [{transform: `translate(${from.x - to.left}px,${from.y - to.top}px) scale(${from.w / to.width})`}, {transform: "none"}], {duration: ms});
    const stop = () => {
      flights = flights.filter(f => f !== stop); copy.remove(); whole.style.visibility = ""; run.cancel();
      const rib = whole.querySelector(".rib"); if (rib) play(rib, [{opacity: 0}, {opacity: 1}], {duration: 160});
    };
    flights.push(stop); ended(run, stop);
    return true;
  }
  ["wheel", "touchmove"].forEach(k => addEventListener(k, land, {passive: true}));
  addEventListener("resize", land);
  document.addEventListener("visibilitychange", land);

  /* The title page (and the color behind it) fades away over the page it was opened from. The app is already done with it. */
  function fadeOut(el){
    if (!on() || el.hidden || !el.childNodes.length) return;
    const ghost = el.cloneNode(false), y = el.scrollTop;
    ["id", "role", "aria-modal", "aria-label"].forEach(a => ghost.removeAttribute(a));
    ghost.setAttribute("aria-hidden", "true"); ghost.inert = true; ghost.classList.add("leaving");
    ghost.append(...el.childNodes); ghost.querySelectorAll("[id]").forEach(x => x.removeAttribute("id"));
    el.after(ghost); ghost.scrollTop = y;
    const go = () => ghost.remove(), run = ghost.animate([{opacity: 1}, {opacity: 0}], {duration: 260, easing: "ease-out", fill: "forwards"});
    run.finished.then(go, go);
    return ghost;
  }

  /* ----- a title between Up next and the desk ----- */
  const THINGS = ".deskone,.going>li,.ph-lead,.ph-going,.queue>li,.ph-next>div";
  const things = home => new Map([...home.querySelectorAll(THINGS)].filter(x => shows(x)).map(x => {
    const b = x.matches("[data-open]") ? x : x.querySelector("[data-open]");
    return [b && b.dataset.open, x];
  }));
  /* Call before Home is drawn again; what comes back is called after, with the one title that changed places. */
  function homeMove(home){
    if (!on()) return () => {};
    const was = new Map([...things(home)].map(([id, x]) => [id, {r: x.getBoundingClientRect(), group: x.parentNode.className, cover: spot(x.querySelector(".pp,.th"))}]));
    return id => {
      const now = things(home), old = was.get(id), x = now.get(id); if (!old || !old.cover) return;
      land();
      if (x) {
        fly(old.cover, x.querySelector(".pp,.th"), 460);
        x.querySelectorAll(".t,.m,.gt,.quick,h3,p,.ln,b,small").forEach(n => play(n, [{opacity: 0}, {opacity: 1}], {duration: 200, delay: 300}));
      }
      now.forEach((n, key) => {
        const o = was.get(key); if (key === id || !o || o.group !== n.parentNode.className) return;
        const r = n.getBoundingClientRect(), dx = o.r.left - r.left, dy = o.r.top - r.top;
        if (Math.abs(dx) + Math.abs(dy) > 1) play(n, [{transform: `translate(${dx}px,${dy}px)`}, {transform: "none"}], {duration: 320, delay: 120});
      });
    };
  }

  /* ----- a goal's next squares are colored in by hand ----- */
  const SVG = "http://www.w3.org/2000/svg", STROKES = "M1 8 L9 1 L1 17 L19 1 L1 27 L28 2 L8 29 L29 9 L18 29 L30 18 L26 30";
  function colorIn(squares, count){
    if (!on()) return;
    squares.forEach((sq, i) => {
      const svg = document.createElementNS(SVG, "svg"), line = document.createElementNS(SVG, "path");
      svg.setAttribute("viewBox", "0 0 30 30"); line.setAttribute("d", STROKES); line.setAttribute("pathLength", 1);
      svg.append(line); sq.append(svg); sq.classList.add("inking");
      ended(play(line, [{strokeDashoffset: 1}, {strokeDashoffset: 0}], {duration: 480, delay: 200 + i * 110, easing: "ease-in-out", fill: "both"}), () => { svg.remove(); sq.classList.remove("inking"); });
    });
    if (count) play(count, [{transform: "none"}, {transform: "translateY(-5px)"}, {transform: "none"}], {duration: 260, delay: 580});
  }

  /* ----- a new cloth spreads from its swatch. wear() puts it on; the old one lies on top and the new one grows over it ----- */
  let cloths = [];
  const clearCloth = () => { cloths.splice(0).forEach(x => x.remove()); };
  function sheet(){
    const root = getComputedStyle(document.documentElement), from = root.backgroundImage === "none" && /, 0\)$/.test(root.backgroundColor) ? getComputedStyle(document.body) : root, el = document.createElement("div");
    el.className = "cloth"; el.setAttribute("aria-hidden", "true");
    ["backgroundImage", "backgroundColor", "backgroundSize"].forEach(k => { el.style[k] = from[k]; });
    el.style.backgroundPosition = `0 ${-scrollY}px`; cloths.push(el); return el;
  }
  function spread(at, wear){
    if (!on()) return wear();
    clearCloth();
    const r = at.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const old = sheet(); wear(); const fresh = sheet();
    document.body.append(old, fresh);
    ended(play(fresh, [{clipPath: `circle(20px at ${x}px ${y}px)`}, {clipPath: `circle(${far}px at ${x}px ${y}px)`}], {duration: 620, easing: "cubic-bezier(.4,.1,.3,1)"}), () => { old.remove(); fresh.remove(); });
  }

  /* ----- a new favorite drops onto the page, then its tape goes on ----- */
  function tapeDown(boxes){
    if (!on()) return;
    boxes.forEach((box, i) => {
      const late = i * 120;
      play(box.querySelector(".pp"), [{opacity: 0, transform: "translate(10px,-34px) rotate(7deg) scale(1.12)"}, {opacity: 1, transform: "none"}], {duration: 300, delay: late, easing: "cubic-bezier(.4,0,.6,1)"});
      play(box.querySelector(".tape"), [{opacity: 0, translate: "0 -14px", scale: 1.15}, {opacity: 1, translate: "0 0", scale: .96, offset: .7}, {opacity: 1, translate: "0 0", scale: 1}], {duration: 220, delay: late + 300});
    });
  }
  return {on, spot, coverOf, openCover, lift, fly, land, fadeOut, homeMove, colorIn, spread, clearCloth, tapeDown};
})();
