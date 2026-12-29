import { expect, mergeTests, type Page } from '@playwright/test';
import { createBdd, test as bdd } from 'playwright-bdd';

import { test as integrations } from '../../support/integrations-server';
import { button, cell, check, drag, initial, open, openTableEditor, table } from '../../support/simple-table-editor';

import type * as Y from 'yjs';

// Each browser context must reload its own persisted copy after the exchange.
export const test = mergeTests(bdd, integrations).extend<{ colleague: Page }>({
  colleague: async ({ browser }, use) => {
    const context = await browser.newContext();

    try {
      await use(await context.newPage());
    } finally {
      await context.close();
    }
  },
});

const { Given, When, Then } = createBdd(test);

type EditorWindow = Window & { __TEST_DOC__: Y.Doc; Y: typeof Y };

async function snapshot(page: Page) {
  return page.evaluate(() => {
    const { __TEST_DOC__: doc, Y } = window as unknown as EditorWindow;

    return { id: doc.guid, bytes: Array.from(Y.encodeStateAsUpdate(doc)) };
  });
}

async function receive(page: Page, update: number[]) {
  await page.evaluate(bytes => {
    const { __TEST_DOC__: doc, Y } = window as unknown as EditorWindow;

    Y.applyUpdate(doc, Uint8Array.from(bytes), 'remote');
  }, update);
}

async function merge(page: Page, range: string) {
  const [first, last] = range.split(':').map(address => {
    if (!/^[A-C][1-3]$/.test(address)) throw new Error('Unknown fixture cell ' + address);
    return [Number(address[1]) - 1, address.charCodeAt(0) - 65];
  });

  await page.bringToFront();
  await drag(page, first, last);
  await open(page, 'Cell', last[0], last[1]);
  await button(page, 'Merge cells').click();
  await expect(cell(page, last[0], last[1])).toBeHidden();
}

async function unmerge(page: Page) {
  await page.bringToFront();
  await open(page, 'Cell', 0, 0);
  await button(page, 'Unmerge cells').click();
  await expect(cell(page, 1, 1)).toBeVisible();
}

async function checkBoth(pages: Page[], rows: string[][]) {
  for (const page of pages) {
    await check(page, rows);
    await page.reload();
    await check(page, rows);
    await expect(table(page).locator('td[hidden]')).toHaveCount(0);
  }
}

async function checkGroup(pages: Page[], values: string[]) {
  for (const page of pages) {
    const anchor = cell(page, 0, 0);

    await expect(anchor).toHaveAttribute('rowspan', '2');
    await expect(anchor).toHaveAttribute('colspan', '2');
    await expect(anchor.locator('[data-slate-string]:visible')).toHaveText(values);
    await expect(table(page).locator('td[hidden]')).toHaveCount(3);
    await expect(cell(page, 0, 2)).toHaveText('Gamma');
  }
}

Given('I have a three by three simple table', async ({ page, integrationsURL }) => {
  await openTableEditor(page, integrationsURL, { rows: initial });
});

Given('a simple table with a link in B2', async ({ page, integrationsURL }) => {
  await openTableEditor(page, integrationsURL, { rows: initial, linkedEcho: true });
  await expect(cell(page, 1, 1).getByRole('link')).toHaveText('Echo');
});

Given('a colleague has an offline copy of my table', async ({ page, colleague, integrationsURL }) => {
  await colleague.addInitScript(({ id, bytes }) => {
    if (!localStorage.getItem(id)) localStorage.setItem(id, JSON.stringify(bytes));
  }, await snapshot(page));
  await openTableEditor(colleague, integrationsURL, { rows: initial });
  expect((await snapshot(colleague)).bytes).toEqual((await snapshot(page)).bytes);
});

When('I merge the range {string}', async ({ page }, range: string) => merge(page, range));
When('I unmerge the top-left group', async ({ page }) => unmerge(page));
When('my colleague merges the same four cells offline', async ({ colleague }) => merge(colleague, 'A1:B2'));

When('my colleague deletes {string} number {int} offline', async ({ colleague }, axis: string, index: number) => {
  await colleague.bringToFront();
  await open(colleague, axis, axis === 'Row' ? index - 1 : 0, axis === 'Column' ? index - 1 : 0);
  await button(colleague, 'Delete').click();
  await expect(table(colleague).locator('td')).toHaveCount(6);
});

When('my colleague appends {string} to B2 offline', async ({ colleague }, suffix: string) => {
  await colleague.bringToFront();
  await cell(colleague, 1, 1).click();
  await colleague.keyboard.press('End');
  await colleague.keyboard.type(suffix);
  await expect(cell(colleague, 1, 1)).toHaveText('Echo' + suffix);
});

When('our table changes sync', async ({ page, colleague }) => {
  // Exchange real Yjs updates only after both independent edits have finished.
  const [local, remote] = await Promise.all([snapshot(page), snapshot(colleague)]);

  await Promise.all([receive(page, remote.bytes), receive(colleague, local.bytes)]);
});

When('we independently unmerge the top-left group', async ({ page, colleague }) => {
  await unmerge(page);
  await unmerge(colleague);
});

When('I erase the last merged paragraph and move to C1', async ({ page }) => {
  await cell(page, 0, 0).locator('[data-slate-string]').last().click();
  await page.keyboard.press('End');
  for (let remaining = initial[1][1].length; remaining > 0; remaining--) await page.keyboard.press('Backspace');
  await cell(page, 0, 2).click();
});

When('my colleague switches to read-only mode', async ({ colleague }) => {
  await colleague.getByRole('checkbox', { name: 'Read only' }).check();
});

Then('both reopened tables retain every cell outside {string} number {int}', async ({ page, colleague }, axis: string, index: number) => {
  const expected = axis === 'Row'
    ? initial.filter((_, r) => r !== index - 1)
    : initial.map(row => row.filter((_, c) => c !== index - 1));

  await checkBoth([page, colleague], expected);
});

Then('both editors display the four original values in one cell', async ({ page, colleague }) => {
  await checkGroup([page, colleague], ['Alpha', 'Beta', 'Delta', 'Echo']);
});

Then('both reopened tables contain the original nine cells', async ({ page, colleague }) => {
  await checkBoth([page, colleague], initial);
});

Then('both editors show the new text once in the merged cell', async ({ page, colleague }) => {
  await checkGroup([page, colleague], ['Alpha', 'Beta', 'Delta', 'Echo updated']);
});

Then('only B2 contains the edit after both editors reopen the table', async ({ page, colleague }) => {
  await checkBoth([page, colleague], [initial[0], ['Delta', 'Echo updated', 'Fox'], initial[2]]);
});

Then('both editors show only the three nonempty paragraphs', async ({ page, colleague }) => {
  await checkGroup([page, colleague], ['Alpha', 'Beta', 'Delta']);
});

Then('only B2 is empty after both editors reopen the table', async ({ page, colleague }) => {
  await checkBoth([page, colleague], [initial[0], ['Delta', '', 'Fox'], initial[2]]);
});

Then('the read-only table has no editing controls', async ({ colleague }) => {
  await cell(colleague, 0, 0).hover();
  await expect(table(colleague).getByRole('button', { name: /actions/i })).toHaveCount(0);
  await expect.poll(() => table(colleague).evaluate(el => (el as HTMLElement).isContentEditable)).toBe(false);
  await expect(table(colleague).locator('[contenteditable="true"]')).toHaveCount(0);
});
