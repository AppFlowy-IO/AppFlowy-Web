/**
 * Conditional color (`conditional-color*.feature`): works in the settings of a
 * view the way a person does, and reads the colors that the browser paints.
 *
 * Rows, properties and options go by the text on the screen. Rules have no
 * names: a step means the last rule about a property by the name of the
 * property.
 */
import { devices, expect, Locator, Page, Request } from '@playwright/test';
import dayjs, { type Dayjs } from 'dayjs';

import { boardColumnTint } from '../../src/application/database-yjs/board-column-color';

import { dragEventToDate, formatDateForCalendar } from './calendar-test-helpers';
import {
  dashboardWorld,
  dragFromTo,
  fixtureDatabase,
  memberPage,
  openPathAsMember,
  widgetLocator,
} from './dashboard-test-helpers';
import { templatePerson } from './dashboard-template-2-helpers';
import { openVersionHistory } from './dashboard-template-3-helpers';
import { apiPatch } from './dashboard-shared-helpers';
import { addRowsThroughApi, USE_CASE_TIMEOUT } from './dashboard-usecase-helpers';
import { publishCurrentDatabasePage } from './publish-database-helpers';
import { closeRelationMenu, selectRelationRowByName } from './relation-test-helpers';
import { closeTemplateEditor, createTemplate, selectTemplate } from './row-template-helpers';
import { templateProperty } from './row-template-repeat';
import { CalendarSelectors, DatabaseViewSelectors } from './selectors';
import { peekPropertyValue, setPeekTitle } from './side-peek-helpers';

const WAIT = { timeout: USE_CASE_TIMEOUT };

/** The names of the hues in the menus, by the names that select options store. */
const HUE_NAMES: Record<string, string> = {
  Purple: 'Mauve',
  Pink: 'Lilac',
  LightPink: 'Camellia',
  Orange: 'Papaya',
  Yellow: 'Mango',
  Lime: 'Olive',
  Green: 'Grass',
  Aqua: 'Jade',
  Blue: 'Azure',
  Cream: 'Iron',
};

/** A whole text, whatever spaces are around it. */
function exactly(text: string) {
  return new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);
}

// ---------------------------------------------------------------------------
// The settings
// ---------------------------------------------------------------------------

const settingsMenus = (page: Page) =>
  page.locator('[data-slot="dropdown-menu-content"]:visible, [data-slot="dropdown-menu-sub-content"]:visible');
const panel = (page: Page) => page.getByTestId('color-rules-panel');
const ruleRows = (page: Page) => page.getByTestId('color-rule-row');
const rulesFor = (page: Page, property: string) =>
  ruleRows(page).filter({ has: page.getByText(property, { exact: true }) });
const addButton = (page: Page) => page.getByTestId('color-rule-add');
const deleteButton = (page: Page) => page.getByTestId('color-rule-delete');

/** From a page of the settings to the list of the rules. */
async function returnToList(page: Page) {
  while (!(await addButton(page).isVisible())) {
    await page
      .getByTestId('color-rules-back')
      .or(page.getByTestId('mobile-sheet').getByRole('button', { name: 'Back' }))
      .first()
      .click();
  }
}

const settingsButton = (scope: Page | Locator) =>
  scope.getByTestId('database-actions-settings').or(scope.getByTestId('dashboard-widget-settings-button'));

/** Opens the list of the rules of the view that `scope` shows: the page, or one widget of a dashboard. */
export async function openColorRules(page: Page, scope: Page | Locator = page) {
  if (!(await panel(page).isVisible())) {
    // The menu closes if the view was still being switched to.
    await expect(async () => {
      if ((await settingsMenus(page).count()) === 0) await settingsButton(scope).first().click({ timeout: 5000 });
      await page.getByTestId('color-rules-trigger').click({ timeout: 5000 });
      await expect(panel(page)).toBeVisible({ timeout: 5000 });
    }).toPass(WAIT);
  }

  await returnToList(page);
}

export async function openWidgetColorRules(page: Page, widget: string) {
  const scope = widgetLocator(page, widget);

  await scope.hover();
  await openColorRules(page, scope);
}

export async function closeSettings(page: Page) {
  await expect
    .poll(async () => {
      if ((await settingsMenus(page).count()) + (await panel(page).count()) === 0) return 'closed';
      await page.keyboard.press('Escape');
      return 'open';
    }, WAIT)
    .toBe('closed');
}

async function openRule(page: Page, property: string) {
  await returnToList(page);
  await rulesFor(page, property).last().click();
  await expect(deleteButton(page)).toBeVisible(WAIT);
}

/** Adds a rule and stays on its page. */
async function startRule(page: Page, property: string) {
  await returnToList(page);
  await addButton(page).click();
  await page
    .locator('[data-testid^="color-rule-property-"]')
    .filter({ hasText: exactly(property) })
    .click();
  await expect(deleteButton(page)).toBeVisible(WAIT);
}

export async function addRule(page: Page, property: string) {
  await startRule(page, property);
  await returnToList(page);
}

/** The signs that the desktop app shows for conditions on numbers are words here. */
const CONDITION_NAMES: Record<string, string> = {
  '=': 'Equals',
  '≠': 'Does not equal',
  '<': 'Is less than',
  '≤': 'Is less than or equal to',
  '>': 'Is greater than',
  '≥': 'Is greater than or equal to',
};

async function choosePart(page: Page, title: 'Condition' | 'Date', choice: string) {
  const row = page.locator('[data-testid^="color-rule-part-"]').filter({ hasText: new RegExp(`^\\s*${title}`) });

  await row.click();
  await page
    .getByTestId('color-rule-choice')
    .filter({ hasText: exactly(choice) })
    .click();
  // It is off until the server has answered.
  await expect(row).toBeEnabled(WAIT);
  await expect(row).toContainText(choice, WAIT);
}

const chooseCondition = (page: Page, condition: string) =>
  choosePart(page, 'Condition', CONDITION_NAMES[condition] ?? condition);

/** Days that move on with the calendar, like "Past 30 days" or "This week". */
const RELATIVE_DATE = /^(This|Past|Next)(?: (\d+))? (day|week|month|year)s?$/;

async function chooseRelativeDate(page: Page, [, direction, amount, unit]: string[]) {
  const choose = async (part: 'direction' | 'unit', value: string) => {
    await page.getByTestId(`color-rule-date-relative-${part}`).click();
    await page.locator(`[data-testid="color-rule-date-relative-${part}-option"][data-value="${value}"]`).click();
    await expect(page.getByTestId(`color-rule-date-relative-${part}`)).toHaveAttribute('data-value', value);
  };

  await choose('direction', direction.toLowerCase());
  await choose('unit', unit);
  if (amount) await page.getByTestId('color-rule-date-relative-amount').fill(amount);
}

/** A text or a number, a day by its name, or the names of options, people or rows. */
async function enterValue(page: Page, value: string) {
  const input = page.getByTestId('color-rule-value-input');

  if (await input.isVisible()) {
    await input.fill(value);
    return;
  }

  await page.getByTestId('color-rule-part-value').click();
  const choices = page.getByTestId('color-rule-option').or(page.getByTestId('color-rule-person'));
  const relativeDate = value.match(RELATIVE_DATE);

  await expect(choices.or(page.locator('[data-testid^="color-rule-date-"]')).first()).toBeVisible(WAIT);
  if (relativeDate) {
    await chooseRelativeDate(page, relativeDate);
  } else if ((await choices.count()) === 0) {
    await page.getByRole('button', { name: value, exact: true }).click();
  } else {
    for (const item of value.split(',').map((item) => item.trim())) {
      const isPerson = item === 'me' || item === 'the teammate';
      const choice = choices.filter({
        hasText: isPerson ? (await templatePerson(page, page.request, item)).name : item,
      });

      await choice.click();
      await expect(choice).toHaveAttribute('data-checked', 'true');
    }
  }

  await page
    .getByTestId('color-rules-back')
    .or(page.getByTestId('mobile-sheet').getByRole('button', { name: 'Back' }))
    .first()
    .click();
}

async function chooseColor(page: Page, color: string) {
  const tile = panel(page).getByRole('button', { name: color, exact: true });

  await tile.click();
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
}

async function chooseTarget(page: Page, target: string) {
  const choice = panel(page).getByRole('button', { name: target, exact: true });

  await choice.click();
  await expect(choice).toHaveAttribute('aria-pressed', 'true', WAIT);
}

export async function setRuleCondition(page: Page, property: string, condition: string) {
  await openRule(page, property);
  await chooseCondition(page, condition);
}

export async function setRuleValue(page: Page, property: string, value: string) {
  await openRule(page, property);
  await enterValue(page, value);
}

export async function setRuleColor(page: Page, property: string, color: string) {
  await openRule(page, property);
  await chooseColor(page, color);
}

export async function setRuleTarget(page: Page, property: string, target: string) {
  await openRule(page, property);
  await chooseTarget(page, target);
}

export async function stopMatchingOptions(page: Page, property: string) {
  await openRule(page, property);
  const toggle = page.getByTestId('color-rule-match-option');

  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
}

/** Adds the rules of a table below the ones there are. An empty cell is left as it is. */
export async function addRules(page: Page, rules: Record<string, string>[]) {
  for (const rule of rules) {
    await startRule(page, rule.property);
    if (rule.date) await choosePart(page, 'Date', rule.date);
    if (rule.condition) await chooseCondition(page, rule.condition);
    if (rule.value) await enterValue(page, rule.value);
    if (rule.color) await chooseColor(page, rule.color);
    if (rule['apply to']) await chooseTarget(page, rule['apply to']);
  }

  await returnToList(page);
}

export async function deleteRule(page: Page, property: string) {
  await returnToList(page);
  // The list opens before its rules have loaded.
  await expect(rulesFor(page, property).last()).toBeVisible(WAIT);
  const count = await ruleRows(page).count();

  await openRule(page, property);
  await deleteButton(page).click();
  await expect(ruleRows(page)).toHaveCount(count - 1, WAIT);
}

export async function moveRuleToTop(page: Page, property: string) {
  await openRule(page, property);
  const up = page.getByTestId('color-rule-move-up');

  while (await up.isEnabled()) await up.click();
  await returnToList(page);
  await expect(ruleRows(page).first()).toContainText(property);
}

/** Two people choose the property of a new rule at the same time. */
export async function addRulesTogether(pages: Page[], properties: string[]) {
  const choices = pages.map((page, index) =>
    page.locator('[data-testid^="color-rule-property-"]').filter({ hasText: exactly(properties[index]) })
  );

  for (const [index, page] of pages.entries()) {
    await returnToList(page);
    await addButton(page).click();
    await expect(choices[index]).toBeVisible(WAIT);
  }

  await Promise.all(choices.map((choice) => choice.click()));
  await Promise.all(pages.map((page) => expect(deleteButton(page)).toBeVisible(WAIT)));
  await Promise.all(pages.map(returnToList));
}

const ruleIds = (page: Page) =>
  ruleRows(page).evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.ruleId));

/** Drags the last rule by its handle above the first one. */
export async function dragLastRuleToTop(page: Page) {
  await returnToList(page);
  await expect(ruleRows(page).first()).toBeVisible(WAIT);
  const ids = await ruleIds(page);
  const handle = await ruleRows(page).last().getByTestId('color-rule-drag-handle').boundingBox();
  const target = await ruleRows(page).first().boundingBox();

  if (!handle || !target) throw new Error('The rules are not visible');
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 });
  await page.mouse.move(target.x + target.width / 2, target.y + 3, { steps: 3 });
  await page.mouse.up();
  await expect.poll(() => ruleIds(page)).toEqual([ids[ids.length - 1], ...ids.slice(0, -1)]);
}

/** Neither the page nor the menu of its view offers the rules. */
export async function expectNoColorRules(page: Page) {
  const settings = page.getByTestId('database-actions-settings');

  await expect(DatabaseViewSelectors.viewTab(page).or(page.getByTestId('database-view-pill')).first()).toBeVisible(WAIT);
  if ((await settings.count()) > 0) {
    await settings.first().click();
    await expect(settingsMenus(page).first()).toBeVisible(WAIT);
  }

  await expect(page.getByTestId('color-rules-trigger')).toHaveCount(0);
  await closeSettings(page);
}

// ---------------------------------------------------------------------------
// The view and its options
// ---------------------------------------------------------------------------

/** Reloads the page as the browser of a phone, which also has a narrow window. */
export async function openOnPhone(page: Page) {
  const { userAgent, viewport } = devices['Pixel 7'];
  const session = await page.context().newCDPSession(page);

  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await session.send('Emulation.setUserAgentOverride', { userAgent });
  await page.setViewportSize(viewport);
  await page.reload({ waitUntil: 'domcontentloaded' });
}

/** Duplicates a view from the menu of its tab. The copy opens. */
export async function duplicateView(page: Page, name: string) {
  const tab = DatabaseViewSelectors.viewTab(page).filter({ hasText: exactly(name) });

  await tab.click({ button: 'right' });
  await DatabaseViewSelectors.tabActionDuplicate(page).click();
  await expect(DatabaseViewSelectors.viewTab(page).filter({ hasText: exactly(`${name} (Copy)`) })).toBeVisible(WAIT);
}

/** Changes the color of a select option in the menu that a cell with this option opens. */
export async function setOptionColor(page: Page, option: string, color: string) {
  const menu = page.getByTestId('select-option-menu');

  await page
    .locator('[data-testid^="select-option-cell-"]')
    .filter({ has: page.getByText(option, { exact: true }) })
    .first()
    .click();
  await menu
    .locator('[data-testid^="select-option-"]')
    .filter({ hasText: exactly(option) })
    .getByRole('button')
    .click();
  // The tiles are named by their token, which has the number of the hue.
  const hue = Object.values(HUE_NAMES).findIndex((name) => name.toLowerCase() === color.toLowerCase()) + 1;

  await page.getByRole('button', { name: `var(--tag-fill-${String(hue).padStart(2, '0')}-light)` }).click();
  await expect
    .poll(async () => {
      if ((await menu.count()) === 0) return 'closed';
      await page.keyboard.press('Escape');
      return 'open';
    }, WAIT)
    .toBe('closed');
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

/** The database of the scenario that has the row `title` and `property`. */
function databaseWith(page: Page, title: string, property: string) {
  const databases = Object.values(dashboardWorld(page).databases);
  const database = databases.find(({ rowIds, fieldIds }) => rowIds[title] && fieldIds[property]);

  if (!database) throw new Error(`No database has a row "${title}" and a property "${property}"`);
  return database;
}

/** Links the row `related` in a relation of the grid on the screen. */
export async function linkRow(page: Page, title: string, property: string, related: string) {
  const { rowIds, fieldIds } = databaseWith(page, title, property);
  const cell = page.getByTestId(`grid-cell-${rowIds[title]}-${fieldIds[property]}`);

  await cell.click();
  await selectRelationRowByName(page, related);
  await closeRelationMenu(page);
  await expect(cell).toContainText(related, WAIT);
}

export async function dragCardToColumn(page: Page, title: string, column: string) {
  const card = page.locator('[data-card-id]').filter({ has: page.getByText(title, { exact: true }) });
  const name = page.getByTestId('board-column-name').filter({ hasText: exactly(column) });
  const target = page.getByTestId('board-column').filter({ has: name });
  const from = await card.first().boundingBox();
  const to = await target.boundingBox();

  if (!from || !to) throw new Error('The card or its destination is not visible');
  await dragFromTo(
    page,
    { x: from.x + from.width / 2, y: from.y + from.height / 2 },
    { x: to.x + to.width / 2, y: to.y + Math.min(to.height / 2, 80) }
  );
  await expect(target.locator('[data-card-id]').filter({ hasText: title })).toBeVisible(WAIT);
}

/** Opens the value of a property on a page or in a row template. What the view hides is folded there. */
async function openProperty(page: Page, value: Locator) {
  const showHidden = page.getByRole('button', { name: /^Show \d+ hidden fields?$/ });

  await expect(value.or(showHidden).first()).toBeVisible(WAIT);
  if (!(await value.isVisible())) await showHidden.click();
  await value.click();
}

export async function clearDateOnPage(page: Page, property: string) {
  await openProperty(page, peekPropertyValue(page, property));
  await page.getByTestId('clear-date-button').click();
  await expect(page.getByTestId('datetime-picker-popover')).toHaveCount(0);
}

/** Ticks a task of a checklist on the page that is open. */
export async function completeTask(page: Page, property: string, task: string) {
  await openProperty(page, peekPropertyValue(page, property));
  const names = page.locator('textarea[data-task-id]');

  await expect(names.first()).toBeVisible(WAIT);
  const id = await names.evaluateAll(
    (areas, task) =>
      areas.map((area) => area as HTMLTextAreaElement).find(({ value }) => value === task)?.dataset.taskId,
    task
  );
  const box = page.locator('span.cursor-pointer');

  // The innermost element that has both the name and the box of the task.
  await page
    .locator('div')
    .filter({ has: page.locator(`textarea[data-task-id="${id}"]`) })
    .filter({ has: box })
    .last()
    .locator(box)
    .click();
}

/** Makes a row template whose date is the day on which a row is made from it. */
export async function addTemplateWithToday(page: Page, name: string, property: string) {
  const editor = await createTemplate(page, name);

  await openProperty(page, templateProperty(editor, property).getByText('Empty', { exact: true }));
  await page.getByTestId('template-mention-@today').click();
  await closeTemplateEditor(page);
}

/** Its page stays open. */
export async function addRowFromTemplate(page: Page, template: string, title: string) {
  await selectTemplate(page, template);
  await setPeekTitle(page, title);
}

/** The group of a grid whose header is the last one above the row. */
export async function expectRowInGroup(page: Page, title: string, group: string) {
  const row = page.getByTestId(ROW_TEST_IDS.Grid).filter({ has: page.getByText(title, { exact: true }) });

  await expect
    .poll(async () => {
      const top = (await row.boundingBox())?.y ?? 0;
      const headers = await page.locator('[data-testid^="grid-group-header-"]').all();
      let last = '';

      for (const header of headers) {
        if (((await header.boundingBox())?.y ?? Infinity) < top) last = (await header.textContent()) ?? '';
      }

      return last;
    }, WAIT)
    .toContain(group);
}

// ---------------------------------------------------------------------------
// Somebody else
// ---------------------------------------------------------------------------

/** Opens the page of a database in the browser of the member that the scenario invited. */
export async function openPageAsTeammate(page: Page, name: string) {
  const { workspaceId } = dashboardWorld(page);

  watchColorRequests(await openPathAsMember(page, `/app/${workspaceId}/${fixtureDatabase(page, name).pageId}`));
  await expect(DatabaseViewSelectors.viewTab(memberPage(page)).first()).toBeVisible(WAIT);
}

async function dragCalendarEvent(page: Page, row: string, day: Date) {
  const place = (await CalendarSelectors.event(page).allTextContents()).findIndex((text) => text.includes(row));

  await dragEventToDate(page, place, day);
  await expect(CalendarSelectors.dayCellByDate(page, formatDateForCalendar(day)).filter({ hasText: row })).toBeVisible(
    WAIT
  );
}

/** The days that events were on before somebody dragged them, by the text on them. */
const firstDays = new WeakMap<Page, Map<string, Dayjs>>();

/**
 * To the middle of its month, which the calendar shows on every date. The page
 * tells the day it comes from: midnight may have passed since the row was made.
 */
export async function dragCalendarEventAway(page: Page, row: string) {
  const event = CalendarSelectors.event(page).filter({ hasText: row });
  const cell = CalendarSelectors.dayCell(page).filter({ has: event });

  await expect(cell).toBeVisible(WAIT);
  const day = dayjs(await cell.getAttribute('data-date'));

  firstDays.set(page, new Map(firstDays.get(page)).set(row, day));
  await dragCalendarEvent(page, row, day.date(day.date() === 15 ? 16 : 15).toDate());
}

export async function dragCalendarEventBack(page: Page, row: string) {
  const day = firstDays.get(page)?.get(row);

  if (!day) throw new Error(`Nobody has dragged "${row}" to another day`);
  await dragCalendarEvent(page, row, day.toDate());
}

const visitors = new WeakMap<Page, Page>();

/** The page of somebody who is not signed in. */
export function visitorPage(page: Page): Page {
  const visitor = visitors.get(page);

  if (!visitor) throw new Error('No visitor has opened a published page');
  return visitor;
}

export async function openPublishedPageAsVisitor(page: Page) {
  const url = await publishCurrentDatabasePage(page);
  const context = await page.context().browser()?.newContext({ viewport: page.viewportSize() });

  if (!context) throw new Error('The visitor needs a browser');
  const visitor = await context.newPage();

  visitors.set(page, visitor);
  watchColorRequests(visitor);
  await visitor.goto(url, { waitUntil: 'domcontentloaded' });
  await expect(DatabaseViewSelectors.viewTab(visitor).first()).toBeVisible(WAIT);
}

export async function closeVisitorPage(page: Page) {
  await visitors.get(page)?.context().close();
  visitors.delete(page);
}

export const savedVersion = (page: Page) => page.getByTestId('database-version-history-modal');

export async function openSavedVersion(page: Page, database: string) {
  await openVersionHistory(page, database);
  // The version that somebody saved has a name, those of the server have a time.
  await savedVersion(page).getByTestId('database-history-version').filter({ hasText: 'clean-up' }).first().click();
}

// ---------------------------------------------------------------------------
// Many rows
// ---------------------------------------------------------------------------

/** Rows with numbered names, like "Order 001" to "Order 230". Those of `values` have values as well. */
export async function addNumberedRows(
  page: Page,
  database: string,
  [first, last]: [string, string],
  values: Record<string, string>[]
) {
  const [, name, from] = first.match(/^(.*?)(\d+)$/) ?? [];
  const to = last.slice(name.length);

  if (!last.startsWith(name) || to.length !== from.length) throw new Error(`"${first}" to "${last}" are no such rows`);
  const rows = Array.from({ length: Number(to) - Number(from) + 1 }, (_, index) => {
    const title = `${name}${String(Number(from) + index).padStart(from.length, '0')}`;

    return { title, cells: values.find((row) => row.Name === title) ?? { Name: title } };
  });

  await addRowsThroughApi(page, page.request, database, rows, USE_CASE_TIMEOUT, 6);
}

/** Turns the wheel until the row is on the screen. The table only has the rows around it. */
export async function scrollToRow(page: Page, row: string, direction: 'up' | 'down') {
  const title = page.getByTestId(ROW_TEST_IDS.Grid).getByText(row, { exact: true });
  const { width, height } = page.viewportSize() ?? { width: 1440, height: 900 };

  await page.mouse.move(width / 2, height / 2);
  await expect(async () => {
    if (await title.isVisible()) await title.scrollIntoViewIfNeeded();
    else await page.mouse.wheel(0, direction === 'down' ? 1500 : -1500);
    await expect(title).toBeInViewport({ timeout: 250 });
  }).toPass(WAIT);
}

// ---------------------------------------------------------------------------
// The colors
// ---------------------------------------------------------------------------

/** What shows a row as a whole, by its test id. A row id has 36 characters. */
const ROW_TEST_IDS: Record<string, RegExp> = {
  Grid: /^grid-row-.{36}$/,
  List: /^list-row-content-.{36}$/,
  Gallery: /^gallery-card-.{36}$/,
  Feed: /^feed-card-.{36}$/,
};

/**
 * Everything that shows the row `title` as a whole. A row can be there more
 * than once: a card in each column of its options, or a bar with its row of
 * the table beside.
 */
function rowElements(scope: Page | Locator, layout: string, title: string): Locator {
  // The title is looked for in every element, so it must not start from `scope`.
  const page = 'page' in scope ? scope.page() : scope;
  const withTitle = (elements: Locator) => elements.filter({ has: page.getByText(title, { exact: true }) });

  switch (layout) {
    case 'Board':
      return withTitle(scope.locator('[data-card-id]'));
    case 'Calendar':
      return withTitle(scope.locator('.fc-event').getByTestId(/^calendar-event-.{36}$/));
    case 'Agenda':
      return scope.locator('.mobile-calendar li').filter({ hasText: title });
    case 'Timeline':
      return withTitle(scope.getByTestId(/^timeline-bar-.{36}$/))
        .locator('.event-content')
        .or(
          // The table beside the bars can also show the titles of related rows.
          scope.getByTestId(/^timeline-sidebar-cell-.{36}$/).filter({
            has: page
              .getByText(title, { exact: true })
              .and(page.locator(':not([data-testid^="timeline-table-cell-"] *)')),
          })
        );
    default:
      if (!ROW_TEST_IDS[layout]) throw new Error(`Unknown layout "${layout}"`);
      return withTitle(scope.getByTestId(ROW_TEST_IDS[layout]));
  }
}

/**
 * The stored color that an element says it has, or how its background differs
 * from that color. Null if it says nothing.
 */
async function colorOf(element: Locator, attribute: 'data-row-color' | 'data-cell-color') {
  const color = await element.getAttribute(attribute);
  const hue = boardColumnTint(color ?? undefined)?.background;

  if (color === null || !hue) return color;
  const isPainted = await element.evaluate((node, hue) => {
    const probe = document.createElement('div');
    const backgrounds = [node, ...node.querySelectorAll('*')].flatMap((element) =>
      [undefined, '::before'].map((part) => getComputedStyle(element, part).backgroundImage)
    );

    probe.style.backgroundImage = `linear-gradient(${hue}, ${hue})`;
    document.body.append(probe);
    const layer = getComputedStyle(probe).backgroundImage;

    probe.remove();
    return backgrounds.some((background) => background.includes(layer));
  }, hue);

  return isPainted ? color : `${color}, but it is painted otherwise`;
}

const shownName = (color: string | null) => (color === null || color === 'default' ? '' : HUE_NAMES[color] ?? color);

async function shownRow(page: Page, scope: Page | Locator, layout: string, row: Record<string, string>) {
  const elements = await rowElements(scope, layout, row.row).all();

  if (elements.length === 0) return { row: `${row.row} is not shown` };
  const colors = await Promise.all(elements.map((element) => colorOf(element, 'data-row-color')));
  const shown: Record<string, string> = { row: row.row };

  for (const column of Object.keys(row).slice(1)) {
    if (column === 'color') {
      shown.color = [...new Set(colors.map(shownName))].join(' and ');
      continue;
    }

    // A cell without a color of its own shows the one of its row.
    const cell = elements[0].locator(`[data-column-id="${databaseWith(page, row.row, column).fieldIds[column]}"]`);

    shown[column] = shownName((await colorOf(cell, 'data-cell-color')) ?? colors[0]);
  }

  return shown;
}

/** Longer than Web collects changes before it asks for colors. */
const SETTLED_MS = 800;

/** The requests of a page about colors: those without an answer yet, and when one last began or ended. */
const colorRequests = new WeakMap<Page, { waiting: Set<Request>; changedAt: number }>();

/** Follows the requests of a page about colors and their settings. Call it before the page shows a database. */
export function watchColorRequests(page: Page) {
  const known = colorRequests.get(page);

  if (known) return known;
  const requests = { waiting: new Set<Request>(), changedAt: 0 };
  const follow = (isWaiting: boolean) => (request: Request) => {
    if (!/\/row-colors(\/settings)?$/.test(request.url())) return;
    if (isWaiting) requests.waiting.add(request);
    else requests.waiting.delete(request);
    requests.changedAt = Date.now();
  };

  page.on('request', follow(true));
  page.on('requestfinished', follow(false));
  page.on('requestfailed', follow(false));
  colorRequests.set(page, requests);
  return requests;
}

/**
 * Compares the colors of the rows of a table: `| row | color | <property> … |`.
 * `scope` is the page, the page of somebody else, or a widget. The names of the
 * databases are those of the scenario of `page`.
 *
 * A row whose color has not arrived yet looks like one without a color. So this
 * only looks when Web has not asked about colors for a while.
 */
export async function expectRuleColors(
  page: Page,
  layout: string,
  rows: Record<string, string>[],
  scope: Page | Locator = page
) {
  const requests = watchColorRequests('page' in scope ? scope.page() : scope);
  const start = Date.now();

  await expect
    .poll(async () => {
      if (requests.waiting.size > 0 || Date.now() - Math.max(start, requests.changedAt) < SETTLED_MS) {
        return 'Web is still asking about colors';
      }

      return Promise.all(rows.map((row) => shownRow(page, scope, layout, row))).catch((error: Error) => error.message);
    }, WAIT)
    .toEqual(rows);
}

/** Compares the rules in the open settings from the top: `| property | condition | color |`. */
export async function expectRules(page: Page, rules: Record<string, string>[]) {
  await expect
    .poll(async () => {
      const rows = await ruleRows(page).all();

      return Promise.all(
        rows.map(async (row) => {
          const condition = (await row.getByTestId('color-rule-summary').innerText()).replace(/\s+/g, ' ').trim();
          const color = await row.getByTestId('color-rule-color-icon').getAttribute('data-color');
          const property = (await row.innerText()).split('\n')[0].trim();

          return { property, condition, color: shownName(color) };
        })
      ).catch((error: Error) => error.message);
    }, WAIT)
    .toEqual(rules);
}

/** Everybody has rules about these properties, whatever their order is, and has them in the same order. */
export async function expectSameRules(pages: Page[], properties: string[]) {
  await expect
    .poll(async () => {
      const lists = await Promise.all(pages.map(ruleIds));
      const names = await ruleRows(pages[0]).allInnerTexts();

      return {
        properties: names.map((text) => text.split('\n')[0].trim()).sort(),
        isSame: lists.every((ids) => ids.join() === lists[0].join()),
      };
    }, WAIT)
    .toEqual({ properties: [...properties].sort(), isSame: true });
}

/** Locks a database like the desktop app does it: the lock is on the view through which it is opened. */
export async function lockPage(page: Page, name: string) {
  const { workspaceId, owner } = dashboardWorld(page);
  const [view, viewId] = Object.entries(fixtureDatabase(page, name).views)[0];

  await apiPatch(page.request, owner.accessToken, `/api/workspace/${workspaceId}/page-view/${viewId}`, {
    name: view,
    is_locked: true,
  });
  await expect(page.getByTestId('page-locked-badge')).toBeVisible(WAIT);
}
