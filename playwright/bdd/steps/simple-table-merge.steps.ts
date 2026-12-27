import { expect, type Page } from '@playwright/test';
import { createBdd, type DataTable } from 'playwright-bdd';

import { button, cell, check, drag, open, table } from '../../support/simple-table-editor';

const { When, Then } = createBdd();
const originalIds = new WeakMap<Page, string[]>();

function cellIds(page: Page) {
  return table(page).locator('td').evaluateAll(cells => cells.map(td => td.getAttribute('data-block-cell') ?? ''));
}

function visibleLines(page: Page) {
  return cell(page, 0, 0).locator('.text-element:visible');
}

When(
  'I merge simple table cells from {int}, {int} to {int}, {int}',
  async ({ page }, row: number, column: number, endRow: number, endColumn: number) => {
    const ids = await cellIds(page);

    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    originalIds.set(page, ids);
    await drag(page, [row, column], [endRow, endColumn]);
    await open(page, 'Cell', endRow, endColumn);
    await button(page, 'Merge cells').click();
    await expect(cell(page, 0, 0)).toHaveAttribute('rowspan', String(Math.abs(endRow - row) + 1));
    await expect(cell(page, 0, 0)).toHaveAttribute('colspan', String(Math.abs(endColumn - column) + 1));
  }
);

When('I type {string} at the start of simple table cell {int}, {int}',
  async ({ page }, keys: string, row: number, column: number) => {
    await cell(page, row, column).locator('.text-element').first().click();
    await page.keyboard.press('Home');
    await page.keyboard.type(keys);
  });

Then('simple table cell {int}, {int} shows the {string} {string}',
  async ({ page }, row: number, column: number, type: string, text: string) => {
    await expect(cell(page, row, column).locator(`[data-block-type="${type}"]:visible`)).toHaveText(text);
  });

When('I unmerge the top left simple table cell', async ({ page }) => {
  await open(page, 'Cell', 0, 0);
  await button(page, 'Unmerge cells').click();
  await expect(table(page).locator('td[hidden]')).toHaveCount(0);
});

When('I move to the end of line {int} in the merged simple table cell', async ({ page }, line: number) => {
  await visibleLines(page).nth(line - 1).click();
  await page.keyboard.press('End');
});

Then(
  'the merged simple table cell spans {int} by {int} and shows these lines',
  async ({ page }, height: number, width: number, lines: DataTable) => {
    const anchor = cell(page, 0, 0);

    await expect(anchor).toHaveAttribute('rowspan', String(height));
    await expect(anchor).toHaveAttribute('colspan', String(width));
    await expect(table(page).locator('td[hidden]')).toHaveCount(height * width - 1);
    await expect.poll(() => cellIds(page)).toEqual(originalIds.get(page));
    // Slate keeps hidden blanks mounted for remote cursors. Count only lines
    // a user sees, including an editable line with no text runs.
    await expect.poll(() => visibleLines(page).evaluateAll(paragraphs =>
      paragraphs.map(p => Array.from(p.querySelectorAll('[data-slate-string]'), run => run.textContent).join(''))
    )).toEqual(lines.raw().flat());
  }
);

Then('the original simple table cells are separate with these values', async ({ page }, expected: DataTable) => {
  const rows = expected.raw();

  await expect(table(page).locator('td:visible')).toHaveCount(rows.flat().length);
  await expect(table(page).locator('td:not([rowspan="1"][colspan="1"])')).toHaveCount(0);
  await check(page, rows);
  expect(await cellIds(page)).toEqual(originalIds.get(page));
});

When('I open the simple table {string} menu from the adjacent unmerged cell', async ({ page }, axis: string) => {
  // A covered cell has no handle. The third row and column expose its axis.
  if (axis === 'row') await open(page, 'Row', 1, 2);
  else if (axis === 'column') await open(page, 'Column', 2, 1);
  else throw new Error(`Unknown simple table axis: ${axis}`);
});

Then('the simple table requires unmerging before deletion', async ({ page }) => {
  await expect(button(page, 'Delete')).toBeDisabled();
  await expect(page.getByText('Unmerge cells and move any text you want to keep before deleting.')).toBeVisible();
});

Then('the simple table allows deletion', async ({ page }) => {
  await expect(button(page, 'Delete')).toBeEnabled();
});
