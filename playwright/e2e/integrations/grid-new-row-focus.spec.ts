import { expect, type Page } from '@playwright/test';

import { fixtureHTML, test } from '../../support/integrations-server';

const pageErrors = new WeakMap<Page, string[]>();

test.beforeEach(({ page }) => {
  const errors: string[] = [];

  pageErrors.set(page, errors);
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(({ page }) => {
  expect(pageErrors.get(page)).toEqual([]);
});

async function open(page: Page, url: string, query = '') {
  await page.route('**/grid-focus-fixture*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: fixtureHTML('grid-new-row-focus'),
    })
  );
  await page.route('**/src/application/database-yjs/creation/create-row.ts*', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
      export class CommittedRowActivationError extends Error {}
      export const createCloudRow = intent => window.gridFocusFixture.create(intent);
    `,
    })
  );
  await page.goto(`${url}grid-focus-fixture${query}`);
  await expect(page.getByTestId('database-grid')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.grid-row-cell').first()).toBeVisible();
}

for (const scenario of ['full-page', 'embedded', 'embedded sorted']) {
  const embedded = scenario.startsWith('embedded');
  test(`${scenario} grid starts typing in the new row and persists it`, async ({ page, integrationsURL }) => {
    await page.route('**/__fixtures__/grid-focus/create', (route) => route.fulfill({ status: 200, body: '{}' }));
    await open(
      page,
      integrationsURL,
      embedded ? `?embedded&rows=35${scenario.includes('sorted') ? '&sorted' : ''}` : '?rows=2'
    );
    // An embedded grid shows 25 rows initially, with the add button below them.
    const footer = page.getByTestId('grid-new-row').last();

    if (embedded) {
      await page.locator('[data-parity-id="dash-widget-grid-scrollbar"]').hover();
      await page.mouse.wheel(0, 2000);
    }
    await footer.scrollIntoViewIfNeeded();
    await footer.click();
    await expect(page.getByTestId('created-row')).not.toBeEmpty();
    const rowId = await page.getByTestId('created-row').textContent();
    const cell = page.locator(`[data-row-id="${rowId}"] .grid-row-cell[data-column-id="name"]`);
    const input = cell.locator('[contenteditable="true"], textarea');

    await expect(input).toBeFocused();
    if (scenario.includes('sorted')) await expect(page.getByTestId('grid-load-more-row')).toHaveCount(0);
    // No cell click or fill: this is the interaction reported in #9015.
    await page.keyboard.type('Ready to write');
    await page.getByRole('textbox', { name: 'Another input' }).click();
    await expect(page.getByTestId('saved-rows')).toContainText('Ready to write');
    await expect(page.getByTestId('peek-row')).toBeEmpty();
    await page.reload();
    await expect(page.getByTestId('saved-rows')).toContainText('Ready to write');
  });
}

test('a delayed creation does not steal focus after another input is selected', async ({ page, integrationsURL }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route('**/__fixtures__/grid-focus/create', async (route) => {
    await held;
    await route.fulfill({ status: 200, body: '{}' });
  });
  await open(page, integrationsURL);
  await page.getByTestId('grid-new-row').click();
  await expect(page.getByTestId('grid-new-row')).toBeDisabled();
  const other = page.getByRole('textbox', { name: 'Another input' });

  await other.click();
  await page.keyboard.type('Keep my focus');
  release();
  await expect(page.getByTestId('created-row')).not.toBeEmpty();
  await expect(other).toBeFocused();
  await expect(other).toHaveValue('Keep my focus');
  await expect(page.locator('.grid-row-cell[data-active-cell="true"]')).toHaveCount(0);
});

test('filtered creation still opens the row detail instead of inline editing', async ({ page, integrationsURL }) => {
  await page.route('**/__fixtures__/grid-focus/create', (route) => route.fulfill({ status: 200, body: '{}' }));
  await open(page, integrationsURL, '?filtered');
  await page.getByTestId('grid-new-row').click();
  await expect(page.getByTestId('created-row')).not.toBeEmpty();
  await expect(page.getByTestId('peek-row')).toHaveText((await page.getByTestId('created-row').textContent())!);
  await expect(page.locator('.grid-row-cell[data-active-cell="true"]')).toHaveCount(0);
});
