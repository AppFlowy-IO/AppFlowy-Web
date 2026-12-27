/**
 * Steps of `conditional-color*.feature`: the color rules of a view, and the
 * colors they give to its rows. Databases, rows and views are described with
 * the tables of the dashboard templates.
 */
import { expect } from '@playwright/test';
import { createBdd, type DataTable } from 'playwright-bdd';

import {
  addNumberedRows,
  addRowFromTemplate,
  addRule,
  addRules,
  addRulesTogether,
  addTemplateWithToday,
  clearDateOnPage,
  closeSettings,
  closeVisitorPage,
  completeTask,
  deleteRule,
  dragCalendarEventAway,
  dragCalendarEventBack,
  dragCardToColumn,
  dragLastRuleToTop,
  duplicateView,
  expectNoColorRules,
  expectRowInGroup,
  expectRuleColors,
  expectRules,
  expectSameRules,
  linkRow,
  lockPage,
  moveRuleToTop,
  openColorRules,
  openOnPhone,
  openPageAsTeammate,
  openPublishedPageAsVisitor,
  openSavedVersion,
  openWidgetColorRules,
  savedVersion,
  scrollToRow,
  setOptionColor,
  setRuleColor,
  setRuleCondition,
  setRuleTarget,
  setRuleValue,
  stopMatchingOptions,
  visitorPage,
  watchColorRequests,
} from '../../support/conditional-color-helpers';
import { dashboardWorld, inviteDashboardMember, memberPage, widgetLocator } from '../../support/dashboard-test-helpers';
import { restoreSavedVersion, saveDatabaseVersion } from '../../support/dashboard-template-3-helpers';
import {
  addFilterByFieldName,
  changeCheckboxFilterCondition,
  CheckboxFilterCondition,
} from '../../support/filter-test-helpers';
import { expandSpaceByName } from '../../support/page-utils';

const { Given, When, Then, Before, After } = createBdd();

Before({ tags: '@conditional-color' }, async ({ page }) => {
  watchColorRequests(page);
});

After({ tags: '@conditional-color' }, async ({ page }) => {
  await closeVisitorPage(page);
});

// ---------------------------------------------------------------------------
// The settings
// ---------------------------------------------------------------------------

When('I open the color rules of the current view', async ({ page }) => {
  await openColorRules(page);
});

When('I open the color rules of the {string} widget', async ({ page }, widget: string) => {
  await openWidgetColorRules(page, widget);
});

When('I close the settings', async ({ page }) => {
  await closeSettings(page);
});

When('I add a color rule for the property {string}', async ({ page }, property: string) => {
  await addRule(page, property);
});

When('I add these color rules:', async ({ page }, table: DataTable) => {
  await addRules(page, table.hashes());
});

When(
  'I set the condition of the color rule for {string} to {string}',
  async ({ page }, property: string, condition: string) => {
    await setRuleCondition(page, property, condition);
  }
);

When('I compare the color rule for {string} with {string}', async ({ page }, property: string, value: string) => {
  await setRuleValue(page, property, value);
});

When('I give the color rule for {string} the color {string}', async ({ page }, property: string, color: string) => {
  await setRuleColor(page, property, color);
});

When('I turn off "Match option" of the color rule for {string}', async ({ page }, property: string) => {
  await stopMatchingOptions(page, property);
});

When('I apply the color rule for {string} to {string}', async ({ page }, property: string, target: string) => {
  await setRuleTarget(page, property, target);
});

When('I move the color rule for {string} to the top', async ({ page }, property: string) => {
  await moveRuleToTop(page, property);
});

When('I drag the last color rule to the top', async ({ page }) => {
  await dragLastRuleToTop(page);
});

When('I delete the color rule for {string}', async ({ page }, property: string) => {
  await deleteRule(page, property);
});

Then('I am not offered the color rules', async ({ page }) => {
  await expectNoColorRules(page);
});

When('the teammate opens the color rules of the current view', async ({ page }) => {
  await openColorRules(memberPage(page));
});

When('the teammate adds these color rules:', async ({ page }, table: DataTable) => {
  await addRules(memberPage(page), table.hashes());
});

When('the teammate moves the color rule for {string} to the top', async ({ page }, property: string) => {
  await moveRuleToTop(memberPage(page), property);
});

When(
  'the teammate gives the color rule for {string} the color {string}',
  async ({ page }, property: string, color: string) => {
    await setRuleColor(memberPage(page), property, color);
  }
);

When('the teammate deletes the color rule for {string}', async ({ page }, property: string) => {
  await deleteRule(memberPage(page), property);
});

When(
  'the teammate and I add color rules for {string} and {string} at the same time',
  async ({ page }, theirs: string, mine: string) => {
    await addRulesTogether([memberPage(page), page], [theirs, mine]);
  }
);

Then('my open settings show these color rules:', async ({ page }, table: DataTable) => {
  await expectRules(page, table.hashes());
});

Then('the teammate and I have the same color rules for {string}', async ({ page }, properties: string) => {
  await expectSameRules([page, memberPage(page)], properties.split(', '));
});

Given('a teammate who can only view and comment on the {string} space', async ({ page, request }, space: string) => {
  // The space of a scenario is named after its use case.
  expect(space).toBe(dashboardWorld(page).spaceName);
  await inviteDashboardMember(page, request, 'read-and-comment');
});

Given('the page {string} was locked in the desktop app', async ({ page }, name: string) => {
  await lockPage(page, name);
});

Then('the teammate is not offered the color rules', async ({ page }) => {
  await expectNoColorRules(memberPage(page));
});

Then('the visitor is not offered the color rules', async ({ page }) => {
  await expectNoColorRules(visitorPage(page));
});

// ---------------------------------------------------------------------------
// The view and its options
// ---------------------------------------------------------------------------

When('I open the page in the browser of a phone', async ({ page }) => {
  await openOnPhone(page);
});

When('I duplicate the {string} view', async ({ page }, name: string) => {
  await duplicateView(page, name);
});

When('I give the select option {string} the color {string}', async ({ page }, option: string, color: string) => {
  await setOptionColor(page, option, color);
});

When('I filter the grid where {string} is "unchecked"', async ({ page }, property: string) => {
  await addFilterByFieldName(page, property);
  await changeCheckboxFilterCondition(page, CheckboxFilterCondition.IsUnchecked);
});

When('I expand the {string} space in the sidebar', async ({ page }, space: string) => {
  await expandSpaceByName(page, space);
});

When('I switch to the dark theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-dark-mode', 'true');
});

When('the teammate opens the page {string}', async ({ page }, name: string) => {
  await openPageAsTeammate(page, name);
});

When('I publish the page and a visitor opens it', async ({ page }) => {
  await openPublishedPageAsVisitor(page);
});

Given('a version of the {string} database has been saved', async ({ page, request }, database: string) => {
  await saveDatabaseVersion(page, request, database);
});

When('I look at the saved version of the {string} database', async ({ page }, database: string) => {
  await openSavedVersion(page, database);
});

When('I bring the saved version back', async ({ page }) => {
  await restoreSavedVersion(page);
});

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

When(
  'I link {string} in the {string} property of {string}',
  async ({ page }, related: string, property: string, title: string) => {
    await linkRow(page, title, property, related);
  }
);

When('I drag the card {string} to the board column {string}', async ({ page }, title: string, column: string) => {
  await dragCardToColumn(page, title, column);
});

Given(
  '{string} has the rows {string} to {string}, with these values:',
  async ({ page }, database: string, first: string, last: string, table: DataTable) => {
    await addNumberedRows(page, database, [first, last], table.hashes());
  }
);

When('I scroll {word} to the row {string}', async ({ page }, direction: string, row: string) => {
  if (direction !== 'up' && direction !== 'down') throw new Error(`Unknown direction "${direction}"`);
  await scrollToRow(page, row, direction);
});

When('I drag the calendar event {string} from today to another day of the month', async ({ page }, row: string) => {
  await dragCalendarEventAway(page, row);
});

When('I drag the calendar event {string} back to today', async ({ page }, row: string) => {
  await dragCalendarEventBack(page, row);
});

When('I clear {string} on the open page', async ({ page }, property: string) => {
  await clearDateOnPage(page, property);
});

When('I complete the task {string} of {string} on the open page', async ({ page }, task: string, property: string) => {
  await completeTask(page, property, task);
});

Given('the row template {string} fills in {string} with today', async ({ page }, name: string, property: string) => {
  await addTemplateWithToday(page, name, property);
});

When('I create a row named {string} from the row template {string}', async ({ page }, title: string, name: string) => {
  await addRowFromTemplate(page, name, title);
});

Then('the grid row {string} is in the group {string}', async ({ page }, title: string, group: string) => {
  await expectRowInGroup(page, title, group);
});

// ---------------------------------------------------------------------------
// The colors
// ---------------------------------------------------------------------------

Then('the {string} shows these rule colors:', async ({ page }, layout: string, table: DataTable) => {
  await expectRuleColors(page, layout, table.hashes());
});

Then('the {string} widget shows these rule colors:', async ({ page }, widget: string, table: DataTable) => {
  await expectRuleColors(page, 'Grid', table.hashes(), widgetLocator(page, widget));
});

Then('the teammate sees these rule colors in the {string}:', async ({ page }, layout: string, table: DataTable) => {
  await expectRuleColors(page, layout, table.hashes(), memberPage(page));
});

Then('the visitor sees these rule colors in the {string}:', async ({ page }, layout: string, table: DataTable) => {
  await expectRuleColors(page, layout, table.hashes(), visitorPage(page));
});

Then(
  'the saved version shows these rule colors in the {string}:',
  async ({ page }, layout: string, table: DataTable) => {
    await expectRuleColors(page, layout, table.hashes(), savedVersion(page));
  }
);
