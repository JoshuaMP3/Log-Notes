/* The pages that stand on their own: Help, Privacy, Terms and "not found". */
(() => {
  LNLook.wear();   // the standard look, in the light or dark this browser keeps
  /* Someone who is logged in goes back to their log instead of the log-in page. */
  const back = document.getElementById("pageLogin");
  try { if (Object.keys(localStorage).some(k => /^sb-.+-auth-token$/.test(k))) { back.textContent = "Back to my log"; back.href = "./"; } } catch {}

  /* Not found: writes down the address that was asked for. */
  const asked = document.getElementById("asked");
  if (asked) {
    let path = location.pathname; try { path = decodeURI(path); } catch {}
    asked.textContent = path.length > 60 ? path.slice(0, 59) + "…" : path;
    document.getElementById("askedOn").textContent = new Date().toLocaleDateString(undefined, {month: "short", day: "numeric"});
  }

  /* Help: sends a message without logging in. send_message() in the database checks and saves it. */
  const form = document.getElementById("helpForm");
  if (!form) return;
  const said = document.getElementById("helpSaid"), box = id => document.getElementById(id);
  const say = (text, bad) => { said.textContent = text; said.classList.toggle("bad", !!bad); said.hidden = !text; };
  form.addEventListener("submit", async ev => {
    ev.preventDefault();
    const email = box("h-email").value.trim(), message = box("h-text").value.trim(), btn = form.querySelector("button"), label = btn.textContent;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { say("That email doesn’t look right.", true); return box("h-email").focus(); }
    if (!message) { say("Write what happened first.", true); return box("h-text").focus(); }
    btn.disabled = true; btn.textContent = "Sending…"; say("");
    let answer = "";
    try {
      const {url, key} = window.LN_CONFIG;
      const r = await fetch(url + "/rest/v1/rpc/send_message", {method: "POST", headers: {apikey: key, "Content-Type": "application/json"}, body: JSON.stringify({email, about: box("h-about").value, message})});
      answer = r.ok ? await r.json() : "failed";
    } catch { answer = "offline"; }
    btn.disabled = false; btn.textContent = label;
    if (answer === "sent") { form.hidden = true; return say("Sent. If it needs an answer, we’ll write to the email you gave."); }
    say(answer === "later" ? "We’ve had a lot of messages. Please try again later." : answer === "offline" ? "Couldn’t reach Log Notes. Check your connection and try again." : "That didn’t send. Please try again.", true);
  });
})();
