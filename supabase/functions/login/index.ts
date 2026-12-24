// login: logs someone in with their username instead of their email.
//   {username, password} -> {access_token, refresh_token}, which the website hands to its Supabase library
//                        -> {error: "match"}    wrong password, or nobody has that username: the answer is the same for both
//                        -> {error: "confirm"}  right password, but the email isn't confirmed yet
//                        -> {error: "wait"}     too many tries
// The email behind a username is never sent back. Logging in with an email goes straight to Supabase, not through here.
// People aren't logged in when they call this, so it's deployed without the sign-in check (verify_jwt off).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
function secretKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys.default) return keys.default;
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}
const client = () => createClient(SUPABASE_URL, secretKey(), { auth: { persistSession: false, autoRefreshToken: false } });
const db = client();

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  let body: any = {};
  try { body = await req.json(); } catch { /* empty */ }
  const name = typeof body?.username === "string" ? body.username.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!name || !password || name.length > 40 || password.length > 200) return json({ error: "match" });

  const { data: found, error: failed } = await db.rpc("username_login", { name });
  if (failed) { console.error("username_login:", failed.message); return json({ error: "server" }, 500); }
  if (found.wait) return json({ error: "wait" });

  // With no such username this still asks, with an address nobody can have, so the answer takes as long either way.
  // A client of its own, because it becomes the person who logs in.
  const { data, error } = await client().auth.signInWithPassword({ email: found.email ?? "nobody@log-notes.invalid", password });
  if (error || !data.session || !found.email) {
    if (error?.code === "email_not_confirmed") return json({ error: "confirm" });
    if (error?.status === 429) return json({ error: "wait" });
    if (error && error.code !== "invalid_credentials") { console.error("sign-in:", error.code, error.message); return json({ error: "server" }, 500); }
    return json({ error: "match" });
  }
  await db.from("login_tries").delete().eq("name", name);
  return json({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
});
