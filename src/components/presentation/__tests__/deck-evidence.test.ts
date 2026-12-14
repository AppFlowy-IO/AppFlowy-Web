import { comparableEvidence, deckEvidenceOptions, WEB_RESULTS_LIFETIME_MS, webResultsExpired } from '../deck-evidence';

import type { GenerationOptions, SavedDeck } from '../types';

const options: GenerationOptions = { audience: 'Team', slideCount: 6, instructions: '', includeProperties: false, allowWebSearch: true };
const saved = (deckOptions?: Partial<GenerationOptions>, createdAt = '2026-12-05T10:00:00.000Z') =>
  ({ id: 'deck', version: 1, createdAt, options: deckOptions && { ...options, ...deckOptions } }) as SavedDeck;
const created = Date.parse('2026-12-05T10:00:00.000Z');

test('a page is read for a deck under the deck’s evidence settings and the studio’s other options', () => {
  expect(deckEvidenceOptions(options, saved({ audience: 'Board', includeProperties: true, allowWebSearch: false }))).toEqual({
    ...options, includeProperties: true, allowWebSearch: false,
  });
  // No deck, or a deck saved before options were recorded: the studio's options are all there is.
  expect(deckEvidenceOptions(options)).toBe(options);
  expect(deckEvidenceOptions(options, saved())).toBe(options);
});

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

test('web results expire one hour after a deck that used them was saved', () => {
  const web = saved({ allowWebSearch: true });

  expect(webResultsExpired(web, created + WEB_RESULTS_LIFETIME_MS - 1)).toBe(false);
  expect(webResultsExpired(web, created + WEB_RESULTS_LIFETIME_MS)).toBe(true);
  expect(WEB_RESULTS_LIFETIME_MS).toBe(3_600_000);
  // A deck without web search has nothing that expires, and neither has one of unknown settings or age.
  expect(webResultsExpired(saved({ allowWebSearch: false }), created + 10 * WEB_RESULTS_LIFETIME_MS)).toBe(false);
  expect(webResultsExpired(saved(), created + 10 * WEB_RESULTS_LIFETIME_MS)).toBe(false);
  expect(webResultsExpired(undefined, created + 10 * WEB_RESULTS_LIFETIME_MS)).toBe(false);
  expect(webResultsExpired(saved({ allowWebSearch: true }, 'not a date'), created)).toBe(false);
});
