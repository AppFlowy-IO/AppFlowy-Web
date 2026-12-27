import { type BrowserContext, expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { getPrimaryFieldId, loginAndCreateGrid, typeTextIntoCell } from '../../support/filter-test-helpers';
import {
  assertDocumentContains,
  closeRowDetailWithEscape,
  openRowDetail,
  typeInRowDocument,
} from '../../support/row-detail-helpers';
import {
  DatabaseGridSelectors,
  RowControlsSelectors,
  TrashSelectors,
  WorkspaceSelectors,
} from '../../support/selectors';
import { generateRandomEmail } from '../../support/test-config';

const { Given, When, Then, After } = createBdd();
const SET = { tags: '@row-page-trash' };

/** How the Trash asks for the rows of a database. */
const DATABASE_READ = /\/collab\/[0-9a-f-]{36}(\/full-sync)?(\?|$)/;

const gridUrls = new WeakMap<Page, string>();
const otherBrowsers = new WeakMap<Page, { context: BrowserContext; page: Page }>();

function otherBrowserOf(page: Page): Page {
  const other = otherBrowsers.get(page);

  if (!other) throw new Error('Open the grid in the other browser first');
  return other.page;
}

const listOf = (names: string) => names.split(',').map((name) => name.trim());

const pageMove = (page: Page, action: 'move-to-trash' | 'restore-from-trash') =>
  page.waitForResponse((response) => response.url().endsWith(`/${action}`), { timeout: 30000 });

async function expectRows(page: Page, names: string[]) {
  await expect(DatabaseGridSelectors.dataRows(page)).toHaveCount(names.length, { timeout: 30000 });
  await expect(DatabaseGridSelectors.dataRows(page)).toContainText(names);
}

async function rowIndex(page: Page, name: string): Promise<number> {
  const names = await DatabaseGridSelectors.dataRows(page).allTextContents();

  return names.findIndex((text) => text.includes(name));
}

async function openTrash(page: Page) {
  if (/\/app\/trash/.test(page.url())) return;
  const listed = page.waitForResponse(
    (response) => response.url().endsWith('/trash') && response.request().resourceType() !== 'document'
  );

  await TrashSelectors.sidebarTrashButton(page).click();
  await listed;
}

async function openWorkspace(page: Page, name: string) {
  await WorkspaceSelectors.dropdownTrigger(page).click();
  await WorkspaceSelectors.item(page).filter({ hasText: name }).click();
  await expect(page.getByTestId('current-workspace-name')).toHaveText(name, { timeout: 30000 });
}

After(SET, async ({ page }) => {
  await otherBrowsers.get(page)?.context.close();
});

Given('a grid with the rows {string}', SET, async ({ page, request }, names: string) => {
  await loginAndCreateGrid(page, request, generateRandomEmail());
  const nameFieldId = await getPrimaryFieldId(page);

  for (const [index, name] of listOf(names).entries()) {
    await typeTextIntoCell(page, nameFieldId, index, name);
  }

  gridUrls.set(page, page.url());
});

Given('the page of the row {string} says {string}', SET, async ({ page }, name: string, text: string) => {
  await openRowDetail(page, await rowIndex(page, name));
  await typeInRowDocument(page, text);
  // The row learns that its page has content shortly after typing.
  await page.waitForTimeout(2000);
  await closeRowDetailWithEscape(page);
});

Given('I also have the workspace {string}', SET, async ({ page }, name: string) => {
  await WorkspaceSelectors.dropdownTrigger(page).click();
  await page.getByRole('menuitem', { name: 'Create workspace' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill(name);
  await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await expect(page.getByTestId('current-workspace-name')).toHaveText(name, { timeout: 30000 });
  await page.goto(gridUrls.get(page) as string);
  await expect(DatabaseGridSelectors.dataRows(page).first()).toBeVisible({ timeout: 30000 });
});

Given('another browser has a copy of the grid with all rows', SET, async ({ browser, page }) => {
  const context = await browser.newContext({ storageState: await page.context().storageState() });
  const other = await context.newPage();

  otherBrowsers.set(page, { context, page: other });
  await other.goto(gridUrls.get(page) as string);
  await expect(DatabaseGridSelectors.dataRows(other)).toHaveCount(await DatabaseGridSelectors.dataRows(page).count(), {
    timeout: 30000,
  });
  // It has saved its copy by then, and stops following the grid.
  await other.waitForTimeout(2000);
  await other.goto('about:blank');
});

When('I delete the row {string}', SET, async ({ page }, name: string) => {
  const row = DatabaseGridSelectors.dataRows(page).filter({ hasText: name });
  const moved = pageMove(page, 'move-to-trash');

  await row.hover();
  await row.locator('..').getByTestId('row-accessory-button').click();
  await RowControlsSelectors.rowMenuDelete(page).click();
  await RowControlsSelectors.deleteRowConfirmButton(page).click();
  await moved;
});

When('I undo the deletion', SET, async ({ page }) => {
  const restored = pageMove(page, 'restore-from-trash');

  await page.keyboard.press('ControlOrMeta+z');
  await restored;
});

When('I redo the deletion', SET, async ({ page }) => {
  const moved = pageMove(page, 'move-to-trash');

  await page.keyboard.press('ControlOrMeta+Shift+z');
  await moved;
});

When('I undo the deletion, but the page stays in Trash after a lost connection', SET, async ({ page }) => {
  await page.route('**/restore-from-trash', (route) => route.abort());
  const lost = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/restore-from-trash'));

  await page.keyboard.press('ControlOrMeta+z');
  await lost;
});

When('I open the grid again', SET, async ({ page }) => {
  await page.goto(gridUrls.get(page) as string);
});

When('I delete everything in Trash', SET, async ({ page }) => {
  await page.unroute('**/restore-from-trash');
  await openTrash(page);
  // The page of a row that is in use leaves the Trash instead.
  const restored = pageMove(page, 'restore-from-trash');

  await page.getByRole('button', { name: 'Delete all' }).click();
  await page.getByTestId('confirm-delete-button').click();
  expect((await restored).ok()).toBe(true);
});

When('I restore {string} from Trash', SET, async ({ page }, name: string) => {
  await openTrash(page);
  await TrashSelectors.rows(page).filter({ hasText: name }).getByTestId('trash-restore-button').click();
  await expect(TrashSelectors.rows(page)).toHaveCount(0, { timeout: 15000 });
});

When('I restore {string} from Trash in the other browser', SET, async ({ page }, name: string) => {
  const other = otherBrowserOf(page);

  await other.goto('/app/trash');
  await expect(TrashSelectors.rows(other)).toContainText([name], { timeout: 20000 });
  await TrashSelectors.restoreButton(other).click();
  await expect(TrashSelectors.rows(other)).toHaveCount(0, { timeout: 15000 });
});

When(
  'I restore {string} from Trash and open {string} before the database is read',
  SET,
  async ({ page }, name: string, workspace: string) => {
    await openTrash(page);
    let answer!: () => void;
    const isAnswered = new Promise<void>((resolve) => {
      answer = resolve;
    });

    await page.route(DATABASE_READ, async (route) => {
      await isAnswered;
      await route.continue();
    });
    const asked = page.waitForRequest(DATABASE_READ);

    await TrashSelectors.rows(page).filter({ hasText: name }).getByTestId('trash-restore-button').click();
    await asked;
    await openWorkspace(page, workspace);
    answer();
  }
);

When('I delete {string} from Trash for good while the server does not answer', SET, async ({ page }, name: string) => {
  await openTrash(page);
  await page.route(DATABASE_READ, () => undefined);
  const asked = page.waitForRequest(DATABASE_READ);

  await TrashSelectors.rows(page).filter({ hasText: name }).getByTestId('trash-delete-button').click();
  await page.getByTestId('confirm-delete-button').click();
  await asked;
});

Then('I can cancel the deletion', SET, async ({ page }) => {
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click({ timeout: 5000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.unroute(DATABASE_READ);
});

Then('I read {string}', SET, async ({ page }, message: string) => {
  await expect(page.getByText(message)).toBeVisible();
});

Then('the rows are {string}', SET, async ({ page }, names: string) => {
  await expectRows(page, listOf(names));
});

Then('the rows in the other browser are {string}', SET, async ({ page }, names: string) => {
  const other = otherBrowserOf(page);

  await other.goto(gridUrls.get(page) as string);
  await expectRows(other, listOf(names));
});

Then('Trash is empty', SET, async ({ page }) => {
  await openTrash(page);
  await expect(TrashSelectors.rows(page)).toHaveCount(0, { timeout: 15000 });
});

Then('Trash lists {string}', SET, async ({ page }, name: string) => {
  await openTrash(page);
  await expect(TrashSelectors.rows(page)).toContainText([name]);
});

Then('the page of the row {string} still says {string}', SET, async ({ page }, name: string, text: string) => {
  await openRowDetail(page, await rowIndex(page, name));
  await assertDocumentContains(page, text);
});
