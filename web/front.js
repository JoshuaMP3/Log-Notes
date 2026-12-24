/* The front page, for people who aren't logged in: what Log Notes is, with a page to try. Nothing here is saved. app.js shows it. */
window.LNFront = (() => {
  const steam = id => `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${id}/library_600x900.jpg`, tmdb = id => `https://image.tmdb.org/t/p/w342/${id}.jpg`;
  const RDR = {t: "Red Dead Redemption 2", v: "Finished", m: "Game", img: steam(1174180)}, DAVE = {t: "Dave the Diver", v: "Finished", m: "Game", img: steam(1868140)},
    P5 = {t: "Persona 5 Royal", m: "Game", img: steam(1687950)}, DRAMA = {t: "The Drama", v: "Watched", m: "Movie", img: tmdb("rnIOUhzwJDfgQakx8EjoNyItKgs")},
    FIRE = {t: "Fire Emblem Awakening", v: "Finished", m: "Game", img: "https://images.igdb.com/igdb/image/upload/t_cover_big/cobcko.jpg"},
    VALUE = {t: "Sentimental Value", m: "Movie", img: tmdb("AcbS8VMysrTpG9r4dgK1oyLsKYn")};
  const DONE = [RDR, DRAMA, {t: "Dune", v: "Read", m: "Book"}, {t: "The Bear", v: "Watched", m: "TV"}, FIRE, {t: "Monster", v: "Read", m: "Manga"}, {t: "Frieren", v: "Watched", m: "Anime"}, DAVE];
  const TIMES = [["Tonight", VALUE, "Movie, 2 h 13 min"], ["This weekend", DAVE, "Game, about 20 hours"], ["Long haul", RDR, "Game, about 50 hours"]];
  const HOURS = 103;
  let taps = [], hours = 26, time = 0, box = null;
  /* The name shows until the cover loads, and stays if it doesn't. */
  const cover = (x, rib = "") => `<span class="fp-cv m-${x.m}"><b>${x.t}</b>${x.img ? `<img src="${x.img}" alt="" data-hide-broken>` : ""}${rib}</span>`;
  const html = () => `<main class="fp">
   <section class="fp-hero"><div><h1>One log for everything you play, watch and read.</h1>
     <p class="lede">Keep your place, score what you finish, and find out what to start next.</p>
     <div class="fp-cta"><button type="button" class="btn act big" data-auth="signup">Start your log</button><button type="button" class="btn big" data-auth="guest">Try it as a guest</button></div>
     <p class="quiet">Free. Guests don’t need an email.</p></div>
    <div class="fp-try"><h2>Tap something you’ve finished</h2>
     <div class="fp-covers">${DONE.map((x, i) => `<button type="button" data-fp-tap="${i}" aria-pressed="false" aria-label="${x.t}">${cover(x)}</button>`).join("")}</div>
     <ul class="fp-lines" id="fpLines"></ul><p class="fp-said" id="fpSaid" role="status"></p></div></section>
   <section class="fp-feat"><div><h2>Never lose your place</h2><p class="fp-say">A ribbon shows how far in you are. One tap moves it when you play, watch or read some more.</p></div>
    <div class="fp-place">${cover(P5, `<i class="fp-rib" id="fpRib"></i>`)}<div><h3>${P5.t}</h3><p class="type" id="fpHours" role="status"></p><button type="button" class="btn act" id="fpMore">+1 hour</button></div></div></section>
   <section class="fp-feat"><div><h2>Let your list pick for you</h2><p class="fp-say">Say how much time you have, and What’s next picks something from your own queue.</p></div>
    <div><div class="fp-times" role="group" aria-label="How much time do you have?">${TIMES.map((x, i) => `<button type="button" data-fp-time="${i}">${x[0]}</button>`).join("")}</div><div class="fp-pick" id="fpPick" aria-live="polite"></div></div></section>
   <section class="fp-feat"><div><h2>Share it, or keep it to yourself</h2><p class="fp-say">Give friends a link to your page, or keep your log private. You can switch any time.</p></div>
    <div class="fp-plate"><div><div><p>This log belongs to</p><h3>Josh</h3></div>${[RDR, DRAMA, FIRE, DAVE].map(x => cover(x)).join("")}</div></div></section>
   <section class="fp-bring"><div><h2>Already keeping a list somewhere?</h2><p class="fp-say">Sign up, then bring it in from Letterboxd, Goodreads or MyAnimeList.</p></div><button type="button" class="btn act big" data-auth="signup">Start your log</button></section></main>`;
  const today = () => new Date().toLocaleDateString(undefined, {month: "short", day: "numeric"});
  function drawLines(fresh){
    const last = taps.slice(-3).map(i => DONE[i]);
    box.querySelector("#fpLines").innerHTML = [0, 1, 2].map(i => last[i] ? `<li><span>${today()}</span><p${fresh && i === last.length - 1 ? ` class="fp-new"` : ""}>${last[i].v} <b>${last[i].t}</b></p></li>` : "<li><span></span><p></p></li>").join("");
    box.querySelector("#fpSaid").textContent = !taps.length ? "" : taps.length === 1 ? "That’s all logging is." : taps.length + " in the log already.";
    box.querySelectorAll("[data-fp-tap]").forEach((b, i) => b.setAttribute("aria-pressed", taps.includes(i)));
  }
  function drawPlace(){
    box.querySelector("#fpRib").style.setProperty("--far", (hours / HOURS).toFixed(3));
    box.querySelector("#fpHours").textContent = `${hours} of ${HOURS} hours`;
  }
  function drawPick(){
    const [, x, facts] = TIMES[time];
    box.querySelector("#fpPick").innerHTML = `${cover(x)}<div><h3>${x.t}</h3><p>${facts}</p></div>`;
    box.querySelectorAll("[data-fp-time]").forEach((b, i) => b.setAttribute("aria-pressed", i === time));
  }
  function show(el){
    box = el; box.innerHTML = html(); drawLines(); drawPlace(); drawPick();
    box.firstElementChild.addEventListener("click", ev => {
      const tap = ev.target.closest("[data-fp-tap]"), when = ev.target.closest("[data-fp-time]");
      if (tap) { const i = Number(tap.dataset.fpTap), on = !taps.includes(i); taps = on ? [...taps, i] : taps.filter(x => x !== i); drawLines(on); }
      if (when) { time = Number(when.dataset.fpTime); drawPick(); }
      if (ev.target.id === "fpMore") { hours = Math.min(HOURS, hours + 1); drawPlace(); }
    });
  }
  return {show};
})();
