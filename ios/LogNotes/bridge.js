/* Runs in the Log Notes page. A web view inside an app has nowhere to put a download, so this hands the file to the app. */
(() => {
  /* The page's security rule stops a blob link from being read back, so keep the blob itself. */
  const blobs = new Map(), make = URL.createObjectURL.bind(URL), drop = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = b => { const u = make(b); if (b instanceof Blob) blobs.set(u, b); return u; };
  URL.revokeObjectURL = u => { blobs.delete(u); drop(u); };

  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function(){
    const blob = this.hasAttribute("download") && blobs.get(this.href);
    if (!blob) return click.call(this);
    const name = this.download || "log-notes", r = new FileReader();
    r.onload = () => window.webkit.messageHandlers.save.postMessage({name, data: r.result.slice(r.result.indexOf(",") + 1)});
    r.readAsDataURL(blob);
  };
})();
