import type { GenerationOptions, SavedDeck } from './types';

/** The two settings that decide which evidence the server reads for a page. */
export type EvidenceSettings = Pick<GenerationOptions, 'allowWebSearch' | 'includeProperties'>;

export function evidenceSettings(options: EvidenceSettings): EvidenceSettings {
  return { allowWebSearch: options.allowWebSearch, includeProperties: options.includeProperties };
}

/**
 * Options for reading a page so that the result can be compared with a saved deck. A deck's
 * source revision covers the evidence its own settings selected, so a read made under other
 * settings differs from it even when the page is unchanged.
 */
export function deckEvidenceOptions(options: GenerationOptions, deck?: SavedDeck): GenerationOptions {
  return deck?.options ? { ...options, ...evidenceSettings(deck.options) } : options;
}

/** Whether a page read under these settings can tell that the deck's page changed. */
export function comparableEvidence(read: EvidenceSettings | undefined, deck?: SavedDeck): boolean {
  return (
    !read ||
    !deck?.options ||
    (read.allowWebSearch === deck.options.allowWebSearch && read.includeProperties === deck.options.includeProperties)
  );
}

/** Cloud keeps web results for an hour (`RESEARCH_FRESHNESS_SECONDS`) and then refuses to build on them. */
export const WEB_RESULTS_LIFETIME_MS = 60 * 60 * 1000;

export const WEB_RESULTS_EXPIRED_MESSAGE =
  'This presentation used web search, and those results have expired, so its story plan can no longer be changed. Regenerate to make a new presentation.';

/**
 * A deck made with web search can be regenerated from its own evidence only while its web results
 * are current. They were found before the deck was saved, so a deck older than their lifetime
 * has certainly outlived them. A younger version of an older deck may have too; saving reports that.
 */
export function webResultsExpired(deck: SavedDeck | undefined, now: number): boolean {
  return !!deck?.options?.allowWebSearch && now - Date.parse(deck.createdAt) >= WEB_RESULTS_LIFETIME_MS;
}
