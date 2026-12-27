import { expect, type JSHandle, type Page } from '@playwright/test';
import { createBdd, type DataTable } from 'playwright-bdd';

import { insertInlineGridViaSlash } from '../../support/duplicate-test-helpers';
import { addFieldWithType, loginAndCreateGrid } from '../../support/field-type-helpers';
import {
  addFilterByFieldName,
  changeFilterCondition,
  deleteFilter,
  NumberFilterCondition,
} from '../../support/filter-test-helpers';
import { ensureRowCount, seedColumn } from '../../support/formula-test-helpers';
import { getActiveRowIds } from '../../support/gallery-test-helpers';
import { currentViewIdFromUrl } from '../../support/page-utils';
import { appendRowToCurrentDatabaseDirect, waitForDatabaseTestContext } from '../../support/relation-test-helpers';
import { DatabaseGridSelectors, FieldType } from '../../support/selectors';
import { addSortByFieldName, closeSortMenu } from '../../support/sort-test-helpers';
import { generateRandomEmail } from '../../support/test-config';

const { Given, When, Then } = createBdd();
const SET = { tags: '@grid-moved-row' };

interface State {
  numberId: string;
  /** The column to the right of the numbers. */
  nextId: string;
  secondNumberId?: string;
  /** Whether the page has had no focused element since the last change of a number. */
  focus?: JSHandle<{ isLost: boolean }>;
  /** The first number that the user can see, and which the column header covers. */
  covered: number;
  moved: string;
}

const states = new WeakMap<Page, State>();

function stateOf(page: Page): State {
  const state = states.get(page);

  if (!state) throw new Error('Create the grid first');
  return state;
}

const cellsOf = (page: Page, fieldId: string) => DatabaseGridSelectors.dataRowCellsForField(page, fieldId);
const exactly = (text: string) => new RegExp(`^${text.replace('.', '\\.')}$`);
const cellWith = (page: Page, fieldId: string, text: string) =>
  cellsOf(page, fieldId).filter({ hasText: exactly(text) });
const numberCell = (page: Page, number: number | string) => cellWith(page, stateOf(page).numberId, String(number));

/** The cell of another column in the row with this number. */
function cellNextTo(page: Page, number: number, fieldId = stateOf(page).nextId) {
  const cell = (id: string) => page.locator(`.grid-row-cell[data-column-id="${id}"]`);
  const numberInRow = cell(stateOf(page).numberId).filter({ hasText: exactly(String(number)) });

  return DatabaseGridSelectors.dataRows(page).filter({ has: numberInRow }).locator(cell(fieldId));
}

const openInput = (page: Page) => page.locator('.grid-row-cell textarea:visible');
const openText = (page: Page) => DatabaseGridSelectors.textCellEditor(page.locator('.grid-row-cell'));
const searchField = (page: Page) => page.getByTestId('database-actions-search-input');
const scroller = (page: Page) => page.locator('.appflowy-scroll-container').first();
/** The selection follows a moved row for a second. */
const waitUntilFollowed = (page: Page) => page.waitForTimeout(1200);

/** Something that is not a cell. */
const clickElsewhere = (page: Page) => page.mouse.click(1420, 250);

async function changeNumber(page: Page, from: number | string, to: number | string, key: string) {
  await numberCell(page, from).click({ timeout: 30000 });
  await openInput(page).fill(String(to));
  // The grid must render the moved row and focus its cell at once. Until then, a key would be lost.
  stateOf(page).focus = await page.evaluateHandle(() => {
    const seen = { isLost: false };
    const check = () => (seen.isLost ||= document.activeElement === document.body);

    new MutationObserver(() => queueMicrotask(check)).observe(document.body, { childList: true, subtree: true });
    return seen;
  });
  await page.keyboard.press(key);
}

async function openSearch(page: Page) {
  // An empty search field closes when it loses the focus.
  if (!(await searchField(page).isVisible())) await page.getByTestId('database-actions-search').click();
}

/** Gives the rows the numbers from `first` up, and sorts by them. */
async function sortByNumbers(page: Page, rowCount: number, first: number) {
  await seedColumn(
    page,
    stateOf(page).numberId,
    'Number',
    Array.from({ length: rowCount }, (_, index) => String(index + first))
  );
  await addSortByFieldName(page, 'Number');
  await closeSortMenu(page);
}

/** Firefox scrolls by one window at most each time. */
async function scrollUntil(page: Page, by: number, isThere: () => Promise<void>) {
  await page.mouse.move(700, 300);
  await expect(async () => {
    await page.mouse.wheel(0, by);
    await isThere();
  }).toPass();
}

Given(
  'a grid of {int} rows sorted by their numbers from {int} up',
  SET,
  async ({ page, request }, rowCount: number, first: number) => {
    await loginAndCreateGrid(page, request, generateRandomEmail());
    const numberId = await addFieldWithType(page, FieldType.Number);
    const nextId = await addFieldWithType(page, FieldType.RichText);

    states.set(page, { numberId, nextId, covered: 0, moved: '' });
    // Tall enough to render every row while they are filled.
    await page.setViewportSize({ width: 1440, height: 1800 });
    await ensureRowCount(page, rowCount);
    await sortByNumbers(page, rowCount, first);
  }
);

Given(
  'it has an embedded grid of {int} rows sorted by their numbers from {int} up',
  SET,
  async ({ page }, rowCount: number, first: number) => {
    await insertInlineGridViaSlash(page, currentViewIdFromUrl(page));
    await waitForDatabaseTestContext(page);
    const numberId = await addFieldWithType(page, FieldType.Number);
    const nextId = await addFieldWithType(page, FieldType.RichText);

    states.set(page, { numberId, nextId, covered: 0, moved: '' });
    // A row that is added with the button would raise the number of rows that the grid shows.
    for (let count = (await getActiveRowIds(page)).length; count < rowCount; count++) {
      await appendRowToCurrentDatabaseDirect(page, `Row ${count + 1}`);
    }

    await sortByNumbers(page, rowCount, first);
  }
);

Given('a grid of {int} rows with a Number and a URL column', SET, async ({ page, request }, rowCount: number) => {
  await loginAndCreateGrid(page, request, generateRandomEmail());
  const numberId = await addFieldWithType(page, FieldType.Number);
  const nextId = await addFieldWithType(page, FieldType.URL);

  states.set(page, { numberId, nextId, covered: 0, moved: '' });
  await page.setViewportSize({ width: 1440, height: 1800 });
  await ensureRowCount(page, rowCount);
});

Given('the window has room for the first rows only', SET, async ({ page }) => {
  const rowCount = await DatabaseGridSelectors.dataRows(page).count();

  await page.setViewportSize({ width: 1440, height: 500 });
  await expect.poll(() => DatabaseGridSelectors.dataRows(page).count()).toBeLessThan(rowCount);
});

Given('a second Number column', SET, async ({ page }) => {
  stateOf(page).secondNumberId = await addFieldWithType(page, FieldType.Number);
});

Given('a filter shows only the rows without a number', SET, async ({ page }) => {
  await addFilterByFieldName(page, 'Number');
  await changeFilterCondition(page, NumberFilterCondition.NumberIsEmpty);
  await page.keyboard.press('Escape');
});

Given('the rows have texts of up to {int} lines', SET, async ({ page }, highest: number) => {
  const { nextId } = stateOf(page);
  const rowCount = await DatabaseGridSelectors.dataRows(page).count();

  await seedColumn(
    page,
    nextId,
    'Text',
    Array.from({ length: rowCount }, (_, row) =>
      Array.from({ length: 1 + ((row % 5) * (highest - 1)) / 4 }, (_, line) => `${line}`).join('\n')
    )
  );
  await page.evaluate((fieldId) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = window as any;
    const { activeViewId, databaseDoc } = win.__TEST_DATABASE_CONTEXT__;
    const settings = databaseDoc.getMap('data').get('database').get('views').get(activeViewId).get('field_settings');
    const setting = settings.get(fieldId) ?? settings.set(fieldId, new win.Y.Map());

    setting.set('wrap', true);
  }, nextId);
});

Given('the page has a cover', SET, async ({ page }) => {
  await page.locator('[data-view-meta-preview]').first().hover();
  await page.getByRole('button', { name: /^add cover$/i }).click();
  await page.waitForTimeout(1500);
  await page.setViewportSize({ width: 1440, height: 700 });
});

When(
  'I change the number {float} to {float} and press {word}',
  SET,
  async ({ page }, from: number, to: number, key: string) => {
    await changeNumber(page, from, to, key);
  }
);

When('I press ArrowUp', SET, async ({ page }) => {
  await page.keyboard.press('ArrowUp');
});

When('I type {string} and press Enter', SET, async ({ page }, text: string) => {
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
});

When(
  'I type {string} next to the first number, and the row gets the number {int} meanwhile',
  SET,
  async ({ page }, text: string, number: number) => {
    const { numberId, nextId } = stateOf(page);

    await cellsOf(page, nextId).first().click();
    await openInput(page).fill(text);
    await seedColumn(page, numberId, 'Number', [String(number)]);
  }
);

When('I delete the filter', SET, async ({ page }) => {
  await deleteFilter(page);
});

When('I open the text next to the number {int}', SET, async ({ page }, number: number) => {
  await cellNextTo(page, number).click({ position: { x: 20, y: 10 } });
  await expect(openText(page)).toBeFocused();
});

When('I open the number {int}', SET, async ({ page }, number: number) => {
  await scroller(page).evaluate((element) => element.scrollTo({ top: 0 }));
  await numberCell(page, number).click();
  await expect(openInput(page)).toBeFocused();
});

When(
  /^I open the first number with Shift\+Tab, add "([^"]+)" and (press Enter|press Escape|click elsewhere)$/,
  SET,
  async ({ page }, digits: string, leave: string) => {
    const { numberId, nextId } = stateOf(page);
    const text = cellsOf(page, nextId).first();
    const input = cellsOf(page, numberId).first().locator('textarea:visible');

    await text.click();
    await expect(DatabaseGridSelectors.textCellEditor(text)).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(input).toBeFocused();
    await page.keyboard.type(digits);
    if (leave === 'click elsewhere') await clickElsewhere(page);
    else await page.keyboard.press(leave.replace('press ', ''));
  }
);

When('I scroll until the column header covers some rows', SET, async ({ page }) => {
  await scroller(page).evaluate((element) => element.scrollTo({ top: 600 }));
  await page.waitForTimeout(500);
  // Of the rows in the window, the first ones are below the page header and the column header.
  stateOf(page).covered = await cellsOf(page, stateOf(page).numberId).evaluateAll((cells) =>
    Number(cells.find((cell) => cell.getBoundingClientRect().top > 10)?.textContent)
  );
});

When('I change a number so that its row moves to where the column header covers it', SET, async ({ page }) => {
  const state = stateOf(page);

  state.moved = String(state.covered - 0.5);
  await changeNumber(page, state.covered + 6, state.moved, 'Escape');
  await expect(numberCell(page, state.moved)).toBeFocused();
});

When('I change another number and scroll on with Shift+Space', SET, async ({ page }) => {
  const state = stateOf(page);

  state.moved = String(state.covered + 3.5);
  await changeNumber(page, state.covered + 5, state.moved, 'Escape');
  await expect(numberCell(page, state.moved)).toBeFocused();
  await page.keyboard.press('Shift+Space');
});

When(
  'I change the number {float} to {float} and go on with Tab, Tab and {string} before a slow computer moves the row',
  SET,
  async ({ page }, from: number, to: number, text: string) => {
    await numberCell(page, from).click();
    await openInput(page).fill(String(to));
    await page.evaluate(() => {
      const requestFrame = window.requestAnimationFrame.bind(window);

      window.requestAnimationFrame = (callback) => window.setTimeout(() => requestFrame(callback), 500);
    });
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press(text);
  }
);

When('I search for {string}, change that number to {int} and press Tab', SET, async ({ page }, query, to) => {
  await openSearch(page);
  await searchField(page).fill(query);
  await expect(DatabaseGridSelectors.dataRows(page)).toHaveCount(1);
  await changeNumber(page, query, to, 'Tab');
});

When('I undo the change', SET, async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+z');
});

When('I type {string} into the open cell and press Enter', SET, async ({ page }, text: string) => {
  const cell = cellsOf(page, stateOf(page).nextId).first();

  await expect(DatabaseGridSelectors.textCellEditor(cell)).toBeFocused();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await expect(cell).toHaveText(text);
});

When('I search for {string} and type {string} when the row is back', SET, async ({ page }, start, rest) => {
  await openSearch(page);
  await searchField(page).fill(start);
  await expect(numberCell(page, `${start}${rest}`)).toBeVisible();
  // The search result has been drawn, and an editor would have the focus by now.
  await page.waitForTimeout(500);
  await page.keyboard.type(rest);
});

When('I clear the search, open the text {string} and scroll it away', SET, async ({ page }, text: string) => {
  const cell = cellWith(page, stateOf(page).nextId, text);

  await searchField(page).fill('');
  await scrollUntil(page, 3000, () => expect(cell).toBeInViewport({ ratio: 1, timeout: 500 }));
  await cell.click();
  await expect(DatabaseGridSelectors.textCellEditor(cell)).toBeFocused();
  await scrollUntil(page, -3000, () => expect(cell).toHaveCount(0, { timeout: 500 }));
});

Then('the number {float} is selected and in sight', SET, async ({ page }, number: number) => {
  await expect(numberCell(page, number)).toBeFocused();
  await expect(numberCell(page, number)).toBeInViewport({ ratio: 1 });
});

Then('the number {float} is in sight, and the text next to it is open', SET, async ({ page }, number: number) => {
  await expect(numberCell(page, number)).toBeInViewport({ ratio: 1 });
  await expect(openText(page)).toBeFocused();
});

Then('no key would have been lost on the way', SET, async ({ page }) => {
  expect(await stateOf(page).focus?.evaluate(({ isLost }) => isLost)).toBe(false);
});

Then('the text next to the number {float} is {string}', SET, async ({ page }, number: number, text: string) => {
  await expect(cellNextTo(page, number)).toHaveText(text);
});

Then('no cell opens again', SET, async ({ page }) => {
  await waitUntilFollowed(page);
  await expect(openText(page)).toHaveCount(0);
});

Then('no cell opens again, and the grid does not scroll', SET, async ({ page }) => {
  await waitUntilFollowed(page);
  await expect(openText(page)).toHaveCount(0);
  expect(await scroller(page).evaluate((element) => element.scrollTop)).toBe(0);
});

Then(
  'a changed number stays in sight and in use when I have just opened the page',
  SET,
  async ({ page }, table: DataTable) => {
    for (const { number, becomes, key } of table.hashes()) {
      // The grid then does not know yet how high the rows are.
      await page.reload();
      await expect(page.locator('.view-cover-actions')).toHaveCount(1, { timeout: 30000 });
      await changeNumber(page, number, becomes, key);
      await waitUntilFollowed(page);
      if (key === 'Escape') await expect(numberCell(page, becomes)).toBeFocused();
      else await expect(openText(page)).toBeFocused();
      await expect(numberCell(page, becomes)).toBeInViewport({ ratio: 1 });
    }
  }
);

Then('the column header does not cover the moved row', SET, async ({ page }) => {
  await expect
    .poll(() =>
      numberCell(page, stateOf(page).moved).evaluate((cell) => {
        const { left, top } = cell.getBoundingClientRect();

        return cell.contains(document.elementFromPoint(left + 5, top + 5));
      })
    )
    .toBe(true);
});

Then('the grid does not scroll back to the moved row', SET, async ({ page }) => {
  await waitUntilFollowed(page);
  await expect(numberCell(page, stateOf(page).moved)).not.toBeInViewport();
});

Then(
  'the number {float} is in sight in the last row, and the second number next to it is open',
  SET,
  async ({ page }, number: number) => {
    const lastRow = cellsOf(page, stateOf(page).numberId).last();

    await expect(lastRow).toHaveText(String(number));
    await expect(lastRow).toBeInViewport({ ratio: 1 });
    await expect(cellNextTo(page, number, stateOf(page).secondNumberId).locator('textarea:visible')).toBeFocused();
  }
);

Then('the second number next to the number {float} is {string}', SET, async ({ page }, number, second) => {
  await expect(cellNextTo(page, number, stateOf(page).secondNumberId)).toHaveText(second);
});

Then(
  'the first cell keeps what I type when I scroll it away and click elsewhere',
  SET,
  async ({ page }, table: DataTable) => {
    const { numberId, nextId } = stateOf(page);
    const nextRow = await DatabaseGridSelectors.dataRows(page).nth(1).getAttribute('data-testid');
    const expectNextRow = (count: number) =>
      expect(page.getByTestId(nextRow as string)).toHaveCount(count, { timeout: 500 });

    for (const { column, text } of table.hashes()) {
      const cell = cellsOf(page, column === 'Number' ? numberId : nextId).first();

      await cell.click();
      await expect(cell.locator('textarea:visible')).toBeFocused();
      await page.keyboard.type(text);
      await scrollUntil(page, 3000, () => expectNextRow(0));
      await clickElsewhere(page);
      await scrollUntil(page, -3000, () => expectNextRow(1));
      await expect(cell.locator('textarea')).toHaveCount(0);
      await expect(cell).toHaveText(text);
    }
  }
);

Then('the grid has {int} rows', SET, async ({ page }, count: number) => {
  await expect(DatabaseGridSelectors.dataRows(page)).toHaveCount(count);
});

Then('the number {float} is in the last row, above {string}', SET, async ({ page }, number: number, text: string) => {
  await expect(cellsOf(page, stateOf(page).numberId).last()).toHaveText(String(number));
  await expect(page.getByTestId('grid-load-more-row')).toHaveText(text);
});

Then('I see the cursor at the end of the text', SET, async ({ page }) => {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const cursor = window.getSelection()?.getRangeAt(0).getBoundingClientRect();

        return Boolean(cursor?.height && cursor.top > 0 && cursor.bottom < window.innerHeight);
      })
    )
    .toBe(true);
});

Then('the grid stays where I scroll it when the open cell comes back', SET, async ({ page }) => {
  const jump = await scroller(page).evaluate(async (element) => {
    let top = element.scrollTop;
    const isOpen = () => Boolean(element.querySelector('[data-active-cell]'));
    const scrollBy = async (distance: number) => {
      top += distance;
      element.scrollTo({ top });
      await new Promise((resolve) => setTimeout(resolve, 50));
    };

    while (isOpen()) await scrollBy(400);
    while (!isOpen()) await scrollBy(-50);
    await new Promise((resolve) => setTimeout(resolve, 500));
    return Math.abs(element.scrollTop - top);
  });

  expect(jump).toBeLessThan(50);
});

Then('no row matches the search', SET, async ({ page }) => {
  await expect(DatabaseGridSelectors.dataRows(page)).toHaveCount(0);
});

Then(
  'the search field says {string}, and the text of the row is still {string}',
  SET,
  async ({ page }, query: string, text: string) => {
    await expect(searchField(page)).toHaveValue(query);
    await expect(cellsOf(page, stateOf(page).nextId)).toHaveText([text]);
  }
);
