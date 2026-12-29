import { appendFileSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';

import { type Page, test } from '@playwright/test';

const recording = new WeakSet<Page>();

/** Keep caption timing alongside the original recording. The first cue follows fixture setup and
 * sign-in. Align to the end of the recording so account creation never appears in the export.
 */
export async function scene(page: Page, id: number, caption: string) {
  if (!page.video()) return;
  const cues = test.info().outputPath('walkthrough.jsonl');
  const mark = (line?: string) => {
    appendFileSync(cues, JSON.stringify({ id, caption: line, at: Date.now() }) + '\n');
  };

  if (!recording.has(page)) {
    recording.add(page);
    page.once('close', () => mark());
  }

  mark(caption);
  // Leave a readable frame for the viewer. Never rely on this pause for application readiness.
  await pause(1600);
}

// A failed lazy module fetch leaves the initial route on a reload screen. Allow
// one reload during navigation only. Never retry a rule edit or a submission.
export async function openRoute(page: Page, navigate: () => Promise<void>) {
  const reload = page.getByRole('button', { name: /^Reload( page)?$/ });

  await page.addLocatorHandler(
    reload,
    async (button) => {
      await button.click();
    },
    { times: 1 }
  );
  try {
    await navigate();
  } finally {
    await page.removeLocatorHandler(reload);
  }
}
