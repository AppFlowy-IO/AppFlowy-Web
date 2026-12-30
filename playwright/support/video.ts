import path from 'node:path';
import { readFile } from 'node:fs/promises';

import { expect, Page } from '@playwright/test';

import { fixtureHTML, test as baseTest } from './integrations-server';

export const fixturePath = '/app/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002';
export const asset = path.resolve('playwright/fixtures/video/sample.mp4');
export const block = (page: Page) => page.locator('[data-block-type="video"]');
export const snapshot = (page: Page) => page.getByTestId('video-document-snapshot');

export async function insert(page: Page) {
  await page.getByTestId('editor-content').click();
  await page.keyboard.type('/video');
  await page.getByRole('button', { name: 'Video', exact: true }).click();
  await expect(page.getByTestId('video-uploader')).toBeVisible();
  await expect(page.getByTestId('slash-panel')).toHaveCount(0);
  await expect(page.locator('.MuiPopover-paper').filter({ has: page.getByTestId('video-uploader') })).toHaveCSS(
    'opacity',
    '1'
  );
}

export async function embed(page: Page, url = new URL('/fixtures/sample.mp4', page.url()).href) {
  await insert(page);
  await page.getByRole('tab', { name: 'Embed Link', exact: true }).click();
  await page.getByTestId('video-uploader').getByRole('textbox').fill(url);
  await page.getByRole('button', { name: 'Embed', exact: true }).click();
  await expect(block(page).getByRole('slider', { name: 'Seek video' })).toBeEnabled();
}

export async function more(page: Page) {
  await block(page).first().hover();
  await block(page).first().getByRole('button', { name: 'Video options', exact: true }).click();
  return page.getByTestId('video-menu');
}

export async function pickSpeed(page: Page, rate: number) {
  const menu = page.getByRole('menu', { name: 'Playback speed', exact: true });

  // The top row can move between pointer down and up during the popover's entrance.
  await expect(page.locator('.MuiPopover-paper').filter({ has: menu })).toHaveCSS('opacity', '1');
  await menu.getByRole('menuitemradio', { name: rate === 1 ? 'Default' : `${rate}x`, exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(block(page).locator('.video-preview > video')).toHaveJSProperty('playbackRate', rate);
}

// A fixture runs for every spec, including multiple specs in the same worker.
// Registering beforeEach at module scope only initialized the first importer.
const test = baseTest.extend({
  page: async ({ page, integrationsURL }, use) => {
    await page.route('**/api/ai/*/model/list', (route) => route.fulfill({ json: { code: 0, data: { models: [] } } }));
    const bytes = await readFile(asset);
    await page.route(/\/fixtures\/[^/]+\.mp4(?:[?#].*)?$/i, (route) => {
      const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || '');
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
      return route.fulfill({
        status: range ? 206 : 200,
        contentType: 'video/mp4',
        body: bytes.subarray(start, end + 1),
        headers: {
          'accept-ranges': 'bytes',
          'content-length': String(end - start + 1),
          ...(range ? { 'content-range': `bytes ${start}-${end}/${bytes.length}` } : {}),
        },
      });
    });
    await page.route(`**${fixturePath}*`, (route) =>
      route.fulfill({ contentType: 'text/html', body: fixtureHTML('video') })
    );
    await page.goto(new URL(fixturePath, integrationsURL).href);
    await expect(snapshot(page)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    await use(page);
  },
});

export { test, expect };
