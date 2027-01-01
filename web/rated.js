/* Log Notes: pictures of someone's ratings, to save or share.
   One rating is the note from the saving animation: a taped cover, a typed line, a stamped score. Several are the Log It card with the covers taped on.
   t is the time in seconds, so the same drawing plays as the animation and ends as the picture that's saved. */
window.LNRated = (() => {
  const SANS = '"Familjen Grotesk",system-ui,sans-serif', TYPE = '"Courier Prime",ui-monospace,Menlo,monospace';
  const INK = "#091726", MUTED = "#5B6775", LINE = "#CFD5DE", PAPER = "#F1F6FD", ACCENT = "#7964AE", TINT = "#E9E4F4", RED = "#D98C85";
  const MC = {"Video Game": "#77A3D8", "Movie": "#7964AE", "TV Series": "#DE8F84", "Book": "#A1CCDB", "Manga": "#7DB88F", "Anime": "#D1A255"}, PALE = {"Video Game": "#D3E1F2", "Movie": "#E4DFF0", "TV Series": "#F4DAD6", "Book": "#DFEDF2", "Manga": "#D6E9DC", "Anime": "#F0E0C8"};
  const mc = m => MC[m] || LINE, TAB = {"Video Game": "Game", "TV Series": "TV"};
  const {cover, send, logo, box} = LNRecap;
  const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.pow(1 - x, 3), back = x => x <= 0 ? 0 : x >= 1 ? 1 : 1 + 2.4 * Math.pow(x - 1, 3) + 1.4 * Math.pow(x - 1, 2);
  const free = p => p.pic && p.pic.free ? p.pic.im : null;   // a cover other sites won't let us copy can't be in a saved picture, so its title is written instead
  const out10 = s => `${s}/10`;
  const tabShape = (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x, y + h); c.lineTo(x, y + r); c.arcTo(x, y, x + r, y, r); c.lineTo(x + w - r, y); c.arcTo(x + w, y, x + w, y + r, r); c.lineTo(x + w, y + h); c.closePath(); };   // round on top, square at the bottom
  function wrap(c, text, width, max){
    const out = []; let cur = "";
    for (const word of String(text).split(/\s+/)) {
      const next = cur ? cur + " " + word : word; if (cur && c.measureText(next).width > width) { out.push(cur); cur = word; } else cur = next;
      while (out.length <= max && c.measureText(cur).width > width) { const ch = Array.from(cur); if (ch.length < 2) break; let n = 1; while (c.measureText(ch.slice(0, n + 1).join("")).width <= width) n++; out.push(ch.slice(0, n).join("")); cur = ch.slice(n).join(""); }   // a word wider than the line, or a language without spaces
      if (out.length > max) break;
    }
    if (cur) out.push(cur);
    if (out.length > max) { out.length = max; let l = out[max - 1]; while (l && c.measureText(l + "…").width > width) l = /\s/.test(l) ? l.replace(/\s+\S*$/, "") : Array.from(l).slice(0, -1).join(""); out[max - 1] = l.replace(/[,.;:、。]$/, "") + "…"; }
    return out;
  }
  const sheet = (cv, W, H, z) => { if (cv.width !== W * z) cv.width = W * z; if (cv.height !== H * z) cv.height = H * z; const c = cv.getContext("2d"); c.setTransform(z, 0, 0, z, 0, 0); return c; };
  function desk(c, W, H, d){
    c.fillStyle = d.desk; c.fillRect(0, 0, W, H);
    if (free(d)) {   // behind one title: its cover's own colors, as on its page (drawn tiny, then enlarged, so no filter is needed)
      const s = document.createElement("canvas"), k = s.getContext("2d"); s.width = 4; s.height = 6; k.imageSmoothingQuality = "high"; k.drawImage(free(d), 0, 0, 4, 6);
      c.imageSmoothingEnabled = true; c.imageSmoothingQuality = "high"; c.drawImage(s, 1, 1, 2, 4, 0, 0, W, H); c.fillStyle = "rgba(9,23,38,.42)"; c.fillRect(0, 0, W, H);
    }
    if (d.grain) { const p = c.createPattern(d.grain, "repeat"); p.setTransform(new DOMMatrix().scale(1.6)); c.fillStyle = p; c.fillRect(0, 0, W, H); }
  }
  /* the page, with a file tab for each medium that's on it */
  function page(c, x, y, w, h, media, L, top, margin){
    const th = 66, front = mc(media[0]);
    c.save(); c.shadowColor = "rgba(9,23,38,.45)"; c.shadowBlur = 50; c.shadowOffsetY = 24; c.fillStyle = PAPER; box(c, x, y, w, h, 10); c.fill(); c.restore();
    let tx = x + 30; c.font = `700 30px ${SANS}`; c.textAlign = "center";
    const gap = 10, pads = 54, wide = m => c.measureText(TAB[m] || m).width + pads, total = media.reduce((a, m) => a + wide(m) + gap, 0), k = Math.min(1, (w - 60) / total);
    media.forEach((m, i) => { const tw = wide(m) * k; c.fillStyle = mc(m); tabShape(c, tx, y - th, tw, th + 6, 16); c.fill(); c.fillStyle = m === "Movie" ? "#fff" : INK; c.fillText(TAB[m] || m, tx + tw / 2, y - 20, tw - 16); tx += tw + gap; });
    c.textAlign = "left"; c.fillStyle = front; tabShape(c, x, y, w, 13, 10); c.fill();
    c.fillStyle = LINE; for (let ly = y + top; ly < y + h - 20; ly += L) c.fillRect(x, ly, w, 2);
    if (margin) { c.fillStyle = ACCENT; c.globalAlpha = .45; c.fillRect(margin, y + 13, 3, h - 13); c.globalAlpha = 1; }
  }
  function stamp(c, text, x, cy, size, tilt, k, center){
    if (k <= 0) return; c.save(); c.font = `700 ${size}px ${TYPE}`; const tw = c.measureText(text).width, w = tw + size * .9, h = size * 1.46, s = 1 + (1 - Math.min(1, k)) * .7;
    c.translate(center ? x : x + w / 2, cy); c.rotate(tilt); c.scale(s, s); c.globalAlpha = Math.min(1, k * 1.6);
    box(c, -w / 2, -h / 2, w, h, size * .16); c.fillStyle = TINT; c.fill(); c.lineWidth = Math.max(3, size * .085); c.strokeStyle = ACCENT; c.stroke();
    c.fillStyle = ACCENT; c.textAlign = "center"; c.fillText(text, 0, size * .3); c.restore();
  }
  function taped(c, p, cx, cy, w, tilt, k, tape){
    if (k <= 0) return; const h = w * 1.5, pic = free(p); c.save(); c.translate(cx, cy - (1 - k) * h * .22); c.rotate(tilt - (1 - k) * .09); c.globalAlpha = Math.min(1, k * 2);
    c.save(); c.shadowColor = "rgba(9,23,38,.34)"; c.shadowBlur = w * .07; c.shadowOffsetY = w * .035; box(c, -w / 2, -h / 2, w, h, w * .025); c.fillStyle = (PALE[p.media] || "#E8EDF5"); c.fill(); c.restore();
    c.save(); box(c, -w / 2, -h / 2, w, h, w * .025); c.clip();
    if (pic) { const s = Math.max(w / pic.naturalWidth, h / pic.naturalHeight), iw = pic.naturalWidth * s, ih = pic.naturalHeight * s; c.drawImage(pic, -iw / 2, -ih / 2, iw, ih); }
    else { let fs = w / 7.6; c.font = `700 ${fs}px ${TYPE}`; fs *= Math.max(.66, Math.min(1, w * .82 / Math.max(1, ...String(p.title).split(/\s+/).map(x => c.measureText(x).width)))); c.strokeStyle = "rgba(9,23,38,.13)"; c.lineWidth = 2; for (let y = -h / 2 + w * .42; y < h / 2; y += fs * 1.35) { c.beginPath(); c.moveTo(-w / 2, y); c.lineTo(w / 2, y); c.stroke(); } c.fillStyle = INK; c.font = `700 ${fs}px ${TYPE}`; c.textAlign = "left"; wrap(c, p.title, w * .82, 5).forEach((l, i) => c.fillText(l, -w * .41, -h / 2 + w * .42 - fs * .2 + i * fs * 1.35)); }
    c.restore();
    if (tape > 0) { c.translate(0, -h / 2); c.rotate(-.09); c.scale(1 + (1 - tape) * .25, 1); const tw = w * .62, th = w * .165, P = [[0, .1], [.05, 0], [.95, 0], [1, .12], [.96, .3], [1, .5], [.96, .7], [1, .88], [.95, 1], [.05, 1], [0, .88], [.04, .7], [0, .5], [.04, .3]];
      c.globalAlpha = .84 * tape; c.fillStyle = mc(p.media); c.beginPath(); P.forEach(([a, b], i) => c[i ? "lineTo" : "moveTo"]((a - .5) * tw, (b - .5) * th)); c.closePath(); c.fill(); }
    c.restore();
  }
  const caret = (c, x, y, size) => { c.fillStyle = INK; c.fillRect(x + 5, y - size * .78, 4, size); };
  const typed = (s, k) => s.slice(0, Math.max(0, Math.round(s.length * Math.min(1, k))));
  const signed = (c, d, x, y, rightEdge) => { logo(c, x, y - 62, 82); if (d.name) { c.font = `400 32px ${TYPE}`; c.fillStyle = MUTED; c.textAlign = "left"; c.fillText(d.name, x + 96, y, rightEdge - x - 96); } };

  /* One rating. The note: cover, typed date and title, stamped score, and the review on the lines. */
  function one(cv, d, t, z){
    const W = 1080, H = d.shape === "square" ? 1080 : 1920, sq = H === 1080, c = sheet(cv, W, H, z);
    const L = sq ? 62 : 72, x = sq ? 44 : 56, w = W - 2 * x, y = sq ? 116 : 190, h = H - y - (sq ? 48 : 130), cw = sq ? 352 : 0, m = sq ? x + cw + 84 : x + 130, tx = m + 40, rw = x + w - 44 - tx;
    const top = sq ? 104 : 92, line = n => y + top + n * L, last = Math.floor((h - 20 - top) / L);
    desk(c, W, H, d); page(c, x, y, w, h, [d.media], L, top, m);
    const ts = sq ? 46 : 62, rs = sq ? 34 : 39, ms = sq ? 31 : 36;
    c.font = `700 ${ts}px ${TYPE}`; let title = wrap(c, d.title, rw, 3);
    if (title.length === 2 && !title[1].endsWith("…")) for (let k = rw; k > rw * .45; k -= 12) { const u = wrap(c, d.title, k, 9); if (u.length > 2) break; title = u; }   // two even lines, never one word alone
    c.font = `400 ${rs}px ${TYPE}`; const most = sq ? last - 2 - title.length : 5, rev = d.review ? wrap(c, d.review, rw, Math.max(2, most)) : [];
    const need = (d.date ? 1 : 0) + title.length + 2 + (rev.length ? rev.length : 0), foot = last;   // the last line is for the name
    let n = sq ? Math.max(-1, Math.floor((last - need) / 2) - 1) : foot - 1 - need;
    const drop = ease(t / .4), tape = ease((t - .32) / .2), k1 = (t - .55) / .45, k2 = (t - 1) / .5, k3 = back((t - 1.6) / .26), k4 = ease((t - 1.9) / .3);
    if (sq) taped(c, d, x + 46 + cw / 2, y + h / 2 - 44, cw, -.05, drop, tape);
    else { const ch = line(n) - y - 150, full = Math.min(ch / 1.5, 660); taped(c, d, x + w / 2 + 20, y + 84 + ch / 2, full, -.045, drop, tape); }
    c.textAlign = "left"; const base = k => line(k) - 15; n++;
    if (d.date) { c.font = `400 ${ms}px ${TYPE}`; c.fillStyle = MUTED; const s = typed(d.date, k1); c.fillText(s, tx, base(n)); if (k1 > 0 && k1 < 1) caret(c, tx + c.measureText(s).width, base(n), ms); n++; }
    c.font = `700 ${ts}px ${TYPE}`; c.fillStyle = INK; const all = title.join("").length; let left = Math.round(all * Math.max(0, Math.min(1, k2)));
    title.forEach((l, i) => { const s = l.slice(0, left); left -= s.length; c.fillText(s, tx, base(n + i)); if (k2 > 0 && k2 < 1 && !left && s.length) caret(c, tx + c.measureText(s).width, base(n + i), ts); });
    n += title.length; stamp(c, out10(d.score), tx + 4, line(n) - (sq ? 2 : 4), sq ? 62 : 78, -.05, k3); n += 2;
    c.globalAlpha = k4; c.font = `400 ${rs}px ${TYPE}`; c.fillStyle = INK; rev.forEach((l, i) => c.fillText(l, tx, base(n + i))); c.globalAlpha = 1;
    if (sq) { const s = 82; logo(c, x + 30, line(foot) - 76, s); if (d.name) { c.font = `400 30px ${TYPE}`; c.fillStyle = MUTED; c.fillText(d.name, x + 126, base(foot), cw - 60); } }
    else { logo(c, x + 26, line(foot) - 78, 88); if (d.name) { c.font = `400 34px ${TYPE}`; c.fillStyle = MUTED; c.fillText(d.name, tx, base(foot), rw); } }
  }

  /* Several. The Log It card: a tab for each medium, the typed heading, the red line, and the covers taped on. */
  function several(cv, d, t, z){
    const W = 1080, H = d.shape === "square" ? 1080 : 1920, sq = H === 1080, c = sheet(cv, W, H, z);
    const x = sq ? 44 : 56, w = W - 2 * x, y = sq ? 112 : 190, h = H - y - (sq ? 44 : 130), L = sq ? 62 : 72, head = sq ? 112 : 150;
    const media = [...new Set(d.items.map(i => i.media))];
    desk(c, W, H, d); page(c, x, y, w, h, media.length ? media : ["Game"], L, head + L, 0);
    c.fillStyle = PAPER; c.fillRect(x, y + 13, w, head - 13); c.fillStyle = RED; c.fillRect(x, y + head, w, 4);
    const hs = sq ? 52 : 66; c.font = `700 ${hs}px ${TYPE}`; c.fillStyle = ACCENT; c.textAlign = "left"; const hx = x + 36, kh = t / .45, s = typed(d.heading, kh); c.fillText(s, hx, y + head - (sq ? 34 : 48), w - 72 - (sq ? 330 : 0)); if (kh < 1) caret(c, hx + c.measureText(s).width, y + head - (sq ? 34 : 48), hs);
    const fy = y + h - 26, aY = y + head + (sq ? 34 : 54), aH = (sq ? y + h - 16 : fy - 92) - aY, aW = w - (sq ? 60 : 64), n = d.items.length;
    if (sq) { c.font = `400 28px ${TYPE}`; const nw = d.name ? c.measureText(d.name).width : 0; logo(c, x + w - 36 - 72 - (nw ? nw + 12 : 0), y + head - 88, 72); if (nw) { c.fillStyle = MUTED; c.fillText(d.name, x + w - 36 - nw, y + head - 42); } }
    else signed(c, d, x + 34, fy, x + w - 40);
    let best = {w: 0}; for (let cols = 1; cols <= Math.max(1, n); cols++) { const rows = Math.ceil(n / cols), cw = Math.min(aW / (cols + (cols - 1) * .16), aH / (rows * 1.5 + rows * .26 + (rows - 1) * .1), sq ? 400 : 620); if (cw > best.w) best = {w: cw, cols, rows}; }
    const cw = best.w, gx = Math.min(cw * .34, (aW - cw * best.cols) / Math.max(1, best.cols - 1)), cell = cw * 1.76, gy = Math.max(cw * .08, Math.min(cw * .24, (aH - cell * best.rows) / Math.max(1, best.rows))), y0 = aY + Math.max(0, (aH - best.rows * cell - (best.rows - 1) * gy) / 2);
    const step = Math.min(.12, .9 / Math.max(1, n));
    d.items.forEach((p, i) => { const r = Math.floor(i / best.cols), inRow = Math.min(best.cols, n - r * best.cols), px = x + w / 2 - (inRow * cw + (inRow - 1) * gx) / 2 + (i % best.cols) * (cw + gx) + cw / 2, py = y0 + r * (cell + gy), at = .3 + i * step, lean = [-.03, .018, -.012, .026, -.022, .012, -.016, .024, -.02][i % 9];
      taped(c, p, px, py + cw * .05 + cw * .75, cw, lean, ease((t - at) / .3), ease((t - at - .2) / .16));
      stamp(c, out10(p.score), px, py + cw * 1.57, Math.min(cw * .165, 56), -lean * 2.2, back((t - .3 - n * step - .25 - i * step * .6) / .2), true); });
  }
  const draw = (cv, d, t, z) => (d.items ? several : one)(cv, d, t, z), ends = d => d.items ? 1.2 + d.items.length * .2 : 2.3;
  const covers = d => d.items || [d], texture = {};
  async function ready(d){
    const fonts = [`700 60px ${TYPE}`, `400 40px ${TYPE}`, `700 30px ${SANS}`].map(f => document.fonts.load(f).catch(() => {}));
    if (d.look && !texture[d.look]) texture[d.look] = cover(`textures/${d.look}.webp`);
    const [g] = await Promise.all([d.look ? texture[d.look] : null, ...fonts, ...covers(d).map(async p => { p.pic = p.pic || await (p.coming = p.coming || cover(p.src)); })]);
    d.grain = g && g.im;
  }
  let run = 0;
  /* On the page it's drawn at half size, which keeps the motion smooth on phones. */
  async function show(cv, d, play){
    const mine = ++run; await ready(d); if (mine !== run || !cv.isConnected) return;
    if (!play) return draw(cv, d, 99, .5);
    const t0 = performance.now(), end = ends(d), step = now => { if (mine !== run || !cv.isConnected) return; const t = Math.max(0, now - t0) / 1000; draw(cv, d, t, .5); if (t < end) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  /* Returns "shared", "saved" or "cancelled", like the recap. */
  async function save(d, name){ await ready(d); const cv = document.createElement("canvas"); draw(cv, d, 99, 1); return send(cv, name); }
  const missing = d => covers(d).filter(p => p.src && p.pic && !p.pic.free).length;
  return {show, save, missing};
})();
