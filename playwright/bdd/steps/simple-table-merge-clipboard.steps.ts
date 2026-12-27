import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { cell, check, drag, initial, table, undo } from '../../support/simple-table-editor';

import { test } from './simple-table-sync.steps';

const { When, Then } = createBdd(test);
const sourceIds = new WeakMap<Page, string[]>();
const pastedIds = new WeakMap<Page, string[]>();

async function cellIds(page: Page) {
  const ids = await table(page).locator('td').evaluateAll(cells => cells.map(td => td.dataset.blockCell ?? ''));

  expect(ids).toHaveLength(9);
  expect(ids).not.toContain('');
  expect(new Set(ids).size).toBe(9);
  return ids;
}

async function expectRichEcho(page: Page, row: number, column: number) {
  const owner = cell(page, row, column);

  await expect(table(page).getByRole('link')).toHaveCount(1);
  await expect(owner.getByRole('link')).toHaveText('Echo');
  await expect(owner.locator('strong')).toHaveText('Echo');
  await expect(owner.locator('em')).toHaveText('Echo');
  await expect(page.getByTestId('snapshot')).toContainText('https://example.org/echo');
}

When('I cut column {string} through the merged row with the keyboard', async ({ page }, column: string) => {
  sourceIds.set(page, await cellIds(page));
  const index = column === 'A' ? 0 : 1;

  await drag(page, [0, index], [2, index]);
  await page.keyboard.press('ControlOrMeta+x');
});

Then('the clipboard column contains {string}, {string} and {string} without the Echo link',
  async ({ page }, top: string, middle: string, bottom: string) => {
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe([top, middle, bottom].join('\n'));
    const html = await page.evaluate(async () => (await (await navigator.clipboard.read())[0].getType('text/html')).text());

    expect(html).not.toContain('Echo');
    expect(html).not.toContain('https://example.org/echo');
    expect(html).not.toContain('data-appflowy-fragment');
  });

Then('the table keeps the uncopied cells after cutting column {string}', async ({ page }, column: string) => {
  await check(page, column === 'A'
    ? [['', 'Beta', 'Gamma'], ['Echo', '', 'Fox'], ['', 'Hat', 'Ink']]
    : [['Alpha', '', 'Gamma'], ['DeltaEcho', '', 'Fox'], ['Golf', '', 'Ink']]);
  await expect(cell(page, 1, 0)).toHaveAttribute('colspan', '2');
  await expectRichEcho(page, 1, 0);
  expect(await cellIds(page)).toEqual(sourceIds.get(page));
});

When('I undo the table cut with the keyboard', async ({ page }) => {
  await undo(page);
});

Then('the original rows and merged link are restored together', async ({ page }) => {
  await check(page, [initial[0], ['DeltaEcho', '', 'Fox'], initial[2]]);
  await expect(cell(page, 1, 0)).toHaveAttribute('colspan', '2');
  await expect(cell(page, 1, 0).locator('[data-slate-string]')).toHaveText(['Delta', 'Echo']);
  await expectRichEcho(page, 1, 0);
  expect(await cellIds(page)).toEqual(sourceIds.get(page));
});

async function expectLinkedMerge(page: Page) {
  const anchor = cell(page, 0, 0);

  await expect(anchor).toHaveAttribute('rowspan', '2');
  await expect(anchor).toHaveAttribute('colspan', '2');
  await expect(anchor.locator('[data-slate-string]')).toHaveText(['Alpha', 'Beta', 'Delta', 'Echo']);
  await expect(cell(page, 1, 1)).toBeHidden();
  await expectRichEcho(page, 0, 0);
}

async function copyMergedTable(page: Page) {
  await drag(page, [2, 2], [0, 0]);
  await page.keyboard.press('ControlOrMeta+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe('Alpha\nBeta\nDelta\nEcho\t\tGamma\n\t\tFox\nGolf\tHat\tInk');
}

When('I copy the whole merged table and paste it on the second page', async ({ page }) => {
  sourceIds.set(page, await cellIds(page));
  await copyMergedTable(page);
  await page.getByRole('button', { name: 'Second page', exact: true }).click();
  await page.getByText('Notes', { exact: true }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+v');
});

Then('the new table has independent cells and shows the linked merge once', async ({ page }) => {
  await expectLinkedMerge(page);
  const ids = await cellIds(page);

  expect(ids.filter(id => sourceIds.get(page)?.includes(id))).toEqual([]);
  pastedIds.set(page, ids);
});

When('I reopen the second page and copy its merged table', async ({ page }) => {
  await page.reload();
  await page.getByRole('button', { name: 'Second page', exact: true }).click();
  await expect(page.getByText('Notes', { exact: true })).toBeVisible();
  await expectLinkedMerge(page);
  expect(await cellIds(page)).toEqual(pastedIds.get(page));
  await copyMergedTable(page);
});

Then('the pasted table restores each original value and the rich link in B2', async ({ page }) => {
  await check(page, initial);
  await expectRichEcho(page, 1, 1);
  expect(await cellIds(page)).toEqual(pastedIds.get(page));
});

When('I return to the source table', async ({ page }) => {
  await page.getByRole('button', { name: 'First page', exact: true }).click();
});

Then('its original cells still show the linked merge once', async ({ page }) => {
  await expectLinkedMerge(page);
  expect(await cellIds(page)).toEqual(sourceIds.get(page));
});

When('I paste the copied merge over the original grid', async ({ page }) => {
  await check(page, initial);
  await drag(page, [2, 2], [0, 0]);
  await page.keyboard.press('ControlOrMeta+v');
});

Then('the original grid keeps its cells with one rich value in A1 and empty covered slots', async ({ page }) => {
  await check(page, [['Alpha\nBeta\nDelta\nEcho', '', 'Gamma'], ['', '', 'Fox'], initial[2]]);
  await expect(cell(page, 0, 0)).toHaveAttribute('rowspan', '1');
  await expect(cell(page, 0, 0)).toHaveAttribute('colspan', '1');
  await expectRichEcho(page, 0, 0);
  expect(await cellIds(page)).toEqual(sourceIds.get(page));
});
