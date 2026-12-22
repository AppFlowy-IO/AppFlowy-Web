import { expect, Page } from '@playwright/test';

import { fixtureHTML, test as base } from './integrations-server';

export const url = 'https://example.com/article';
export const block = (page: Page) => page.locator('[data-block-type="link_preview"]');
export const snapshot = (page: Page) => page.getByTestId('image-document-snapshot');
export const fixturePath = '/app/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000002';
export const test = base.extend({
  page: async ({ page, integrationsURL }, use) => {
    await page.route('**/api/ai/*/model/list', (route) => route.fulfill({ json: { code: 0, data: { models: [] } } }));
    await page.route('**/api/link-preview?**', (route) =>
      route.fulfill({
        json: {
          title: 'Example article',
          description: 'A description of the article.',
          image: { url: new URL('/playwright/fixtures/images/design.png', integrationsURL).href },
        },
      })
    );
    await page.route(`**${fixturePath}*`, (route) =>
      route.fulfill({ contentType: 'text/html', body: fixtureHTML('image') })
    );
    await page.goto(new URL(`${fixturePath}?block-type=link_preview`, integrationsURL).href);
    await expect(snapshot(page)).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
    await use(page);
  },
});

export async function insert(page: Page, link = url) {
  await page.getByTestId('editor-content').click();
  await page.keyboard.type('/bookmark');
  await page.getByRole('button', { name: /Web Bookmark/i }).click();
  const picker = page.getByTestId('bookmark-picker');

  await expect(picker).toBeVisible();
  if (link) {
    await picker.getByRole('textbox').fill(link);
    await picker.getByRole('button', { name: 'Create bookmark' }).click();
    await expect(block(page).locator('.bookmark-title')).toHaveText('Example article');
  }
}
export async function more(page: Page) {
  await block(page).first().hover();
  await block(page).first().getByRole('button', { name: 'Bookmark options' }).click();
  return page.getByTestId('bookmark-menu');
}
export { expect };
