import { readFileSync } from 'node:fs';

import { expect, type Page, type Locator } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { YjsEditorKey, YjsDatabaseKey, type YDatabaseRow } from '../../../src/application/types';
import type { DatabaseTestWindow } from '../../../src/components/database/database-test-context';
import { addFieldWithType } from '../../support/field-type-helpers';
import { databaseBlocks, insertInlineGridViaSlash } from '../../support/duplicate-test-helpers';
import { createNamedGridDatabase } from '../../support/relation-test-helpers';
import { closeRowDetailWithEscape, openRowDetail, typeInRowDocument } from '../../support/row-detail-helpers';
import { DatabaseGridSelectors, FieldType, RowDetailSelectors } from '../../support/selectors';

const { Given, When, Then } = createBdd();

const modal = (page: Page) => RowDetailSelectors.modal(page).last();
const body = (page: Page) => modal(page).getByTestId('editor-content');
const openMenu = (page: Page) => page.getByTestId('database-template-menu-trigger').click();

async function action(page: Page, action: string, nested = false) {
  if (nested) await page.getByTestId('database-template-editor').getByTestId('database-template-menu-trigger').click();
  else await openMenu(page);
  const row = page.getByTestId('database-template-list').locator('[data-testid^="database-template-row-"]').first();

  await row.hover();
  await row.locator('[data-testid^="database-template-actions-"]').click();
  await page
    .locator('[role="menuitem"][data-testid^="database-template-' + action + '-"]')
    .first()
    .click();
}

async function closeEditor(page: Page) {
  await page.getByTestId('database-template-editor-banner').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('database-template-editor')).toHaveCount(0, { timeout: 20000 });
}

Given(
  'I have a grid with a template called {string} containing {string}',
  async ({ page }, name: string, text: string) => {
    await createNamedGridDatabase(page, 'Editorial planning', ['Original page']);
    await openMenu(page);
    await page.getByTestId('database-template-create').click();
    const editor = page.getByTestId('database-template-editor');

    await expect(editor.getByTestId('template-variables')).toBeVisible({ timeout: 20000 });
    await editor.getByTestId('row-title-input').fill(name);
    await typeInRowDocument(page, text);
    await expect(editor.getByTestId('editor-content')).toContainText(text);
    await closeEditor(page);
  }
);

When('I open an existing row and insert the template content', async ({ page }) => {
  await openRowDetail(page);
  await modal(page).getByTestId('apply-template').click();
  await page.getByTestId('confirm-apply-template').click();
});

Then('the page contains {string} and retains its title', async ({ page }, text: string) => {
  await expect(body(page)).toContainText(text);
  await expect(modal(page).getByTestId('row-title-input')).toHaveText('Original page');
});

When('I append the template to the same page', async ({ page }) => {
  await modal(page).getByTestId('apply-template').click();
  await page.getByTestId('confirm-apply-template').click();
});

Then('I see two copies of the template content', async ({ page }) => {
  await expect(body(page).getByText('Priorities', { exact: true })).toHaveCount(2);
});

When('I choose to replace the page and include the template properties', async ({ page }) => {
  await modal(page).getByTestId('apply-template').click();
  await page.getByRole('radio', { name: 'Replace' }).check();
  await page.getByRole('checkbox', { name: /Apply properties/ }).check();
  await page.getByTestId('confirm-apply-template').click();
});

Then('the existing blocks remain until I confirm replacement', async ({ page }) => {
  await expect(page.getByText('Replace the current content?')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('radio', { name: 'Replace' })).toBeChecked();
  await page.getByTestId('confirm-apply-template').click();
  await expect(body(page).getByText('Priorities', { exact: true })).toHaveCount(2);
});

When('I confirm replacement', async ({ page }) => {
  await page.getByTestId('confirm-apply-template').click();
});

Then('the page has one copy of the content and the template title', async ({ page }) => {
  await expect(body(page).getByText('Priorities', { exact: true })).toHaveCount(1);
  await expect(modal(page).getByTestId('row-title-input')).toHaveText('Weekly review');
});

When('I edit the template to use dynamic dates', async ({ page }) => {
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');

  await editor.getByTestId('row-title-input').fill('Planning @today');
  await editor.getByTestId('editor-content').getByText('Priorities').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' ');
  await editor.getByTestId('template-variables').click();
  await editor.getByRole('button', { name: '@today', exact: true }).click();
  await expect(editor.locator('.mention')).toContainText('@today');
  await editor.getByRole('button', { name: '@me', exact: true }).click();
  await expect(editor.locator('.mention').last()).toContainText('@me');
  await closeEditor(page);
});

When('I set it as the default for this view', async ({ page }) => {
  await action(page, 'view-default');
  await openMenu(page);
  await expect(page.getByTestId('database-template-list')).toContainText('View default');
  await page.keyboard.press('Escape');
});

When('I create a row with the main New button', async ({ page }) => {
  await page.getByTestId('database-new-row-button').click();
  await expect(modal(page)).toBeVisible({ timeout: 20000 });
});

Then("the new row shows today's date and resolved date and creator mentions", async ({ page }) => {
  const today = await page.evaluate(() => new Date().toLocaleDateString('sv-SE'));

  await expect(modal(page).getByTestId('row-title-input')).toHaveText('Planning ' + today);
  const mentions = body(page).locator('.mention');

  await expect(mentions).toHaveCount(2);
  await expect(mentions.last()).not.toContainText('@me');
  await expect(mentions.last()).not.toBeEmpty();
  const mention = mentions.first();

  await expect(mention).toBeVisible();
  await expect(mention).not.toContainText('@today');
  await expect(mention).not.toBeEmpty();
});

const scheduleUrl = '**/v2/database/*/row-template/*/schedule';
const frequency = (page: Page) => page.getByTestId('template-repeat-frequency');
const repeat = (page: Page) => page.getByTestId('template-repeat-dialog');

async function saveRepeat(page: Page) {
  const saved = page.waitForResponse(
    (response) => response.url().endsWith('/schedule') && response.request().method() === 'PUT'
  );

  await repeat(page).getByRole('button', { name: 'Save' }).click();
  expect((await saved).ok()).toBeTruthy();
  await expect(repeat(page)).toBeHidden();
}

When('I schedule the template every two weeks in Paris', async ({ page }) => {
  await action(page, 'repeat');
  await frequency(page).selectOption('weekly');
  await repeat(page).getByRole('spinbutton').fill('2');
  await page.getByTestId('template-repeat-start').fill('2099-02-03T09:30');
  await page.getByTestId('template-repeat-zone').fill('Europe/Paris');
  await saveRepeat(page);
});

Then('reopening Repeat shows the saved rule', async ({ page }) => {
  await action(page, 'repeat');
  await expect(frequency(page)).toHaveValue('weekly');
  await expect(repeat(page).getByRole('spinbutton')).toHaveValue('2');
  await expect(page.getByTestId('template-repeat-start')).toHaveValue('2099-02-03T09:30');
  await expect(page.getByTestId('template-repeat-zone')).toHaveValue('Europe/Paris');
});

When('I turn off Repeat', async ({ page }) => {
  await frequency(page).selectOption('');
  await saveRepeat(page);
});

Then('the schedule is cleared', async ({ page }) => {
  await action(page, 'repeat');
  await expect(frequency(page)).toHaveValue('');
});

Given('this server has no template schedule endpoint', async ({ page }) => {
  await page.route(scheduleUrl, (route) => route.fulfill({ status: 404, body: '' }));
});

When('I open Repeat for the template', async ({ page }) => {
  await action(page, 'repeat');
});

Then('I see that Repeat needs a newer server', async ({ page }) => {
  await expect(repeat(page).getByRole('alert')).toContainText('does not support repeating templates');
  await repeat(page).getByRole('button', { name: 'Cancel' }).click();
});

Then('I can still create a row from the template', async ({ page }) => {
  await openMenu(page);
  await page.getByTestId('database-template-list').getByText('Weekly review').click();
  await expect(body(page)).toContainText('Priorities', { timeout: 20000 });
});

When('I schedule the template to run this minute', async ({ page }) => {
  await action(page, 'repeat');
  await frequency(page).selectOption('weekly');
  await page.getByTestId('template-repeat-zone').fill('UTC');
  // Allow the save to cross a minute boundary without missing the first tick.
  const start = new Date(Date.now() + 15000).toISOString().slice(0, 16);

  await page.getByTestId('template-repeat-start').fill(start);
  await saveRepeat(page);
});

Then('Cloud creates exactly one new row with the saved template title and body', async ({ page }) => {
  const generated = DatabaseGridSelectors.dataRows(page).filter({ hasText: 'Weekly review' });

  await expect(generated).toHaveCount(1, { timeout: 65000 });
  await generated.hover();
  await generated.getByTestId('row-expand-button').click();
  await expect(body(page)).toContainText('Priorities', { timeout: 15000 });
  await closeRowDetailWithEscape(page);
  await expect(generated).toHaveCount(1);
});

const childRequests = new WeakMap<Page, string[]>();
const childStart = new WeakMap<Page, string>();

When('I add a new inline grid to the template', async ({ page }) => {
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');
  const content = editor.getByTestId('editor-content');

  await content.getByText('Priorities').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  const id = await editor.locator('[id^="editor-"][data-slate-editor="true"]').first().getAttribute('id');

  if (!id) throw new Error('Template editor not mounted');
  await insertInlineGridViaSlash(page, id.slice(7));
  await expect(databaseBlocks(editor)).toHaveCount(1);
  originalGrid.set(page, await inlineDatabaseId(editor));
  const requests: string[] = [];

  childRequests.set(page, requests);
  page.on('request', (request) => {
    if (request.url().endsWith('/schedule')) requests.push(request.method());
  });
});

When('I set a monthly repeat for a nested template named {string}', async ({ page }, name: string) => {
  const editors = page.getByTestId('database-template-editor');

  await editors.getByTestId('database-template-menu-trigger').click();
  await page.getByTestId('database-template-create').click();
  await expect(editors).toHaveCount(2);
  const nested = editors.last();

  await expect(nested.getByTestId('template-variables')).toBeVisible();
  await nested.getByTestId('row-title-input').fill(name);
  await nested.getByTestId('database-template-editor-banner').click();
  await page.keyboard.press('Escape');
  await expect(editors).toHaveCount(1);
  await action(page, 'repeat', true);
  await frequency(page).selectOption('monthly');
  await page.getByTestId('template-repeat-zone').fill('UTC');
  // Activation happens when the parent copy commits. Leave time for that
  // write to cross a minute boundary on the test server.
  const start = new Date(Date.now() + 30000).toISOString().slice(0, 16);

  childStart.set(page, start);
  await page.getByTestId('template-repeat-start').fill(start);
  await repeat(page).getByRole('button', { name: 'Save' }).click();
  await expect(repeat(page)).toBeHidden({ timeout: 25000 });
  await closeEditor(page);
});

Then('the original template has no live child schedule', async ({ page }) => {
  expect(childRequests.get(page)).toEqual([]);
});

When('I create a real row from the parent template', async ({ page }) => {
  await openMenu(page);
  await page.getByTestId('database-template-list').getByText('Weekly review').click();
  await expect(databaseBlocks(modal(page))).toHaveCount(1, { timeout: 30000 });
});

async function openChildRepeat(page: Page, name: string) {
  await databaseBlocks(modal(page)).getByTestId('database-template-menu-trigger').click();
  const row = page
    .getByTestId('database-template-list')
    .locator('[data-testid^="database-template-row-"]')
    .filter({ hasText: name });

  await row.locator('[data-testid^="database-template-actions-"]').click();
  await page.locator('[data-testid^="database-template-repeat-"]').click();
}

Then('the copied grid has a monthly Cloud rule for {string}', async ({ page }, name: string) => {
  await openChildRepeat(page, name);
  await expect(frequency(page)).toHaveValue('monthly');
  await expect(page.getByTestId('template-repeat-start')).toHaveValue(childStart.get(page)!);
  expect(childRequests.get(page)).toEqual(['GET']);
  await repeat(page).getByRole('button', { name: 'Cancel' }).click();
});

Then('Cloud creates one {string} row inside the copied grid', async ({ page }, name: string) => {
  const grid = databaseBlocks(modal(page));

  expect(await inlineDatabaseId(modal(page))).not.toBe(originalGrid.get(page));
  await expect(grid.locator('[data-testid^="grid-row-"]').filter({ hasText: name })).toHaveCount(1, { timeout: 65000 });
  await openChildRepeat(page, name);
  await frequency(page).selectOption('');
  await saveRepeat(page);
});

const originalGrid = new WeakMap<Page, string>();

async function inlineDatabaseId(container: Locator) {
  const id = await container
    .locator('[id^="editor-"][data-slate-editor="true"]')
    .first()
    .evaluate((element) => {
      type TestEditor = { children: { type: string; data?: { database_id?: string } }[] };
      const editors = (window as Window & { __TEST_EDITORS__?: Record<string, TestEditor> }).__TEST_EDITORS__;

      return editors?.[element.id.slice(7)]?.children.find((node) => node.type === 'grid')?.data?.database_id;
    });

  if (!id) throw new Error('Missing inline database identity');
  return id;
}

When('I append the grid template to a page that already has notes', async ({ page }) => {
  await openRowDetail(page);
  await typeInRowDocument(page, 'Keep this note');
  await expect(body(page)).toContainText('Keep this note');
  await modal(page).getByTestId('apply-template').click();
  await page.getByTestId('confirm-apply-template').click();
});

Then('a new inline database appears below my original notes', async ({ page }) => {
  await expect(page.getByTestId('confirm-apply-template')).toHaveCount(0, { timeout: 30000 });
  await expect(databaseBlocks(modal(page))).toHaveCount(1, { timeout: 30000 });
  await expect(body(page).first()).toContainText('Keep this note');
  await expect(databaseBlocks(modal(page)).locator('[data-testid^="grid-row-"]').first()).toBeVisible();
  expect(await inlineDatabaseId(modal(page))).not.toBe(originalGrid.get(page));
});

const dynamicFields = new WeakMap<Page, { date: string; person: string }>();

When('I set a date property to now and a person property to the creator', async ({ page }) => {
  const date = await addFieldWithType(page, FieldType.DateTime);
  const person = await addFieldWithType(page, FieldType.Person);

  dynamicFields.set(page, { date, person });
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');

  await editor.getByTestId('template-variables').click();
  await editor.getByTestId('template-variable-field-' + date).selectOption('@now');
  await editor.getByTestId('template-variable-field-' + person).selectOption('@me');
  await closeEditor(page);
  await openMenu(page);
  await page.getByTestId('database-template-list').getByText('Weekly review').click();
  await expect(body(page)).toContainText('Priorities', { timeout: 20000 });
  await closeRowDetailWithEscape(page);
});

Then('the new row has a creation time and a creator without any variable markers', async ({ page }) => {
  const row = DatabaseGridSelectors.dataRows(page).filter({ hasText: 'Weekly review' });
  const rowId = (await row.getAttribute('data-testid'))?.replace('grid-row-', '');
  const fields = dynamicFields.get(page);

  if (!rowId || !fields) throw new Error('Missing generated row or dynamic fields');
  const values = await page.evaluate(
    async ({ rowId, fields, section, key }) => {
      const context = (window as DatabaseTestWindow).__TEST_DATABASE_CONTEXT__;
      const doc = context?.rowMap?.[rowId] ?? (await context?.ensureRow?.(rowId));
      const data = doc?.getMap(section).get(key) as YDatabaseRow;
      const { cells } = data.toJSON() as { cells: Record<string, { data: unknown; include_time?: boolean }> };
      const date = cells[fields.date];

      return { time: Number(date?.data), includeTime: date?.include_time, person: cells[fields.person]?.data };
    },
    { rowId, fields, section: YjsEditorKey.data_section, key: YjsEditorKey.database_row } as const
  );

  expect(values.includeTime).toBe(true);
  expect(Math.abs(values.time - Date.now() / 1000)).toBeLessThan(90);
  expect(JSON.parse(String(values.person))).toEqual([expect.stringMatching(/^[a-f0-9-]{36}$/i)]);
});

const privateRequests = new WeakMap<Page, string[]>();
const peerLogin = new WeakMap<Page, Awaited<ReturnType<ReturnType<Page['context']>['storageState']>>>();

Given('another session can open this database', async ({ page }) => {
  // Save sign-in before inserting the grid. The new grid must reach the
  // other session through collaboration, even if sign-in uses IndexedDB.
  peerLogin.set(page, await page.context().storageState({ indexedDB: true }));
  const requests: string[] = [];
  privateRequests.set(page, requests);
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname;
    if (req.method() === 'POST' && /\/(v2\/page-view\/|v2\/database\/[^/]+\/row\/|row-document)/.test(path))
      requests.push(path);
  });
  await watchDraftCells(page);
});

async function watchDraftCells(page: Page) {
  await page.evaluate(() => {
    const indicator = '[data-testid^="primary-cell-loading-"]';
    new MutationObserver((records) => {
      for (const record of records)
        for (const el of record.addedNodes) {
          if (
            el instanceof Element &&
            (el.matches(indicator) || el.querySelector(indicator)) &&
            (el.closest('[data-testid="database-template-editor"]') ||
              (record.target as Element).closest?.('[data-testid="database-template-editor"]'))
          ) {
            document.body.dataset.draftSpinner = 'seen';
          }
        }
    }).observe(document.body, { subtree: true, childList: true });
  });
}

async function editDraftCell(page: Page, index: number, name: string) {
  const grid = databaseBlocks(page.getByTestId('database-template-editor'));
  const row = grid.locator('[data-testid^="grid-row-"]:not([data-testid="grid-row-undefined"])').nth(index);
  await row.locator('[data-testid^="grid-cell-"]').first().click();
  const text = DatabaseGridSelectors.textCellEditor(grid);
  await expect(text).toBeVisible();
  await text.pressSequentially(name);
  await text.press('Enter');
  await expect(row).toContainText(name);
}

When('I edit a cell and add a row in the draft grid', async ({ page }) => {
  const grid = databaseBlocks(page.getByTestId('database-template-editor'));
  await expect(grid.locator('[data-testid^="grid-row-"]:not([data-testid="grid-row-undefined"])')).toHaveCount(3);
  await editDraftCell(page, 0, 'First task');
  await grid.getByTestId('grid-new-row').click();
  await expect(grid.locator('[data-testid^="grid-row-"]:not([data-testid="grid-row-undefined"])')).toHaveCount(4);
});

async function syncTemplates(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const test = window as Window & { __TEST_FLUSH_ALL_SYNC__?: () => Promise<boolean> };
          return test.__TEST_FLUSH_ALL_SYNC__?.();
        }),
      { timeout: 30000 }
    )
    .toBe(true);
}

const templateKeys = {
  section: YjsEditorKey.data_section,
  key: YjsEditorKey.database,
  metas: YjsDatabaseKey.metas,
  templates: YjsDatabaseKey.row_templates,
} as const;

function projection(page: Page) {
  return page.evaluate(({ section, key, metas, templates }) => {
    const db = (window as DatabaseTestWindow).__TEST_DATABASE_CONTEXT__?.databaseDoc.getMap(section).get(key);
    return db?.get(metas)?.get(templates);
  }, templateKeys);
}

Then('all draft rows appear immediately without creating live resources', async ({ page }) => {
  await closeEditor(page);
  await syncTemplates(page);
  expect(privateRequests.get(page)).toEqual([]);
  expect(await page.evaluate(() => document.body.dataset.draftSpinner)).toBeUndefined();
  const meta = await projection(page);
  if (!meta) throw new Error('Missing template projection');
  const [template] = JSON.parse(meta);
  const [snapshot] = template.embedded_databases;
  expect(snapshot.source_database_id).toBe(originalGrid.get(page));
  expect(JSON.parse(snapshot.raw_data).rows).toHaveLength(4);
});

When('the other session edits the saved template grid', async ({ page, browser, $testInfo }) => {
  const size = { width: 1440, height: 900 };
  const context = await browser.newContext({
    recordVideo:
      process.env.PLAYWRIGHT_VIDEO === 'on' ? { dir: $testInfo.outputPath('second-session'), size } : undefined,
    storageState: peerLogin.get(page),
    viewport: size,
  });
  try {
    await context.addInitScript(() => {
      (window as Window & { Cypress?: boolean }).Cypress = true;
    });
    const peer = await context.newPage();
    await peer.goto(page.url(), { waitUntil: 'domcontentloaded' });
    await expect(peer.getByTestId('database-template-menu-trigger')).toBeVisible({ timeout: 30000 });
    await action(peer, 'edit');
    const editor = peer.getByTestId('database-template-editor');
    await expect(databaseBlocks(editor)).toContainText('First task', { timeout: 30000 });
    expect(await inlineDatabaseId(editor)).toBe(originalGrid.get(page));
    await editDraftCell(peer, 1, 'Second task');
    await closeEditor(peer);
    await syncTemplates(peer);
  } finally {
    await context.close();
  }
});

Then('the original session sees the same grid with both changes', async ({ page }) => {
  await expect.poll(() => projection(page), { timeout: 30000 }).toContain('Second task');
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');
  await expect(databaseBlocks(editor)).toContainText('First task');
  await expect(databaseBlocks(editor)).toContainText('Second task');
  await expect(
    databaseBlocks(editor).locator('[data-testid^="grid-row-"]:not([data-testid="grid-row-undefined"])')
  ).toHaveCount(4);
  expect(await inlineDatabaseId(editor)).toBe(originalGrid.get(page));
  await closeEditor(page);
  expect(await page.evaluate(() => document.body.dataset.draftSpinner)).toBeUndefined();
  expect(privateRequests.get(page)).toEqual([]);
});

Given('the database receives the template saved by Desktop', async ({ page }) => {
  // Exercise the compatibility projection written by older desktop clients.
  // The fixture contains an actual Rust DatabaseSnapshot and Flutter DocumentDataPB.
  const projection = readFileSync(
    'src/application/database-yjs/template/__tests__/fixtures/desktop_owned_grid.json',
    'utf8'
  );
  const [template] = JSON.parse(projection);

  originalGrid.set(page, template.embedded_databases[0].source_database_id);
  await page.evaluate(
    ({ projection, section, key, metas, templates }) => {
      const context = (window as DatabaseTestWindow).__TEST_DATABASE_CONTEXT__;
      const database = context?.databaseDoc.getMap(section).get(key);
      if (!database) throw new Error('Missing current database');
      // Each run creates a different parent grid. Rebind only its title
      // field. All document bytes and embedded IDs come from Desktop.
      const metadata = database.get(metas);
      const [existing] = JSON.parse(String(metadata.get(templates)));
      const [record] = JSON.parse(projection);
      record.default_cells[0].field_id = existing.default_cells[0].field_id;
      metadata.set(templates, JSON.stringify([record]));
    },
    {
      projection,
      ...templateKeys,
    } as const
  );
});

When('I edit the Desktop grid in the Web template editor', async ({ page }) => {
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');
  await expect(editor.getByTestId('row-title-input')).toHaveText('Weekly review');
  await expect(databaseBlocks(editor)).toContainText('Desktop task');
  await editDraftCell(page, 1, 'Web task');
  await closeEditor(page);
  await syncTemplates(page);
});

Then('reopening the template keeps the Desktop and Web cells in the same grid', async ({ page }) => {
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');
  await expect(databaseBlocks(editor)).toContainText('First task');
  await expect(databaseBlocks(editor)).toContainText('Desktop task');
  await expect(databaseBlocks(editor)).toContainText('Web task');
  expect(await inlineDatabaseId(editor)).toBe(originalGrid.get(page));
  await closeEditor(page);
});

When('I link the current database to the template', async ({ page }) => {
  await watchDraftCells(page);
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');
  await editor.getByTestId('editor-content').getByText('Priorities').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  await page.getByTestId('slash-menu-linkedGrid').click();
  const picker = page.locator('.MuiPopover-paper').last();
  await picker.getByText('Editorial planning', { exact: false }).first().click();
  await expect(databaseBlocks(editor)).toHaveCount(1);
  originalGrid.set(page, await inlineDatabaseId(editor));
});

Then('the linked draft shows the original page without copying its rows', async ({ page }) => {
  const editor = page.getByTestId('database-template-editor');
  await expect(databaseBlocks(editor)).toContainText('Original page', { timeout: 15000 });
  await closeEditor(page);
  const [template] = JSON.parse(String(await projection(page)));
  const [link] = template.embedded_databases;
  expect(link.is_linked).toBe(true);
  expect(link.permission_source_view_id).toBeTruthy();
  expect(JSON.parse(link.raw_data).rows).toEqual([]);
});

When('I rename the original page and reopen the template', async ({ page }) => {
  await DatabaseGridSelectors.firstCell(page).click();
  const title = DatabaseGridSelectors.textCellEditor(page);
  await title.clear();
  await title.pressSequentially('Renamed page');
  await title.press('Enter');
  await expect(DatabaseGridSelectors.firstCell(page)).toContainText('Renamed page');
  await action(page, 'edit');
});

Then('the linked grid shows the new title using the same source', async ({ page }) => {
  const editor = page.getByTestId('database-template-editor');
  await expect(databaseBlocks(editor)).toContainText('Renamed page', { timeout: 15000 });
  expect(await inlineDatabaseId(editor)).toBe(originalGrid.get(page));
  await closeEditor(page);
  expect(await page.evaluate(() => document.body.dataset.draftSpinner)).toBeUndefined();
});
