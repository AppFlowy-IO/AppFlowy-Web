import type { GenerationOptions, SavedDeck } from './types';

/** The two settings that decide which evidence the server reads for a page. */
export type EvidenceSettings = Pick<GenerationOptions, 'allowWebSearch' | 'includeProperties'>;

export function evidenceSettings(options: EvidenceSettings): EvidenceSettings {
  return { allowWebSearch: options.allowWebSearch, includeProperties: options.includeProperties };
}

/** Whether a page read under these settings can tell that the deck's page changed. */
export function comparableEvidence(read: EvidenceSettings | undefined, deck?: SavedDeck): boolean {
  return (
    !read ||
    !deck?.options ||
    (read.allowWebSearch === deck.options.allowWebSearch && read.includeProperties === deck.options.includeProperties)
  );
}
