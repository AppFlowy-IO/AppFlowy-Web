import { type APIRequestContext, expect, type Page, test } from '@playwright/test';

import { signInAndWaitForApp } from '../../support/auth-flow-helpers';
import { addFieldWithType, loginAndCreateGrid } from '../../support/field-type-helpers';
import { ensureRowCount, seedColumn } from '../../support/formula-test-helpers';
import { createDocumentPageAndNavigate } from '../../support/page-utils';
import { DatabaseGridSelectors, FieldType, PropertyMenuSelectors } from '../../support/selectors';
import { addSortByFieldName, closeSortMenu } from '../../support/sort-test-helpers';
import { generateRandomEmail } from '../../support/test-config';

const cellWith = (page: Page, fieldId: string, text: string) =>
  DatabaseGridSelectors.dataRowCellsForField(page, fieldId).filter({ hasText: new RegExp(`^${text}$`) });

/** A grid sorted by its Number column, which holds 10, 11, 12 and so on. */
async function createSortedGrid(page: Page, request: APIRequestContext, rowCount: number) {
  await loginAndCreateGrid(page, request, generateRandomEmail());
  const numberId = await addFieldWithType(page, FieldType.Number);
  const textId = await addFieldWithType(page, FieldType.RichText);

  // Tall enough to render every row while they are filled.
  await page.setViewportSize({ width: 1440, height: 1800 });
  await ensureRowCount(page, rowCount);
  await seedColumn(
    page,
    numberId,
    'Number',
    Array.from({ length: rowCount }, (_, index) => String(index + 10))
  );
  await addSortByFieldName(page, 'Number');
  await closeSortMenu(page);
  return { numberId, textId };
}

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
  const { numberId, textId } = await createSortedGrid(page, request, 32);
  const editNumber = async (from: string, to: string) => {
    await cellWith(page, numberId, from).click();
    await page.locator('.grid-row-cell textarea:visible').fill(to);
  };

  // Too short for the last rows.
  await page.setViewportSize({ width: 1440, height: 500 });
  await expect(cellWith(page, numberId, '41')).toHaveCount(0);

  await editNumber('11', '900');
  await page.keyboard.press('Escape');
  await expect(cellWith(page, numberId, '900')).toBeFocused();
  await expect(cellWith(page, numberId, '900')).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ArrowUp');
  await expect(cellWith(page, numberId, '41')).toBeFocused();

  await editNumber('41', '1');
  // The grid must render the moved row and focus its cell at once. Until then, a key would be lost.
  const focus = await page.evaluateHandle(() => {
    const seen = { isLost: false };
    const check = () => (seen.isLost ||= document.activeElement === document.body);

    new MutationObserver(() => queueMicrotask(check)).observe(document.body, { childList: true, subtree: true });
    return seen;
  });

  await page.keyboard.press('Tab');
  await expect(cellWith(page, numberId, '1')).toBeInViewport({ ratio: 1 });
  await expect(DatabaseGridSelectors.textCellEditor(page.locator('body'))).toBeFocused();
  expect(await focus.evaluate(({ isLost }) => isLost)).toBe(false);
  await page.keyboard.type('next');
  await page.keyboard.press('Enter');
  await expect(DatabaseGridSelectors.dataRowCellsForField(page, textId).first()).toHaveText('next');
});

// AppFlowy-Premium #1819
test('a Number cell opened with Tab stays closed after its number has moved the row', async ({ page, request }) => {
  const { numberId, textId } = await createSortedGrid(page, request, 24);
  const numbers = DatabaseGridSelectors.dataRowCellsForField(page, numberId);
  const texts = DatabaseGridSelectors.dataRowCellsForField(page, textId);
  const scroller = page.locator('.appflowy-scroll-container').first();

  await page.setViewportSize({ width: 1440, height: 500 });

  for (const [number, leave] of [
    ['10', 'Enter'],
    ['11', 'click'],
    ['12', 'Escape'],
  ]) {
    await expect(numbers.first()).toHaveText(number);
    await texts.first().click();
    await expect(DatabaseGridSelectors.textCellEditor(texts.first())).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(numbers.first().locator('textarea:visible')).toBeFocused();
    await page.keyboard.type('00');
    if (leave === 'click') await page.mouse.click(1420, 250);
    else await page.keyboard.press(leave);
    // The selection follows a moved row for a second.
    await page.waitForTimeout(1200);
    await expect(DatabaseGridSelectors.textCellEditor(page.locator('.grid-row-cell'))).toHaveCount(0);
    if (leave !== 'Escape') expect(await scroller.evaluate((element) => element.scrollTop)).toBe(0);
  }

  // Escape selects the cell, so it goes along with the row.
  await expect(cellWith(page, numberId, '1200')).toBeFocused();
  await expect(cellWith(page, numberId, '1200')).toBeInViewport({ ratio: 1 });
});

// AppFlowy-Premium #1819
test('the selection stays in sight with its row below a page cover and among high rows', async ({ page, request }) => {
  const { numberId, textId } = await createSortedGrid(page, request, 24);

  await seedColumn(
    page,
    textId,
    'Text',
    Array.from({ length: 24 }, (_, row) => Array.from({ length: 1 + (row % 5) * 3 }, (_, line) => `${line}`).join('\n'))
  );
  await page.evaluate((fieldId) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = window as any;
    const { activeViewId, databaseDoc } = win.__TEST_DATABASE_CONTEXT__;
    const settings = databaseDoc.getMap('data').get('database').get('views').get(activeViewId).get('field_settings');
    const setting = settings.get(fieldId) ?? settings.set(fieldId, new win.Y.Map());

    setting.set('wrap', true);
  }, textId);
  await page.locator('[data-view-meta-preview]').first().hover();
  await page.getByRole('button', { name: /^add cover$/i }).click();
  await page.waitForTimeout(1500);
  await page.setViewportSize({ width: 1440, height: 700 });

  for (const [from, to, key] of [
    // To the end, to a place that is rendered just below the window, and to the middle.
    ['10', '900', 'Escape'],
    ['11', '18.5', 'Escape'],
    ['12', '27.5', 'Escape'],
    ['13', '901', 'Tab'],
  ]) {
    // The grid then does not know yet how high the rows are.
    await page.reload();
    await expect(page.locator('.view-cover-actions')).toHaveCount(1, { timeout: 30000 });
    await cellWith(page, numberId, from).click({ timeout: 30000 });
    await page.locator('.grid-row-cell textarea:visible').fill(to);
    await page.keyboard.press(key);
    await page.waitForTimeout(1200);
    const moved = cellWith(page, numberId, to);

    if (key === 'Escape') await expect(moved).toBeFocused();
    else await expect(DatabaseGridSelectors.textCellEditor(page.locator('.grid-row-cell'))).toBeFocused();
    await expect(moved).toBeInViewport({ ratio: 1 });
  }
});

// AppFlowy-Premium #1819
test('a moved row is not covered by the column header and leaves scrolling to the user', async ({ page, request }) => {
  const { numberId } = await createSortedGrid(page, request, 40);
  const numbers = DatabaseGridSelectors.dataRowCellsForField(page, numberId);
  const moveTo = async (from: number, to: number) => {
    await cellWith(page, numberId, String(from)).click();
    await page.locator('.grid-row-cell textarea:visible').fill(String(to));
    await page.keyboard.press('Escape');
    await expect(cellWith(page, numberId, String(to))).toBeFocused();
  };

  await page.setViewportSize({ width: 1440, height: 500 });
  await page
    .locator('.appflowy-scroll-container')
    .first()
    .evaluate((element) => element.scrollTo({ top: 600 }));
  await page.waitForTimeout(500);
  // Of the rows in the window, the first ones are below the page header and the column header.
  const covered = await numbers.evaluateAll((cells) =>
    Number(cells.find((cell) => cell.getBoundingClientRect().top > 10)?.textContent)
  );

  await moveTo(covered + 6, covered - 0.5);
  await expect
    .poll(() =>
      cellWith(page, numberId, String(covered - 0.5)).evaluate((cell) => {
        const { left, top } = cell.getBoundingClientRect();

        return cell.contains(document.elementFromPoint(left + 5, top + 5));
      })
    )
    .toBe(true);

  // The selection follows a moved row for a second, but not against the user.
  await moveTo(covered + 5, covered + 3.5);
  await page.keyboard.press('Shift+Space');
  await page.waitForTimeout(1200);
  await expect(cellWith(page, numberId, String(covered + 3.5))).not.toBeInViewport();
});

// AppFlowy-Premium #1819
test('a number typed right after Tab is complete, although its row moves meanwhile', async ({ page, request }) => {
  const { numberId } = await createSortedGrid(page, request, 32);
  const secondId = await addFieldWithType(page, FieldType.Number);
  const second = DatabaseGridSelectors.dataRowCellsForField(page, secondId);

  await page.setViewportSize({ width: 1440, height: 500 });
  await cellWith(page, numberId, '11').click();
  await page.locator('.grid-row-cell textarea:visible').fill('900');
  // As on a slow computer: the row moves when the user is typing in the next cells already.
  await page.evaluate(() => {
    const requestFrame = window.requestAnimationFrame.bind(window);

    window.requestAnimationFrame = (callback) => window.setTimeout(() => requestFrame(callback), 500);
  });
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('-');
  await expect(cellWith(page, numberId, '900')).toBeInViewport({ ratio: 1 });
  await expect(second.last().locator('textarea:visible')).toBeFocused();
  await page.keyboard.type('12.5');
  await page.keyboard.press('Enter');
  await expect(second.last()).toHaveText('-12.5');
});

test('a number and a link stay in their open cell when the user scrolls it away', async ({ page, request }) => {
  await loginAndCreateGrid(page, request, generateRandomEmail());
  const numberId = await addFieldWithType(page, FieldType.Number);
  const linkId = await addFieldWithType(page, FieldType.URL);

  // Tall enough to render every row while they are added.
  await page.setViewportSize({ width: 1440, height: 1800 });
  await ensureRowCount(page, 40);
  await page.setViewportSize({ width: 1440, height: 500 });
  const nextRow = await DatabaseGridSelectors.dataRows(page).nth(1).getAttribute('data-testid');
  const scrollUntilNextRow = async (by: number, count: number) => {
    await page.mouse.move(700, 300);
    // Firefox scrolls by one window at most each time.
    await expect(async () => {
      await page.mouse.wheel(0, by);
      await expect(page.getByTestId(nextRow as string)).toHaveCount(count, { timeout: 500 });
    }).toPass();
  };

  for (const [fieldId, text] of [
    [numberId, '-12.5'],
    [linkId, 'appflowy.com'],
  ]) {
    const cell = DatabaseGridSelectors.dataRowCellsForField(page, fieldId).first();

    await cell.click();
    await expect(cell.locator('textarea:visible')).toBeFocused();
    await page.keyboard.type(text);
    await scrollUntilNextRow(3000, 0);
    // A click anywhere else leaves the cell and saves it.
    await page.mouse.click(1420, 250);
    await scrollUntilNextRow(-3000, 1);
    await expect(cell.locator('textarea')).toHaveCount(0);
    await expect(cell).toHaveText(text);
  }
});

test('an open cell that is off the screen does not take the focus from a search', async ({ page, request }) => {
  const { numberId, textId } = await createSortedGrid(page, request, 32);
  const rows = DatabaseGridSelectors.dataRows(page);
  const texts = DatabaseGridSelectors.dataRowCellsForField(page, textId);
  const search = page.getByTestId('database-actions-search-input');
  const changeNumber = async () => {
    await search.fill('11');
    await expect(rows).toHaveCount(1);
    await cellWith(page, numberId, '11').click();
    await page.locator('.grid-row-cell textarea:visible').fill('900');
    await page.keyboard.press('Tab');
    // The next cell is open, but the row does not match any more.
    await expect(rows).toHaveCount(0);
  };
  const searchFor900 = async () => {
    await search.fill('9');
    await expect(cellWith(page, numberId, '900')).toBeVisible();
    // The search result has been drawn, and an editor would have the focus by now.
    await page.waitForTimeout(500);
    await page.keyboard.type('00');
    await expect(search).toHaveValue('900');
    await expect(texts).toHaveText(['next']);
  };

  await page.setViewportSize({ width: 1440, height: 500 });
  await page.getByTestId('database-actions-search').click();
  await changeNumber();
  // Until the user goes on elsewhere, the cell comes back with its row.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(DatabaseGridSelectors.textCellEditor(texts.first())).toBeFocused();
  await page.keyboard.type('next');
  await page.keyboard.press('Enter');
  await expect(texts).toHaveText(['next']);

  await changeNumber();
  await searchFor900();

  await search.fill('');
  await page.mouse.move(700, 300);
  await expect(async () => {
    await page.mouse.wheel(0, 3000);
    await expect(cellWith(page, textId, 'next')).toBeInViewport({ ratio: 1, timeout: 500 });
  }).toPass();
  await cellWith(page, textId, 'next').click();
  await expect(DatabaseGridSelectors.textCellEditor(cellWith(page, textId, 'next'))).toBeFocused();
  await expect(async () => {
    await page.mouse.wheel(0, -3000);
    await expect(cellWith(page, textId, 'next')).toHaveCount(0, { timeout: 500 });
  }).toPass();
  // The empty search field has closed.
  await page.getByTestId('database-actions-search').click();
  await searchFor900();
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
