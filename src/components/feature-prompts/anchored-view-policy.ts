import type { FeaturePrompt } from './FeaturePromptProvider';

interface AnchoredViewPromptPolicy extends Pick<FeaturePrompt, 'id' | 'presentation' | 'maxShows'> {
  minimumDesktopVersion?: string;
}

/** All database creation actions share this account's display limit. Set it to 0 to disable. */
export const anchoredViewPromptPolicy: AnchoredViewPromptPolicy = {
  id: 'anchored-database-views',
  presentation: 'dialog',
  maxShows: 2,
  minimumDesktopVersion: '0.16.0',
};

/** A declined deep copy unwinds any prepared editor inserts. */
export class DatabaseCopyCancelled extends Error {}
