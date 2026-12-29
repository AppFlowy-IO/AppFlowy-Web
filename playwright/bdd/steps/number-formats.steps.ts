import { expect, type Locator, type Page, test } from '@playwright/test';
import { createBdd, type DataTable } from 'playwright-bdd';

import { CalculationType } from '../../../src/application/database-yjs/database.type';
import {
  addFieldWithType,
  changeFieldTypeById,
  FieldType,
  loginAndCreateGrid,
  typeTextIntoCell,
} from '../../support/field-type-helpers';
import { addFilterByFieldName, enterFilterText } from '../../support/filter-test-helpers';
import { chooseCalculation } from '../../support/formula-test-helpers';
import { DatabaseFilterSelectors, DatabaseGridSelectors, PropertyMenuSelectors } from '../../support/selectors';
import { generateRandomEmail, setupPageErrorHandling } from '../../support/test-config';

const { Given, When, Then } = createBdd();
const fieldIds = new WeakMap<Page, string>();

function numberFieldId(page: Page): string {
  const fieldId = fieldIds.get(page);

  if (!fieldId) throw new Error('Create the grid with a Number property first');
  return fieldId;
}

const numberCell = (page: Page, row: number) =>
  DatabaseGridSelectors.dataRowCellsForField(page, numberFieldId(page)).nth(row - 1);
const numberEditor = (page: Page) =>
  DatabaseGridSelectors.dataRowCellsForField(page, numberFieldId(page)).locator('textarea:visible');

async function openNumberCell(page: Page, row: number) {
  await numberCell(page, row).click();
  await expect(numberEditor(page)).toBeFocused();
}

async function enterNumber(page: Page, row: number, text: string) {
  await openNumberCell(page, row);
  await numberEditor(page).fill(text);
  await page.keyboard.press('Enter');
}

/** Opens the property menu as a person does, and picks the format by its name. */
async function chooseNumberFormat(page: Page, format: string) {
  await page
    .getByTestId(`grid-field-header-${numberFieldId(page)}`)
    .last()
    .click({ force: true });
  await PropertyMenuSelectors.editPropertyMenuItem(page).click();
  const menus = page.getByRole('menu');
  // The submenu is named after the current format, and stands below the property type.
  const formats = menus.last().getByRole('menuitem', { expanded: false }).last();

  await formats.hover();
  const search = page.getByRole('menu').last().getByRole('textbox');

  await search.fill(format);
  await page.getByRole('menu').last().getByRole('menuitem', { name: format, exact: true }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
}

Given('a grid with a Number property', async ({ page, request }) => {
  setupPageErrorHandling(page);
  await loginAndCreateGrid(page, request, generateRandomEmail());
  fieldIds.set(page, await addFieldWithType(page, FieldType.Number));
});

When('I choose the number format {string}', async ({ page }, format: string) => {
  await chooseNumberFormat(page, format);
});

When('I open the number cell of row {int}', async ({ page }, row: number) => {
  await openNumberCell(page, row);
});

When('I enter {string} in the number cell of row {int}', async ({ page }, text: string, row: number) => {
  await enterNumber(page, row, text);
});

When('I type {string} in the number cell of row {int} and press Escape', async ({ page }, text: string, row: number) => {
  await openNumberCell(page, row);
  await numberEditor(page).fill(text);
  await page.keyboard.press('Escape');
});

When('I change the property to Text and write', async ({ page }, table: DataTable) => {
  await changeFieldTypeById(page, numberFieldId(page), FieldType.RichText);
  for (const [row, [text]] of table.raw().entries()) await typeTextIntoCell(page, numberFieldId(page), row, text);
});

When('I change the property to Number', async ({ page }) => {
  await changeFieldTypeById(page, numberFieldId(page), FieldType.Number);
});

Then('the number cells show', async ({ page }, table: DataTable) => {
  for (const [row, [text]] of table.raw().entries()) await expect(numberCell(page, row + 1)).toHaveText(text);
});

Then('the number cell of row {int} shows {string}', async ({ page }, row: number, text: string) => {
  await expect(numberEditor(page)).toHaveCount(0);
  await expect(numberCell(page, row)).toHaveText(text);
});

Then('the number editor holds {string}', async ({ page }, text: string) => {
  await expect(numberEditor(page)).toHaveValue(text);
  await page.keyboard.press('Escape');
  await expect(numberEditor(page)).toHaveCount(0);
});

Then('the sum of the numbers reads {string}', async ({ page }, text: string) => {
  await chooseCalculation(page, numberFieldId(page), CalculationType.Sum);
  await expect(page.getByTestId(`grid-calculate-cell-${numberFieldId(page)}`).last()).toContainText(text);
});

Then(
  'the number formats write rows {int} and {int} like this',
  async ({ page }, first: number, second: number, table: DataTable) => {
    const rows = table.hashes();

    // Each format is chosen in the menu.
    test.setTimeout(test.info().timeout + rows.length * 5_000);
    for (const { format, ...texts } of rows) {
      await chooseNumberFormat(page, format);
      await expect(numberCell(page, first), format).toHaveText(texts[`row ${first}`]);
      await expect(numberCell(page, second), format).toHaveText(texts[`row ${second}`]);
    }
  }
);

Then('the number cell of row {int} reads these texts', async ({ page }, row: number, table: DataTable) => {
  for (const { text, shown, edited } of table.hashes()) {
    await enterNumber(page, row, text);
    await expect(numberCell(page, row), text).toHaveText(shown);
    await openNumberCell(page, row);
    await expect(numberEditor(page), text).toHaveValue(edited);
    await page.keyboard.press('Escape');
    await expect(numberEditor(page)).toHaveCount(0);
  }
});

async function addNumberFilter(page: Page) {
  // The property is named after its format, until a person names it.
  const header = page.getByTestId(`grid-field-header-${numberFieldId(page)}`).last();

  await addFilterByFieldName(page, (await header.innerText()).trim());
}

When('I filter the numbers for {string}', async ({ page }, text: string) => {
  await addNumberFilter(page);
  await enterFilterText(page, text);
});

async function typeInFilter(value: Locator, text: string) {
  await value.clear();
  await value.pressSequentially(text);
  // The field saves the value a moment after the last key.
  await value.page().waitForTimeout(1500);
}

When('I type {string} in a new number filter', async ({ page }, text: string) => {
  await addNumberFilter(page);
  await typeInFilter(DatabaseFilterSelectors.filterInput(page), text);
});

When('I type {string} in the advanced filter', async ({ page }, text: string) => {
  await DatabaseFilterSelectors.advancedFiltersBadge(page).click();
  await typeInFilter(page.getByTestId('advanced-filter-number-input'), text);
});

Then('{string} is the only number in the grid, also after a reload', async ({ page }, text: string) => {
  const numbers = DatabaseGridSelectors.dataRowCellsForField(page, numberFieldId(page));

  await expect(numbers).toHaveText([text]);
  await page.reload();
  await expect(numbers).toHaveText([text], { timeout: 30_000 });
});

Then('the number filter holds {string}', async ({ page }, text: string) => {
  await DatabaseFilterSelectors.filterCondition(page).click();
  await expect(DatabaseFilterSelectors.filterInput(page)).toHaveValue(text);
});
