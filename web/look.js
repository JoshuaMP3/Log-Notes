/* Log Notes: how the site looks. Loaded in the head, so the page opens in the right colors.
   Light or dark is kept in this browser: "light" (the default), "dark", or "auto" to match the device.
   The material (Cloth, Paper or Print) is saved with the account; this browser keeps a copy, so the next visit opens in it. */
window.LNLook = (() => {
  const KEY = "ln-look", LOOKS = ["light", "dark", "auto"], MKEY = "ln-material", root = document.documentElement;
  const MATERIALS = ["cloth", "paper", "print"], 
    /* The same six colors for each material, in its own shades. The first look of each one keeps what is written in looks.css. */
    COLORS = {
      cloth: {indigo: "#3B4078", navy: "#1F3757", teal: "#0F5E78", forest: "#2C5A42", plum: "#66305A", brick: "#8A3A2E"},
      paper: {indigo: "#D3D4EF", navy: "#D0DAE8", teal: "#BFDFE3", forest: "#CBE0C8", plum: "#E8CFE5", brick: "#F3D1C4"},
      print: {indigo: "#B3A6DE", navy: "#93B4E3", teal: "#7FC6CC", forest: "#98CB9B", plum: "#DB9FCF", brick: "#F2A58D"}},
    FIRST = {cloth: "indigo", paper: "navy", print: "indigo"};
  const night = matchMedia("(prefers-color-scheme: dark)"), shared = new URLSearchParams(location.search).has("log");   // someone's public page keeps the standard look
  let shown, worn = {};
  const get = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const saved = () => { const v = get(KEY); return LOOKS.includes(v) ? v : "light"; };
  /* Only what the site knows: anything else is the standard look. */
  const known = x => MATERIALS.includes(x && x.look) ? {look: x.look, cloth: x.cloth === "gradient" || COLORS[x.look][x.cloth] ? x.cloth : FIRST[x.look]} : {look: "", cloth: "indigo"};
  function barColor(dark){
    const top = {cloth: dark ? "#0D1024" : (COLORS.cloth[worn.cloth] || "#2F5587"), paper: dark ? "#0B1521" : (COLORS.paper[worn.cloth] || "#CDDDF1"), print: dark ? "#2B2650" : (COLORS.print[worn.cloth] || "#8FB3E0")}[worn.look];
    document.querySelector("meta[name=theme-color]").content = top || (dark ? "#0B1521" : "#E8EDF5");
  }
  /* Shows a look without keeping it, so Settings can preview one. */
  function show(look){
    shown = look;
    const dark = look === "dark" || (look === "auto" && night.matches);
    root.dataset.theme = dark ? "dark" : "light";
    barColor(dark);
  }
  function save(look){ show(look); try { localStorage.setItem(KEY, look); } catch {} }
  /* Puts a material on without keeping it. Nothing, or {}, is the standard look. */
  function wear(x){
    worn = shared ? known() : known(x);
    if (worn.look) root.dataset.look = worn.look; else delete root.dataset.look;
    const mixed = worn.cloth === "gradient", one = mixed ? FIRST[worn.look] : worn.cloth;   // the gradient itself is in looks.css; what needs one color uses the first
    if (worn.look) root.style.setProperty("--dye", COLORS[worn.look][one]);
    root.style.setProperty("--deep", COLORS.cloth[one]);   // the same color, dark enough for white text and for dark mode
    root.toggleAttribute("data-dyed", !!worn.look && one !== FIRST[worn.look]);
    root.toggleAttribute("data-mixed", mixed);
    show(shown);
  }
  const keptMaterial = () => { const [look, cloth] = (get(MKEY) || "").split("/"); return known({look, cloth}); };
  const keep = x => { const m = known(x); try { if (m.look) localStorage.setItem(MKEY, m.look + "/" + m.cloth); else localStorage.removeItem(MKEY); } catch {} };
  night.addEventListener("change", () => show(shown));
  addEventListener("storage", ev => { if (ev.key === KEY || ev.key === null) show(saved()); });   // changed in another tab
  shown = saved(); wear(keptMaterial());
  return {saved, show, save, COLORS, known, wear, keep, keptMaterial};
})();
