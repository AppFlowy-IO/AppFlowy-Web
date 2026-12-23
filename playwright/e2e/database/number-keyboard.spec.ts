import { expect, test } from '@playwright/test';

import { generateRandomEmail, loginAndCreateGrid, setupFilterTest } from '../../support/filter-test-helpers';
import { addFieldWithType, FieldType } from '../../support/field-type-helpers';
import { DatabaseGridSelectors, GridFieldSelectors, PropertyMenuSelectors } from '../../support/selectors';

test('Escape leaves the Number cell selected for arrow navigation, including after a property menu', async ({
  page,
  request,
}) => {
  setupFilterTest(page);
  await loginAndCreateGrid(page, request, generateRandomEmail());
  const numberId = await addFieldWithType(page, FieldType.Number);
  const textId = await addFieldWithType(page, FieldType.RichText);
  const numbers = DatabaseGridSelectors.dataRowCellsForField(page, numberId);
  const current = numbers.nth(1);
  const right = DatabaseGridSelectors.dataRowCellsForField(page, textId).nth(1);
  const input = current.locator('textarea:visible');

  for (const [index, value] of ['0', '49'].entries()) {
    const cell = numbers.nth(index);
    await cell.click();
    await cell.locator('textarea:visible').fill(value);
    await page.keyboard.press('Enter');
    await expect(cell).toContainText(value);
  }
  await right.click();
  await DatabaseGridSelectors.textCellEditor(right).fill('Birch');
  await page.keyboard.press('Enter');
  await expect(right).toContainText('Birch');
  await page.setViewportSize({ width: 780, height: 500 });

  for (const afterMenu of [false, true]) {
    if (afterMenu) {
      await GridFieldSelectors.fieldHeader(page, textId).filter({ visible: true }).first().click();
      await expect(PropertyMenuSelectors.editPropertyMenuItem(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(PropertyMenuSelectors.editPropertyMenuItem(page)).toBeHidden();
    }

    await current.click();
    await expect(input).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(input).toHaveCount(0);
    await expect(current).toBeFocused();
    for (const [key, destination] of [
      ['ArrowRight', right],
      ['ArrowLeft', current],
      ['ArrowUp', numbers.first()],
      ['ArrowDown', current],
    ] as const) {
      await page.keyboard.press(key);
      await expect(destination).toBeFocused();
      await expect(destination.locator('textarea:visible, [contenteditable=true]')).toHaveCount(0);
    }
    await page.keyboard.press('Enter');
    await expect(input).toBeFocused();
    await input.fill('999');
    await page.keyboard.press('Escape');
    await expect(current).toBeFocused();
    await expect(current).toContainText('49');
  }
});
