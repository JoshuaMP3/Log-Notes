import { ButtonRow, Form, InputRow, LabelRow, Section, SelectRow, StepperRow, ToggleRow } from "@paperback/types";
import { ask, dayOf, finishes, keepFinishes, keepKey, keepName, myKey, myName, type Title } from "./api";

/* The extension's own settings: the key, and whether the last chapter finishes a series. */
export class SettingsForm extends Form {
  private typed = "";
  private said = "";

  override getSections() {
    const said = this.said ? LabelRow("said", { title: this.said, style: "error" }) : undefined;
    if (!myKey()) return [Section({ id: "connect", header: "Connection", footer: "Get a key in Log Notes, under Settings, Paperback." }, [
      InputRow("key", { title: "Key", value: this.typed, onValueChange: Application.Selector(this as SettingsForm, "type") }),
      ButtonRow("go", { title: "Connect", onSelect: Application.Selector(this as SettingsForm, "connect") }), said])];
    return [
      Section({ id: "connected", header: "Connection" }, [
        LabelRow("key", { title: "Key", value: "•••• " + myKey().slice(-4) }),
        LabelRow("name", { title: "Connected as", value: myName() }),
        ButtonRow("forget", { title: "Forget this key", onSelect: Application.Selector(this as SettingsForm, "forget") })]),
      Section({ id: "tracking", header: "Tracking", footer: "When you read the last chapter of a completed series, Log Notes marks it Finished. You add the score yourself." }, [
        ToggleRow("finish", { title: "Finish at the last chapter", value: finishes(), onValueChange: Application.Selector(this as SettingsForm, "setFinish") })])];
  }
  async type(value: string) { this.typed = value; }
  async connect() {
    const key = this.typed.trim();
    this.said = "";
    try {
      if (!key) throw new Error("Paste your key first.");
      const { name } = await ask<{ name: string }>({ do: "me" }, key);
      keepKey(key); keepName(name); this.typed = "";
    } catch (e) { this.said = (e as Error).message; }
    this.reloadForm();
  }
  async forget() { keepKey(""); keepName(""); this.reloadForm(); }
  async setFinish(on: boolean) { keepFinishes(on); this.reloadForm(); }
}

const STATUSES = ["In Progress", "Planned", "On Hold", "Caught Up", "Finished", "Dropped"];

/* One linked manga: what Log Notes has for it. Nothing is sent until "Submit". */
export class TrackForm extends Form {
  override readonly requiresExplicitSubmission = true;
  private status: string;
  private chapter: number;
  private score: number;
  constructor(private readonly was: Title) {
    super();
    this.status = was.status ?? "Planned";
    this.chapter = was.progress ?? 0;
    this.score = was.rating ?? 0;
  }
  override getSections() {
    const t = this.was;
    return [Section({ id: "log", header: t.status ? "In your log" : "Not in your log yet", footer: "Chapters you read are added by themselves. Change the number only to fix a mistake." }, [
      SelectRow("status", {
        title: "Status", layout: "list", value: [this.status], items: STATUSES.map((s) => ({ id: s, title: s })), minItemCount: 1, maxItemCount: 1,
        onValueChange: Application.Selector(this as TrackForm, "setStatus"),
      }),
      StepperRow("chapter", {
        title: "Chapter", subtitle: t.total ? `of ${t.total}` : undefined, value: this.chapter, minValue: 0, maxValue: Math.max(t.total ?? 9999, this.chapter), stepValue: 1, loopOver: false,
        onValueChange: Application.Selector(this as TrackForm, "setChapter"),
      }),
      StepperRow("score", {
        title: "Score", subtitle: this.score ? undefined : "None yet", value: this.score, minValue: t.rating ? 1 : 0, maxValue: 10, stepValue: 1, loopOver: false,
        onValueChange: Application.Selector(this as TrackForm, "setScore"),
      }),
      t.started ? LabelRow("started", { title: "Started", value: t.started }) : undefined])];
  }
  async setStatus(value: string[]) { this.status = value[0] ?? this.status; this.reloadForm(); }
  async setChapter(value: number) { this.chapter = value; this.reloadForm(); }
  async setScore(value: number) { this.score = value; this.reloadForm(); }

  /* Only what was changed is sent, so a chapter read meanwhile isn't undone. */
  override async formDidSubmit() {
    const { was } = this, picked = this.status !== (was.status ?? "Planned"), moved = this.chapter !== (was.progress ?? 0);
    const status = picked ? this.status : moved && this.chapter && this.status === "Planned" ? "In Progress" : undefined;
    await ask({
      do: "save", id: was.id, day: dayOf(), status, rating: this.score && this.score !== was.rating ? this.score : undefined,
      progress: moved ? this.chapter : status === "Finished" && was.total ? was.total : undefined,
    });
  }
}
