import { randomUUID } from 'node:crypto';

import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { signInAndWaitForApp } from '../../support/auth-flow-helpers';
import { Management, message, reminder, watched, type Rule } from '../../support/automation-management';
import { guestGrid, checkWebhooks, toggleWebhooks, webhookFixture } from '../../support/automation-management-access';
import {
  calendarMessage,
  setCalendar,
  checkNextCalendar,
  type Cadence,
} from '../../support/automation-management-calendar';
import { paired } from '../../support/automation-peer';
import { openRoute } from '../../support/automation-walkthrough';
import { apiHeaders, apiPatch } from '../../support/dashboard-shared-helpers';
import { createDatabaseView } from '../../support/database-ui-helpers';
import { addRows, typeTextIntoCell } from '../../support/field-type-helpers';
import { addInputField } from '../../support/formula-test-helpers';
import { deleteFieldFromGridHeader } from '../../support/relation-test-helpers';
import { getVisibleDataRowIds } from '../../support/row-detail-helpers';
import { DatabaseGridSelectors } from '../../support/selectors';
import { generateRandomEmail, TestConfig } from '../../support/test-config';

import type { DatabaseRule } from '../../../src/application/services/js-services/http/automation-api';

const { Given, When, Then, After } = createBdd();
const grids = new WeakMap<Page, Management>();
const saved = new WeakMap<Page, Rule>();
const queued = new WeakMap<Page, string>();

function grid(page: Page) {
  const value = grids.get(page);

  if (!value) throw new Error('Missing task list');
  return value;
}

function current(page: Page) {
  const value = saved.get(page);

  if (!value) throw new Error('Missing saved reminder');
  return value;
}

After({ tags: '@automation-management' }, async ({ page, $testInfo }) => {
  if (!paired || $testInfo.errors.length) return;
  const tasks = grid(page);

  if (tasks.id === 43) return;
  await tasks.desktop(current(page), tasks.id === 26 ? 'absent' : 'history');
});

Given('a task list for walkthrough {int}', async ({ page, request }, id: number) => {
  await openRoute(page, () => signInAndWaitForApp(page, request, generateRandomEmail(), 0));
  await openRoute(page, () => createDatabaseView(page, 'Grid', 0));
  const tasks = await Management.onGrid(page, id);

  await typeTextIntoCell(page, tasks.title, 0, 'Review launch plan');
  grids.set(page, tasks);
});

When('I save and run a manual reminder on the first task', async ({ page }) => {
  const tasks = grid(page);
  const rule = await tasks.manualRule(tasks.rows[0]);

  saved.set(page, rule);
  await tasks.scene('Run now uses the current task. Its row ID is fixed.');
  queued.set(page, await tasks.run(rule, tasks.rows[0]));
});

async function checkRun(page: Page) {
  const tasks = grid(page);
  const rule = current(page);
  const [run] = await tasks.receipts(rule, [tasks.rows[0]], message);

  expect(run.id).toBe(queued.get(page));
  await tasks.history(rule, 1);
}

Then('the first task has one successful run and its message in my Inbox', async ({ page }) => {
  const tasks = grid(page);

  await checkRun(page);
  await tasks.scene('One notification was delivered. Open the Inbox to read it.');
  await tasks.close(true);
  await tasks.showInbox(message);
  await tasks.scene('The reminder appears with the message saved on this row.');
});

Then('history links the queued run to one delivered notification', async ({ page }) => {
  const tasks = grid(page);

  await tasks.scene('Open Run history to inspect the outcome of the queued reminder.');
  await checkRun(page);
  await tasks.scene('The run succeeded and reached one recipient.');
});

Then('the second task has no such rule', async ({ page }) => {
  const tasks = grid(page);
  const rule = current(page);

  await tasks.expectRejected(rule.path.replace(tasks.rows[0], tasks.rows[1]), -2);
});

Given('an active review reminder', async ({ page }) => {
  const tasks = grid(page);
  const rule = await tasks.manualRule();

  expect(rule.enabled).toBe(true);
  saved.set(page, rule);
});

When('I duplicate it and change the copy to a design reminder', async ({ page }) => {
  const tasks = grid(page);
  const rule = current(page);

  await tasks.scene('Duplicate the reminder to start with the same action.');
  await tasks.button('Options for ' + reminder).click();
  const copy = await tasks.save('Copy of ' + reminder, undefined, 'Duplicate');

  expect(copy.id).not.toBe(rule.id);
  expect(copy).toMatchObject({ enabled: false, actions: rule.actions, trigger: rule.trigger });
  await tasks.button(copy.name).click();
  await expect(tasks.field('Enabled')).not.toBeChecked();
  await tasks.scene('Leave the copy disabled while editing its name and message.');
  await tasks.field('Name').fill('Design reminder');
  await tasks.field('Notification message').fill('Review the latest design.');
  const changed = await tasks.save('Design reminder', copy);

  expect(changed.actions).toMatchObject([{ message: 'Review the latest design.' }]);
  await expect(tasks.entry(changed).getByRole('button', { name: 'Run now' })).toBeDisabled();
  expect(await tasks.runs(changed)).toEqual([]);
  await tasks.desktop(changed, 'inspect');
});

async function runOriginal(tasks: Management, rule: Rule) {
  const id = await tasks.run(rule, tasks.rows[0]);
  const [run] = await tasks.receipts(rule, [tasks.rows[0]], message);

  expect(run.id).toBe(id);
  await tasks.history(rule, 1);
}

Then('only the original can run and it still sends the original message', async ({ page }) => {
  const tasks = grid(page);
  const rule = current(page);

  expect(await tasks.get(rule.path)).toMatchObject({ enabled: true, revision: rule.revision, actions: rule.actions });
  await tasks.scene('Run the original. Its settings are independent of the copy.');
  await runOriginal(tasks, rule);
  await tasks.scene('The original reminder sent one notification.');
});

async function changeEnabled(tasks: Management, rule: Rule, enabled: boolean) {
  await tasks.button(rule.name).click();
  await expect(tasks.field('Enabled')).toBeChecked({ checked: !enabled });
  await tasks.field('Enabled').setChecked(enabled);
  const edited = await tasks.save(rule.name, rule);

  expect(edited).toMatchObject({ enabled, actions: rule.actions, trigger: rule.trigger });
  return edited;
}

When('I pause it and try to run the disabled reminder', async ({ page }) => {
  const tasks = grid(page);

  await tasks.scene('Clear Enabled and save the change to pause this reminder.');
  const paused = await changeEnabled(tasks, current(page), false);

  await expect(tasks.button('Run now')).toBeDisabled();
  const response = await page.request.post(TestConfig.apiUrl + paused.path + '/run', {
    headers: apiHeaders(tasks.token),
    data: { row_id: tasks.rows[0], request_id: randomUUID(), expected_revision: paused.revision },
  });

  expect((await response.json()).code).toBe(1008);
  expect(await tasks.runs(paused)).toEqual([]);
  await tasks.desktop(paused, 'paused');
  saved.set(page, paused);
});

Then('I can resume it and send the saved message to the first task', async ({ page }) => {
  const tasks = grid(page);

  await tasks.scene('Run now is unavailable until you enable and save the reminder.');
  const resumed = await changeEnabled(tasks, current(page), true);

  await runOriginal(tasks, resumed);
  await tasks.scene('One successful run appears after resuming the reminder.');
});

When('I check its last successful run and confirm deletion by name', async ({ page }) => {
  const tasks = grid(page);
  const rule = current(page);

  await runOriginal(tasks, rule);
  await tasks.desktop(rule, 'history');
  await tasks.scene('Check the last delivery before retiring this rule.');
  await tasks.button('Back').click();
  await tasks.button(rule.name).click();
  await tasks.button('Delete').click();
  await expect(tasks.dialog.getByText('Delete “Review reminder”?')).toBeVisible();
  await tasks.scene('Check the rule name, then confirm Delete.');
  const { result } = await tasks.submit('DELETE', rule.path, 'Delete');

  expect(result.code).toBe(0);
});

Then('the list stays empty after reopening and Cloud rejects the old rule', async ({ page }) => {
  const tasks = grid(page);
  const empty = tasks.dialog.getByText('This database has no automations yet.');

  await expect(empty).toBeVisible();
  await tasks.close();
  await tasks.open();
  await expect(empty).toBeVisible();
  await tasks.expectRejected(current(page).path, -2);
  await tasks.scene('The reminder is gone, even after reopening Automations.');
});

const revisedMessage = 'Review the launch plan by Friday.';

When('I save a stale deadline while a second session changes the reminder', async ({ page, request }) => {
  const tasks = grid(page);
  const rule = current(page);

  await tasks.button(rule.name).click();
  await tasks.field('Name').fill('Review by noon');
  await tasks.scene('A second session saves a Friday deadline while this draft is open.');
  if (paired) await tasks.desktop(rule, 'edit', { name: 'Review by Friday', message: revisedMessage });
  const newer = paired
    ? await tasks.get<DatabaseRule>(rule.path)
    : await apiPatch<DatabaseRule>(request, tasks.token, rule.path, {
        expected_revision: rule.revision,
        name: 'Review by Friday',
        actions: [{ ...rule.actions[0], message: revisedMessage }],
      });
  const { result } = await tasks.submit('PATCH', rule.path, 'Save');

  expect(result.code).toBe(1008);
  await expect(tasks.dialog.getByRole('alert')).toContainText('Someone changed this automation');
  await expect(tasks.field('Name')).toHaveValue('Review by noon');
  await expect(tasks.button('Save')).toBeDisabled();
  saved.set(page, { ...newer, path: rule.path });
});

Then('I can reload the saved version and run the merged reminder', async ({ page }) => {
  const tasks = grid(page);
  const rule = current(page);

  await tasks.scene('The draft is still here. Reload the saved version to compare.');
  await tasks.button('Reload saved version').click();
  await expect(tasks.field('Name')).toHaveValue(rule.name);
  await expect(tasks.field('Notification message')).toHaveValue(revisedMessage);
  await tasks.scene('Keep the Friday message and add the time to the rule name.');
  await tasks.field('Name').fill('Review by Friday at noon');
  const merged = await tasks.save('Review by Friday at noon', rule);

  await tasks.run(merged, tasks.rows[0]);
  await tasks.receipts(merged, [tasks.rows[0]], revisedMessage);
  await tasks.history(merged, 1);
  await tasks.scene('The combined revision ran successfully.');
});

const calendars = new WeakMap<Page, Awaited<ReturnType<typeof setCalendar>>>();

When('I save a {word} reminder for a fixed workspace member', async ({ page }, cadence: Cadence) => {
  const tasks = grid(page);
  const name = 'Send a ' + cadence + ' reminder';

  await tasks.open();
  await tasks.scene('Use a scheduled trigger and choose a recipient without a source row.');
  await tasks.draft(name, 'scheduled');
  await tasks.field('Workspace members').selectOption({ index: 0 });
  await tasks.field('Notification message').fill(calendarMessage);
  const rule = await tasks.save(name);

  expect(rule.actions[0].user_ids).toHaveLength(1);
  saved.set(page, rule);
});

When('I choose a local start time and save its calendar', async ({ page }) => {
  const rule = current(page);
  const cadence = rule.name.split(' ')[2] as Cadence;

  calendars.set(page, await setCalendar(grid(page), rule, cadence));
});

Then('the calendar sends one notification without a source row', async ({ page }) => {
  const tasks = grid(page);
  const rule = current(page);
  const [run] = await tasks.receipts(rule, [undefined], calendarMessage);

  expect(run.row_id === null || run.row_id === undefined).toBe(true);
  expect(Date.parse(run.event_observed_at)).toBe(Date.parse(calendars.get(page)!.next_due_at!));
  await tasks.history(rule, 1);
  await tasks.scene('Run history confirms a single delivery without a row edit.');
});

Then('reopening the schedule shows the next {word} occurrence', async ({ page }, cadence: Cadence) => {
  await checkNextCalendar(grid(page), current(page), calendars.get(page)!, cadence);
});

Given('a guest can edit a shared task list', async ({ page, request, browser }) => {
  const tasks = await guestGrid(page, request, browser);

  grids.set(page, tasks);
  await tasks.scene('A guest with edit access can set up a reminder on a shared task.');
});

Then('the guest cannot manage database-wide automations', async ({ page }) => {
  await grid(page).expectRejected(current(page).path.split('/row/')[0] + '/automation', 1012);
});

const assignees = new WeakMap<Page, string>();
const failed = new WeakMap<Page, string>();

Given('a reminder to notify the assignee of a renamed task', async ({ page }) => {
  const tasks = grid(page);
  const person = await addInputField(page, 'Assignee', 'Person');

  assignees.set(page, person);
  await tasks.open(tasks.rows[0]);
  await tasks.draft('Notify assignees', 'row_updated');
  await tasks.field('Watched properties (leave empty for all)').selectOption(tasks.title);
  await tasks.field('Notify the person who made the change').uncheck();
  await tasks.field('People from row properties').selectOption(person);
  await tasks.scene('Notify the Assignee when someone changes the task title.');
  const rule = await tasks.save('Notify assignees');

  saved.set(page, rule);
  await tasks.active(rule);
  await tasks.desktop(rule, 'inspect');
  await tasks.close(true);
});

When('I delete the Assignee property and rename the task', async ({ page }) => {
  const tasks = grid(page);
  const rule = current(page);
  const person = assignees.get(page)!;
  const fields = rule.path.split('/row/')[0] + '/fields';

  await tasks.scene('Removing Assignee leaves this rule without its recipient property.');
  await deleteFieldFromGridHeader(page, person);
  await expect.poll(() => tasks.get(fields)).not.toContainEqual(expect.objectContaining({ id: person }));
  await typeTextIntoCell(page, tasks.title, 0, 'Check launch plan');
  await expect
    .poll(() => tasks.runs(rule), { timeout: 60_000 })
    .toMatchObject([{ row_id: tasks.rows[0], status: 'failed', reason: 'definition_invalid' }]);
  const [run] = await tasks.runs(rule);

  failed.set(page, run.id);
  await expect.poll(() => tasks.get(rule.path)).toMatchObject({ enabled: false, disabled_reason: 'definition_invalid' });
});

Then('a failure notification opens the disabled row rule', async ({ page }) => {
  const tasks = grid(page);
  const rule = current(page);
  const inbox = await tasks.inbox(rule);

  expect(inbox.notifications.find((n) => n.metadata.run_id === failed.get(page))).toMatchObject({
    type: 'automation_run_failed',
    metadata: { failure_code: 'definition_invalid', automation_id: rule.id, scope_row_id: tasks.rows[0] },
  });
  await tasks.showInbox(rule.name);
  await tasks.desktop(rule, 'history');
  await tasks.scene('Open the failure notice to find the exact rule that needs repair.');
  await page.getByText(rule.name, { exact: true }).click();
  await expect(tasks.field('Name')).toHaveValue(rule.name);
  await expect(tasks.field('Enabled')).not.toBeChecked();
  const search = new URL(page.url()).searchParams;

  expect(search.get('automationId')).toBe(rule.id);
  expect(search.get('automationRow')).toBe(tasks.rows[0]);
});

const repairedMessage = 'Review the final task.';

When('I notify the editor instead and enable the reminder again', async ({ page }) => {
  const tasks = grid(page);
  const rule = current(page);

  await tasks.scene('Replace the missing recipient with the person editing this task.');
  // Replacing the action clears the reference to the removed property.
  await tasks.field('Action').selectOption('set_property');
  await tasks.field('Action').selectOption('notify');
  await tasks.field('Notification message').fill(repairedMessage);
  await tasks.field('Enabled').check();
  const repaired = await tasks.save(rule.name, rule);

  expect(repaired.actions).toMatchObject([{ notify_actor: true, message: repairedMessage }]);
  expect(repaired.disabled_reason).toBeFalsy();
  saved.set(page, repaired);
  await tasks.active(repaired);
  await expect(tasks.dialog).toBeHidden();
});

Then('another edit succeeds and history preserves both outcomes', async ({ page }) => {
  const tasks = grid(page);
  const rule = current(page);

  await tasks.scene('Edit the same task again to test the repaired rule.');
  await typeTextIntoCell(page, tasks.title, 0, 'Approve launch plan');
  await tasks.receipts(rule, [tasks.rows[0]], repairedMessage, failed.get(page));
  await tasks.open(tasks.rows[0]);
  await tasks.history(rule, 1);
  await expect(tasks.dialog.getByText(/· Failed$/)).toBeVisible();
  await tasks.scene('History keeps the failure and confirms the next delivery succeeded.');
});

const webhooks = new WeakMap<Page, Awaited<ReturnType<typeof webhookFixture>>>();

Given('an unused webhook endpoint registered by the owner', async ({ page }) => {
  webhooks.set(page, await webhookFixture(grid(page)));
});

When('I switch off outgoing automation webhooks', async ({ page }) => {
  await toggleWebhooks(grid(page), false);
});

Then('webhook actions disappear and the server rejects a new rule', async ({ page }) => {
  await checkWebhooks(grid(page), webhooks.get(page)!, false);
});

When('I allow outgoing automation webhooks again', async ({ page }) => {
  await toggleWebhooks(grid(page), true);
});

Then('I can save the same disabled webhook rule', async ({ page }) => {
  await checkWebhooks(grid(page), webhooks.get(page)!, true);
});

const properties = new WeakMap<Page, { due: string; other: string }>();
const anyMessage = 'The deadline or review status changed.';
const allMessage = 'The plan and estimate both changed.';
const createdMessage = 'A new task or owner needs attention.';
const ready = 'Ready for review';

async function startWatch(tasks: Management, name: string, text: string) {
  await tasks.field('Notification message').fill(text);
  const rule = await tasks.save(name);

  saved.set(tasks.page, rule);
  await tasks.active(rule);
  await tasks.desktop(rule, 'inspect');
  await tasks.close();
  return rule;
}

async function eventPair(tasks: Management, mode: 'any' | 'all') {
  const { page } = tasks;
  const due = await addInputField(page, 'Due', 'Date');
  const all = mode === 'all';
  const other = all ? await addInputField(page, 'Points', 'Number') : await addInputField(page, 'Status', 'Select');

  properties.set(page, { due, other });
  if (!all) {
    // Create a reusable option on a control row before the rule has a baseline.
    await cell(page, other, 2).click();
    const menu = page.getByTestId('select-option-menu');

    await menu.locator('input').first().fill(ready);
    await menu.locator('input').first().press('Enter');
    await expect(cell(page, other, 2)).toContainText(ready);
    await page.keyboard.press('Escape');
  }

  const name = all ? 'Check a revised plan' : 'Flag important changes';

  await tasks.open();
  await tasks.scene(
    all ? 'Choose All to require two changes on one task.' : 'Choose Any to watch two independent events.'
  );
  await tasks.draft(name, 'row_updated');
  await tasks.field(watched).selectOption(due);
  await tasks.button('Add trigger').click();
  await expect(tasks.field(watched).first()).toHaveValues([due]);
  await tasks.field('Match').selectOption(mode);
  await tasks.scene(all ? 'Watch Due and Points together.' : 'Watch changes to Due or a move to Ready for review.');
  if (all) {
    await tasks.field('When').nth(2).selectOption('row_updated');
    await tasks.field(watched).nth(1).selectOption(other);
  } else {
    await tasks.field('When').nth(2).selectOption('status_set_to');
    await tasks.field('Property').selectOption(other);
    await tasks.field('Option').selectOption({ label: ready });
  }

  const rule = await startWatch(tasks, name, all ? allMessage : anyMessage);

  // Cloud canonicalizes trigger order. Each leaf must survive, in either order.
  expect(rule.trigger).toMatchObject({ type: 'row_events', match: mode });
  expect(rule.trigger.triggers).toHaveLength(2);
  expect(rule.trigger.triggers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: 'row_updated', field_ids: [due] }),
      expect.objectContaining(
        all ? { type: 'row_updated', field_ids: [other] } : { type: 'status_set_to', field_id: other }
      ),
    ])
  );
}

const cell = (page: Page, field: string, index: number) =>
  DatabaseGridSelectors.dataRowCellsForField(page, field).nth(index);

async function setDue(page: Page) {
  const due = cell(page, properties.get(page)!.due, 0);

  await due.click();
  const picker = page.getByTestId('datetime-picker-popover');

  await picker.locator('button[name="day"]').nth(14).click();
  await page.keyboard.press('Escape');
  await expect(due).not.toHaveText('');
}

Given('a rule watching any due date change or a move to Ready for review', async ({ page }) => {
  await eventPair(grid(page), 'any');
});

When('I edit one due date and set another task to Ready for review', async ({ page }) => {
  const tasks = grid(page);
  const status = properties.get(page)!.other;

  await tasks.scene('Change the first deadline. That event alone sends a reminder.');
  await setDue(page);
  await tasks.receipts(current(page), [tasks.rows[0]], anyMessage);
  await tasks.scene('Set the second task to Ready for review without changing its date.');
  await cell(page, status, 1).click();
  await page.getByTestId('select-option-menu').getByText(ready, { exact: true }).click();
  await expect(cell(page, status, 1)).toContainText(ready);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('select-option-menu')).toBeHidden();
});

Then('history and my Inbox show a separate notification for each task', async ({ page }) => {
  const tasks = grid(page);
  const rule = current(page);

  await tasks.receipts(rule, tasks.rows.slice(0, 2), anyMessage);
  await tasks.open();
  await tasks.history(rule, 2);
  await tasks.scene('Two runs succeeded. Each task matched a different event.');
});

Given('a rule requiring changes to both Due and Points', async ({ page }) => {
  await eventPair(grid(page), 'all');
});

When('I change only the estimate of the second task', async ({ page }) => {
  const tasks = grid(page);
  const points = properties.get(page)!.other;

  await tasks.scene('Updating only Points on the second task leaves the rule waiting.');
  await typeTextIntoCell(page, points, 1, '3');
  await expect(cell(page, points, 1)).toHaveText('3');
});

When("I revise the first task's due date and points together", async ({ page }) => {
  const tasks = grid(page);
  const points = properties.get(page)!.other;

  await tasks.scene('Change Due and Points on the first task within three seconds.');
  await setDue(page);
  // Avoid a pause between edits. Both observations must fit the three-second ALL window.
  await cell(page, points, 0).click();
  await DatabaseGridSelectors.textCellEditor(page).fill('8');
  await page.keyboard.press('Enter');
  await expect(cell(page, points, 0)).toContainText('8');
});

Then('only the first task sends a revised plan notification', async ({ page }) => {
  const tasks = grid(page);
  const rule = current(page);

  await tasks.receipts(rule, [tasks.rows[0]], allMessage);
  await tasks.open();
  await tasks.history(rule, 1);
  await tasks.scene('One notification went out for the task where both changes occurred.');
});

Given('a rule watching new tasks and changes of Assignee', async ({ page }) => {
  const tasks = grid(page);
  const owner = await addInputField(page, 'Assignee', 'Person');
  const name = 'Track owner changes';

  await tasks.open();
  await tasks.scene('Use one rule for new tasks and changes to existing tasks.');
  await tasks.draft(name, 'row_created_or_updated');
  await tasks.field(watched).selectOption(owner);
  await tasks.scene('Watch only Assignee on existing tasks. Other edits will be ignored.');
  const rule = await startWatch(tasks, name, createdMessage);

  expect(rule.trigger).toMatchObject({ type: 'row_created_or_updated', field_ids: [owner] });
});

const created = new WeakMap<Page, string>();

When('I add a task and assign the first task to myself', async ({ page }) => {
  const tasks = grid(page);
  const rule = current(page);
  const owner = rule.trigger.field_ids![0];

  await tasks.scene('Add a task. The creation event starts the first run.');
  await addRows(page, 1);
  await expect(DatabaseGridSelectors.dataRows(page)).toHaveCount(4);
  const row = (await getVisibleDataRowIds(page)).find((id) => !tasks.rows.includes(id))!;

  expect(row).toBeTruthy();
  created.set(page, row);
  await tasks.receipts(rule, [row], createdMessage);
  await tasks.scene('Rename another task, then assign the first task to yourself.');
  await typeTextIntoCell(page, tasks.title, 1, 'Update the title only');
  await cell(page, owner, 0).click();
  const menu = page.getByTestId('person-cell-menu');

  await menu.locator('[data-testid^="person-option-"]').first().click();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

Then('each trigger sends a notification and a title edit sends none', async ({ page }) => {
  const tasks = grid(page);
  const rule = current(page);

  await tasks.receipts(rule, [created.get(page)!, tasks.rows[0]], createdMessage);
  await tasks.open();
  await tasks.history(rule, 2);
  await tasks.scene('Only the new task and the change of ownership started runs.');
});
