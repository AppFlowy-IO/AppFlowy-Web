import { comparableEvidence } from '../deck-evidence';

import type { GenerationOptions, SavedDeck } from '../types';

const options: GenerationOptions = { audience: 'Team', slideCount: 6, instructions: '', includeProperties: false, allowWebSearch: true };
const saved = (deckOptions?: Partial<GenerationOptions>, createdAt = '2026-12-05T10:00:00.000Z') =>
  ({ id: 'deck', version: 1, createdAt, options: deckOptions && { ...options, ...deckOptions } }) as SavedDeck;

test('a read compares with a deck only under the deck’s evidence settings', () => {
  const deck = saved({ includeProperties: true, allowWebSearch: false });

  expect(comparableEvidence({ includeProperties: true, allowWebSearch: false }, deck)).toBe(true);
  expect(comparableEvidence({ includeProperties: true, allowWebSearch: true }, deck)).toBe(false);
  expect(comparableEvidence({ includeProperties: false, allowWebSearch: false }, deck)).toBe(false);
  // Without knowing either side's settings, a different revision still counts as a change.
  expect(comparableEvidence(undefined, deck)).toBe(true);
  expect(comparableEvidence({ includeProperties: false, allowWebSearch: true }, saved())).toBe(true);
  expect(comparableEvidence({ includeProperties: false, allowWebSearch: true })).toBe(true);
});
