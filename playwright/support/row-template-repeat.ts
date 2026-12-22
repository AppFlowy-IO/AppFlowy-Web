import { expect, type Browser, type BrowserContext, type Locator, type Page, type TestInfo } from '@playwright/test';

import { YjsEditorKey, YjsDatabaseKey } from '../../src/application/types';

import { addFieldWithType } from './field-type-helpers';
import { FieldType, RowDetailSelectors } from './selectors';

import type { DatabaseTestWindow } from '../../src/components/database/database-test-context';

export const modal = (page: Page) => RowDetailSelectors.modal(page).last();
export const body = (page: Page) => modal(page).getByTestId('editor-content');
export const openMenu = (page: Page) => page.getByTestId('database-template-menu-trigger').click();

export async function openApplyDialog(page: Page) {
  await modal(page).getByTestId('row-detail-more-actions').click();
  await page.getByRole('menuitem', { name: 'Apply template', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Apply template', exact: true });

  await expect(dialog.getByRole('button', { name: 'Close' })).toBeVisible();
  return dialog;
}

export function templateProperty(editor: Locator, name: string) {
  return editor.locator('.row-property').filter({ has: editor.page().getByText(name, { exact: true }) });
}

export async function action(page: Page, action: string, nested = false) {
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

export async function closeEditor(page: Page) {
  await page.getByTestId('database-template-editor-banner').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('database-template-editor')).toHaveCount(0, { timeout: 20000 });
}

export const scheduleUrl = '**/v2/database/*/row-template/*/schedule';
export const frequency = (page: Page) => page.getByTestId('template-repeat-frequency');
export const repeat = (page: Page) => page.getByTestId('template-repeat-dialog');

export async function repeatLayout(page: Page) {
  return repeat(page).evaluate(async (form) => {
    // DialogContent scales on entry. Compare the settled panel and all controls
    // so that switching a selection or showing a field error cannot move them.
    const dialog = form.closest('[role="dialog"]')!;

    await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
    return [dialog, form, ...form.querySelectorAll('button, input')].map((element) =>
      element.getBoundingClientRect().toJSON()
    );
  });
}

export async function chooseTemplateOption(trigger: Locator, value: string) {
  await trigger.click();
  const page = trigger.page();
  const option = page.getByRole('menuitemradio').and(page.locator('[data-value="' + value + '"]'));

  await option.click();
  await expect(option).toBeHidden();
  await expect(trigger).toHaveAttribute('data-value', value);
}

export async function saveRepeat(page: Page) {
  const saved = page.waitForResponse(
    (response) => response.url().endsWith('/schedule') && response.request().method() === 'PUT'
  );

  await repeat(page).getByRole('button', { name: 'Save' }).click();
  const response = await saved;

  expect(response.ok()).toBe(true);
  const envelope = await response.json();

  expect(envelope.code).toBe(0);
  expect(typeof envelope.data).toBe('string');
  await expect(repeat(page)).toBeHidden();
  return envelope.data as string;
}

export async function syncTemplates(page: Page) {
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

export const templateKeys = {
  section: YjsEditorKey.data_section,
  key: YjsEditorKey.database,
  metas: YjsDatabaseKey.metas,
  templates: YjsDatabaseKey.row_templates,
} as const;

export function projection(page: Page) {
  return page.evaluate(({ section, key, metas, templates }) => {
    const db = (window as DatabaseTestWindow).__TEST_DATABASE_CONTEXT__?.databaseDoc.getMap(section).get(key);

    return db?.get(metas)?.get(templates);
  }, templateKeys);
}

export const dynamicFields = new WeakMap<Page, { date: string; person: string }>();

export async function setDynamicFields(page: Page) {
  const date = await addFieldWithType(page, FieldType.DateTime);
  const person = await addFieldWithType(page, FieldType.Person);

  dynamicFields.set(page, { date, person });
  await action(page, 'edit');
  const editor = page.getByTestId('database-template-editor');

  const dateCell = editor.getByTestId('template-variable-field-' + date);
  const personCell = editor.getByTestId('template-variable-field-' + person);

  await dateCell.click();
  await page.getByTestId('datetime-picker-popover').getByTestId('template-mention-@now').click();
  await expect(dateCell).toHaveText('Now');
  await personCell.click();
  const creator = page.getByTestId('person-cell-menu').getByTestId('template-mention-@me');

  await expect(creator).toHaveText('Person creating the row');
  await creator.click();
  await expect(personCell).toHaveText('Person creating the row');
  await closeEditor(page);
}

export async function createNestedTemplate(page: Page, name: string) {
  const editors = page.getByTestId('database-template-editor');

  await editors.getByTestId('database-template-menu-trigger').click();
  await page.getByTestId('database-template-create').click();
  await expect(editors).toHaveCount(2);
  const nested = editors.last();

  await expect(nested.getByTestId('editor-content')).toBeVisible();
  await nested.getByTestId('row-title-input').fill(name);
  await nested.getByTestId('database-template-editor-banner').click();
  await page.keyboard.press('Escape');
  await expect(editors).toHaveCount(1);
}

export async function withTemplatePeer(
  page: Page,
  browser: Browser,
  testInfo: TestInfo,
  visit: (peer: Page) => Promise<void>,
  storageState?: Awaited<ReturnType<BrowserContext['storageState']>>
) {
  const size = { width: 1440, height: 900 };
  const context = await browser.newContext({
    recordVideo:
      process.env.PLAYWRIGHT_VIDEO === 'on' ? { dir: testInfo.outputPath('second-session'), size } : undefined,
    storageState: storageState ?? (await page.context().storageState({ indexedDB: true })),
    viewport: size,
  });

  try {
    await context.addInitScript(() => {
      (window as Window & { Cypress?: boolean }).Cypress = true;
    });
    const peer = await context.newPage();

    await peer.goto(page.url(), { waitUntil: 'domcontentloaded' });
    await expect(peer.getByTestId('database-template-menu-trigger')).toBeVisible({ timeout: 30000 });
    await visit(peer);
  } finally {
    await context.close();
  }
}
