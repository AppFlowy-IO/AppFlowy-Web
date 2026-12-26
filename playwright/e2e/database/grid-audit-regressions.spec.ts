import { expect, test } from '@playwright/test';

import { signInAndWaitForApp } from '../../support/auth-flow-helpers';
import { addFieldWithType, loginAndCreateGrid } from '../../support/field-type-helpers';
import { ensureRowCount, seedColumn } from '../../support/formula-test-helpers';
import { createDocumentPageAndNavigate } from '../../support/page-utils';
import { DatabaseGridSelectors, FieldType, PropertyMenuSelectors } from '../../support/selectors';
import { addSortByFieldName, closeSortMenu } from '../../support/sort-test-helpers';
import { generateRandomEmail } from '../../support/test-config';

// AppFlowy-Premium #1819
test('Tab from a Number cell continues in the next cell of the same row', async ({ page, request }) => {
  await loginAndCreateGrid(page, request, generateRandomEmail());
  const numberId = await addFieldWithType(page, FieldType.Number);
  const textId = await addFieldWithType(page, FieldType.RichText);
  const rows = DatabaseGridSelectors.dataRows(page);
  const numbers = DatabaseGridSelectors.dataRowCellsForField(page, numberId);
  const texts = DatabaseGridSelectors.dataRowCellsForField(page, textId);

  await expect(rows).toHaveCount(3);
  const editNumber = async (row: number, value: string) => {
    await numbers.nth(row).click();
    await numbers.nth(row).locator('textarea:visible').fill(value);
  };

  for (const [row, typed] of [
    [2, 'q'],
    [1, 'm'],
  ] as const) {
    await editNumber(row, '75');
    await page.keyboard.press('Tab');
    await page.keyboard.type(typed);
    await page.keyboard.press('Enter');
    await expect(numbers.nth(row)).toHaveText('75');
    await expect(texts.nth(row)).toHaveText(typed);
    await expect(rows).toHaveCount(3);
  }

  // Shift+Tab goes back along the row. The + in a phone number opens the panel for linking pages.
  await texts.nth(2).click();
  await expect(DatabaseGridSelectors.textCellEditor(texts.nth(2))).toBeFocused();
  await page.keyboard.type(' +1 555');
  await expect(page.getByTestId('mention-panel')).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  await expect(numbers.nth(2).locator('textarea:visible')).toBeFocused();
  await page.keyboard.press('Enter');

  await page.waitForTimeout(1500);
  await page.reload();
  await expect(rows).toHaveCount(3, { timeout: 30000 });
  await expect(numbers.nth(2)).toHaveText('75');
  await expect(texts.nth(2)).toHaveText('q +1 555');
  await expect(texts.nth(1)).toHaveText('m');
});

// AppFlowy-Premium #1819
test('Escape in a Number cell saves the number as one step', async ({ page, request }) => {
  await loginAndCreateGrid(page, request, generateRandomEmail());
  const numberId = await addFieldWithType(page, FieldType.Number);
  const number = DatabaseGridSelectors.dataRowCellsForField(page, numberId).first();

  for (const value of ['42', '75']) {
    await number.click();
    await number.locator('textarea:visible').fill(value);
    await page.keyboard.press('Escape');
    await expect(number.locator('textarea')).toHaveCount(0);
    await expect(number).toHaveText(value);
    await expect(number).toBeFocused();
  }

  await page.keyboard.press('ControlOrMeta+z');
  await expect(number).toHaveText('42');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(number).toHaveText('75');
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(number).toHaveText('75', { timeout: 30000 });
});

// AppFlowy-Premium #1819
test('Escape and Tab stay in the row when the saved number moves it out of sight', async ({ page, request }) => {
  await loginAndCreateGrid(page, request, generateRandomEmail());
  const numberId = await addFieldWithType(page, FieldType.Number);
  const textId = await addFieldWithType(page, FieldType.RichText);
  const cell = (fieldId: string, text: RegExp) =>
    DatabaseGridSelectors.dataRowCellsForField(page, fieldId).filter({ hasText: text });
  const editNumber = async (from: RegExp, to: string) => {
    await cell(numberId, from).click();
    await page.locator('.grid-row-cell textarea:visible').fill(to);
  };

  // Tall enough to render every row while they are filled, then too short for the last ones.
  await page.setViewportSize({ width: 1440, height: 1800 });
  await ensureRowCount(page, 32);
  await seedColumn(
    page,
    numberId,
    'Number',
    Array.from({ length: 32 }, (_, index) => String(index + 10))
  );
  await addSortByFieldName(page, 'Number');
  await closeSortMenu(page);
  await page.setViewportSize({ width: 1440, height: 500 });
  await expect(cell(numberId, /^41$/)).toHaveCount(0);

  await editNumber(/^11$/, '900');
  await page.keyboard.press('Escape');
  await expect(cell(numberId, /^900$/)).toBeFocused();
  await expect(cell(numberId, /^900$/)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ArrowUp');
  await expect(cell(numberId, /^41$/)).toBeFocused();

  await editNumber(/^41$/, '1');
  await page.keyboard.press('Tab');
  await expect(cell(numberId, /^1$/)).toBeInViewport({ ratio: 1 });
  await expect(DatabaseGridSelectors.textCellEditor(page.locator('body'))).toBeFocused();
  await page.keyboard.type('next');
  await page.keyboard.press('Enter');
  await expect(DatabaseGridSelectors.dataRowCellsForField(page, textId).first()).toHaveText('next');
});

// AppFlowy-Premium #1805
test('Select All in the title of an embedded grid stays in the cell', async ({ page, request }) => {
  await signInAndWaitForApp(page, request, generateRandomEmail(), 0);
  const editor = page.locator(`#root #editor-${await createDocumentPageAndNavigate(page)}`);

  await editor.click({ position: { x: 200, y: 12 } });
  await page.keyboard.type('/grid', { delay: 60 });
  await page.getByTestId('slash-menu-grid').click();
  const title = DatabaseGridSelectors.dataRows(page).first().locator('.grid-row-cell[data-is-primary="true"]');
  const titleEditor = DatabaseGridSelectors.textCellEditor(title);

  // A new database opens in a dialog above the page.
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 30000 });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // The checkbox shows once the row itself has loaded.
  await expect(editor.locator('[data-testid^="checkbox-cell-"]').first()).toBeVisible({ timeout: 30000 });
  await title.click();
  await expect(titleEditor).toBeFocused();
  await page.keyboard.type('Inline record');
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('Inline record');

  await title.dblclick();
  await expect(titleEditor).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.waitForTimeout(400);
  await expect(titleEditor).toBeFocused();
  await page.keyboard.type('Replacement');
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('Replacement');
  // Enter went to the cell, not to the document around it.
  await expect(editor.locator('[data-block-type="paragraph"]')).toHaveCount(0);
});

// AppFlowy-Premium #1805
test('deleting a row does not claim that it cannot be undone, and Undo brings all of it back', async ({
  page,
  request,
}) => {
  await loginAndCreateGrid(page, request, generateRandomEmail());
  const numbers = DatabaseGridSelectors.dataRowCellsForField(page, await addFieldWithType(page, FieldType.Number));
  const rows = DatabaseGridSelectors.dataRows(page);
  const ids = () => rows.evaluateAll((all) => all.map((row) => row.getAttribute('data-testid')));

  await expect(rows).toHaveCount(3);
  await numbers.first().click();
  await numbers.first().locator('textarea:visible').fill('42');
  await page.keyboard.press('Enter');
  await expect(numbers.first()).toHaveText('42');
  const before = await ids();

  await rows.first().hover();
  await page.getByTestId('row-accessory-button').first().click();
  await page.getByTestId('row-menu-delete').click();
  const confirm = page.getByTestId('delete-row-confirm-button');

  await expect(confirm).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('Are you sure you want to delete 1 row?');
  await expect(page.getByRole('dialog')).not.toContainText('cannot be undone');
  await confirm.click();
  await expect(rows).toHaveCount(2);
  await page.keyboard.press('ControlOrMeta+z');

  for (const reload of [false, true]) {
    if (reload) {
      // Saving is not awaited anywhere the user could see it.
      await page.waitForTimeout(2000);
      await page.reload();
    }

    await expect.poll(ids, { timeout: 30000 }).toEqual(before);
    await expect(numbers.first()).toHaveText('42');
  }
});

// AppFlowy-Premium #1805
test('the number format menu names the Chilean peso correctly', async ({ page, request }) => {
  await loginAndCreateGrid(page, request, generateRandomEmail());
  const numberId = await addFieldWithType(page, FieldType.Number);

  await page.getByTestId(`grid-field-header-${numberId}`).last().click({ force: true });
  await PropertyMenuSelectors.editPropertyMenuItem(page).click();
  // The format submenu is named after the current format.
  await page.getByRole('menuitem', { name: 'Number', exact: true }).hover();
  const peso = page.getByText(/Ch\w+ peso/);

  await peso.scrollIntoViewIfNeeded();
  await expect(peso).toHaveText('Chilean peso');
});
