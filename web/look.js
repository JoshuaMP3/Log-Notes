/* Log Notes: light or dark. Loaded in the head, so the page opens in the right colors.
   The choice is kept in this browser: "light" (the default), "dark", or "auto" to match the device. */
window.LNLook = (() => {
  const KEY = "ln-look", LOOKS = ["light", "dark", "auto"], root = document.documentElement;
  const night = matchMedia("(prefers-color-scheme: dark)");
  let shown;
  const saved = () => { let v; try { v = localStorage.getItem(KEY); } catch {} return LOOKS.includes(v) ? v : "light"; };
  /* Shows a look without keeping it, so Settings can preview one. */
  function show(look){
    shown = look;
    const dark = look === "dark" || (look === "auto" && night.matches);
    root.dataset.theme = dark ? "dark" : "light";
    document.querySelector("meta[name=theme-color]").content = dark ? "#0B1521" : "#E8EDF5";
  }
  function save(look){ show(look); try { localStorage.setItem(KEY, look); } catch {} }
  night.addEventListener("change", () => show(shown));
  addEventListener("storage", ev => { if (ev.key === KEY || ev.key === null) show(saved()); });   // changed in another tab
  show(saved());
  return {saved, show, save};
})();
