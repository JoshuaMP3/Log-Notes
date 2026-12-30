// Talks to the `paperback` Edge Function (supabase/functions/paperback), which lists what can be asked.
const SERVER = "https://gzoeoeforgbeglzhianu.supabase.co/functions/v1/paperback";
export const SITE = "https://joshuamp3.github.io/Log-Notes/";

export type Title = {
  id: string; title: string; creator: string | null; cover: string | null; total: number | null;
  status: string | null; progress: number | null; rating: number | null; started: string | null; changed?: string | null;   // status is empty when it isn't in the log
};

export const STATUSES = ["In Progress", "Planned", "On Hold", "Caught Up", "Finished", "Dropped"];
/* Paperback refuses an id with a space in it, in lists and in forms. */
export const statusId = (status: string) => status.toLowerCase().replace(/ /g, "-");
export const statusOf = (id: string | undefined) => STATUSES.find((s) => statusId(s) === id) ?? "";

/* The key opens the log, so it's kept where Paperback keeps secrets. */
export const myKey = () => (Application.getSecureState("key") as string | undefined) || "";
export const keepKey = (key: string) => Application.setSecureState(key, "key");
export const myName = () => (Application.getState("name") as string | undefined) || "";
export const keepName = (name: string) => Application.setState(name, "name");
export const finishes = () => Application.getState("finish") !== false;
export const keepFinishes = (on: boolean) => Application.setState(on, "finish");

export async function ask<T>(what: Record<string, unknown>, key = myKey()): Promise<T> {
  if (!key) throw new Error("Connect to Log Notes first: open the Log Notes extension’s settings and paste your key.");
  const [response, data] = await Application.scheduleRequest({
    url: SERVER, method: "POST", headers: { "content-type": "application/json", "x-log-notes-key": key }, body: JSON.stringify(what),
  });
  let answer: any;
  try { answer = JSON.parse(Application.arrayBufferToUTF8String(data)); } catch { /* not from Log Notes: see below */ }
  if (response.status !== 200 || !answer) throw new Error(answer?.error || "Log Notes couldn’t answer. Try again in a moment.");
  return answer;
}

/* The day on this device, as 2026-12-29. */
export function dayOf(when: unknown = new Date()): string {
  const given = new Date(when as Date), d = isNaN(given.getTime()) ? new Date() : given;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const place = (t: Title) => !t.status ? "Not in your log yet"
  : t.status === "Finished" || t.progress == null ? t.status : `${t.status}, chapter ${t.progress}${t.total ? ` of ${t.total}` : ""}`;
