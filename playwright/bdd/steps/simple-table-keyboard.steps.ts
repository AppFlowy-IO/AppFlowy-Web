import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { cell, check, openTableEditor, table } from '../../support/simple-table-editor';

import { test } from './simple-table-sync.steps';

const { Given, When, Then } = createBdd(test);
const before = 'Before table';
const after = 'After table';
const body = (page: Page) => page.locator('[data-slate-editor="true"]').first();

Given('a task table sits between two paragraphs', async ({ page, integrationsURL }) => {
  await openTableEditor(page, integrationsURL, {
    rows: [['Task', 'Owner'], ['Launch', 'Nathan']],
    surrounding: [before, after],
  });
});

When('I select the text in the first task cell with the keyboard', async ({ page }) => {
  await cell(page, 0, 0).click();
  await page.keyboard.press('Home');
  // Shift+End extends to the end of the document in macOS Chromium.
  for (let remaining = 'Task'.length; remaining > 0; remaining--) await page.keyboard.press('Shift+ArrowRight');
});

Then('the browser selection contains only {string}', async ({ page }, heading: string) => {
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(heading);
});

When('I replace the selected heading with {string}', async ({ page }, heading: string) => {
  await page.keyboard.type(heading);
  await expect(cell(page, 0, 0)).toHaveText(heading);
});

When('I tab to Owner and back to Item', async ({ page }) => {
  const active = table(page).locator('.simple-table-cell-selected');

  await page.keyboard.press('Tab');
  await expect(active).toHaveText('Owner');
  await page.keyboard.press('Shift+Tab');
  await expect(active).toHaveText('Item');
});

When('I press Backspace at the beginning of Item', async ({ page }) => {
  await page.keyboard.press('Home');
  await expect.poll(() => page.evaluate(() => window.getSelection()?.anchorOffset)).toBe(0);
  await page.keyboard.press('Backspace');
});

Then('the task table and both surrounding paragraphs remain intact', async ({ page }) => {
  await expect(page.locator('.simple-table')).toHaveCount(1);
  await check(page, [['Item', 'Owner'], ['Launch', 'Nathan']]);
  await expect(body(page).locator('[data-slate-string]')).toHaveText([before, 'Item', 'Owner', 'Launch', 'Nathan', after]);
});

Then('both paragraphs and every task cell are selected', async ({ page }) => {
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString().replace(/\s+/g, '')))
    .toBe('BeforetableItemOwnerLaunchNathanAftertable');
});

When('I delete the selected task document', async ({ page }) => {
  await page.keyboard.press('Backspace');
});

Then('the body contains no task table or surrounding paragraphs', async ({ page }) => {
  await expect(table(page)).toHaveCount(0);
  await expect(body(page).locator('[data-slate-string]')).toHaveCount(0);
});

When('I reopen the task document', async ({ page }) => {
  await page.reload();
});

Given('the first task cell holds {string} with {string} and {string} nested below it',
  async ({ page, integrationsURL }, text: string, first: string, second: string) => {
    const content = text + first + second;

    await openTableEditor(page, integrationsURL, {
      rows: [[content, 'Owner'], ['Launch', 'Nathan']],
      nested: { [content]: [text, first, second] },
      surrounding: [before, after],
    });
  });

When('I put the caret at the start of {string}', async ({ page }, line: string) => {
  await table(page).getByText(line, { exact: true }).click();
  await page.keyboard.press('Home');
});

Then('{string} moves the caret to {string}, {string} and then {string}',
  async ({ page }, key: string, first: string, second: string, third: string) => {
    for (const line of [first, second, third]) {
      await page.keyboard.press(key);
      await expect.poll(() => page.evaluate(() => window.getSelection()?.anchorNode?.textContent)).toBe(line);
    }
  });
