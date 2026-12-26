/**
 * Deleting a row with page content marks the row as deleted in the database and moves its page to
 * Trash. Undo, Restore and Delete all have to keep both in step.
 */
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';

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

const PAGE_TEXT = 'Notes about Maple';
/** How the Trash asks for the rows of a database. */
const DATABASE_READ = /\/collab\/[0-9a-f-]{36}(\/full-sync)?(\?|$)/;

const pageMove = (page: Page, action: 'move-to-trash' | 'restore-from-trash') =>
  page.waitForResponse((response) => response.url().endsWith(`/${action}`), { timeout: 30000 });

async function expectRows(page: Page, names: string[]) {
  await expect(DatabaseGridSelectors.dataRows(page)).toHaveCount(names.length, { timeout: 30000 });
  await expect(DatabaseGridSelectors.dataRows(page)).toContainText(names);
}

/** A grid with the rows Cedar, Maple and Orchid, and some text in the page of Maple. */
async function createGridWithRowPage(page: Page, request: APIRequestContext) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loginAndCreateGrid(page, request, generateRandomEmail());
  const nameFieldId = await getPrimaryFieldId(page);

  for (const [index, name] of ['Cedar', 'Maple', 'Orchid'].entries()) {
    await typeTextIntoCell(page, nameFieldId, index, name);
  }

  await openRowDetail(page, 1);
  await typeInRowDocument(page, PAGE_TEXT);
  // The row learns that its page has content shortly after typing.
  await page.waitForTimeout(2000);
  await closeRowDetailWithEscape(page);
}

async function deleteMaple(page: Page) {
  const row = DatabaseGridSelectors.dataRows(page).filter({ hasText: 'Maple' });
  const moved = pageMove(page, 'move-to-trash');

  await row.hover();
  await row.locator('..').getByTestId('row-accessory-button').click();
  await RowControlsSelectors.rowMenuDelete(page).click();
  await RowControlsSelectors.deleteRowConfirmButton(page).click();
  await expectRows(page, ['Cedar', 'Orchid']);
  await moved;
}

async function openTrash(page: Page) {
  const listed = page.waitForResponse(
    (response) => response.url().endsWith('/trash') && response.request().resourceType() !== 'document'
  );

  await TrashSelectors.sidebarTrashButton(page).click();
  await listed;
}

test.describe('Rows in Trash', () => {
  test('Undo and Redo of a row deletion move the page of the row as well', async ({ page, request }) => {
    await createGridWithRowPage(page, request);
    await deleteMaple(page);

    const restored = pageMove(page, 'restore-from-trash');

    await page.keyboard.press('ControlOrMeta+z');
    await expectRows(page, ['Cedar', 'Maple', 'Orchid']);
    await restored;

    const movedAgain = pageMove(page, 'move-to-trash');

    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expectRows(page, ['Cedar', 'Orchid']);
    await movedAgain;

    const restoredAgain = pageMove(page, 'restore-from-trash');

    await page.keyboard.press('ControlOrMeta+z');
    await expectRows(page, ['Cedar', 'Maple', 'Orchid']);
    await restoredAgain;

    await openTrash(page);
    await expect(TrashSelectors.rows(page)).toHaveCount(0);
  });

  test('Delete all keeps a row that is back in its database', async ({ page, request }) => {
    await createGridWithRowPage(page, request);
    const gridUrl = page.url();

    await deleteMaple(page);
    // The page stays in Trash, as it does after a lost connection.
    await page.route('**/restore-from-trash', (route) => route.abort());
    await page.keyboard.press('ControlOrMeta+z');
    await expectRows(page, ['Cedar', 'Maple', 'Orchid']);
    await openTrash(page);
    await expect(TrashSelectors.rows(page)).toContainText(['Maple']);
    await page.unroute('**/restore-from-trash');

    const restored = pageMove(page, 'restore-from-trash');

    await page.getByRole('button', { name: 'Delete all' }).click();
    await page.getByTestId('confirm-delete-button').click();
    expect((await restored).ok()).toBe(true);
    await expect(TrashSelectors.rows(page)).toHaveCount(0, { timeout: 15000 });

    await page.goto(gridUrl);
    await expectRows(page, ['Cedar', 'Maple', 'Orchid']);
    await openRowDetail(page, 1);
    await assertDocumentContains(page, PAGE_TEXT);
  });

  test('Restore works in a browser that has not seen the deletion', async ({ browser, page, request }) => {
    await createGridWithRowPage(page, request);
    const gridUrl = page.url();
    const otherContext = await browser.newContext({ storageState: await page.context().storageState() });
    const other = await otherContext.newPage();

    // The other browser keeps a copy of the grid with all rows, and then stops following it.
    await other.goto(gridUrl);
    await expectRows(other, ['Cedar', 'Maple', 'Orchid']);
    await other.waitForTimeout(2000);
    await other.goto('about:blank');
    await deleteMaple(page);

    await other.goto('/app/trash');
    await expect(TrashSelectors.rows(other)).toContainText(['Maple'], { timeout: 20000 });
    await TrashSelectors.restoreButton(other).click();
    await expect(TrashSelectors.rows(other)).toHaveCount(0, { timeout: 15000 });

    await expectRows(page, ['Cedar', 'Maple', 'Orchid']);
    await other.goto(gridUrl);
    await expectRows(other, ['Cedar', 'Maple', 'Orchid']);
    await otherContext.close();
  });

  test('Restore changes nothing when another workspace opens before the database is read', async ({ page, request }) => {
    await createGridWithRowPage(page, request);
    const gridUrl = page.url();

    await WorkspaceSelectors.dropdownTrigger(page).click();
    await page.getByRole('menuitem', { name: 'Create workspace' }).click();
    await page.getByRole('dialog').getByRole('textbox').fill('Second place');
    await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
    await expect(page.getByTestId('current-workspace-name')).toHaveText('Second place', { timeout: 30000 });
    await page.goto(gridUrl);
    await expectRows(page, ['Cedar', 'Maple', 'Orchid']);

    await deleteMaple(page);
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

    await TrashSelectors.restoreButton(page).click();
    await asked;
    await WorkspaceSelectors.dropdownTrigger(page).click();
    await WorkspaceSelectors.item(page).filter({ hasText: 'Second place' }).click();
    await expect(page.getByTestId('current-workspace-name')).toHaveText('Second place', { timeout: 30000 });
    answer();
    await expect(page.getByText('The workspace was switched or closed')).toBeVisible();

    await page.goto(gridUrl);
    await expectRows(page, ['Cedar', 'Orchid']);
    await openTrash(page);
    await TrashSelectors.restoreButton(page).click();
    await expect(TrashSelectors.rows(page)).toHaveCount(0, { timeout: 15000 });
    await page.goto(gridUrl);
    await expectRows(page, ['Cedar', 'Maple', 'Orchid']);
  });

  test('Cancel stops a deletion while the server does not answer', async ({ page, request }) => {
    await createGridWithRowPage(page, request);
    const gridUrl = page.url();

    await deleteMaple(page);
    await openTrash(page);
    await page.route(DATABASE_READ, () => undefined);
    const asked = page.waitForRequest(DATABASE_READ);

    await TrashSelectors.deleteButton(page).click();
    await page.getByTestId('confirm-delete-button').click();
    await asked;
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click({ timeout: 5000 });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.unroute(DATABASE_READ);

    await TrashSelectors.restoreButton(page).click();
    await expect(TrashSelectors.rows(page)).toHaveCount(0, { timeout: 15000 });
    await page.goto(gridUrl);
    await expectRows(page, ['Cedar', 'Maple', 'Orchid']);
  });
});
