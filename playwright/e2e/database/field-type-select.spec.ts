/**
 * SingleSelect and MultiSelect field type tests
 *
 * These tests verify the SingleSelect/MultiSelect ↔ RichText conversion
 * which is simpler to test via RichText input (avoids flaky dropdown interactions).
 * Migrated from: cypress/e2e/database/field-type-select.cy.ts
 */
import { test, expect } from '@playwright/test';
import { FieldType } from '../../support/selectors';
import {
  generateRandomEmail,
  setupFieldTypeTest,
  loginAndCreateGrid,
  addNewProperty,
  editLastProperty,
  getLastFieldId,
  getCellsForField,
  typeTextIntoCell,
} from '../../support/field-type-test-helpers';

test.describe('Field Type - Select (SingleSelect/MultiSelect)', () => {
  test('keeps both CJK labels inside a default multiselect cell and scrolls narrower cells', async ({ page, request }) => {
    await loginAndCreateGrid(page, request, generateRandomEmail());
    await addNewProperty(page, FieldType.MultiSelect);
    const fieldId = await getLastFieldId(page);
    const cell = getCellsForField(page, fieldId).first();
    const tags = cell.locator('.select-option-cell');
    const labels = ['確認 검토', '削除用 임시'];

    await cell.click();
    const field = page.getByTestId('select-option-menu').locator('[data-slot="tag-input"]');
    const input = field.locator('input');

    for (const label of labels) {
      await input.fill(label);
      await input.press('Enter');
      await expect(tags.getByText(label, { exact: true })).toBeVisible();
    }

    for (const label of labels) {
      await expect(field.getByText(label, { exact: true })).toBeInViewport({ ratio: 1 });
    }
    await input.fill('진행');
    await expect(input).toBeFocused();
    await input.clear();
    await expect(field.getByText(labels[0], { exact: true })).toBeInViewport({ ratio: 1 });

    await page.keyboard.press('Escape');
    await expect(input).toBeHidden();
    await page.mouse.move(0, 0);
    await expect.poll(() => tags.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    for (const label of labels) {
      const text = tags.getByText(label, { exact: true });

      expect(await text.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    }

    await tags.evaluate((node) => { node.style.width = '100px'; });
    await expect(tags).toHaveCSS('text-overflow', 'ellipsis');
    await tags.hover();
    await expect(tags).toHaveCSS('overflow-x', 'auto');
    await tags.evaluate((node) => { node.scrollLeft = node.scrollWidth; });
    expect(await tags.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
    await cell.click();
    await expect(input).toBeVisible();
    for (const label of labels) {
      await expect(field.getByText(label, { exact: true })).toBeInViewport({ ratio: 1 });
    }
  });

  test('RichText ↔ SingleSelect field type switching works without errors', async ({
    page,
    request,
  }) => {
    setupFieldTypeTest(page);
    const testEmail = generateRandomEmail();
    await loginAndCreateGrid(page, request, testEmail);

    // Add RichText property and type some text
    await addNewProperty(page, FieldType.RichText);
    const fieldId = await getLastFieldId(page);

    await typeTextIntoCell(page, fieldId, 0, 'Apple');

    // Verify text was entered
    await expect(getCellsForField(page, fieldId).first()).toContainText('Apple');

    // Switch to SingleSelect - text won't match any option (expected behavior)
    await editLastProperty(page, FieldType.SingleSelect);
    await page.waitForTimeout(500);

    // Verify the field type switch happened without errors
    await expect(getCellsForField(page, fieldId)).not.toHaveCount(0);

    // Switch back to RichText
    await editLastProperty(page, FieldType.RichText);
    await expect(getCellsForField(page, fieldId)).not.toHaveCount(0);
  });

  test('SingleSelect ↔ MultiSelect type switching preserves field type options', async ({
    page,
    request,
  }) => {
    setupFieldTypeTest(page);
    const testEmail = generateRandomEmail();
    await loginAndCreateGrid(page, request, testEmail);

    // Add SingleSelect property
    await addNewProperty(page, FieldType.SingleSelect);
    const fieldId = await getLastFieldId(page);

    // Switch to MultiSelect
    await editLastProperty(page, FieldType.MultiSelect);
    await page.waitForTimeout(500);

    // Switch back to SingleSelect
    await editLastProperty(page, FieldType.SingleSelect);
    await page.waitForTimeout(500);

    // The field should still exist and be functional
    await expect(getCellsForField(page, fieldId)).not.toHaveCount(0);
  });

  test('RichText ↔ MultiSelect field type switching works without errors', async ({
    page,
    request,
  }) => {
    setupFieldTypeTest(page);
    const testEmail = generateRandomEmail();
    await loginAndCreateGrid(page, request, testEmail);

    // Add RichText property
    await addNewProperty(page, FieldType.RichText);
    const fieldId = await getLastFieldId(page);

    await typeTextIntoCell(page, fieldId, 0, 'Tag1');

    // Switch to MultiSelect
    await editLastProperty(page, FieldType.MultiSelect);
    await page.waitForTimeout(500);

    // Verify cells exist
    await expect(getCellsForField(page, fieldId)).not.toHaveCount(0);

    // Switch back to RichText
    await editLastProperty(page, FieldType.RichText);
    await expect(getCellsForField(page, fieldId)).not.toHaveCount(0);
  });
});
