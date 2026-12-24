import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { waitForAtomicCreationCompletion } from '../../support/atomic-creation-helpers';
import { signInAndWaitForApp } from '../../support/auth-flow-helpers';
import { createDocumentPageAndNavigate, insertLinkedDatabaseViaSlash, renamePageByName } from '../../support/page-utils';
import { AddPageSelectors, DatabaseGridSelectors } from '../../support/selectors';
import { generateRandomEmail } from '../../support/test-config';

const { Given, When, Then } = createBdd();
const originalRowCount = new WeakMap<Page, number>();
const countBeforeAddition = new WeakMap<Page, number>();

const documentUrl = new WeakMap<Page, string>();
const sourceUrl = new WeakMap<Page, string>();

function sourceTabs(page: Page) {
  return page.getByTestId('database-source-tabs');
}

function sourceTab(page: Page, name: string) {
  return sourceTabs(page).getByRole('button', { name, exact: true });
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
  const rows = DatabaseGridSelectors.dataRows(page);
  const count = await rows.count();

  countBeforeAddition.set(page, count);
  await DatabaseGridSelectors.newRowButton(page).click();
  await expect(rows).toHaveCount(count + 1);
  await page.keyboard.press('Escape');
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
  const remove = sourceTabs(page).getByRole('button', { name: 'Remove source', exact: true });

  await expect(remove).toBeVisible();
  await remove.click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toContainText('The original database and its rows will remain unchanged.');
  await dialog.getByRole('button', { name: 'Remove source' }).click();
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
