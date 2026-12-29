import { expect, type Page } from '@playwright/test';
import { createBdd, type DataTable } from 'playwright-bdd';

import { fixtureHTML } from '../../support/integrations-server';
import { button, cell, check, open, table } from '../../support/simple-table-editor';

import { test } from './simple-table-sync.steps';

const { Given, When, Then } = createBdd(test);
const drafts = new WeakMap<Page, { title: string; id: string; rows: string[][] }>();
const widths = new WeakMap<Page, number[]>();
const tableBlock = (page: Page) => page.locator('[data-block-type="simple_table"]');
const measure = (page: Page) => table(page).locator('tr:first-child > td').evaluateAll(cells =>
  cells.map(td => td.getBoundingClientRect().width));

async function verifyDraft(page: Page) {
  const { title, id, rows } = drafts.get(page)!;

  await check(page, rows);
  await expect(tableBlock(page)).toHaveCount(1);
  await expect(tableBlock(page)).toHaveAttribute('data-block-id', id);
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  await expect(page.locator('[data-block-type="grid"]')).toHaveCount(0);
}

Given('I insert a simple table below {string} in an isolated draft', async ({ page, integrationsURL }, title: string) => {
  const url = new URL('/roster-test', integrationsURL);

  url.searchParams.set('isolatedDraft', '1');
  url.searchParams.set('seed', JSON.stringify([title, ''].map(text => ({
    type: 'paragraph', data: {}, children: [{ type: 'text', children: [{ text }] }],
  }))));
  await page.route('**/roster-test*', route => route.fulfill({ contentType: 'text/html', body: fixtureHTML('block-link') }));
  await page.goto(url.href);
  await expect(page.getByTestId('snapshot')).toHaveAttribute('data-ready', 'true', { timeout: 90000 });
  await page.locator('[data-document-id][data-block-type="paragraph"]').last().click();
  await page.keyboard.type('/table');
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  const id = await tableBlock(page).getAttribute('data-block-id');

  if (!id) throw new Error('The inserted table has no block ID');
  drafts.set(page, { title, id, rows: [['', ''], ['', '']] });
  await verifyDraft(page);
});

When('I choose {string} in the draft table menu', async ({ page }, action: string) => {
  await button(page, action).click();
});

Then('the draft table contains these rows', async ({ page }, expected: DataTable) => {
  drafts.get(page)!.rows = expected.raw();
  await verifyDraft(page);
});

When('I duplicate the last {string} and clear then delete the redundant entry', async ({ page }, axis: string) => {
  const { rows } = drafts.get(page)!;
  const row = axis === 'Row';
  const count = row ? rows.length : rows[0].length;
  const act = async (index: number, action: string) => {
    await open(page, axis, row ? index : 0, row ? 0 : index);
    await button(page, action).click();
  };

  // Target the final position even when the duplicate was inserted before its source.
  await act(count - 1, 'Duplicate');
  await check(page, row ? [...rows, rows[count - 1]] : rows.map(line => [...line, line[count - 1]]));
  await act(count, 'Clear contents');
  await check(page, row ? [...rows, rows[0].map(() => '')] : rows.map(line => [...line, '']));
  await act(count, 'Delete');
  await verifyDraft(page);
});

Then('the draft keeps its cells with {string} headers', async ({ page }, enabled: string) => {
  await verifyDraft(page);
  for (const axis of ['row', 'column']) {
    const checked = enabled === axis || enabled === 'both';

    await expect.poll(() => table(page).evaluate((element, name) => element.classList.contains(name), 'enable-header-' + axis))
      .toBe(checked);
    await open(page, axis === 'row' ? 'Row' : 'Column', 0, 0);
    await expect(page.getByRole('switch', { name: 'Header ' + axis })).toBeChecked({ checked });
    await page.keyboard.press('Escape');
    await expect(page.locator('.simple-table-context-menu:visible')).toHaveCount(0);
  }
});

When('I measure the capacity plan columns', async ({ page }) => {
  widths.set(page, await measure(page));
});

Then('the first column is wider and the owner column remains visible', async ({ page }) => {
  const resized = await measure(page);

  expect(resized[0]).toBeGreaterThan(widths.get(page)![0] + 10);
  await expect(cell(page, 0, 1)).toBeInViewport();
  widths.set(page, resized);
  await verifyDraft(page);
});

Then('the capacity plan retains both resized widths', async ({ page }) => {
  await expect.poll(() => measure(page)).toEqual(widths.get(page)!.map(width => expect.closeTo(width, 0)));
});

Then('all six capacity plan cells are aligned {string}', async ({ page }, alignment: string) => {
  await verifyDraft(page);
  await expect(table(page)).toHaveClass(/enable-header-row/);
  await expect(table(page)).not.toHaveClass(/enable-header-column/);
  await expect.poll(() => table(page).locator('td [data-slate-string]').evaluateAll(runs =>
    runs.map(run => getComputedStyle(run).textAlign))).toEqual(Array(6).fill(alignment));
});
