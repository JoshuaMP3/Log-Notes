/* Tries the app in a running emulator, against the live site, logged out. Needs a DEBUGGABLE=1 build, adb and Node 22. */
import {execFileSync} from "node:child_process";
import {mkdirSync, writeFileSync} from "node:fs";

const APP = "io.github.joshuamp3.lognotes";
const adb = (...a) => execFileSync("adb", a, {encoding: "utf8", maxBuffer: 1e8});
const sh = c => adb("shell", c).trim();
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(what, ready){
  for (let i = 0; i < 60; i++) { try { const x = await ready(); if (x) return x; } catch {} await wait(1000); }
  throw new Error("Gave up waiting for " + what);
}
mkdirSync("out/pictures", {recursive: true});
const picture = name => writeFileSync(`out/pictures/${name}.png`, execFileSync("adb", ["exec-out", "screencap", "-p"], {maxBuffer: 1e8}));
const front = () => sh("dumpsys activity activities | grep -m1 topResumedActivity");

let failed = 0;
async function check(name, run){
  try { await run(); console.log("PASS", name); } catch (e) { failed++; console.log("FAIL", name, "-", e.message); picture("failed-" + failed); }
}

sh(`am start -W -n ${APP}/.MainActivity`);
const pid = await until("the app", () => sh(`pidof ${APP}`));
adb("forward", "tcp:9222", `localabstract:webview_devtools_remote_${pid}`);
const page = await until("the page", async () => (await (await fetch("http://127.0.0.1:9222/json")).json()).find(p => p.url.includes("/Log-Notes/")));
const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
let n = 0; const asked = new Map();
ws.onmessage = m => { const d = JSON.parse(m.data); if (asked.has(d.id)) asked.get(d.id)(d.result); };
const js = expression => new Promise((ok, no) => {
  const id = ++n; setTimeout(() => no(new Error("no answer from the page")), 20000);
  asked.set(id, r => r.exceptionDetails ? no(new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)) : ok(r.result.value));
  ws.send(JSON.stringify({id, method: "Runtime.evaluate", params: {expression, awaitPromise: true, returnByValue: true, userGesture: true}}));
});
const link = (href, blank) => js(`(() => { const a = document.createElement("a"); a.href = ${JSON.stringify(href)}; ${blank ? 'a.target = "_blank"; a.rel = "noopener";' : ""} document.body.append(a); a.click(); a.remove(); })()`);
const backToApp = async () => { sh(`am start -n ${APP}/.MainActivity`); await until("the app again", () => front().includes(APP)); };

try {
  await until("the site", () => js("document.readyState === 'complete' && !!window.__logNotesApp && !!window.LNDownload"));
} catch (e) {
  picture("not-loaded");
  console.log(await js("JSON.stringify([location.href, document.readyState, !!window.LogNotesApp, !!window.__logNotesApp, !!window.LNDownload, navigator.userAgent])").catch(x => x.message));
  console.log(sh("logcat -d | grep -E 'chromium|AndroidRuntime' | tail -40"));
  throw e;
}
console.log(await js("navigator.userAgent")); await wait(3000); picture("front");

await check("a download lands in Downloads", async () => {
  await js(`LNDownload.save("log.csv", "Pokémon,9", "text/csv;charset=utf-8")`);
  await until("the file", () => sh("cat /sdcard/Download/log.csv") === "Pokémon,9"); picture("download");
});
await check("the bars follow the look", async () => {
  await js("LNLook.show('dark')"); await wait(1500); picture("dark");
  await until("the saved color", () => sh(`run-as ${APP} cat shared_prefs/MainActivity.xml`).includes(String(0xFF0B1521 | 0)));
  await js("LNLook.show('light')");
});
await check("copying works", () => js("navigator.clipboard.writeText('hello')"));
await check("sharing opens the share sheet", async () => {
  await js("navigator.share({files: [new File(['a'], 'a.png', {type: 'image/png'})]})");
  await until("the share sheet", () => /Chooser|ResolverActivity/.test(front())); picture("share"); sh("input keyevent BACK"); await backToApp();
});
await check("outside links leave the page as it is", async () => {
  await link("https://www.themoviedb.org/"); await until("the browser", () => !front().includes(APP)); await backToApp();
  if (!(await js("location.href")).includes("/Log-Notes/")) throw new Error("the page moved");
});
await check("new-tab links leave the page as it is", async () => {
  await link("terms.html", true); await until("the browser", () => !front().includes(APP)); await backToApp();
  if ((await js("location.href")).includes("terms")) throw new Error("the page moved");
});
await check("Back goes to the page before", async () => {
  await js("document.querySelector('a[href=\"#login\"], [data-auth=\"login\"]')?.click(); if (location.hash !== '#login') history.pushState({}, '', '#login')");
  sh("input keyevent BACK"); await until("the first page", async () => await js("location.hash") === ""); if (!front().includes(APP)) throw new Error("the app closed");
});
await check("the app is still running", async () => { if (sh(`pidof ${APP}`) !== pid) throw new Error("it restarted"); });
ws.close();
console.log(failed ? `${failed} failed` : "All passed");
process.exit(failed ? 1 : 0);
