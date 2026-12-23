import { expect, test } from '@playwright/test';

import { waitForAtomicCreationCompletion } from '../../../support/atomic-creation-helpers';
import { signInAndWaitForApp } from '../../../support/auth-flow-helpers';
import {
  createDocumentPageAndNavigate,
  insertLinkedDatabaseViaSlash,
  renamePageByName,
} from '../../../support/page-utils';
import { AddPageSelectors, DatabaseGridSelectors } from '../../../support/selectors';
import { generateRandomEmail } from '../../../support/test-config';

test('adding a row in another embedded source leaves the original grid unchanged', async ({ page, request }) => {
  test.setTimeout(150000);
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

  await createGrid('Projects');
  await createGrid('Tasks');
  const doc = await createDocumentPageAndNavigate(page);

  await insertLinkedDatabaseViaSlash(page, doc, 'Projects');
  await expect(rows.first()).toBeVisible();
  const projectRows = await rows.count();

  await page.getByTestId('add-view-button').click();
  await page.getByText('Link another database', { exact: true }).click();
  await page.getByPlaceholder('Search databases').fill('Tasks');
  await page.getByTestId('link-source-option').filter({ hasText: 'Tasks' }).first().click();
  const tabs = page.getByTestId('database-source-tabs');
  const tasks = tabs.getByRole('button', { name: 'Tasks', exact: true });

  await expect(tasks).toHaveAttribute('aria-pressed', 'true');
  await expect(rows.first()).toBeVisible();
  const taskRows = await rows.count();

  await DatabaseGridSelectors.newRowButton(page).click();
  await expect(rows).toHaveCount(taskRows + 1);
  await page.keyboard.press('Escape');
  await tabs.getByRole('button', { name: 'Projects', exact: true }).click();
  await expect(rows).toHaveCount(projectRows);
  await page.reload();
  await expect(rows).toHaveCount(projectRows);
  await tasks.click();
  await expect(rows).toHaveCount(taskRows + 1);
  await tabs.getByRole('button', { name: 'Open original' }).click();
  await expect(tabs).toHaveCount(0);
  await expect(rows).toHaveCount(taskRows + 1);
});
