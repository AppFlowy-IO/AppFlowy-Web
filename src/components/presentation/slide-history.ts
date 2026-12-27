/** The slides that were generated from a page, newest first, including those that a later result replaced. */
import { listSlideHistory, PresentationAPIError } from './server-client';

import type { PresentationScope, SlideHistoryEntry } from './server-contract';
import type { SavedDeck } from './types';

export type Version = Pick<SavedDeck, 'id' | 'version'>;

export const versionKey = (deck: Version) => `${deck.id}:${deck.version}`;

export const isSameVersion = (a: Version, b: Version) => versionKey(a) === versionKey(b);

export interface SlideHistoryRows {
  entries: SlideHistoryEntry[];
  /** Where the next rows start. Without it these are all. */
  after?: string;
}

/**
 * The first two entries, or undefined for a page without a result. They are enough to tell, so the whole list waits
 * until somebody opens it. After a failure nobody knows, and the list itself can try again.
 */
export async function findSlideHistory(scope: PresentationScope, signal: AbortSignal): Promise<SlideHistoryEntry[] | undefined> {
  const entries: SlideHistoryEntry[] = [];
  let after: string | undefined;

  try {
    do {
      // The server leaves out what this member cannot read. Only then a second, larger step follows.
      const page = await listSlideHistory(scope, after, after ? 100 : 2, signal);

      entries.push(...page.items);
      after = page.nextCursor ?? undefined;
    } while (!entries.length && after);
  } catch (error) {
    if (signal.aborted) throw error;
    // A server without a history answers 404.
    return error instanceof PresentationAPIError && error.status === 404 ? undefined : entries;
  }

  return entries.length ? entries : undefined;
}

/** The known rows with the next ones, or the first rows if none are known. */
export async function readSlideHistory(scope: PresentationScope, signal: AbortSignal, known?: SlideHistoryRows): Promise<SlideHistoryRows> {
  let rows: SlideHistoryRows = known ?? { entries: [] };
  let restarted = false;

  for (;;) {
    try {
      const page = await listSlideHistory(scope, rows.after, undefined, signal);

      rows = { entries: [...rows.entries, ...page.items], after: page.nextCursor ?? undefined };
      // The server leaves out what this member cannot read, so rows can follow after an empty page.
      if (page.items.length || !rows.after) return rows;
    } catch (error) {
      // A cursor works for some time only. Start again from the top, but only once.
      if (restarted || !(error instanceof PresentationAPIError) || error.code !== 'INVALID_CURSOR') throw error;
      restarted = true;
      rows = { entries: [] };
    }
  }
}

/**
 * The entries without the deleted versions, which an answer from before still has. The version before a deleted latest
 * one is the latest of its deck now.
 */
export function withoutDeleted(entries: SlideHistoryEntry[], deleted: SlideHistoryEntry[]): SlideHistoryEntry[] {
  return deleted.reduce((rows, gone) => {
    const left = rows.filter((entry) => !isSameVersion(entry, gone));
    // Without it, the entries come from after the deletion and say themselves which one is the latest.
    const latest = gone.latest && left.length < rows.length && left.find((entry) => entry.id === gone.id);

    return latest ? left.map((entry) => (entry === latest ? { ...entry, latest: true } : entry)) : left;
  }, entries);
}
