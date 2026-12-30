import { expect, type Locator, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { waitForAtomicCreationCompletion } from '../../support/atomic-creation-helpers';
import { signInAndWaitForApp } from '../../support/auth-flow-helpers';
import {
  addNameIsNotEmptyFilterToBlock,
  databaseBlocks,
  duplicateCurrentPageViaHeader,
  editorForView,
  expectNoActiveFilters,
  openCopiedPage,
  renameCurrentPage,
} from '../../support/duplicate-test-helpers';
import {
  createDocumentPageAndNavigate,
  currentViewIdFromUrl,
  insertLinkedDatabaseViaSlash,
  renamePageByName,
} from '../../support/page-utils';
import { AddPageSelectors, BlockSelectors, DatabaseGridSelectors } from '../../support/selectors';
import { generateRandomEmail } from '../../support/test-config';

const { Given, When, Then } = createBdd();
const originalRowCount = new WeakMap<Page, number>();
const countBeforeAddition = new WeakMap<Page, number>();

const documentUrl = new WeakMap<Page, string>();
const sourceUrl = new WeakMap<Page, string>();

function sourceTabs(scope: Page | Locator) {
  return scope.getByTestId('database-source-tabs');
}

function sourceTab(scope: Page | Locator, name: string) {
  return sourceTabs(scope).getByRole('button', { name, exact: true });
}

function embeddedGrids(page: Page) {
  return databaseBlocks(editorForView(page, currentViewIdFromUrl(page)));
}

const originalGrid = (page: Page) => embeddedGrids(page).first();
const copiedGrid = (page: Page) => embeddedGrids(page).nth(1);

function dataRows(grid: Locator) {
  return grid.locator('[data-testid^="grid-row-"]:not([data-testid="grid-row-undefined"])');
}

async function addRow(page: Page, grid: Locator) {
  const count = await dataRows(grid).count();

  countBeforeAddition.set(page, count);
  await grid.getByTestId('grid-new-row').click();
  await expect(dataRows(grid)).toHaveCount(count + 1);
  await page.keyboard.press('Escape');
}

async function removeActiveSource(page: Page, scope: Page | Locator) {
  await sourceTabs(scope).getByRole('button', { name: 'Remove source', exact: true }).click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toContainText('The original database and its rows will remain unchanged.');
  await dialog.getByRole('button', { name: 'Remove source' }).click();
}

Given('I have grids named {string} and {string}', async ({ page, request }, first: string, second: string) => {
  await signInAndWaitForApp(page, request, generateRandomEmail());
  const rows = DatabaseGridSelectors.dataRows(page);

  async function createGrid(name: string) {
    await AddPageSelectors.inlineAddButton(page).filter({ visible: true }).first().click();
    const created = waitForAtomicCreationCompletion(page, '/v2/page-view/database/default');

    await AddPageSelectors.addGridButton(page).click();
    await created;
    await expect(DatabaseGridSelectors.grid(page)).toBeVisible();
    await renamePageByName(page, 'New Database', name);
    await expect(rows.first()).toBeVisible();
  }

  await createGrid(first);
  await createGrid(second);
});

Given('a document embeds the {string} grid', async ({ page }, name: string) => {
  const doc = await createDocumentPageAndNavigate(page);
  const rows = DatabaseGridSelectors.dataRows(page);

  await insertLinkedDatabaseViaSlash(page, doc, name);
  await expect(rows.first()).toBeVisible();
  originalRowCount.set(page, await rows.count());
  documentUrl.set(page, page.url());
});

When('I link {string} as another source of the embedded grid', async ({ page }, name: string) => {
  await page.getByTestId('add-view-button').click();
  const link = page.getByText('Link another database', { exact: true });

  await expect(link).toBeVisible();
  await link.click();
  await page.getByPlaceholder('Search databases').fill(name);
  await page.getByTestId('link-source-option').filter({ hasText: name }).click();
});

Then('the active database source is {string}', async ({ page }, name: string) => {
  await expect(sourceTab(page, name)).toHaveAttribute('aria-pressed', 'true');
  await expect(DatabaseGridSelectors.dataRows(page).first()).toBeVisible();
});

When('I add one row to the embedded grid', async ({ page }) => {
  await addRow(page, originalGrid(page));
});

When('I switch the embedded source to {string}', async ({ page }, name: string) => {
  await sourceTab(page, name).click();
  await expect(sourceTab(page, name)).toHaveAttribute('aria-pressed', 'true');
});

Then('the embedded grid has its original row count', async ({ page }) => {
  await expect(DatabaseGridSelectors.dataRows(page)).toHaveCount(originalRowCount.get(page)!);
});

When('I reload the document with the embedded grid', async ({ page }) => {
  await page.reload();
});

Then('the grid has one more row than before the addition', async ({ page }) => {
  await expect(DatabaseGridSelectors.dataRows(page)).toHaveCount(countBeforeAddition.get(page)! + 1);
});

When('I open the original database of the active source', async ({ page }) => {
  await sourceTabs(page).getByRole('button', { name: 'Open original' }).click();
  await expect(sourceTabs(page)).toHaveCount(0);
});

When('I return to the document with the embedded grid', async ({ page }) => {
  const url = documentUrl.get(page)!;

  await expect(page).not.toHaveURL(url);
  sourceUrl.set(page, page.url());
  await page.goto(url);
  await expect(sourceTabs(page)).toBeVisible();
});

When('I remove the active source from this block', async ({ page }) => {
  await removeActiveSource(page, page);
});

Then('only the original embedded grid remains', async ({ page }) => {
  await expect(DatabaseGridSelectors.grid(page)).toBeVisible();
  await expect(DatabaseGridSelectors.dataRows(page)).toHaveCount(originalRowCount.get(page)!);
  await expect(sourceTabs(page)).toHaveCount(0);
});

When('I reopen the original database of the removed source', async ({ page }) => {
  await page.goto(sourceUrl.get(page)!);
  await expect(DatabaseGridSelectors.grid(page)).toBeVisible();
  await expect(sourceTabs(page)).toHaveCount(0);
});

When('I duplicate the embedded grid', async ({ page }) => {
  const grid = originalGrid(page);

  await expect(async () => {
    const box = (await grid.boundingBox())!;

    await page.mouse.move(box.x + 24, box.y + 16);
    await expect(BlockSelectors.dragHandle(page)).toBeVisible({ timeout: 1000 });
  }).toPass();
  await BlockSelectors.dragHandle(page).click();
  await BlockSelectors.controlsMenuAction(page, 'duplicate').click();
  await expect(sourceTabs(copiedGrid(page))).toBeVisible({ timeout: 30000 });
});

When('I switch the copied grid to the source {string}', async ({ page }, name: string) => {
  await sourceTab(copiedGrid(page), name).click();
  await expect(sourceTab(copiedGrid(page), name)).toHaveAttribute('aria-pressed', 'true');
  await expect(dataRows(copiedGrid(page)).first()).toBeVisible();
});

When('I add one row to the copied grid', async ({ page }) => {
  await addRow(page, copiedGrid(page));
});

Then('the original grid shows the added row', async ({ page }) => {
  await expect(dataRows(originalGrid(page))).toHaveCount(countBeforeAddition.get(page)! + 1);
  await expectNoActiveFilters(originalGrid(page));
});

When('I filter the copied grid to rows with a name', async ({ page }) => {
  await addNameIsNotEmptyFilterToBlock(page, copiedGrid(page));
  await page.keyboard.press('Escape');
});

Then('the copied grid shows no rows', async ({ page }) => {
  await expect(dataRows(copiedGrid(page))).toHaveCount(0);
});

When('I remove the active source from the copied grid', async ({ page }) => {
  await removeActiveSource(page, copiedGrid(page));
  await expect(sourceTabs(copiedGrid(page))).toHaveCount(0);
});

Then('the original grid still has the source {string}', async ({ page }, name: string) => {
  await expect(embeddedGrids(page)).toHaveCount(2);
  await sourceTab(originalGrid(page), name).click();
  await expect(dataRows(originalGrid(page))).toHaveCount(countBeforeAddition.get(page)! + 1);
  await expect(sourceTabs(copiedGrid(page))).toHaveCount(0);
});

When('I duplicate the page with the embedded grid as {string}', async ({ page }, name: string) => {
  await renameCurrentPage(page, name);
  await duplicateCurrentPageViaHeader(page);
  await openCopiedPage(page, name);
  await expect(sourceTabs(page)).toBeVisible();
});

When('I filter the embedded grid to rows with a name', async ({ page }) => {
  await addNameIsNotEmptyFilterToBlock(page, originalGrid(page));
  await page.keyboard.press('Escape');
});

Then('the embedded grid shows no rows', async ({ page }) => {
  await expect(dataRows(originalGrid(page))).toHaveCount(0);
});
