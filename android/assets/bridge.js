/* Runs in the Log Notes page. Gives it what Chrome has and an Android WebView lacks:
   saving downloads, copying, the share sheet, and a status bar in the page's color. */
(() => {
  if (window.__logNotesApp) return;
  window.__logNotesApp = true;
  const app = window.LogNotesApp;

  /* The page's security rule stops a blob link from being read back, so keep the blob itself. */
  const blobs = new Map(), make = URL.createObjectURL.bind(URL), drop = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = b => { const u = make(b); if (b instanceof Blob) blobs.set(u, b); return u; };
  URL.revokeObjectURL = u => { blobs.delete(u); drop(u); };

  const base64 = blob => new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result.slice(r.result.indexOf(",") + 1));
    r.onerror = () => no(r.error);
    r.readAsDataURL(blob);
  });
  const plainType = t => (t || "application/octet-stream").split(";")[0];

  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function(){
    const blob = this.hasAttribute("download") && blobs.get(this.href);
    if (!blob) return click.call(this);
    const name = this.download || "log-notes";
    base64(blob).then(data => app.save(name, plainType(blob.type), data), () => app.saveFailed());
  };

  const clipboard = {writeText: async text => { app.copy(String(text)); }};
  Object.defineProperty(navigator, "clipboard", {configurable: true, value: clipboard});

  if (!navigator.share) {
    const canShare = d => !!d && (d.files ? d.files.length === 1 : !!(d.text || d.url || d.title));
    Object.defineProperty(navigator, "canShare", {configurable: true, value: canShare});
    Object.defineProperty(navigator, "share", {configurable: true, value: async d => {
      if (!canShare(d)) throw new TypeError("Nothing to share");
      if (d.files) app.shareFile(d.files[0].name, plainType(d.files[0].type), await base64(d.files[0]));
      else app.shareText([d.text, d.url].filter(Boolean).join("\n") || d.title);
    }});
  }

  const meta = document.querySelector("meta[name=theme-color]");
  if (meta) {
    const tell = () => app.barColor(meta.content);
    new MutationObserver(tell).observe(meta, {attributes: true, attributeFilter: ["content"]});
    tell();
  }
})();
