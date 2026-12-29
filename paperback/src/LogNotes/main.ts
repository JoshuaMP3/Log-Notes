// The Log Notes tracker for Paperback. It holds no manga: it finds a title in Log Notes, and sends the chapters someone reads.
import {
  type ChapterReadActionQueueProcessingResult, ContentRating, type Extension, type Form, type ManagedCollection, type ManagedCollectionChange, type ManagedCollectionChangeFailure, type ManagedCollectionItems, type ManagedCollectionProviding,
  type MangaProgress, type MangaProgressProviding, type PagedResults, type SearchQuery, type Metadata,
  type SearchResultItem, type SearchResultsProviding, type SettingsFormProviding, type SourceManga, type TrackedMangaChapterReadAction,
} from "@paperback/types";
import { ask, dayOf, finishes, place, SITE, STATUSES, type Title } from "./api";
import { SettingsForm, TrackForm } from "./forms";

const cover = (t: Title) => t.cover || SITE + "icon-512.png";
const MOST = 500;   // chapters in one request
const FEW = 50;   // manga moved in one request

const listId = (status: string) => status.toLowerCase().replace(/ /g, "-");   // Paperback refuses an id with a space in it
const statusOf = (list: ManagedCollection) => STATUSES.find((s) => listId(s) === list.id) ?? "";

const manga = (t: Title): SourceManga => ({
  mangaId: t.id, mangaInfo: {
    primaryTitle: t.title, secondaryTitles: [], thumbnailUrl: cover(t), author: t.creator ?? undefined, synopsis: place(t) + ".",
    contentRating: ContentRating.EVERYONE, shareUrl: SITE,
  },
});

class LogNotesExtension implements Extension, SearchResultsProviding, MangaProgressProviding, ManagedCollectionProviding, SettingsFormProviding {
  async initialise(): Promise<void> {}

  async getSettingsForm(): Promise<Form> { return new SettingsForm(); }

  async getSearchResults(query: SearchQuery<Metadata>): Promise<PagedResults<SearchResultItem>> {
    const { titles } = await ask<{ titles: Title[] }>({ do: "search", q: query.title ?? "" });
    return { items: titles.map((t) => ({ mangaId: t.id, title: t.title, subtitle: place(t), imageUrl: cover(t), contentRating: ContentRating.EVERYONE })) };
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    return { ...manga((await ask<{ title: Title }>({ do: "title", id: mangaId })).title), mangaId };
  }

  async getMangaProgressManagementForm(sourceManga: SourceManga): Promise<Form> {
    return new TrackForm((await ask<{ title: Title }>({ do: "title", id: sourceManga.mangaId })).title);
  }

  /* How far Log Notes is. Nothing for a manga that isn't in the log or hasn't been started. */
  async getMangaProgress(sourceManga: SourceManga): Promise<MangaProgress | undefined> {
    const { title: t } = await ask<{ title: Title }>({ do: "title", id: sourceManga.mangaId });
    const chapter = t.progress ?? (t.status === "Finished" ? t.total : null);   // some were finished without a chapter number
    if (!t.status || !chapter) return undefined;
    return {
      sourceManga, lastReadChapter: { chapterId: String(chapter), sourceManga, langCode: "unknown", chapNum: chapter },
      lastReadTime: t.changed ? new Date(t.changed) : undefined, userRating: t.rating ?? undefined,
    };
  }

  /* Paperback keeps what fails and offers it again later. Nothing may be thrown here. */
  async processChapterReadActionQueue(actions: TrackedMangaChapterReadAction[]): Promise<ChapterReadActionQueueProcessingResult> {
    const result: ChapterReadActionQueueProcessingResult = { successfulItems: [], failedItems: [] };
    for (let i = 0; i < actions.length; i += MOST) {
      const some = actions.slice(i, i + MOST);
      try {
        const { done, failed } = await ask<{ done: string[]; failed: string[] }>({
          do: "read", finish: finishes(),
          items: some.map((a) => ({ ref: a.id, id: a.sourceManga.mangaId, chapter: a.readChapter?.chapNum ?? a.chapterNum, volume: a.readChapter?.volume ?? a.chapterVolume ?? 0, day: dayOf(a.creationDate), at: new Date(a.creationDate).getTime() })),
        });
        result.successfulItems.push(...done);
        result.failedItems.push(...failed);
      } catch {
        result.failedItems.push(...some.map((a) => a.id));
      }
    }
    return result;
  }

  /* One list for each status. A manga has one status, so it's in one list at most. */
  async getManagedCollections(): Promise<ManagedCollection[]> {
    return STATUSES.map((s) => ({ id: listId(s), title: s, exclusiveGroup: "status" }));
  }

  async getManagedCollectionItems(collections: ManagedCollection[]): Promise<ManagedCollectionItems[]> {
    if (!collections.length) return [];
    const { lists } = await ask<{ lists: Record<string, Title[]> }>({ do: "lists" });
    return collections.map((c) => ({ collectionId: c.id, items: (lists[statusOf(c)] ?? []).map(manga) }));
  }

  /* Moving a manga changes its status. Taking it out of every list doesn't: nothing in Paperback removes a title from the log. */
  async applyManagedCollectionChanges(changes: ManagedCollectionChange[]): Promise<ManagedCollectionChangeFailure[]> {
    const failed: ManagedCollectionChangeFailure[] = [], to = new Map<string, string>();
    for (const c of changes) if (c.type !== "remove") to.set(c.sourceManga.mangaId, statusOf(c.to));   // the last one counts
    for (const c of changes) if (c.type === "remove" && !to.has(c.sourceManga.mangaId)) failed.push({ changeId: c.id, reason: "Log Notes keeps a status for every title. Move it to another list, or remove it in Log Notes." });
    const moves = [...to];
    for (let i = 0; i < moves.length; i += FEW) {
      const some = moves.slice(i, i + FEW), why = new Map<string, string>();
      try {
        const answer = await ask<{ failed: { ref: string; reason: string }[] }>({ do: "sort", day: dayOf(), items: some.map(([id, status]) => ({ ref: id, id, status })) });
        for (const f of answer.failed) why.set(f.ref, f.reason);
      } catch (e) { for (const [id] of some) why.set(id, (e as Error).message); }
      for (const c of changes) { const reason = why.get(c.sourceManga.mangaId); if (reason) failed.push({ changeId: c.id, reason }); }
    }
    return failed;
  }
}

export const LogNotes = new LogNotesExtension();
