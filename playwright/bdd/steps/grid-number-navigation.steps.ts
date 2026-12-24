import { expect, type Page } from '@playwright/test';
import { createBdd, type DataTable } from 'playwright-bdd';

import { addFieldWithType, FieldType } from '../../support/field-type-helpers';
import { generateRandomEmail, loginAndCreateGrid, setupFilterTest } from '../../support/filter-test-helpers';
import { DatabaseGridSelectors, GridFieldSelectors, PropertyMenuSelectors } from '../../support/selectors';

const { Given, When, Then } = createBdd();
const fields = new WeakMap<Page, { numberId: string; textId: string }>();

function cells(page: Page) {
  const ids = fields.get(page);

  if (!ids) throw new Error('Create the navigation grid first');
  const numbers = DatabaseGridSelectors.dataRowCellsForField(page, ids.numberId);
  const right = DatabaseGridSelectors.dataRowCellsForField(page, ids.textId).nth(1);

  return { numbers, right, textId: ids.textId };
}

Given(
  'a narrow grid with {int} above {int} and {string} to its right',
  async ({ page, request }, above: number, current: number, label: string) => {
    setupFilterTest(page);
    await loginAndCreateGrid(page, request, generateRandomEmail());
    const numberId = await addFieldWithType(page, FieldType.Number);
    const textId = await addFieldWithType(page, FieldType.RichText);

    fields.set(page, { numberId, textId });
    const { numbers, right } = cells(page);

    for (const [index, value] of [above, current].entries()) {
      const cell = numbers.nth(index);

      await cell.click();
      await cell.locator('textarea:visible').fill(String(value));
      await page.keyboard.press('Enter');
      await expect(cell).toHaveText(String(value));
    }

    await right.click();
    await DatabaseGridSelectors.textCellEditor(right).fill(label);
    await page.keyboard.press('Enter');
    await expect(right).toContainText(label);
    await page.setViewportSize({ width: 780, height: 500 });
  }
);

When('I open the adjacent property menu, scroll to its last action and press Escape', async ({ page }) => {
  // Both headers can be mounted. Only the active copy owns the property menu.
  const header = page
    .locator('.grid-row-cell:has(button[aria-haspopup="menu"])')
    .locator(GridFieldSelectors.fieldHeader(page, cells(page).textId));
  const menu = page.getByRole('menu');

  await header.hover();
  await expect(header).toHaveAccessibleDescription('Text');
  await header.click();
  await expect(PropertyMenuSelectors.editPropertyMenuItem(page)).toBeVisible();
  await expect(menu.getByRole('textbox')).toBeFocused();
  await menu.hover();
  await page.mouse.wheel(0, 500);
  await expect(menu.getByRole('menuitem').last()).toBeInViewport({ ratio: 0.95 });
  await page.keyboard.press('Escape');
  await expect(PropertyMenuSelectors.editPropertyMenuItem(page)).toBeHidden();
});

When('I dismiss the editor for {int} with Escape', async ({ page }, value: number) => {
  const cell = cells(page).numbers.nth(1);
  const input = cell.locator('textarea:visible');

  await expect(cell).toHaveText(String(value));
  await cell.click();
  await expect(input).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(input).toHaveCount(0);
});

async function expectSelectedCell(page: Page, value: string) {
  const { numbers, right } = cells(page);
  const selected = numbers.or(right).filter({ hasText: value });

  await expect(selected).toHaveText(value);
  await expect(selected).toBeFocused();
  await expect(selected.locator('textarea:visible, [contenteditable=true]')).toHaveCount(0);
}

Then('the selected grid cell is {string}', async ({ page }, value: string) => {
  await expectSelectedCell(page, value);
});

Then('the following keys move focus without opening a cell editor', async ({ page }, sequence: DataTable) => {
  for (const { key, value } of sequence.hashes()) {
    await page.keyboard.press(key);
    await expectSelectedCell(page, value);
  }
});

When('I replace the selected number with {string} and cancel with Escape', async ({ page }, draft: string) => {
  const input = cells(page).numbers.locator('textarea:visible');

  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
  await input.fill(draft);
  await page.keyboard.press('Escape');
  await expect(input).toHaveCount(0);
});
