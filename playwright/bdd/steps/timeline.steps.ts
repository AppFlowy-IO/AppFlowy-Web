import { expect, type Locator, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { DatabaseViewLayout } from '../../../src/application/types';
import { FieldType } from '../../../src/application/database-yjs/database.type';
import {
  getCurrentDatabaseInfo,
  setRelationCellDirect,
  waitForDatabaseTestContext,
} from '../../support/relation-test-helpers';
import { closeRowDetailWithEscape } from '../../support/row-detail-helpers';
import {
  CalendarSelectors,
  DatabaseViewSelectors,
  RowDetailSelectors,
  TimelineSelectors,
} from '../../support/selectors';
import { generateRandomEmail } from '../../support/test-config';
import {
  activeViewRowIds,
  addTimelineView,
  barBox,
  chooseTimelineSettingsOption,
  chooseTimelineZoom,
  clickRowCanvas,
  dragBarBy,
  fitBarsInCanvas,
  readBarSamples,
  startBarSampler,
  dragHandleBy,
  expectBarWidth,
  expectBarX,
  injectFieldDirect,
  loginAndCreateCalendarWithRows,
  MONTH_COLUMN_WIDTH,
  pressAndMoveBar,
  readRowWrites,
  startCountingRowWrites,
  readProgressPercent,
  setDateRangeDirect,
  setTextCellDirect,
  TIMELINE_SIDEBAR_WIDTH,
  TimelineLayout,
  type BarBox,
} from '../../support/timeline-test-helpers';

const { Given, When, Then } = createBdd();

// The database test bridge exposes raw Yjs maps; steps walk them structurally.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TestBridgeValue = any;

const ZOOM_BY_NAME: Record<string, TimelineLayout> = {
  Hours: TimelineLayout.Hours,
  Day: TimelineLayout.Day,
  Week: TimelineLayout.Week,
  'Bi-week': TimelineLayout.BiWeek,
  Month: TimelineLayout.Month,
  Quarter: TimelineLayout.Quarter,
  Year: TimelineLayout.Year,
};

interface TimelineScenario {
  /** Row ids in view order; index 0 is the first Background row. */
  rowIds: string[];
  rowIdByTitle: Map<string, string>;
  /** Bar boxes captured right before the last drag, keyed by title. */
  before: Map<string, BarBox>;
  /** Columns "Design" was dragged in the avoid-weekends scenario. */
  weekendShift?: number;
  /** Docked table width before a table column was added. */
  sidebarWidthBefore?: number;
}

const scenarios = new WeakMap<Page, TimelineScenario>();

function scenario(page: Page): TimelineScenario {
  const state = scenarios.get(page);

  if (!state) throw new Error('Add a Timeline view before using timeline steps');
  return state;
}

function rowId(page: Page, title: string): string {
  const id = scenario(page).rowIdByTitle.get(title);

  if (!id) throw new Error(`Unknown timeline row "${title}"`);
  return id;
}

async function remember(page: Page, ...titles: string[]) {
  const state = scenario(page);

  for (const title of titles) state.before.set(title, await barBox(page, title));
}

/** Every row that the background of the scenario has given dates. */
async function rememberBars(page: Page) {
  await remember(page, ...scenario(page).rowIdByTitle.keys());
}

function before(page: Page, title: string): BarBox {
  const box = scenario(page).before.get(title);

  if (!box) throw new Error(`No remembered position for "${title}"`);
  return box;
}

async function visibleCanvas(page: Page) {
  const [viewport, table] = await Promise.all([
    TimelineSelectors.view(page).locator('.appflowy-scroller').first().boundingBox(),
    page.getByTestId('timeline-table-viewport').first().boundingBox(),
  ]);

  if (!viewport || !table) throw new Error('Timeline canvas is not visible');
  // Saved field widths can make the docked table narrower than its fallback.
  return { left: viewport.x + table.width, right: viewport.x + viewport.width };
}

Given(
  'a cloud calendar with {string} today and {string} in {int} days',
  async ({ page, request, $testInfo }, first, second, offset) => {
    $testInfo.setTimeout(240_000);
    await loginAndCreateCalendarWithRows(page, request, generateRandomEmail(), [
      { title: first, offsetDays: 0 },
      { title: second, offsetDays: offset },
    ]);
    scenarios.set(page, { rowIds: [], rowIdByTitle: new Map(), before: new Map() });
  }
);

/** For timelines of other backgrounds: the row gets its bar, and the steps below know it. */
Given(
  'the {string} row has a {string} date range from {int} through {int} days from today',
  async ({ page }, title: string, property: string, start: number, end: number) => {
    const bar = TimelineSelectors.barByTitle(page, title);

    await expect(bar).toBeVisible({ timeout: 15_000 });
    const id = ((await bar.getAttribute('data-testid')) ?? '').replace('timeline-bar-', '');

    await setDateRangeDirect(page, id, property, start, end);
    if (!scenarios.has(page)) scenarios.set(page, { rowIds: [], rowIdByTitle: new Map(), before: new Map() });
    scenario(page).rowIdByTitle.set(title, id);
    await expect(TimelineSelectors.barByTitle(page, title)).toBeVisible({ timeout: 15_000 });
  }
);

Given('a Timeline view is added from the view menu', async ({ page }) => {
  await addTimelineView(page, 2);
  await waitForDatabaseTestContext(page);
  const state = scenario(page);

  state.rowIds = await activeViewRowIds(page);
  // Background rows were created in order, so they map onto the view order.
  const titles = await TimelineSelectors.sidebarRows(page).allTextContents();

  titles.forEach((title, index) => state.rowIdByTitle.set(title.trim(), state.rowIds[index]));
});

Then('the timeline shows bars for {string} and {string}', async ({ page }, first, second) => {
  await expect(TimelineSelectors.bars(page)).toHaveCount(2);
  await expect(TimelineSelectors.barByTitle(page, first)).toBeVisible();
  await expect(TimelineSelectors.barByTitle(page, second)).toBeVisible();
});

Then('the timeline header marks today and draws the today line', async ({ page }) => {
  await expect(TimelineSelectors.headerToday(page)).toBeVisible();
  await expect(TimelineSelectors.todayLine(page)).toBeVisible();
});

Then('the timeline title shows the month at the left edge', async ({ page }) => {
  const [today, canvas] = await Promise.all([
    TimelineSelectors.headerToday(page).boundingBox(),
    visibleCanvas(page),
  ]);

  if (!today) throw new Error('The timeline today column is not visible');
  // Month scale has one day per column. Today is inset from the left edge,
  // so the title can still name the previous month at a month boundary.
  const dayOffset = Math.floor((canvas.left - today.x) / today.width);
  const month = await page.evaluate((offset) => {
    const date = new Date();

    date.setDate(date.getDate() + offset);
    return date.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  }, dayOffset);

  await expect(TimelineSelectors.title(page)).toHaveText(month);
});

Then('the timeline scale reads {string}', async ({ page }, scale) => {
  await expect(TimelineSelectors.zoomTrigger(page)).toHaveText(new RegExp(scale));
});

Then('the timeline table lists {string} and {string}', async ({ page }, first, second) => {
  await expect(TimelineSelectors.sidebarRows(page)).toHaveCount(2);
  await expect(TimelineSelectors.sidebarRows(page).filter({ hasText: first })).toBeVisible();
  await expect(TimelineSelectors.sidebarRows(page).filter({ hasText: second })).toBeVisible();
});

When('I choose the {string} timeline scale', async ({ page }, scale) => {
  const layout = ZOOM_BY_NAME[scale];

  if (layout === undefined) throw new Error(`Unknown scale "${scale}"`);
  await chooseTimelineZoom(page, layout);
});

Then('the timeline header cells show weekday names', async ({ page }) => {
  // Calendar-style week header: "Mon 15", or "Thu Oct 1" on the first of a month.
  await expect(TimelineSelectors.headerToday(page)).toHaveText(/^[A-Z][a-z]{2} (?:[A-Z][a-z]{2} )?\d{1,2}$/);
});

Then('the timeline still shows {int} bars', async ({ page }, count) => {
  await expect(TimelineSelectors.bars(page)).toHaveCount(count);
});

When('I reload the timeline', async ({ page }) => {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(TimelineSelectors.view(page)).toBeVisible({ timeout: 30_000 });
  await expect(TimelineSelectors.bars(page)).toHaveCount(2, { timeout: 15_000 });
});

When('I step the timeline later {int} times', async ({ page }, times) => {
  for (let i = 0; i < times; i += 1) {
    await TimelineSelectors.stepNext(page).click();
    await page.waitForTimeout(400);
  }
});

When('I step the timeline earlier {int} times', async ({ page }, times) => {
  for (let i = 0; i < times; i += 1) {
    await TimelineSelectors.stepPrevious(page).click();
    await page.waitForTimeout(400);
  }
});

Then('the {string} bar is off screen to the left with a left pill', async ({ page }, title) => {
  const canvas = await visibleCanvas(page);

  await expect
    .poll(async () => (await barBox(page, title)).x + (await barBox(page, title)).width, { timeout: 10_000 })
    .toBeLessThan(canvas.left);
  await expect(
    TimelineSelectors.row(page, rowId(page, title)).locator('[data-testid="timeline-offscreen-left"]')
  ).toBeVisible();
});

Then('the {string} bar is off screen to the right with a right pill', async ({ page }, title) => {
  const canvas = await visibleCanvas(page);

  await expect.poll(async () => (await barBox(page, title)).x, { timeout: 10_000 }).toBeGreaterThan(canvas.right);
  await expect(
    TimelineSelectors.row(page, rowId(page, title)).locator('[data-testid="timeline-offscreen-right"]')
  ).toBeVisible();
});

When('I click the left off-screen pill', async ({ page }) => {
  await TimelineSelectors.offscreenLeft(page).first().click();
});

Then('the {string} bar is visible', async ({ page }, title) => {
  await expect
    .poll(
      async () => {
        const canvas = await visibleCanvas(page);
        const box = await barBox(page, title);

        return box.x >= canvas.left && box.x + box.width <= canvas.right;
      },
      { timeout: 10_000 }
    )
    .toBe(true);
});

When('I click the timeline Today button', async ({ page }) => {
  await TimelineSelectors.today(page).click();
});

When('I drag the {string} bar {int} columns later', async ({ page }, title, columns) => {
  await rememberBars(page);
  await dragBarBy(page, title, columns * MONTH_COLUMN_WIDTH);
});

When('I drag the {string} bar {int} columns earlier', async ({ page }, title, columns) => {
  await rememberBars(page);
  await dragBarBy(page, title, -columns * MONTH_COLUMN_WIDTH);
});

Then('the {string} bar moved {int} columns later', async ({ page }, title, columns) => {
  await expectBarX(page, title, before(page, title).x + columns * MONTH_COLUMN_WIDTH);
});

When('I drag the {string} bar {int} columns later while sampling its position', async ({ page }, title, columns) => {
  await fitBarsInCanvas(page, [title], columns * MONTH_COLUMN_WIDTH);
  await rememberBars(page);
  await startBarSampler(page, title);
  await dragBarBy(page, title, columns * MONTH_COLUMN_WIDTH);
  // Long enough to cover the selectors' 150 ms remote debounce, which is where a snap-back would show.
  await page.waitForTimeout(400);
});

Then(
  'the {string} bar never painted back where it started after landing {int} columns later',
  async ({ page }, title, columns) => {
    const origin = Math.round(before(page, title).x);
    const target = Math.round(origin + columns * MONTH_COLUMN_WIDTH);
    const samples = await readBarSamples(page);
    // Frames before the pointer crossed the drag threshold still show the origin.
    const firstMoved = samples.findIndex((left) => left !== origin);

    expect(firstMoved, `bar never moved: ${samples.join(',')}`).toBeGreaterThanOrEqual(0);
    // Once it moved, no later frame may show the origin again: that would be
    // the bar snapping back while the row data caught up.
    expect(samples.slice(firstMoved), `bar snapped back after the drop: ${samples.join(',')}`).not.toContain(origin);
    await expectBarX(page, title, target);
  }
);

When('I press undo', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+z');
});

Then('the {string} bar is back where it started', async ({ page }, title) => {
  const box = before(page, title);

  await expectBarX(page, title, box.x);
  await expectBarWidth(page, title, box.width);
});

When('I drag the end handle of {string} {int} columns later', async ({ page }, title, columns) => {
  await rememberBars(page);
  await dragHandleBy(page, TimelineSelectors.handleEnd(page, rowId(page, title)), columns * MONTH_COLUMN_WIDTH);
});

Then('the {string} bar grew by {int} columns', async ({ page }, title, columns) => {
  await expectBarWidth(page, title, before(page, title).width + columns * MONTH_COLUMN_WIDTH);
});

Then('the header highlights nothing once the drag ends', async ({ page }) => {
  await expect(TimelineSelectors.headerHighlight(page)).toHaveCount(0);
  await expect(TimelineSelectors.dragLabel(page)).toHaveCount(0);
});

When('I start dragging the {string} bar and press Escape', async ({ page }, title) => {
  await remember(page, title);
  const box = before(page, title);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 4; step += 1) await page.mouse.move(x + step * MONTH_COLUMN_WIDTH, y);
  // Mid-drag the header echoes the span and the bar shows its date label.
  await expect(TimelineSelectors.headerHighlight(page)).toBeVisible();
  await expect(TimelineSelectors.dragLabel(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();
});

When('I hover the {string} bar', async ({ page }, title) => {
  const box = await barBox(page, title);

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
});

Then('the timeline hover card shows {string} with a one day duration', async ({ page }, title) => {
  const card = TimelineSelectors.hoverCard(page);

  await expect(card).toBeVisible({ timeout: 5_000 });
  await expect(card).toContainText(title);
  await expect(card).toContainText('1 day');
});

Then('the hover card starts at the {string} bar and clears the docked table', async ({ page }, title) => {
  // The tooltip role also carries a visually hidden copy; measure the
  // positioned content, once its enter animation (a zoom from 95%) is done.
  const content = page
    .locator('[data-slot="tooltip-content"]')
    .filter({ has: page.getByTestId('timeline-bar-hover-card') });

  await expect(content).toBeVisible();
  await page.waitForTimeout(300);
  const card = await content.boundingBox();
  const bar = await barBox(page, title);
  const table = await TimelineSelectors.sidebarRow(page, rowId(page, title)).boundingBox();

  if (!card || !table) throw new Error('hover card and table row must be visible');
  // Aligned to the bar's start (like Notion), above it, and never over the table cells.
  expect(Math.abs(card.x - bar.x)).toBeLessThanOrEqual(2);
  expect(card.y + card.height).toBeLessThanOrEqual(bar.y + 1);
  expect(card.x).toBeGreaterThanOrEqual(table.x + table.width - 1);
});

When('I click the table row {string}', async ({ page }, title) => {
  await TimelineSelectors.sidebarRow(page, rowId(page, title)).click();
});

Then('the {string} row and bar are selected', async ({ page }, title) => {
  const id = rowId(page, title);

  await expect(TimelineSelectors.row(page, id)).toHaveAttribute('data-selected', 'true');
  await expect(TimelineSelectors.bar(page, id)).toHaveAttribute('data-selected', 'true');
});

Then('the selected {string} table row stays opaque', async ({ page }, title) => {
  // A translucent selection tint would let a bar scrolled under the docked
  // table show through; the cell itself must keep an opaque background.
  const background = await page
    .getByTestId(`timeline-sidebar-cell-${rowId(page, title)}`)
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  // `rgb(...)` is opaque; `rgba(r, g, b, a)` only when a is 1.
  const alpha = background.startsWith('rgba(') ? Number(background.slice(5, -1).split(',')[3]) : 1;

  expect(alpha, `background ${background} must be opaque`).toBe(1);
});

When('I click the empty canvas of the {string} row', async ({ page }, title) => {
  // Far right of the visible canvas, well clear of any bar.
  const view = await TimelineSelectors.view(page).boundingBox();
  const rowBox = await TimelineSelectors.row(page, rowId(page, title)).boundingBox();

  if (!view || !rowBox) throw new Error('Timeline row is not visible');
  await page.mouse.click(view.x + view.width - 60, rowBox.y + rowBox.height / 2);
});

Then('no timeline row is selected', async ({ page }) => {
  await expect(page.locator('[data-testid^="timeline-row-"][data-selected="true"]')).toHaveCount(0);
});

When('I open the table row {string}', async ({ page }, title) => {
  const id = rowId(page, title);

  await TimelineSelectors.sidebarRow(page, id).hover();
  await TimelineSelectors.openRow(page, id).click();
});

Then('the row detail for {string} opens', async ({ page }, title) => {
  await expect(RowDetailSelectors.titleInput(page)).toBeVisible();
  await expect(RowDetailSelectors.titleInput(page)).toHaveText(title);
  await closeRowDetailWithEscape(page);
});

When('I add a new timeline row', async ({ page }) => {
  await TimelineSelectors.newRow(page).click();
  await expect(TimelineSelectors.sidebarRows(page)).toHaveCount(3, { timeout: 15_000 });
  await closeRowDetailWithEscape(page);
  const state = scenario(page);

  state.rowIds = await activeViewRowIds(page);
});

Then('the timeline table lists {int} rows and the No Date button reads {string}', async ({ page }, count, text) => {
  await expect(TimelineSelectors.sidebarRows(page)).toHaveCount(count);
  await expect(TimelineSelectors.noDateButton(page)).toContainText(text);
});

When("I click the undated row's canvas", async ({ page }) => {
  const emptyRow = TimelineSelectors.emptyRows(page).first();
  const testId = await emptyRow.getAttribute('data-testid');
  const id = testId?.replace('timeline-row-empty-', '');

  if (!id) throw new Error('No undated row to date');
  await clickRowCanvas(page, id);
});

Then('the timeline shows {int} bars and no No Date button', async ({ page }, count) => {
  await expect(TimelineSelectors.bars(page)).toHaveCount(count, { timeout: 10_000 });
  await expect(TimelineSelectors.noDateButton(page)).toHaveCount(0);
});

When('I hide the timeline table', async ({ page }) => {
  await TimelineSelectors.toggleTable(page).click();
});

When('I show the timeline table', async ({ page }) => {
  await TimelineSelectors.toggleTable(page).click();
});

Then('the timeline table is hidden and {int} bars remain', async ({ page }, count) => {
  await expect(TimelineSelectors.sidebarRows(page)).toHaveCount(0);
  await expect(TimelineSelectors.bars(page)).toHaveCount(count);
});

Then('the timeline table lists {int} rows', async ({ page }, count) => {
  await expect(TimelineSelectors.sidebarRows(page)).toHaveCount(count);
});

Given('{string} depends on {string} through a relation field', async ({ page }, dependent, dependency) => {
  const { databaseId } = await getCurrentDatabaseInfo(page);
  const state = scenario(page);
  const dependentIndex = state.rowIds.indexOf(rowId(page, dependent));

  await injectFieldDirect(page, {
    fieldId: 'rel-deps',
    name: 'Blocked by',
    fieldType: FieldType.Relation,
    typeOption: { database_id: databaseId, is_two_way: false, source_limit: 0, target_limit: 0 },
  });
  await setRelationCellDirect(page, 'rel-deps', dependentIndex, [rowId(page, dependency)]);
  await chooseTimelineSettingsOption(page, 'timeline-dependency-field-rel-deps');
});

Given('a relation field is bound as the dependency field', async ({ page }) => {
  const { databaseId } = await getCurrentDatabaseInfo(page);

  await injectFieldDirect(page, {
    fieldId: 'rel-deps',
    name: 'Blocked by',
    fieldType: FieldType.Relation,
    typeOption: { database_id: databaseId, is_two_way: false, source_limit: 0, target_limit: 0 },
  });
  await chooseTimelineSettingsOption(page, 'timeline-dependency-field-rel-deps');
});

Given('the timeline dependency field is renamed to {string}', async ({ page }, name) => {
  await page.evaluate((name) => {
    const ctx = (window as unknown as { __TEST_DATABASE_CONTEXT__: TestBridgeValue }).__TEST_DATABASE_CONTEXT__;

    ctx.databaseDoc.transact(() => {
      ctx.databaseDoc.getMap('data').get('database').get('fields').get('rel-deps').set('name', name);
    });
  }, name);
});

When('I open the timeline settings menu', async ({ page }) => {
  await page.getByTestId('database-actions-settings').click();
  await TimelineSelectors.settingsTrigger(page).click();
});

Then('the timeline settings contain the field name {string}', async ({ page }, name) => {
  const item = page.getByTestId('timeline-dependency-field-rel-deps');

  await expect(item.getByText(name, { exact: true })).toBeVisible();
  await expect.poll(() => item.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
});

Then('the timeline shift settings are fully readable', async ({ page }) => {
  for (const text of [
    'Shift dependents',
    'Only when dates overlap',
    'Shift & maintain time between items',
    'Do not automatically shift',
  ]) {
    const label = page.getByText(text, { exact: true });

    await label.scrollIntoViewIfNeeded();
    await expect(label).toBeVisible();
    const fits = await label.evaluate((element) => {
      const range = document.createRange();

      range.selectNodeContents(element);
      const bounds = element.getBoundingClientRect();

      return Array.from(range.getClientRects()).every(
        (rect) => rect.left >= bounds.left && rect.right <= bounds.right && rect.bottom <= bounds.bottom
      );
    });

    expect(fits).toBe(true);
  }
});

When('I open the timeline table properties menu', async ({ page }) => {
  await openTimelineTableProperties(page);
});

Then('the timeline table properties contain the field name {string}', async ({ page }, name) => {
  const item = page.getByTestId('timeline-table-field-rel-deps');

  await expect(item.getByText(name, { exact: true })).toBeVisible();
  await expect.poll(() => item.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  const label = await item.getByText(name, { exact: true }).boundingBox();
  const toggle = await item.getByRole('switch').boundingBox();

  if (!label || !toggle) throw new Error('The field name and toggle must be visible');
  expect(label.x + label.width).toBeLessThanOrEqual(toggle.x);
});

const SHIFT_OPTION: Record<string, number> = {
  'Only when dates overlap': 0,
  'Shift & maintain time between items': 1,
  'Do not automatically shift': 2,
};

Given('dependents shift with {string}', async ({ page }, option) => {
  await chooseTimelineSettingsOption(page, `timeline-shift-${SHIFT_OPTION[option]}`);
});

Given('dependents avoid weekends', async ({ page }) => {
  await chooseTimelineSettingsOption(page, 'timeline-avoid-weekends');
});

Then('the {string} bar starts {int} columns before the {string} bar', async ({ page }, title, columns, other) => {
  await expectBarX(page, title, (await barBox(page, other)).x - columns * MONTH_COLUMN_WIDTH);
});

/**
 * "Design" is today and "Build" two days later. Move Design so its end lands on
 * a Saturday: the pushed Build would start there, so avoid-weekends must put
 * it on Monday instead. `columns` is at least 2 so Build actually overlaps.
 */
When('I drag the {string} bar so that {string} would land on a Saturday', async ({ page }, title, follower) => {
  await rememberBars(page);
  const today = new Date().getDay();
  let columns = (12 - today) % 7; // (today + 1 + columns) % 7 === 6

  if (columns < 2) columns += 7;
  scenario(page).weekendShift = columns;
  await dragBarBy(page, title, columns * MONTH_COLUMN_WIDTH);
  await expect(TimelineSelectors.barByTitle(page, follower)).toBeVisible();
});

Then('the {string} bar starts on the following Monday', async ({ page }, title) => {
  const columns = scenario(page).weekendShift ?? 0;

  // Saturday = the day after Design's new last day, Monday two days on; Build began on day 2.
  await expectBarX(page, title, before(page, title).x + (columns + 3 - 2) * MONTH_COLUMN_WIDTH);
});

When('I drag the connector of {string} onto the {string} bar', async ({ page }, source, target) => {
  await fitBarsInCanvas(page, [source, target]);
  const sourceBar = TimelineSelectors.barByTitle(page, source);

  await sourceBar.hover();
  const targetBox = await barBox(page, target);
  const handle = sourceBar.locator('[data-testid^="timeline-link-"]');
  const handleBox = await handle.boundingBox();

  if (!handleBox) throw new Error('Link handle is not visible');
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 12 });
  await expect(page.getByTestId('timeline-link-preview')).toBeVisible();
  await page.mouse.up();
});

Then('{string} depends on {string}', async ({ page }, dependent, dependency) => {
  const dependentId = rowId(page, dependent);
  const dependencyId = rowId(page, dependency);

  await expect
    .poll(
      () =>
        page.evaluate(
          async ({ dependentId }) => {
            const ctx = (window as unknown as { __TEST_DATABASE_CONTEXT__: TestBridgeValue }).__TEST_DATABASE_CONTEXT__;
            const rowDoc = ctx.rowMap?.[dependentId] ?? (await ctx.ensureRow(dependentId));
            const cell = rowDoc.getMap('data').get('data').get('cells').get('rel-deps');
            const data = cell?.get('data');

            return data?.toArray ? data.toArray() : data ?? [];
          },
          { dependentId }
        ),
      { timeout: 10_000 }
    )
    .toContain(dependencyId);
});

// --- Separate start and end date fields ------------------------------------

function localMidnightOffset(days: number): Date {
  const date = new Date();

  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return date;
}

Given('a {string} date field where {string} is due in {int} days', async ({ page }, name, title, days) => {
  await injectFieldDirect(page, { fieldId: 'due', name, fieldType: FieldType.DateTime });
  await setTextCellDirect(
    page,
    rowId(page, title),
    'due',
    FieldType.DateTime,
    String(Math.floor(localMidnightOffset(days).getTime() / 1000))
  );
});

When('I choose {string} as the timeline end date field', async ({ page }, _name) => {
  await chooseTimelineSettingsOption(page, 'timeline-end-field-due');
});

When('I choose no timeline end date field', async ({ page }) => {
  await chooseTimelineSettingsOption(page, 'timeline-end-field-none');
});

Then('the {string} bar spans {int} columns', async ({ page }, title, columns) => {
  await expectBarWidth(page, title, columns * MONTH_COLUMN_WIDTH);
});

Then('the {string} due date is {int} days from today', async ({ page }, title, days) => {
  const id = rowId(page, title);
  const seconds = await page.evaluate(
    async ({ id }) => {
      const ctx = (window as unknown as { __TEST_DATABASE_CONTEXT__: TestBridgeValue }).__TEST_DATABASE_CONTEXT__;
      const rowDoc = ctx.rowMap?.[id] ?? (await ctx.ensureRow(id));

      return Number(rowDoc.getMap('data').get('data').get('cells').get('due')?.get('data'));
    },
    { id }
  );
  const stored = new Date(seconds * 1000);

  stored.setHours(0, 0, 0, 0);
  expect(stored.getTime()).toBe(localMidnightOffset(days).getTime());
});

// --- Table properties and calculations --------------------------------------

const TABLE_FIELD_ID: Record<string, string> = { Progress: 'num-progress', Due: 'due' };

async function openTimelineTableProperties(page: Page) {
  const settingsTrigger = TimelineSelectors.settingsTrigger(page);
  const nestedTrigger = page.getByTestId('timeline-table-properties-trigger');

  await nestedTrigger.scrollIntoViewIfNeeded();
  const from = await settingsTrigger.boundingBox();
  const to = await nestedTrigger.boundingBox();

  if (!from || !to) throw new Error('Timeline settings menu is not open');
  // Travel Radix's grace area instead of teleporting the pointer, which would
  // close the settings submenu before the nested trigger can open.
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 25 });
  await nestedTrigger.click();
}

async function toggleTableColumn(page: Page, name: string) {
  await page.getByTestId('database-actions-settings').click();
  await TimelineSelectors.settingsTrigger(page).click();
  await openTimelineTableProperties(page);
  await page.getByTestId(`timeline-table-field-${TABLE_FIELD_ID[name]}`).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
}

When('I show {string} as a table column', async ({ page }, name) => {
  scenario(page).sidebarWidthBefore = (await TimelineSelectors.sidebarCells(page).first().boundingBox())?.width;
  await toggleTableColumn(page, name);
});

When('I hide the {string} table column', async ({ page }, name) => {
  await toggleTableColumn(page, name);
});

Then('the table has a {string} column reading {int} for {string}', async ({ page }, name, value, title) => {
  const fieldId = TABLE_FIELD_ID[name];

  await expect(page.getByTestId(`timeline-table-header-${fieldId}`)).toContainText(name);
  await expect(page.getByTestId(`timeline-table-cell-${rowId(page, title)}-${fieldId}`)).toContainText(String(value));
});

Then('the docked table is {int} px wider', async ({ page }, delta) => {
  const before = scenario(page).sidebarWidthBefore ?? 0;

  await expect
    .poll(async () => (await TimelineSelectors.sidebarCells(page).first().boundingBox())?.width ?? 0)
    .toBe(before + delta);
});

Then('the {string} column header, cells and calculation line up', async ({ page }, name) => {
  const fieldId = TABLE_FIELD_ID[name];
  const header = await page.getByTestId(`timeline-table-header-${fieldId}`).boundingBox();
  const cell = await page.getByTestId(`timeline-table-cell-${rowId(page, 'Design')}-${fieldId}`).boundingBox();
  const calculation = await page.getByTestId(`timeline-calculation-${fieldId}`).boundingBox();

  if (!header || !cell || !calculation) throw new Error(`Column ${name} is not fully rendered`);
  expect(cell.x).toBeCloseTo(header.x, 0);
  expect(calculation.x).toBeCloseTo(header.x, 0);
  expect(cell.width).toBeCloseTo(header.width, 0);
  expect(calculation.width).toBeCloseTo(header.width, 0);
});

async function resizeTableColumn(page: Page, fieldId: string, width: number, options: { cancel?: boolean } = {}) {
  const header = page.getByTestId(`timeline-table-header-${fieldId}`);
  const handle = page.getByTestId(`timeline-column-resize-${fieldId}`);

  await handle.scrollIntoViewIfNeeded();
  const headerBox = await header.boundingBox();
  const handleBox = await handle.boundingBox();

  if (!headerBox || !handleBox) throw new Error('The column resize handle must be visible');
  const x = handleBox.x + handleBox.width / 2;
  const y = handleBox.y + handleBox.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + width - headerBox.width, y, { steps: 12 });
  if (options.cancel) {
    await expect(header).toHaveCSS('width', `${width}px`);
    await page.keyboard.press('Escape');
    // Movement after cancellation must not revive the discarded preview.
    await page.mouse.move(x + width - headerBox.width + 20, y);
  }

  await page.mouse.up();
}

async function expectTableColumnWidth(page: Page, fieldId: string, width: number) {
  await expect(page.getByTestId(`timeline-table-header-${fieldId}`)).toHaveCSS('width', `${width}px`);
  await expect(page.getByTestId(`timeline-calculation-${fieldId}`)).toHaveCSS('width', `${width}px`);
  // Check the view's actual shared settings, not just a transient drag preview.
  await expect
    .poll(() =>
      page.evaluate((id) => {
        const ctx = (window as unknown as { __TEST_DATABASE_CONTEXT__: TestBridgeValue }).__TEST_DATABASE_CONTEXT__;

        return Number(
          ctx.databaseDoc
            .getMap('data')
            .get('database')
            .get('views')
            .get(ctx.activeViewId)
            .get('field_settings')
            .get(id)
            ?.get('width')
        );
      }, fieldId)
    )
    .toBe(width);
}

When('I resize the timeline title column to {int} px', async ({ page }, width) => {
  const { primaryFieldId } = await getCurrentDatabaseInfo(page);

  await resizeTableColumn(page, primaryFieldId, width);
});

When('I resize the {string} timeline table column to {int} px', async ({ page }, name, width) => {
  await resizeTableColumn(page, await tableFieldIdByName(page, name), width);
});

When('I cancel resizing the {string} timeline table column to {int} px', async ({ page }, name, width) => {
  await resizeTableColumn(page, await tableFieldIdByName(page, name), width, { cancel: true });
});

Then('the timeline title column is {int} px wide', async ({ page }, width) => {
  const { primaryFieldId } = await getCurrentDatabaseInfo(page);

  await expectTableColumnWidth(page, primaryFieldId, width);
});

Then('the {string} timeline table column is {int} px wide', async ({ page }, name, width) => {
  await expectTableColumnWidth(page, await tableFieldIdByName(page, name), width);
});

When('I set the {string} column calculation to {string}', async ({ page }, name, calculation) => {
  await page.getByTestId(`timeline-calculation-${TABLE_FIELD_ID[name]}`).click();
  await page.getByRole('menuitem', { name: calculation, exact: true }).click();
});

Then('the {string} column calculation reads {string}', async ({ page }, name, text) => {
  await expect(page.getByTestId(`timeline-calculation-${TABLE_FIELD_ID[name]}`)).toContainText(text, {
    timeout: 10_000,
  });
});

Then('the table has no {string} column', async ({ page }, name) => {
  await expect(page.getByTestId(`timeline-table-header-${TABLE_FIELD_ID[name]}`)).toHaveCount(0);
});

// --- Grouping ---------------------------------------------------------------

const STATUS_OPTIONS = [
  { id: 'opt-doing', name: 'Doing', color: 'Purple' },
  { id: 'opt-done', name: 'Done', color: 'Green' },
];

function groupHeader(page: Page, name: string) {
  return page.locator('[data-testid^="timeline-group-"]:not([data-testid^="timeline-group-new-row-"])').filter({
    has: page.locator('[data-testid^="list-group-header-"]').filter({ hasText: name }),
  });
}

Given(
  'a {string} select field where {string} is {string} and {string} is {string}',
  async ({ page }, name, firstTitle, firstValue, secondTitle, secondValue) => {
    await injectFieldDirect(page, {
      fieldId: 'status',
      name,
      fieldType: FieldType.SingleSelect,
      typeOption: { content: JSON.stringify({ options: STATUS_OPTIONS, disable_color: false }) },
    });
    for (const [title, value] of [
      [firstTitle, firstValue],
      [secondTitle, secondValue],
    ]) {
      const option = STATUS_OPTIONS.find((candidate) => candidate.name === value);

      if (!option) throw new Error(`Unknown option ${value}`);
      await setTextCellDirect(page, rowId(page, title), 'status', FieldType.SingleSelect, option.id);
    }
  }
);

const timelineGroupSettingsMenu = (page: Page) => page.getByTestId('timeline-group-settings-menu');
const timelineGroupByMenu = (page: Page) => page.getByTestId('timeline-group-by-menu');
// Field rows only: the FieldDisplay name and the tick reuse the same test-id prefix.
const timelineGroupByFieldRows = (scope: Locator) =>
  scope.locator('[role="menuitem"][data-testid^="timeline-group-by-field-"]');

async function openTimelineGroupSettings(page: Page) {
  const menu = timelineGroupSettingsMenu(page);

  if (await menu.isVisible()) return menu;

  const trigger = page.getByTestId('timeline-group-settings-trigger');

  if (!(await trigger.isVisible())) {
    await page.getByTestId('database-actions-settings').click();
  }

  await expect(trigger).toBeVisible();
  await trigger.click();
  await expect(menu).toBeVisible();

  return menu;
}

async function closeTimelineSettingsMenus(page: Page) {
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(
    page.locator('[data-slot="dropdown-menu-content"]:visible, [data-slot="dropdown-menu-sub-content"]:visible')
  ).toHaveCount(0);
}

/** Asserts the elements appear in document order, which is their visual order inside one menu. */
async function expectDomOrder(page: Page, testIds: string[]) {
  const order = await page.evaluate((ids) => {
    const nodes = ids.map((id) => document.querySelector(`[data-testid="${id}"]`));

    if (nodes.some((node) => node === null)) {
      return ids.map((id, index) => (nodes[index] ? id : `missing:${id}`));
    }

    return (nodes as Element[])
      .slice()
      .sort((left, right) => (left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      .map((node) => node.getAttribute('data-testid'));
  }, testIds);

  expect(order).toEqual(testIds);
}

When('I group the timeline by {string}', async ({ page }, name) => {
  const menu = await openTimelineGroupSettings(page);
  // Desktop lists the fields inline while ungrouped and inside the nested
  // "Group by ▸" submenu once grouped.
  const grouped = await page.getByTestId('timeline-group-by-trigger').isVisible();
  let fieldList = menu;

  if (grouped) {
    await page.getByTestId('timeline-group-by-trigger').click();
    fieldList = timelineGroupByMenu(page);
    await expect(fieldList).toBeVisible();
  }

  const fieldRow = timelineGroupByFieldRows(fieldList).filter({ hasText: name });

  await expect(fieldRow).toHaveCount(1);
  await fieldRow.click();
  await closeTimelineSettingsMenus(page);
  await expect(page.locator('[data-testid^="list-group-header-"]').first()).toBeVisible({ timeout: 15_000 });
});

Then('the settings menu lists Group before Timeline settings', async ({ page }) => {
  await page.getByTestId('database-actions-settings').click();
  await expect(page.getByTestId('timeline-group-settings-trigger')).toBeVisible();
  // Desktop database_settings_list.dart: Properties, Layout, Group, Timeline settings.
  await expectDomOrder(page, [
    'database-properties-settings-trigger',
    'database-layout-settings-trigger',
    'timeline-group-settings-trigger',
    'timeline-settings-trigger',
  ]);
  await closeTimelineSettingsMenus(page);
});

Then('the timeline Group entry shows {string} as the current field', async ({ page }, fieldName) => {
  const trigger = page.getByTestId('timeline-group-settings-trigger');

  if (!(await trigger.isVisible())) {
    await page.getByTestId('database-actions-settings').click();
  }

  await expect(trigger).toBeVisible();
  await expect(trigger.getByTestId('timeline-group-settings-field')).toHaveText(fieldName);
});

Then('the timeline Group by submenu ticks {string}', async ({ page }, fieldName) => {
  const menu = await openTimelineGroupSettings(page);

  await expect(page.getByTestId('timeline-group-by-current-field')).toHaveText(fieldName);
  // Grouped menus no longer list fields inline.
  await expect(timelineGroupByFieldRows(menu)).toHaveCount(0);
  await page.getByTestId('timeline-group-by-trigger').click();

  const groupByMenu = timelineGroupByMenu(page);

  await expect(groupByMenu).toBeVisible();
  const selectedRow = timelineGroupByFieldRows(groupByMenu).filter({
    has: page.getByTestId('timeline-group-by-field-selected'),
  });

  await expect(selectedRow).toHaveCount(1);
  await expect(selectedRow).toContainText(fieldName);
  await expect(groupByMenu.getByTestId('timeline-group-by-none')).toHaveCount(1);
  await expect(
    groupByMenu.getByTestId('timeline-group-by-none').locator('[data-slot="dropdown-menu-tick"]')
  ).toHaveCount(0);
  await closeTimelineSettingsMenus(page);
});

Then('the timeline Group menu offers Delete grouping', async ({ page }) => {
  const menu = await openTimelineGroupSettings(page);
  const action = menu.getByTestId('timeline-remove-grouping');

  await expect(action).toBeVisible();
  await expect(action).toHaveText('Delete grouping');
  await expect(menu.getByTestId('timeline-group-by-none')).toHaveCount(0);
  await closeTimelineSettingsMenus(page);
});

When('I delete the timeline grouping from the Group menu', async ({ page }) => {
  const menu = await openTimelineGroupSettings(page);

  await menu.getByTestId('timeline-remove-grouping').click();
  // Desktop dismisses the menu once the grouping is deleted.
  await expect(menu).toBeHidden();
});

Then('the timeline shows groups {string} with {int} row each', async ({ page }, list, count) => {
  for (const name of list.split(',').map((item: string) => item.trim())) {
    const header = groupHeader(page, name);

    await expect(header).toHaveCount(1);
    await expect(header.getByTestId('list-group-row-count')).toHaveText(String(count));
  }
});

When('I collapse the timeline group {string}', async ({ page }, name) => {
  await groupHeader(page, name).getByTestId('list-group-collapse-toggle').click();
});

When('I expand the timeline group {string}', async ({ page }, name) => {
  await groupHeader(page, name).getByTestId('list-group-collapse-toggle').click();
});

Then('the table does not list {string}', async ({ page }, title) => {
  await expect(TimelineSelectors.sidebarRows(page).filter({ hasText: title })).toHaveCount(0);
});

When('I add a row from the timeline group {string} footer', async ({ page }, name) => {
  const option = STATUS_OPTIONS.find((candidate) => candidate.name === name);

  if (!option) throw new Error(`Unknown option ${name}`);
  await page.getByTestId(`timeline-group-new-row-${option.id}`).click();
  // The new row opens in its detail modal; close it to see the table.
  await closeRowDetailWithEscape(page);
});

Then('the timeline group {string} has {int} rows', async ({ page }, name, count) => {
  await expect(groupHeader(page, name).getByTestId('list-group-row-count')).toHaveText(String(count), {
    timeout: 15_000,
  });
});

When('I remove the timeline grouping', async ({ page }) => {
  await page.locator('[data-testid="list-group-actions"]').first().click();
  await page.getByTestId('list-remove-grouping').click();
});

Then('the timeline has no group headers', async ({ page }) => {
  await expect(page.locator('[data-testid^="list-group-header-"]')).toHaveCount(0, { timeout: 15_000 });
});

// --- Dependency setup, direction and link editing ---------------------------

When('I set up dependencies from the timeline settings', async ({ page }) => {
  await chooseTimelineSettingsOption(page, 'timeline-set-up-dependencies');
});

/** Field id of a docked-table column, found by its header text. */
async function tableFieldIdByName(page: Page, name: string): Promise<string> {
  const header = page.locator('[data-testid^="timeline-table-header-"]').filter({ hasText: name }).first();

  await expect(header).toBeVisible({ timeout: 15_000 });
  const testId = (await header.getAttribute('data-testid')) ?? '';

  return testId.replace('timeline-table-header-', '');
}

Then('the table has {string} and {string} columns', async ({ page }, first, second) => {
  await tableFieldIdByName(page, first);
  await tableFieldIdByName(page, second);
});

Then('the {string} cell of {string} reads {string}', async ({ page }, column, title, text) => {
  const fieldId = await tableFieldIdByName(page, column);

  await expect(page.getByTestId(`timeline-table-cell-${rowId(page, title)}-${fieldId}`)).toContainText(text, {
    timeout: 15_000,
  });
});

Then('the arrow runs from {string} to {string}', async ({ page }, from, to) => {
  await expect(TimelineSelectors.arrows(page)).toHaveCount(1, { timeout: 15_000 });
  await expect(TimelineSelectors.arrows(page)).toHaveAttribute('data-link', `${rowId(page, from)}:${rowId(page, to)}`);
});

When('I bind the {string} property as the dependency field listing {string}', async ({ page }, column, direction) => {
  const fieldId = await tableFieldIdByName(page, column);

  await chooseTimelineSettingsOption(page, `timeline-dependency-field-${fieldId}`);
  await chooseTimelineSettingsOption(page, `timeline-dependency-direction-${direction === 'Blocking' ? 1 : 0}`);
});

/** Click on the first vertical segment of an arrow's path, which every route has. */
async function clickArrow(page: Page, from: string, to: string) {
  const hit = page.getByTestId(`timeline-arrow-hit-${rowId(page, from)}:${rowId(page, to)}`);

  await expect(hit).toHaveCount(1, { timeout: 15_000 });
  const d = (await hit.getAttribute('d')) ?? '';
  const svgBox = await page.getByTestId('timeline-arrows').boundingBox();
  const tokens = d.split(/\s+/);
  let x = 0;
  let y = 0;
  let point: { x: number; y: number } | null = null;

  for (let i = 0; i < tokens.length && !point; i += 1) {
    const command = tokens[i];

    if (command === 'M') {
      x = Number(tokens[i + 1]);
      y = Number(tokens[i + 2]);
      i += 2;
    } else if (command === 'H') {
      x = Number(tokens[i + 1]);
      i += 1;
    } else if (command === 'V') {
      point = { x, y: (y + Number(tokens[i + 1])) / 2 };
    } else if (command === 'v') {
      point = { x, y: y + Number(tokens[i + 1]) / 2 };
    }
  }

  if (!point || !svgBox) throw new Error(`No vertical segment found in arrow path: ${d}`);
  await page.mouse.click(svgBox.x + point.x, svgBox.y + point.y);
  await expect(page.getByTestId('timeline-link-editor')).toBeVisible({ timeout: 10_000 });
}

When('I click the arrow from {string} to {string}', async ({ page }, from, to) => {
  await clickArrow(page, from, to);
});

Then('the link editor shows {string}', async ({ page }, title) => {
  await expect(page.getByTestId('timeline-link-editor-title')).toHaveText(title);
});

const LINK_TYPE_INDEX: Record<string, number> = { FS: 0, SS: 1, FF: 2, SF: 3 };

When('I choose the {string} link type', async ({ page }, type) => {
  await page.getByTestId(`timeline-link-type-${LINK_TYPE_INDEX[type]}`).click();
  await expect(page.getByTestId(`timeline-link-type-${LINK_TYPE_INDEX[type]}`)).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('timeline-link-editor')).toHaveCount(0);
});

When('I set the link lag to {int} days', async ({ page }, days) => {
  const input = page.getByTestId('timeline-link-lag');

  await input.fill(String(days));
  await input.press('Enter');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('timeline-link-editor')).toHaveCount(0);
});

When('I remove the dependency from the link editor', async ({ page }) => {
  await page.getByTestId('timeline-link-remove').click();
  await expect(page.getByTestId('timeline-link-editor')).toHaveCount(0);
});

// --- Writes happen only on drop ----------------------------------------------

When('I start counting writes to {string} and {string}', async ({ page }, first, second) => {
  await startCountingRowWrites(page, [rowId(page, first), rowId(page, second)]);
});

When('I press the {string} bar and move it {int} columns later without releasing', async ({ page }, title, columns) => {
  await rememberBars(page);
  await pressAndMoveBar(page, title, columns * MONTH_COLUMN_WIDTH);
});

Then('the {string} and {string} bars have moved {int} columns on screen', async ({ page }, first, second, columns) => {
  for (const title of [first, second]) {
    await expectBarX(page, title, before(page, title).x + columns * MONTH_COLUMN_WIDTH);
  }
});

Then('no writes have reached {string} or {string}', async ({ page }, first, second) => {
  // Give any stray write time to land before asserting nothing did.
  await page.waitForTimeout(500);
  const writes = await readRowWrites(page);

  expect(writes[rowId(page, first)]).toBe(0);
  expect(writes[rowId(page, second)]).toBe(0);
});

When('I release the pointer', async ({ page }) => {
  await page.mouse.up();
});

Then('writes have reached {string} and {string}', async ({ page }, first, second) => {
  await expect.poll(async () => (await readRowWrites(page))[rowId(page, first)], { timeout: 10_000 }).toBeGreaterThan(0);
  await expect
    .poll(async () => (await readRowWrites(page))[rowId(page, second)], { timeout: 10_000 })
    .toBeGreaterThan(0);
});

/** Client point on the first vertical segment of the Design → Build arrow. */
async function arrowProbePoint(page: Page): Promise<{ x: number; y: number }> {
  const hit = page.getByTestId(`timeline-arrow-hit-${rowId(page, 'Design')}:${rowId(page, 'Build')}`);

  await expect(hit).toHaveCount(1, { timeout: 15_000 });
  const d = (await hit.getAttribute('d')) ?? '';
  const svgBox = await page.getByTestId('timeline-arrows').boundingBox();
  const match = /^M (\S+) (\S+) (?:V (\S+)|v (\S+))/.exec(d);

  if (!match || !svgBox) throw new Error(`Unexpected arrow path: ${d}`);
  const x = Number(match[1]);
  const y = Number(match[2]);
  const midY = match[3] !== undefined ? (y + Number(match[3])) / 2 : y + Number(match[4]) / 2;

  return { x: svgBox.x + x, y: svgBox.y + midY };
}

Then('the dependency line is drawn beneath the row layer', async ({ page }) => {
  const point = await arrowProbePoint(page);
  const topmost = await page.evaluate(
    ({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-testid^="timeline-row-"], svg')?.tagName ?? '',
    point
  );

  // The row (a div) wins the hit test, not the arrows' SVG.
  expect(topmost).toBe('DIV');
});

When('I scroll the canvas so the dependency line sits under the docked table', async ({ page }) => {
  const point = await arrowProbePoint(page);
  const view = await TimelineSelectors.view(page).boundingBox();

  if (!view) throw new Error('Timeline is not visible');
  // Put the line's exit point in the middle of the sticky table column.
  const delta = point.x - (view.x + TIMELINE_SIDEBAR_WIDTH / 2);

  await TimelineSelectors.view(page)
    .locator('.appflowy-scroller')
    .first()
    .evaluate((scroller, delta) => {
      scroller.scrollLeft += delta;
    }, delta);
  await page.waitForTimeout(300);
});

Then('the dependency line is hidden behind the docked table', async ({ page }) => {
  const point = await arrowProbePoint(page);
  const view = await TimelineSelectors.view(page).boundingBox();

  if (!view) throw new Error('Timeline is not visible');
  // The arrow's exit point has scrolled under the sticky table…
  expect(point.x).toBeLessThan(view.x + TIMELINE_SIDEBAR_WIDTH);
  // …and the table cell, not the line, is what the pointer would hit there.
  const coveredBy = await page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y);
    const sidebar = element?.closest('[data-testid^="timeline-sidebar-cell-"]');

    return sidebar?.getAttribute('data-testid') ?? '';
  }, point);

  expect(coveredBy).toMatch(/^timeline-sidebar-cell-/);
});

Then('the timeline draws {int} dependency arrow', async ({ page }, count) => {
  await expect(TimelineSelectors.arrows(page)).toHaveCount(count, { timeout: 15_000 });
});

Then('the {string} bar starts where the {string} bar starts', async ({ page }, title, other) => {
  await expectBarX(page, title, (await barBox(page, other)).x);
});

Given('{string} has a progress field at {int} percent', async ({ page }, title, percent) => {
  await injectFieldDirect(page, {
    fieldId: 'num-progress',
    name: 'Progress',
    fieldType: FieldType.Number,
    typeOption: { format: 0 },
  });
  await setTextCellDirect(page, rowId(page, title), 'num-progress', FieldType.Number, String(percent));
  await chooseTimelineSettingsOption(page, 'timeline-progress-field-num-progress');
});

Then('the {string} bar shows {int} percent progress', async ({ page }, title, percent) => {
  await expect.poll(() => readProgressPercent(page, rowId(page, title)), { timeout: 15_000 }).toBe(percent);
});

Then('the timeline hover card for {string} mentions {string}', async ({ page }, title, text) => {
  const box = await barBox(page, title);

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(TimelineSelectors.hoverCard(page)).toContainText(text, { timeout: 5_000 });
});

When('I drag the progress handle of {string} halfway across the bar', async ({ page }, title) => {
  const box = await barBox(page, title);

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await dragHandleBy(page, TimelineSelectors.handleProgress(page, rowId(page, title)), box.width / 2);
});

Then('the {string} bar shows more than {int} percent progress', async ({ page }, title, percent) => {
  await expect.poll(() => readProgressPercent(page, rowId(page, title)), { timeout: 10_000 }).toBeGreaterThan(percent);
});

// ---------------------------------------------------------------------------
// Scales, redo, pills, No Date list, keyboard, settings, layout, empty state
// ---------------------------------------------------------------------------

const LAYOUT_BY_NAME: Record<string, DatabaseViewLayout> = {
  Grid: DatabaseViewLayout.Grid,
  Board: DatabaseViewLayout.Board,
  Calendar: DatabaseViewLayout.Calendar,
  List: DatabaseViewLayout.List,
  Gallery: DatabaseViewLayout.Gallery,
  Feed: DatabaseViewLayout.Feed,
  Timeline: DatabaseViewLayout.Timeline,
};

Then('the timeline header has labels', async ({ page }) => {
  // Cell presets label columns; the Year preset labels month segments instead.
  const labelled = TimelineSelectors.header(page).locator('span').filter({ hasText: /\S/ });

  await expect(labelled.first()).toBeVisible();
  expect(await labelled.count()).toBeGreaterThan(0);
});

When('I press redo', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+Shift+z');
});

When('I click the right off-screen pill', async ({ page }) => {
  await TimelineSelectors.offscreenRight(page).first().click();
});

When('I open the No Date list', async ({ page }) => {
  await TimelineSelectors.noDateButton(page).click();
});

Then('the No Date list shows {int} undated row', async ({ page }, count) => {
  await expect(page.getByTestId('no-date-row')).toHaveCount(count);
});

When('I close the No Date list', async ({ page }) => {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('no-date-row')).toHaveCount(0);
});

When('I focus the {string} bar and press Enter', async ({ page }, title) => {
  await TimelineSelectors.barButton(page, title).focus();
  await page.keyboard.press('Enter');
});

When('I double-click the table row {string}', async ({ page }, title) => {
  await TimelineSelectors.sidebarRow(page, rowId(page, title)).dblclick();
});

Given('{string} also has a {string} field {int} days later', async ({ page }, title, fieldName, days) => {
  const state = scenario(page);

  await injectFieldDirect(page, {
    fieldId: 'date-ship',
    name: fieldName,
    fieldType: FieldType.DateTime,
    typeOption: { date_format: 0, time_format: 0, timezone_id: '' },
  });
  const design = await barBox(page, 'Design');
  const other = rowId(page, title);
  const timestamp = await page.evaluate((offsetDays) => {
    const date = new Date();

    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() + offsetDays);
    return String(Math.floor(date.getTime() / 1000));
  }, days);

  // Every row needs a value on the new field so the rows stay dated; Design keeps today.
  await setTextCellDirect(
    page,
    rowId(page, 'Design'),
    'date-ship',
    FieldType.DateTime,
    await page.evaluate(() => {
      const date = new Date();

      date.setHours(0, 0, 0, 0);
      return String(Math.floor(date.getTime() / 1000));
    })
  );
  await setTextCellDirect(page, other, 'date-ship', FieldType.DateTime, timestamp);
  state.before.set('Design', design);
});

When('I choose {string} as the timeline date field', async ({ page }, fieldName) => {
  await page.getByTestId('database-actions-settings').click();
  await TimelineSelectors.settingsTrigger(page).click();
  await page.locator('[data-testid^="timeline-date-field-"]').filter({ hasText: fieldName }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
});

Then('the {string} bar sits {int} days after the {string} bar', async ({ page }, title, days, other) => {
  await expectBarX(page, title, (await barBox(page, other)).x + days * MONTH_COLUMN_WIDTH);
});

When('I toggle the table from the timeline settings', async ({ page }) => {
  await chooseTimelineSettingsOption(page, 'timeline-show-table');
});

When('I choose Monday as the timeline week start', async ({ page }) => {
  await chooseTimelineSettingsOption(page, 'timeline-first-day-1');
});

Then('the timeline quarter labels fall on Mondays', async ({ page }) => {
  // Quarter labels sit on week starts; the first week of each month carries the
  // month name ("Oct 5"). The canvas spans about four months either side of today,
  // so each label belongs to the year that puts it nearest today: in late November
  // "Jan 4" is next January, and in early January "Oct 5" is last October.
  const labels = await TimelineSelectors.header(page)
    .locator('span')
    .filter({ hasText: /^[A-Z][a-z]{2} \d{1,2}$/ })
    .allTextContents();
  const now = new Date();

  expect(labels.length).toBeGreaterThan(0);
  for (const label of labels) {
    const [monthName, day] = label.trim().split(' ');
    const month = new Date(`${monthName} 1, 2000`).getMonth();
    const date = [-1, 0, 1]
      .map((offset) => new Date(now.getFullYear() + offset, month, Number(day)))
      .reduce((nearest, candidate) =>
        Math.abs(candidate.getTime() - now.getTime()) < Math.abs(nearest.getTime() - now.getTime()) ? candidate : nearest
      );

    expect(date.getDay(), label).toBe(1);
  }
});

When('I switch to the {string} view tab', async ({ page }, name) => {
  const tabs = DatabaseViewSelectors.viewTab(page);
  const like = tabs.filter({ hasText: name });

  await expect(like.first()).toBeVisible({ timeout: 15_000 });
  // The name of a view is also part of the name of its copy.
  const named = (await tabs.allTextContents()).findIndex((text) => text.trim() === name);
  const tab = named === -1 ? like.first() : tabs.nth(named);

  await tab.click();
  // Until then, the page shows the view before it: its settings would open.
  await expect(tab).toHaveAttribute('data-state', 'active', { timeout: 15_000 });
});

When('I change the view layout to {string}', async ({ page }, name) => {
  const layout = LAYOUT_BY_NAME[name];

  if (layout === undefined) throw new Error(`Unknown layout "${name}"`);
  await page.getByTestId('database-actions-settings').click();
  await DatabaseViewSelectors.layoutSettingsTrigger(page).hover();
  await expect(DatabaseViewSelectors.layoutOption(page, layout)).toBeVisible({ timeout: 10_000 });
  await DatabaseViewSelectors.layoutOption(page, layout).click();
  if (layout === DatabaseViewLayout.Timeline) {
    await expect(TimelineSelectors.view(page)).toBeVisible({ timeout: 30_000 });
    await waitForDatabaseTestContext(page);
  }
});

Then('the calendar view is shown', async ({ page }) => {
  await expect(CalendarSelectors.calendarContainer(page).first()).toBeVisible({ timeout: 30_000 });
  await expect(TimelineSelectors.view(page)).toHaveCount(0);
});

When("the timeline's date field is deleted from the database", async ({ page }) => {
  await page.evaluate(() => {
    const ctx = (window as unknown as { __TEST_DATABASE_CONTEXT__: TestBridgeValue }).__TEST_DATABASE_CONTEXT__;
    const doc = ctx.databaseDoc;
    const database = doc.getMap('data').get('database');
    const view = database.get('views').get(ctx.activeViewId);
    const fieldId = view.get('layout_settings').get('8').get('field_id');

    doc.transact(() => {
      database.get('fields').delete(fieldId);
      database.get('views').forEach((candidate: TestBridgeValue) => {
        const orders = candidate.get('field_orders');
        const index = orders.toArray().findIndex((order: { id: string }) => order.id === fieldId);

        if (index >= 0) orders.delete(index, 1);
        candidate.get('field_settings').delete(fieldId);
      });
    });
  });
});

Then('the timeline explains that it has no date property', async ({ page }) => {
  await expect(page.getByTestId('timeline-unsupported')).toBeVisible({ timeout: 15_000 });
});

// --- Table row actions (Notion's hover gutter) -------------------------------

function sidebarCell(page: Page, title: string) {
  return page.locator('[data-testid^="timeline-sidebar-cell-"]').filter({ hasText: title }).first();
}

async function sidebarTitles(page: Page): Promise<string[]> {
  const titles = await TimelineSelectors.sidebarRows(page).allInnerTexts();

  return titles.map((title) => title.trim());
}

When('I click the hover {string} of the table row {string}', async ({ page }, _plus, title) => {
  const cell = sidebarCell(page, title);

  await cell.hover();
  await cell.locator('[data-testid^="list-row-add-below-"]').click();
});

const ROW_MENU_ITEM: Record<string, string> = {
  'Insert above': 'row-menu-insert-above',
  'Insert below': 'row-menu-insert-below',
  Duplicate: 'row-menu-duplicate',
  Delete: 'row-menu-delete',
};

async function chooseRowMenuItem(page: Page, cell: ReturnType<Page['locator']>, action: string) {
  await cell.hover();
  await cell.getByTestId('row-accessory-button').click();
  await page.getByTestId('list-row-action-menu').getByTestId(ROW_MENU_ITEM[action]).click();
  if (action === 'Delete') {
    await page.getByTestId('delete-row-confirm-button').click();
    await expect(page.getByTestId('delete-row-confirm-button')).toHaveCount(0);
  }
}

When('I open the row menu of the table row {string} and choose {string}', async ({ page }, title, action) => {
  await chooseRowMenuItem(page, sidebarCell(page, title), action);
});

When('I open the row menu of the last table row and choose {string}', async ({ page }, action) => {
  await chooseRowMenuItem(page, page.locator('[data-testid^="timeline-sidebar-cell-"]').last(), action);
});

Then('the table lists {string} in that order', async ({ page }, list) => {
  const expected = list.split(',').map((title: string) => title.trim().replace(/^"|"$/g, ''));

  await expect.poll(() => sidebarTitles(page), { timeout: 15_000 }).toEqual(expected);
});

Then('the timeline shows {int} bars', async ({ page }, count) => {
  await expect(TimelineSelectors.bars(page)).toHaveCount(count, { timeout: 15_000 });
});

When('I drag the table row {string} above {string}', async ({ page }, source, target) => {
  const sourceCell = sidebarCell(page, source);
  const targetCell = sidebarCell(page, target);

  await sourceCell.hover();
  const handle = sourceCell.getByTestId('row-accessory-button');
  const handleBox = await handle.boundingBox();
  const targetBox = await targetCell.boundingBox();

  if (!handleBox || !targetBox) throw new Error('Row handle or target is not visible');
  const start = { x: handleBox.x + handleBox.width / 2, y: handleBox.y + handleBox.height / 2 };
  // Aim at the top quarter of the target so the closest edge resolves to "top".
  const end = { x: targetBox.x + 60, y: targetBox.y + Math.min(targetBox.height * 0.15, 5) };

  await page.mouse.move(start.x, start.y, { steps: 10 });
  await page.mouse.down();
  await page.waitForTimeout(100);
  await page.mouse.move(start.x + 6, start.y - 4, { steps: 5 });
  await page.waitForTimeout(100);
  await page.mouse.move(end.x, end.y, { steps: 20 });
  await page.waitForTimeout(200);
  await page.mouse.up();
});
