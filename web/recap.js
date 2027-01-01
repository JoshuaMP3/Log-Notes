/* Log Notes: draws the yearly recap card, and the picture of someone's own best of the year.
   The card on the page is the same drawing that gets saved, so what you see is what you share. */
window.LNRecap = (() => {
  const W = 1080, H = 1920, X = 172, R = W - 72;
  const SANS = '"Familjen Grotesk",system-ui,sans-serif', TYPE = '"Courier Prime",ui-monospace,Menlo,monospace';
  const INK = "#091726", MUTED = "#5B6775", LINE = "#CFD5DE", PAPER = "#F1F6FD", ACCENT = "#7964AE", TINT = "#E9E4F4";
  /* Darker than the medium's tab color, so thin pen strokes stay readable on paper. */
  const PEN = {"Video Game": "#3F6DA5", "Movie": "#7964AE", "TV Series": "#B0503F", "Book": "#3F8197", "Manga": "#3E8455", "Anime": "#A06F14"};

  /* A cover other sites won't let us copy can still be shown, but it can't be part of a saved picture. */
  const load = (src, cors) => new Promise(done => {
    const im = new Image(); let over = false;
    const end = v => { if (!over) { over = true; clearTimeout(tm); done(v); } };
    const tm = setTimeout(() => end(null), 8000);
    if (cors) im.crossOrigin = "anonymous";
    im.onload = () => end(im); im.onerror = () => end(null);
    im.src = cors ? src + (src.includes("?") ? "&" : "?") + "card=1" : src;   // its own address, so the browser doesn't reuse a copy fetched without permission
  });
  const cover = async src => {
    if (!src) return {};
    const free = await load(src, true); if (free) return {im: free, free: true};
    return {im: await load(src, false), free: false};
  };

  const box = (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
  function lines(c, text, width, max){
    const out = []; let cur = "";
    for (const word of String(text).split(/\s+/)) {
      const next = cur ? cur + " " + word : word;
      if (cur && c.measureText(next).width > width) { out.push(cur); cur = word; } else cur = next;
    }
    if (cur) out.push(cur);
    if (out.length > max) { out.length = max; out[max - 1] += "…"; }
    return out.map(l => { if (c.measureText(l).width <= width) return l; while (l.length > 1 && c.measureText(l + "…").width > width) l = l.slice(0, -1); return l + "…"; });
  }
  function stamp(c, text, cx, cy, size, tilt){
    c.save(); c.translate(cx, cy); c.rotate(tilt); c.font = `700 ${size}px ${TYPE}`;
    const w = c.measureText(text).width + size * .8, h = size * 1.5;
    box(c, -w / 2, -h / 2, w, h, 8); c.fillStyle = TINT; c.fill(); c.lineWidth = Math.max(3, size / 14); c.strokeStyle = ACCENT; c.stroke();
    c.fillStyle = ACCENT; c.textAlign = "center"; c.fillText(text, 0, size * .32); c.restore();
  }
  function taped(c, p, cx, cy, w, tilt, exporting){
    const h = w * 1.5, im = p.pic && p.pic.im && (!exporting || p.pic.free) ? p.pic.im : null;
    c.save(); c.translate(cx, cy); c.rotate(tilt);
    c.save(); c.shadowColor = "rgba(9,23,38,.3)"; c.shadowBlur = 26; c.shadowOffsetY = 12; box(c, -w / 2, -h / 2, w, h, 10); c.fillStyle = p.color; c.fill(); c.restore();
    c.save(); box(c, -w / 2, -h / 2, w, h, 10); c.clip();
    if (im) { const s = Math.max(w / im.naturalWidth, h / im.naturalHeight), iw = im.naturalWidth * s, ih = im.naturalHeight * s; c.drawImage(im, -iw / 2, -ih / 2, iw, ih); }
    else { c.fillStyle = p.media === "Movie" ? "#FFFFFF" : INK; const fs = Math.round(w / 8.5); c.font = `700 ${fs}px ${TYPE}`; c.textAlign = "left"; const inset = p.inset ? w * .22 : 0; lines(c, p.title, w * .82 - inset, 5).forEach((l, i) => c.fillText(l, -w * .41 + inset, -h / 2 + w * .27 + i * fs * 1.15)); }
    c.restore();
    c.rotate(-.09); c.globalAlpha = .84; c.fillStyle = p.color; c.fillRect(-w * .3, -h / 2 - w * .1, w * .6, w * .17); c.restore();
  }
  /* Four strokes and a slash, the way you'd count in a notebook. The wobble is fixed, so the card looks the same every time. */
  function tally(c, n, x, y, width, h, color){
    const wob = i => Math.sin(i * 12.9898) * .5, need = Math.ceil(n / 5) * 112 - 34, k = Math.min(1, width / need);
    c.save(); c.translate(x, y); c.strokeStyle = color; c.lineCap = "round"; c.lineWidth = Math.max(3.5, 9 * Math.min(1, k * 1.25));
    for (let i = 0; i < n; i++) {
      const g = Math.floor(i / 5) * 112 * k, s = i % 5; c.beginPath();
      if (s < 4) { c.moveTo(g + (6 + s * 21 + wob(i) * 5) * k, -h + wob(i + 40) * 8); c.lineTo(g + (4 + s * 21 + wob(i + 9) * 5) * k, wob(i + 70) * 7); }
      else { c.moveTo(g + -8 * k, -h * .2); c.lineTo(g + 80 * k, -h * .84); }
      c.stroke();
    }
    c.restore();
  }
  function logo(c, x, y, size){
    c.save(); c.translate(x, y); c.scale(size / 120, size / 120); c.translate(60, 60); c.rotate(-Math.PI / 30); c.translate(-60, -60);
    box(c, 12, 12, 96, 96, 18); c.fillStyle = TINT; c.fill(); c.lineWidth = 6; c.strokeStyle = ACCENT; c.stroke();
    box(c, 22, 22, 76, 76, 10); c.lineWidth = 2; c.stroke();
    const p = document.querySelector("#lnmark path"); if (p) { c.fillStyle = ACCENT; c.fill(new Path2D(p.getAttribute("d"))); }
    c.restore();
  }

  function draw(cv, d, exporting){
    cv.width = W; cv.height = H; const c = cv.getContext("2d");
    c.fillStyle = PAPER; c.fillRect(0, 0, W, H);
    c.fillStyle = LINE; for (let y = 300; y < H - 60; y += 60) c.fillRect(0, y - 2, W, 2);
    c.fillStyle = "rgba(121,100,174,.5)"; c.fillRect(X - 42, 0, 4, H);

    let fs = 118; c.fillStyle = INK; c.textAlign = "left";
    const head = `${d.who}’s ${d.year}`, face = () => c.font = `700 ${fs}px ${SANS}`;
    face(); while (c.measureText(head).width > R - X && fs > 60) { fs -= 4; face(); }
    c.fillText(lines(c, head, R - X, 1)[0], X, 186);
    c.font = `400 46px ${TYPE}`; c.fillText(d.count === 1 ? "1 title finished" : `${d.count} titles finished`, X, 286);

    const rows = d.media.filter(m => m.n), rowH = rows.length > 3 ? 120 : 180, tallyH = rowH > 130 ? 104 : 78, base = 1680;
    const first = base - (rows.length - 1) * rowH, room = first - tallyH - 60;   // covers get whatever the tallies leave
    const top = d.top, mid = (330 + room) / 2 + 4, big = Math.min(480, (room - 350) / 1.62), cx = (X + R) / 2 - 10;
    if (top.length === 1) taped(c, top[0], cx, mid, big, -.035, exporting);
    if (top.length === 2) { const w = Math.min(390, big); taped(c, top[1], cx + w * .62, mid + 26, w * .92, .06, exporting); taped(c, top[0], cx - w * .52, mid, w, -.04, exporting); }
    if (top.length > 2) { const w = Math.min(big, 360); taped(c, top[1], X + w * .38, mid + 40, w * .74, -.1, exporting); taped(c, {...top[2], inset: true}, R - w * .38, mid + 40, w * .74, .09, exporting); taped(c, top[0], cx, mid, w, -.025, exporting); }
    if (top[0] && top[0].score != null) {
      const w = top.length === 1 ? big : top.length === 2 ? Math.min(390, big) : Math.min(big, 360);
      stamp(c, top[0].score + "/10", top.length === 2 ? cx - w * .52 + w * .36 : cx + w * .4, mid + w * .62, 62, -.1);
    }

    rows.forEach((m, i) => {
      const y = first + i * rowH; c.textAlign = "left"; c.fillStyle = INK; c.font = `600 44px ${SANS}`; c.fillText(m.name, X, y - 14);
      tally(c, m.n, X + 190, y - 14, R - X - 190 - 110, tallyH, PEN[m.key] || INK);
      c.textAlign = "right"; c.font = `700 52px ${TYPE}`; c.fillText(m.n, R, y - 12);
    });

    c.textAlign = "left"; c.fillStyle = MUTED; c.font = `400 32px ${TYPE}`;
    if (d.avg) c.fillText(`Average score: ${d.avg}`, X, 1786);
    if (d.hours) c.fillText(`About ${d.hours} hours of games`, X, d.avg ? 1846 : 1786);
    logo(c, R - 92, 1752, 100); c.textAlign = "right"; c.fillStyle = INK; c.font = `700 36px ${SANS}`; c.fillText("Log Notes", R - 108, 1816);
  }

  let run = 0;
  async function show(cv, d){
    const mine = ++run;
    try { await Promise.all([`700 60px ${SANS}`, `600 44px ${SANS}`, `400 46px ${TYPE}`, `700 60px ${TYPE}`].map(f => document.fonts.load(f))); } catch {}
    if (mine !== run) return;
    draw(cv, d);   // tiles first, then the covers once they arrive
    await Promise.all(d.top.map(async t => { t.pic = t.pic || await cover(t.src); }));
    if (mine === run) draw(cv, d);
  }
  /* A busy browser can leave toBlob waiting for a quiet moment that doesn't come, so after 1.5 seconds make the picture directly. */
  const picture = cv => new Promise((ok, no) => {
    const tm = setTimeout(() => { try { const raw = atob(cv.toDataURL("image/png").split(",")[1]); ok(new Blob([Uint8Array.from(raw, ch => ch.charCodeAt(0))], {type: "image/png"})); } catch (e) { no(e); } }, 1500);
    cv.toBlob(b => { clearTimeout(tm); b ? ok(b) : no(new Error("The picture couldn’t be made")); }, "image/png");
  });
  /* Returns "shared", "saved" or "cancelled". On a phone this opens the share sheet, which has Save Image. */
  async function save(d){
    const cv = document.createElement("canvas"); draw(cv, d, true); return send(cv, `log-notes-${d.year}.png`);
  }
  async function send(cv, name){
    const blob = await picture(cv);
    const file = new File([blob], name, {type: "image/png"});
    if (canShare(file)) { try { await navigator.share({files: [file]}); return "shared"; } catch (e) { if (e.name === "AbortError") return "cancelled"; } }
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); return "saved";
  }
  const canShare = file => matchMedia("(pointer: coarse)").matches && !!navigator.canShare && navigator.canShare({files: [file || new File([""], "a.png", {type: "image/png"})]});
  const missing = d => d.top.filter(t => t.src && !(t.pic && t.pic.free)).length;   // covers a saved picture has to leave out

  /* The best of a year: the first three as taped covers, the rest as a list. d.picks: {title, media, src, color, why}, number 1 first. */
  function drawBest(cv, d){
    cv.width = W; cv.height = H; const c = cv.getContext("2d");
    c.fillStyle = PAPER; c.fillRect(0, 0, W, H);
    c.fillStyle = LINE; for (let y = 300; y < H - 60; y += 60) c.fillRect(0, y - 2, W, 2);
    c.fillStyle = "rgba(121,100,174,.5)"; c.fillRect(X - 42, 0, 4, H);
    let fs = 104; c.fillStyle = INK; c.textAlign = "left";
    const face = () => c.font = `700 ${fs}px ${SANS}`; face(); while (c.measureText(`${d.who}’s`).width > R - X && fs > 52) { fs -= 4; face(); }
    c.fillText(lines(c, `${d.who}’s`, R - X, 1)[0], X, 160); fs = 104; face(); c.fillText(`best of ${d.year}`, X, 272);
    const rest = d.picks.slice(3), top = d.picks.slice(0, 3), rowH = rest.length > 5 ? 90 : 120, first = 1690 - (rest.length - 1) * rowH, floor = rest.length ? first - rowH - 20 : 1640;
    const cx = (X + R) / 2 - 10, w = Math.min(rest.length ? 380 : 460, (floor - 440) / 1.62), mid = (380 + floor - 60) / 2, num = (n, x, y, size) => { c.font = `700 ${size}px ${TYPE}`; c.textAlign = "center"; c.fillStyle = ACCENT; c.fillText(n, x, y); };
    if (top.length === 1) { taped(c, top[0], cx, mid, w, -.035, true); }
    if (top.length === 2) { const v = Math.min(400, w), l = cx - v * .53, r = cx + v * .56; taped(c, top[1], r, mid + 26, v * .9, .06, true); taped(c, top[0], l, mid, v, -.04, true); num("1", l, mid + v * .75 + 74, 76); num("2", r, mid + v * .7 + 100, 64); }
    if (top.length > 2) { taped(c, top[1], X + w * .36, mid + 46, w * .74, -.09, true); taped(c, {...top[2], inset: true}, R - w * .36, mid + 46, w * .74, .08, true); taped(c, top[0], cx, mid, w, -.025, true);
      num("1", cx, mid + w * .75 + 76, 80); num("2", X + w * .3, mid + 46 + w * .56 + 84, 62); num("3", R - w * .3, mid + 46 + w * .56 + 84, 62); }
    rest.forEach((p, i) => {
      const y = first + i * rowH; num(i + 4, X + 22, y - 12, 48); c.textAlign = "left"; c.fillStyle = p.color; c.fillRect(X + 72, y - 46, 14, 40);
      c.fillStyle = INK; c.font = `600 42px ${SANS}`; c.fillText(lines(c, p.title, R - X - 110, 1)[0], X + 108, y - 14);
    });
    logo(c, R - 92, 1752, 100); c.textAlign = "right"; c.fillStyle = INK; c.font = `700 36px ${SANS}`; c.fillText("Log Notes", R - 108, 1816);
  }
  async function saveBest(d){
    try { await Promise.all([`700 60px ${SANS}`, `600 44px ${SANS}`, `700 60px ${TYPE}`].map(f => document.fonts.load(f))); } catch {}
    await Promise.all(d.picks.slice(0, 3).map(async p => { p.pic = p.pic || await cover(p.src); }));
    const cv = document.createElement("canvas"); drawBest(cv, d); return send(cv, `log-notes-best-of-${d.year}.png`);
  }
  const missingBest = d => missing({top: d.picks.slice(0, 3)});
  return {show, save, canShare, missing, saveBest, missingBest, cover, send, logo, box};   // the last four are for rated.js
})();
