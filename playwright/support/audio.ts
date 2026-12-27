import path from 'node:path';
import { readFile } from 'node:fs/promises';

import { expect, Page } from '@playwright/test';

import { fixtureHTML, test as baseTest } from './integrations-server';

export const fixturePath = '/app/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002';
export const asset = path.resolve('playwright/fixtures/audio/sample-3s.mp3');
export const block = (page: Page) => page.locator('[data-block-type="audio"]');
export const snapshot = (page: Page) => page.getByTestId('audio-document-snapshot');

export async function insert(page: Page) {
  await page.getByTestId('editor-content').click();
  await page.keyboard.type('/audio');
  const panel = page.getByTestId('slash-panel');
  const paper = panel.locator('.MuiPopover-paper');

  // Grow can move the filtered row between pointer down and up. Wait for
  // the entered state before clicking, even if the row already looks stable.
  await expect(paper).toHaveCSS('opacity', '1');
  await expect(paper).toHaveCSS('transform', 'none');
  await panel.getByRole('button', { name: 'Audio', exact: true }).click();
  await expect(page.getByTestId('audio-uploader')).toBeVisible();
  await expect(panel).toHaveCount(0);
  await expect(page.locator('.MuiPopover-paper').filter({ has: page.getByTestId('audio-uploader') })).toHaveCSS(
    'opacity',
    '1'
  );
}

export async function embed(page: Page, url = new URL('/fixtures/sample-3s.mp3', page.url()).href) {
  await insert(page);
  await page.getByRole('tab', { name: 'Embed Link', exact: true }).click();
  await page.getByTestId('audio-uploader').getByRole('textbox').fill(url);
  await page.getByRole('button', { name: 'Embed', exact: true }).click();
  await expect(block(page).getByRole('slider', { name: 'Seek audio' })).toBeEnabled();
  // The picker clears its content as soon as it closes, but its invisible
  // backdrop takes pointer input until the exit transition ends. Locator
  // actions wait for that; raw mouse gestures do not.
  await expect(page.locator('.MuiPopover-root')).toHaveCount(0);
}

export async function more(page: Page) {
  await block(page).first().hover();
  await block(page).first().getByRole('button', { name: 'Audio options', exact: true }).click();
  const menu = page.getByTestId('audio-menu');

  // A row can pass Playwright's stability check before the Grow transition
  // starts moving it. Wait for the menu paper to finish entering before aiming.
  await expect(page.locator('.MuiPopover-paper').filter({ has: menu })).toHaveCSS('opacity', '1');
  return menu;
}

// A fixture runs for every spec, including multiple specs in the same worker.
// Registering beforeEach at module scope only initialized the first importer.
const test = baseTest.extend({
  page: async ({ page, integrationsURL }, use) => {
    await page.route('**/api/ai/*/model/list', (route) => route.fulfill({ json: { code: 0, data: { models: [] } } }));
    const bytes = await readFile(asset);
    await page.route('**/fixtures/*.mp3*', (route) => {
      const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || '');
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
      return route.fulfill({
        status: range ? 206 : 200,
        contentType: 'audio/mpeg',
        body: bytes.subarray(start, end + 1),
        headers: {
          'accept-ranges': 'bytes',
          'content-length': String(end - start + 1),
          ...(range ? { 'content-range': `bytes ${start}-${end}/${bytes.length}` } : {}),
        },
      });
    });
    await page.route(`**${fixturePath}*`, (route) =>
      route.fulfill({ contentType: 'text/html', body: fixtureHTML('audio') })
    );
    await page.goto(new URL(fixturePath, integrationsURL).href);
    await expect(snapshot(page)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    await use(page);
  },
});

export { test, expect };
