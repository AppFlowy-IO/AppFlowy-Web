import { expect, test } from '@playwright/test';

import { SourceRequestRecorder } from '../../support/dashboard-loading-helpers';

test('a request that finishes in its starting millisecond releases its dashboard load slot', async ({ page }) => {
  const recorder = new SourceRequestRecorder(page, []);
  const record = (sourceId: string, start: number, end: number) => {
    recorder.requests.push({ sourceId, kind: 'document', url: `https://example.org/${sourceId}`, start, end });
  };

  record('first', 10, 10);
  record('second', 20, 40);
  record('third', 30, 50);
  expect(recorder.maxConcurrentSources(0)).toBe(2);

  // A real third source still counts, even if its request is just as fast.
  record('fourth', 35, 35);
  expect(recorder.maxConcurrentSources(0)).toBe(3);
});
