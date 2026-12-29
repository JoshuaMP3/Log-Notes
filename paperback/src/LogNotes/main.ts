// The Log Notes tracker for Paperback. It holds no manga: it finds a title in Log Notes, and sends the chapters someone reads.
import {
  type ChapterReadActionQueueProcessingResult, ContentRating, type Extension, type Form, type MangaProgress, type MangaProgressProviding, type PagedResults, type SearchQuery, type Metadata,
  type SearchResultItem, type SearchResultsProviding, type SettingsFormProviding, type SourceManga, type TrackedMangaChapterReadAction,
} from "@paperback/types";
import { ask, dayOf, finishes, place, SITE, type Title } from "./api";
import { SettingsForm, TrackForm } from "./forms";

const cover = (t: Title) => t.cover || SITE + "icon-512.png";
const MOST = 500;   // chapters in one request

class LogNotesExtension implements Extension, SearchResultsProviding, MangaProgressProviding, SettingsFormProviding {
  async initialise(): Promise<void> {}

  async getSettingsForm(): Promise<Form> { return new SettingsForm(); }

  async getSearchResults(query: SearchQuery<Metadata>): Promise<PagedResults<SearchResultItem>> {
    const { titles } = await ask<{ titles: Title[] }>({ do: "search", q: query.title ?? "" });
    return { items: titles.map((t) => ({ mangaId: t.id, title: t.title, subtitle: place(t), imageUrl: cover(t), contentRating: ContentRating.EVERYONE })) };
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const { title: t } = await ask<{ title: Title }>({ do: "title", id: mangaId });
    return {
      mangaId, mangaInfo: {
        primaryTitle: t.title, secondaryTitles: [], thumbnailUrl: cover(t), author: t.creator ?? undefined, synopsis: place(t) + ".",
        contentRating: ContentRating.EVERYONE, shareUrl: SITE,
      },
    };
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
          items: some.map((a) => ({ ref: a.id, id: a.sourceManga.mangaId, chapter: a.readChapter?.chapNum ?? a.chapterNum, day: dayOf(a.creationDate) })),
        });
        result.successfulItems.push(...done);
        result.failedItems.push(...failed);
      } catch {
        result.failedItems.push(...some.map((a) => a.id));
      }
    }
    return result;
  }
}

export const LogNotes = new LogNotesExtension();
