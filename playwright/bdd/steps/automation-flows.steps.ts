import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { FieldType } from '../../../src/application/database-yjs/database.type';
import { showReceipts, smtpMessage } from '../../support/automation-deliveries';
import { choice, field, Flow, worker } from '../../support/automation-flows';
import { apiPatch } from '../../support/dashboard-shared-helpers';
import { typeTextIntoCell } from '../../support/field-type-helpers';
import { setIssueFilter } from '../../support/page-context-fixture';
import { getVisibleDataRowIds } from '../../support/row-detail-helpers';
import { DatabaseGridSelectors as grid } from '../../support/selectors';
import { grantTestWorkspaceProSubscription } from '../../support/subscription-test-helpers';

import type { RuleAction, RuleRun } from '../../../src/application/services/js-services/http/automation-api';

const { Given, When, Then, After } = createBdd();
const cases = new WeakMap<Page, Flow>();

After({ tags: '@automation-flows' }, async ({ page, $testInfo }) => {
  if (!$testInfo.errors.length) await cases.get(page)!.desktop('history');
});

async function start(page: Page, id: number) {
  const flow = await Flow.start(page, id);

  cases.set(page, flow);
  return flow;
}

Given('a directory that sets State for area code 732', async ({ page }) => {
  const f = await start(page, 2);

  f.source = await f.grid(
    'Contact directory',
    [field('Phone'), field('State')],
    [{ Name: 'Riley Chen', State: 'New York' }, { Name: 'Sam Lopez', State: 'Unknown' }, { Name: 'Alma Santos' }]
  );
  const { Phone, State } = f.source.fields;

  await f.draft(
    'Route contacts by area code',
    {
      type: 'row_events',
      match: 'any',
      triggers: [{ type: 'property_edited', field_id: Phone, ty: 0, condition: 4, content: '732' }],
    },
    [{ type: 'set_property', field_id: State, value: { kind: 'text', value: 'New Jersey' } }]
  );
  await f.enable('Set State to New Jersey when a phone number starts with 732.');
});

When('I enter a 212 number containing 732 and then a 732 number', async ({ page }) => {
  const f = cases.get(page)!;

  await f.cue('Riley has 732 in the middle of the number. The state should stay the same.');
  await typeTextIntoCell(page, f.source.fields.Phone, 0, '212-732-0100');
  await expect.poll(() => f.persisted('Phone'), worker).toBe('212-732-0100');
  await f.cue('Sam has the matching area code. Enter the new number.');
  await typeTextIntoCell(page, f.source.fields.Phone, 1, '732-555-0101');
});

Then('only the second contact changes to New Jersey', async ({ page }) => {
  const f = cases.get(page)!;

  await f.successful(f.source.initialRowIds[1]);
  await expect(f.cell('State', 1)).toHaveText('New Jersey', worker);
  await expect(f.cell('State')).toHaveText('New York');
  await expect.poll(() => f.persisted('State', 1), worker).toBe('New Jersey');
  await f.cue('Sam now has New Jersey. Riley still has New York.');
});

const setStatus = (field_id: string, option_id: string) => ({ type: 'status_set_to', field_id, option_id });
const onDate = (field_id: string) => ({ type: 'set_property', field_id, value: { kind: 'event_time' } });
const stamp = (observed: string) => String(Math.floor(Date.parse(observed) / 1000));
const opened = '2025-12-01T12:00:00Z';

Given('a reading list with a rule to record when a book is {string}', async ({ page }, status: string) => {
  const finish = status === 'Finished';
  const f = await start(page, finish ? 55 : 54);

  f.source = await f.grid(
    'Reading list',
    [
      choice('Status', ['Unread', 'Reading', 'Finished']),
      field('Started', FieldType.DateTime),
      field('Completed', FieldType.DateTime),
    ],
    [
      { Name: 'The Secret Garden', Status: finish ? 'reading' : 'unread', ...(finish && { Started: opened }) },
      { Name: 'Persuasion', Status: 'unread' },
      { Name: 'The Odyssey', Status: 'unread' },
    ]
  );
  const col = finish ? 'Completed' : 'Started';

  await f.draft(
    finish ? 'Record the finish date' : 'Record the start date',
    setStatus(f.source.fields.Status, status.toLowerCase()),
    [onDate(f.source.fields[col])]
  );
  await f.enable(`When the status becomes ${status}, write the event time to ${col}.`);
});
When('I set the book status to {string}', async ({ page }, status: string) => cases.get(page)!.select(status));
Then('Started matches the edit time and Completed stays blank', async ({ page }) => {
  const f = cases.get(page)!;
  const run = await f.successful();

  await expect.poll(() => f.persisted('Started'), worker).toBe(stamp(run.event_observed_at));
  await expect(f.cell('Started')).not.toHaveText('', worker);
  await expect(f.cell('Completed')).toHaveText('');
  await f.cue('The start date is saved. The book has no completion date yet.');
});
Then('Completed matches the edit time and the original Started date survives', async ({ page }) => {
  const f = cases.get(page)!;
  const run = await f.successful();

  await expect.poll(() => f.persisted('Completed'), worker).toBe(stamp(run.event_observed_at));
  expect(await f.persisted('Started')).toBe(stamp(opened));
  await expect(f.cell('Completed')).not.toHaveText('', worker);
  await f.cue('Completed shows the finish date. Started still shows the earlier date.');
});

Given('a release task labeled Planned and Urgent', async ({ page }) => {
  const f = await start(page, 9);

  f.source = await f.grid(
    'Release checklist',
    [choice('Status', ['Open', 'Done']), choice('Labels', ['Planned', 'Urgent'], true)],
    [
      { Name: 'Review the release notes', Status: 'open', Labels: ['planned', 'urgent'] },
      { Name: 'Publish the guide', Status: 'open', Labels: ['planned'] },
      { Name: 'Update the roadmap', Status: 'open' },
    ]
  );
  await f.draft('Clear the Planned label', setStatus(f.source.fields.Status, 'done'), [
    {
      type: 'set_property',
      field_id: f.source.fields.Labels,
      value: { kind: 'multi_select_delta', operation: 'remove', value: ['planned'] },
    },
  ]);
  await f.enable('Remove Planned on completion. Other labels should survive.');
});
When('I mark the release task Done', async ({ page }) => cases.get(page)!.select('Done'));
Then('only Urgent remains on the finished task', async ({ page }) => {
  const f = cases.get(page)!;

  await f.successful();
  await expect(f.cell('Labels')).toHaveText('Urgent', worker);
  await expect(f.cell('Labels', 1)).toHaveText('Planned');
  await expect.poll(() => f.persisted('Labels'), worker).toBe('urgent');
  await f.cue('Urgent remains on the first task. The second task still has Planned.');
});

async function handoff(page: Page, id: number) {
  const f = await start(page, id);
  const sam = await f.teammate();

  f.source = await f.grid(
    'Editorial calendar',
    [choice('Status', ['Draft', 'Review']), field('Assignee', FieldType.Person)],
    [
      { Name: 'Launch announcement', Status: 'draft', Assignee: [sam] },
      { Name: 'Customer story', Status: 'draft', Assignee: [sam] },
      { Name: 'Newsletter', Status: 'draft' },
    ]
  );
  const { Name, Status, Assignee } = f.source.fields;
  const blog = id === 3;
  const trigger = blog
    ? {
        type: 'row_events',
        match: 'any' as const,
        triggers: [{ type: 'property_edited', field_id: Name, ty: 0, condition: 2, content: 'blog' }],
      }
    : setStatus(Status, 'review');
  const actions: RuleAction[] = [
    {
      type: 'set_property',
      field_id: Assignee,
      value: { kind: 'person', operation: blog ? 'add' : 'replace', value: [f.user] },
    },
  ];

  if (id === 61)
    actions.push({ type: 'notify', person_field_ids: [Assignee], message: 'Please review the launch announcement.' });
  await f.draft(
    blog ? 'Add a blog contributor' : id === 1 ? 'Assign a reviewer' : 'Notify the new reviewer',
    trigger,
    actions
  );
  await f.enable(
    blog
      ? 'Add Avery when the title contains blog. Keep existing contributors.'
      : id === 1
      ? 'Assign Avery when a draft goes to Review.'
      : 'Assign Avery first, then notify the person in Assignee.'
  );
  return f;
}

Given('a task assigned to Sam and a review assignment rule', async ({ page }) => {
  await handoff(page, 1);
});
Given('a task assigned to Sam and an ordered handoff rule', async ({ page }) => {
  await handoff(page, 61);
});
Given('an editorial task assigned to Sam', async ({ page }) => {
  await handoff(page, 3);
});
When('I move the task to Review', async ({ page }) => cases.get(page)!.select('Review'));
When('I change the title to include blog', async ({ page }) => {
  const f = cases.get(page)!;

  await f.cue('Make the launch announcement a blog post.');
  await typeTextIntoCell(page, f.source.fields.Name, 0, 'Launch blog post');
});

async function assigned(f: Flow) {
  const run = await f.successful(undefined, f.id === 61 ? 1 : 0);
  const existing = JSON.parse(await f.persisted('Assignee', 1)) as string[];

  expect(existing).toHaveLength(1);
  expect(existing).not.toContain(f.user);
  await expect
    .poll(async () => JSON.parse(await f.persisted('Assignee')), worker)
    .toEqual(f.id === 3 ? [...existing, f.user] : [f.user]);
  await expect(f.cell('Assignee')).toContainText(/Avery/i, worker);
  await expect(f.cell('Assignee', 1)).toContainText(/Sam/i);
  await f.cue(
    f.id === 3
      ? 'Sam and Avery now share the blog post.'
      : 'Avery owns the announcement. The customer story stays with Sam.'
  );
  return run;
}

Then('Avery replaces Sam on just the reviewed task', async ({ page }) => {
  await assigned(cases.get(page)!);
});
Then('Avery joins Sam as a contributor on that task', async ({ page }) => {
  await assigned(cases.get(page)!);
});
Then('the message reaches Avery after the assignment changes', async ({ page }) => {
  const f = cases.get(page)!;

  await f.inbox(await assigned(f), 'Please review the launch announcement.');
});

const created = { type: 'row_created' };
const tasks = [{ Name: 'Review budget' }, { Name: 'Team meeting' }, { Name: 'Order supplies' }];
const notice = (message: string) => ({ type: 'notify', notify_actor: true, message });

Given('a catalog with three previous courses', async ({ page }) => {
  const f = await start(page, 53);

  f.source = await f.grid(
    'Course catalog',
    [field('Enrolled', FieldType.Checkbox)],
    [{ Name: 'Drawing' }, { Name: 'Photography' }, { Name: 'Typography' }]
  );
  await f.draft('Enroll in new courses', created, [
    { type: 'set_property', field_id: f.source.fields.Enrolled, value: { kind: 'checkbox', value: true } },
  ]);
  await f.enable('Check Enrolled when a course is added.');
});
When('I add a course called Color Theory', async ({ page }) => addNamed(cases.get(page)!, 'Color Theory'));
async function addNamed(f: Flow, title: string) {
  await f.newRecord(false);
  const index = (await getVisibleDataRowIds(f.page)).indexOf(f.created);

  await typeTextIntoCell(f.page, f.source.fields.Name, index, title);
  await expect(f.createdCell('Name')).toHaveText(title);
}

Then('only Color Theory is enrolled', async ({ page }) => {
  const f = cases.get(page)!;

  await f.successful(f.created);
  await expect.poll(() => f.raw(f.source, f.created, 'Enrolled'), worker).toBe('true');
  await expect(page.getByTestId(`checkbox-cell-${f.created}-${f.source.fields.Enrolled}`)).toHaveAttribute(
    'data-checked',
    'true',
    worker
  );
  for (const row of f.source.initialRowIds)
    await expect(page.getByTestId(`checkbox-cell-${row}-${f.source.fields.Enrolled}`)).toHaveAttribute(
      'data-checked',
      'false'
    );
  await f.cue('Color Theory is enrolled. The three older courses are unchanged.');
});

Given('the planner sets new deadlines seven days after intake', async ({ page }) => {
  const f = await start(page, 13);

  f.source = await f.grid('Weekly planner', [field('Due', FieldType.DateTime)], tasks);
  await f.draft('Give new tasks a week', created, [
    {
      type: 'set_property',
      field_id: f.source.fields.Due,
      value: {
        kind: 'formula',
        value: { operator: 'add_days', left: { kind: 'event_time' }, right: { kind: 'number', value: 7 } },
      },
    },
  ]);
  await f.enable('Calculate the deadline from the time the row was created.');
});
When('I add a task called Review invoices', async ({ page }) => addNamed(cases.get(page)!, 'Review invoices'));
Then('the due date is exactly seven days after the event time', async ({ page }) => {
  const f = cases.get(page)!;
  const run = await f.successful(f.created);
  const deadline = Number(stamp(run.event_observed_at)) + 604800;

  await expect.poll(() => f.raw(f.source, f.created, 'Due'), worker).toBe(String(deadline));
  await expect(f.createdCell('Due')).not.toHaveText('', worker);
  await expect(f.cell('Due')).toHaveText('');
  await f.cue('Review invoices is due in seven days. The older tasks have no deadline.');
});

Given('estimates on new records use twice their input points', async ({ page }) => {
  const f = await start(page, 14);

  f.source = await f.grid(
    'Effort estimates',
    [field('Points', FieldType.Number)],
    tasks.map((t, i) => ({ ...t, Points: i + 3 }))
  );
  const field_id = f.source.fields.Points;

  await f.draft('Double the initial estimate', created, [
    { type: 'set_property', field_id, value: { kind: 'expression', expression: `prop("${field_id}") * 2` } },
  ]);
  await f.enable('Multiply the original Points value by two when a row is created.');
});
When('I duplicate the three point task', async ({ page }) => cases.get(page)!.newRecord());
Then('the copy has six points and the original still has three', async ({ page }) => {
  const f = cases.get(page)!;

  await f.successful(f.created);
  await expect(f.createdCell('Points')).toHaveText('6', worker);
  await expect(f.cell('Points')).toHaveText('3');
  await expect.poll(async () => Number(await f.raw(f.source, f.created, 'Points')), worker).toBe(6);
  await f.cue('The copy now has six points. The source keeps its original three.');
});

Given('an intake notification that includes the title and event date', async ({ page }) => {
  const f = await start(page, 22);

  grantTestWorkspaceProSubscription(f.workspace);
  const group = await f.post<{ group_id: string }>(`/api/workspace/${f.workspace}/groups`, { name: 'Review team' });

  f.source = await f.grid('Team intake', [], tasks);
  await f.draft('Confirm task intake', created, [
    {
      type: 'notify',
      notify_actor: true,
      message_template: {
        parts: [
          { type: 'text', value: 'Received ' },
          { type: 'field', field_id: f.source.fields.Name },
          { type: 'text', value: ' on ' },
          { type: 'date' },
          { type: 'text', value: ' for ' },
          { type: 'group', group_id: group.group_id },
        ],
      },
    },
  ]);
  await f.enable('Mention the Review team alongside the new task name and its creation date.');
});
When('I duplicate an intake task', async ({ page }) => cases.get(page)!.newRecord());
Then('the inbox message includes the title and the date of that run', async ({ page }) => {
  const f = cases.get(page)!;
  const run = await f.successful(f.created, 1);
  const title = await f.raw(f.source, f.created, 'Name');

  expect(title).toContain('Review budget');
  await f.inbox(run, `Received ${title} on ${run.event_observed_at.slice(0, 10)} for @Review team`);
});

Given('a removal alert and three pending tasks', async ({ page }) => {
  const f = await start(page, 8);

  f.source = await f.grid('Pending work', [], tasks);
  await f.draft('Track deleted tasks', { type: 'row_deleted' }, [
    { type: 'notify', user_ids: [f.user], message: 'A pending task was removed.' },
  ]);
  await f.enable('Notify Avery when a task is deleted.');
});
When('I delete the first pending task', async ({ page }) => {
  const row = grid.dataRows(page).first();

  await row.hover();
  await row.locator('..').getByTestId('row-accessory-button').click();
  await cases.get(page)!.cue('Remove Review budget from the list.');
  await page.getByTestId('row-menu-delete').click();
  await page.getByTestId('delete-row-confirm-button').click();
});
Then('the deleted task is gone and the member receives its removal alert', async ({ page }) => {
  const f = cases.get(page)!;
  const run = await f.successful(undefined, 1);

  await expect(f.cell('Name')).toHaveCount(0);
  await expect(grid.dataRows(page)).toHaveCount(2);
  await f.inbox(run, 'A pending task was removed.');
});

Given('an estimate alert for exactly 1.5 points', async ({ page }) => {
  const f = await start(page, 41);

  f.source = await f.grid(
    'Sprint plan',
    [field('Points', FieldType.Number)],
    [{ Name: 'Review budget', Points: 2 }, ...tasks.slice(1)]
  );
  await f.draft(
    'Review fractional work',
    {
      type: 'row_events',
      match: 'any',
      triggers: [{ type: 'property_edited', field_id: f.source.fields.Points, ty: 1, condition: 0, content: '1.5' }],
    },
    [notice('Review the 1.5 point estimate.')]
  );
  await f.enable('Only an edit to exactly 1.5 points should send this message.');
});
When('I replace two points with 1.5', async ({ page }) => {
  const f = cases.get(page)!;

  await f.cue('Reduce the estimate from 2 to 1.5 points.');
  await f.setPoints('1.5');
});
Then('the fractional estimate triggers one inbox alert', async ({ page }) => {
  const f = cases.get(page)!;
  const run = await f.successful(undefined, 1);

  expect(Number(await f.persisted('Points'))).toBe(1.5);
  await f.inbox(run, 'Review the 1.5 point estimate.');
});

Given('an assigned task with a written due date', async ({ page }) => {
  const f = await start(page, 7);

  f.source = await f.grid(
    'Task deadlines',
    [field('Due'), field('Assignee', FieldType.Person)],
    [{ Name: 'Review budget', Due: 'Monday', Assignee: [f.user] }, ...tasks.slice(1)]
  );
  await f.draft('Tell task owners', { type: 'row_updated', field_ids: [f.source.fields.Due] }, [
    { type: 'notify', person_field_ids: [f.source.fields.Assignee], message: 'Your task has a new deadline.' },
  ]);
  await f.enable('Notify the people in Assignee whenever Due changes.');
});
When('I enter a revised deadline', async ({ page }) => {
  const f = cases.get(page)!;

  await f.cue('Move the deadline from Monday to Thursday.');
  await typeTextIntoCell(page, f.source.fields.Due, 0, 'Thursday');
});
Then('the assignee receives the deadline change notice', async ({ page }) => {
  const f = cases.get(page)!;
  const run = await f.successful(undefined, 1);

  expect(await f.persisted('Due')).toBe('Thursday');
  await f.inbox(run, 'Your task has a new deadline.');
});

Given('a new task rule with a message before the date assignment', async ({ page }) => {
  const f = await start(page, 35);

  f.source = await f.grid('New requests', [field('Due', FieldType.DateTime)], tasks);
  await f.draft('Set a date before notifying', created, [notice('A due date was added.'), onDate(f.source.fields.Due)]);
});
When('I move the date action up and create a task', async ({ page }) => {
  const f = cases.get(page)!;
  await f.dialog.getByRole('button', { name: /^Action 2 Set a property/ }).click();
  const up = f.dialog.getByRole('button', { name: 'Move up', exact: true }).last();

  await up.scrollIntoViewIfNeeded();
  await f.cue('The date is currently second. Move it above the message.');
  await up.click();
  await f.enable('Save with the date assignment first.');
  expect((await f.get<{ actions: RuleAction[] }>(f.rule)).actions.map((a) => a.type)).toEqual([
    'set_property',
    'notify',
  ]);
  await addNamed(f, 'Design review');
});
Then('the created task has the event date and I receive the confirmation', async ({ page }) => {
  const f = cases.get(page)!;
  const run = await f.successful(f.created, 1);

  await expect.poll(() => f.raw(f.source, f.created, 'Due'), worker).toBe(stamp(run.event_observed_at));
  await expect(f.createdCell('Due')).not.toHaveText('', worker);
  await f.inbox(run, 'A due date was added.');
});

const archiveRows = [{ Name: 'Draft design' }, { Name: 'Draft artwork' }, { Name: 'Budget report' }];
const textValue = (field_id: string, value: string) => ({ field_id, value: { kind: 'text', value } });
const destination = (f: Flow) => ({ database_id: f.target.database, view_id: f.target.tab });

Given('an archive rule that will {}', async ({ page }, outcome: string) => {
  const annotate = outcome === 'annotate the new copy';
  const f = await start(page, annotate ? 23 : 10);

  f.target = await f.grid('Archive', [field('Notes')], archiveRows);
  f.source = await f.grid('Team tasks', [], tasks);
  const actions: RuleAction[] = [
    {
      type: 'create_row',
      ...destination(f),
      properties: [{ field_id: f.target.fields.Name, value: { kind: 'field', field_id: f.source.fields.Name } }],
    },
  ];

  if (annotate)
    actions.push({
      type: 'edit_row',
      database_id: f.target.database,
      row: { type: 'step', action_index: 0 },
      properties: [textValue(f.target.fields.Notes, 'Archived today')],
    });
  await f.draft('Archive new tasks', created, actions);
  await f.enable(
    annotate
      ? 'Copy the task title, then annotate the record returned by the first action.'
      : 'Create an archive entry with the same title when a new task arrives.'
  );
});

When('I duplicate the budget review task', async ({ page }) => cases.get(page)!.newRecord());

async function addedToDestination(f: Flow) {
  const existing = new Set<string>(f.target.initialRowIds);
  const read = async () =>
    (await f.get<{ id: string }[]>(f.target.base + '/row')).map((r) => r.id).filter((id) => !existing.has(id));

  await expect.poll(read, worker).toHaveLength(1);
  return (await read())[0];
}

Then('only one new archive record has the copied title and {}', async ({ page }, outcome: string) => {
  const f = cases.get(page)!;
  const annotate = outcome === 'annotate the new copy';

  await f.successful(f.created);
  const row = await addedToDestination(f);
  const title = await f.raw(f.source, f.created, 'Name');

  expect(title).toContain('Review budget');
  await expect.poll(() => f.raw(f.target, row, 'Name'), worker).toBe(title);
  await f.cue('Open the archive to check the new record.');
  await f.open(f.target);
  await expect(grid.cellByIds(page, row, f.target.fields.Name)).toHaveText(title);
  await expect(grid.cellByIds(page, row, f.target.fields.Notes)).toHaveText(annotate ? 'Archived today' : '');
  for (const i of [0, 1, 2]) await expect(f.cell('Notes', i, f.target)).toHaveText('');
  await f.cue(
    annotate
      ? 'Only the new archive entry received the second action’s note.'
      : 'The archive has one new copy of the budget task.'
  );
});

function contains(field_id: string, content: string) {
  return { id: content, field_id, filter_type: 2, ty: 0, condition: 2, content };
}

const selections: Record<string, { id: number; indices: number[]; explain: string }> = {
  'titles with Draft': { id: 11, indices: [0, 1], explain: 'Only mark titles that contain Draft.' },
  'Design or Artwork': {
    id: 36,
    indices: [0, 1],
    explain: 'Match either design or artwork. Exclude the budget report.',
  },
  'all rows I confirmed': {
    id: 40,
    indices: [0, 1, 2],
    explain: 'Review the warning and explicitly authorize editing every row.',
  },
  'one specific row': { id: 68, indices: [1], explain: 'Update the selected artwork record only.' },
};

Given('an editing rule targeting {}', async ({ page }, selection: string) => {
  const { id, explain } = selections[selection];
  const f = await start(page, id);

  f.target = await f.grid(
    'Design backlog',
    [field('Notes')],
    archiveRows.map((t) => ({ ...t, Notes: 'Waiting' }))
  );
  f.source = await f.grid('Team tasks', [], tasks);
  const { Name, Notes } = f.target.fields;
  const conditions =
    id === 40
      ? []
      : id === 36
      ? [{ id: 'either', filter_type: 1, children: [contains(Name, 'design'), contains(Name, 'artwork')] }]
      : [contains(Name, 'Draft')];

  await f.draft('Request a design review', created, [
    {
      type: 'edit_row',
      database_id: f.target.database,
      row: id === 68 ? { type: 'id', row_id: f.target.initialRowIds[1] } : { type: 'matching', conditions },
      properties: [textValue(Notes, 'Ready for review')],
    },
  ]);
  await f.enable(explain);
});

Then('exactly {} have the new review note', async ({ page }, selection: string) => {
  const f = cases.get(page)!;

  await f.successful(f.created);
  const { indices } = selections[selection];

  await f.cue('Check which records changed in the design backlog.');
  await f.open(f.target);
  for (const i of [0, 1, 2]) {
    const expected = indices.includes(i) ? 'Ready for review' : 'Waiting';

    await expect(f.cell('Notes', i, f.target)).toHaveText(expected, worker);
    await expect.poll(() => f.persisted('Notes', i, f.target), worker).toBe(expected);
  }

  await f.cue(
    [
      '',
      'Only Draft artwork changed.',
      'Both drafts changed. Budget report is still waiting.',
      'All three records are ready for review.',
    ][indices.length]
  );
});

Given('a parent with two linked tasks and a rule to {} them', async ({ page }, operation: string) => {
  const complete = operation === 'complete';
  const f = await start(page, complete ? 69 : 12);

  f.target = await f.grid(
    'Subtasks',
    [choice('Status', ['Open', 'Done']), field('Notes')],
    archiveRows.map((t) => ({ ...t, Status: 'open' }))
  );
  f.source = await f.grid(
    'Project milestones',
    [
      choice('Status', ['Open', 'Review', 'Done']),
      field('Subtasks', FieldType.Relation, { database_id: f.target.database }),
    ],
    [
      { Name: 'Publish artwork', Status: 'open', Subtasks: { row_ids: f.target.initialRowIds.slice(0, 2) } },
      { Name: 'Approve costs', Status: 'open', Subtasks: { row_ids: f.target.initialRowIds.slice(2) } },
    ]
  );
  await f.draft(
    complete ? 'Complete linked subtasks' : 'Flag linked subtasks',
    complete ? setStatus(f.source.fields.Status, 'done') : created,
    [
      { type: 'define_variable', name: 'children', value: { kind: 'field', field_id: f.source.fields.Subtasks } },
      {
        type: 'edit_row',
        database_id: f.target.database,
        row: { type: 'variable', name: 'children' },
        properties: [
          complete
            ? { field_id: f.target.fields.Status, value: { kind: 'single_select', value: 'done' } }
            : textValue(f.target.fields.Notes, 'Needs review'),
        ],
      },
    ]
  );
  await f.enable('Read the Subtasks relation and update only those linked records.');
});

When('I duplicate the parent with its linked subtasks', async ({ page }) => cases.get(page)!.newRecord());
Then('only the two linked tasks receive the review note', async ({ page }) => {
  const f = cases.get(page)!;

  await f.successful(f.created);
  await f.cue('Inspect the subtasks for both projects.');
  await f.open(f.target);
  for (const i of [0, 1, 2]) {
    await expect(f.cell('Notes', i, f.target)).toHaveText(i === 2 ? '' : 'Needs review', worker);
    await expect(f.cell('Status', i, f.target)).toHaveText('Open');
  }

  await f.cue('Only the linked design and artwork tasks have a review note.');
});
When('I move the parent to {string}', async ({ page }, status: string) => cases.get(page)!.select(status));
Then('the two linked tasks show {string} and the unrelated task is unchanged', async ({ page }, status: string) => {
  const f = cases.get(page)!;

  await f.successful();
  await f.cue('Inspect the subtasks for both projects.');
  await f.open(f.target);
  for (const i of [0, 1, 2]) {
    const expected = i === 2 ? 'Open' : status;

    await expect(f.cell('Status', i, f.target)).toHaveText(expected, worker);
    await expect.poll(() => f.persisted('Status', i, f.target), worker).toBe(expected.toLowerCase().replace(' ', '-'));
  }

  await f.cue('The linked tasks show ' + status + '. Budget report is still open.');
});

Given('a hiring rule with Engineering as its team condition', async ({ page }) => {
  const f = await start(page, 56);

  f.source = await f.grid(
    'Candidates',
    [
      field('Team'),
      choice('Status', ['Draft', 'New']),
      field('Pending', FieldType.Checkbox),
      field('Interviewer', FieldType.Person),
    ],
    [
      { Name: 'Riley Chen', Team: 'Engineering', Status: 'draft' },
      { Name: 'Lee Kim', Team: 'Marketing', Status: 'draft' },
    ]
  );
  const { Team, Status, Pending, Interviewer } = f.source.fields;

  await f.draft(
    'Route engineering interviews',
    created,
    [
      { type: 'set_property', field_id: Status, value: { kind: 'single_select', value: 'new' } },
      { type: 'set_property', field_id: Pending, value: { kind: 'checkbox', value: true } },
      { type: 'set_property', field_id: Interviewer, value: { kind: 'person', operation: 'replace', value: [f.user] } },
      { type: 'notify', person_field_ids: [Interviewer], message: 'New Engineering application to review.' },
    ],
    [{ ...contains(Team, 'Engineering'), condition: 0 }]
  );
  await f.enable('For new Engineering applicants, set the review status, assign Avery and notify the interviewer.');
});
When('I duplicate an Engineering application', async ({ page }) => cases.get(page)!.newRecord());
Then('the new candidate is pending review and the assigned interviewer receives the alert', async ({ page }) => {
  const f = cases.get(page)!;
  const run = await f.successful(f.created, 1);

  await expect(f.createdCell('Status')).toHaveText('New', worker);
  await expect(f.createdCell('Interviewer')).toContainText(/Avery/i, worker);
  await expect.poll(() => f.raw(f.source, f.created, 'Pending'), worker).toBe('true');
  expect(JSON.parse(await f.raw(f.source, f.created, 'Interviewer'))).toEqual([f.user]);
  await expect(f.cell('Status')).toHaveText('Draft');
  await f.cue('The new candidate is pending review. Avery is the interviewer.');
  await f.inbox(run, 'New Engineering application to review.');
});

const auckland = 'Pacific/Auckland';

Given('a project and a rule to create a kickoff meeting in Auckland time', async ({ page }) => {
  const f = await start(page, 57);
  const sam = await f.teammate();

  f.target = await f.grid(
    'Team meetings',
    [field('Date', FieldType.DateTime), field('Participants', FieldType.Person)],
    [{ Name: 'Retrospective', Participants: [sam] }]
  );
  f.source = await f.grid(
    'Projects',
    [choice('Status', ['Proposed', 'Planning'])],
    [{ Name: 'Summer launch', Status: 'proposed' }]
  );
  const { Name, Date: date, Participants } = f.target.fields;

  await f.draft(
    'Book a kickoff',
    setStatus(f.source.fields.Status, 'planning'),
    [
      {
        type: 'create_row',
        ...destination(f),
        properties: [
          {
            field_id: Name,
            value: { kind: 'template', parts: [{ type: 'text', value: 'Kickoff ' }, { type: 'date' }] },
          },
          { field_id: date, value: { kind: 'event_time' } },
          { field_id: Participants, value: { kind: 'person', operation: 'replace', value: [f.user, sam] } },
        ],
      },
      {
        type: 'notify',
        user_ids: [f.user],
        message_template: {
          parts: [
            { type: 'text', value: 'Meeting ' },
            { type: 'step_row_id', action_index: 0 },
          ],
        },
      },
    ],
    [],
    auckland
  );
  await f.enable('Create the dated kickoff with both teammates. Send the new meeting ID to Avery.');
});
When('I move the project to Planning', async ({ page }) => cases.get(page)!.select('Planning'));
Then('a dated meeting includes both teammates and the message identifies that meeting', async ({ page }) => {
  const f = cases.get(page)!;
  const run = await f.successful(undefined, 1);
  const row = await addedToDestination(f);
  const title =
    'Kickoff ' + new Intl.DateTimeFormat('sv-SE', { timeZone: auckland }).format(new Date(run.event_observed_at));
  const [sam] = JSON.parse(await f.persisted('Participants', 0, f.target));

  expect(new Set(JSON.parse(await f.raw(f.target, row, 'Participants')))).toEqual(new Set([f.user, sam]));
  expect(await f.raw(f.target, row, 'Date')).toBe(stamp(run.event_observed_at));
  await f.inbox(run, 'Meeting ' + row);
  await f.open(f.target);
  await expect(grid.cellByIds(page, row, f.target.fields.Name)).toHaveText(title, worker);
  const attendees = grid.cellByIds(page, row, f.target.fields.Participants);

  await expect(attendees).toContainText(/Avery/i);
  await expect(attendees).toContainText(/Sam/i);
  await f.cue('The kickoff is on the calendar with Avery and Sam.');
});

const ticket = 'Restore the team calendar';

Given('a ticket opened three days ago with an elapsed time rule', async ({ page }) => {
  const f = await start(page, 58);

  f.source = await f.grid(
    'Support requests',
    [choice('Status', ['Open', 'Resolved']), field('Opened', FieldType.DateTime)],
    [{ Name: ticket, Status: 'open', Opened: new Date(Date.now() - 3.25 * 86400000).toISOString() }]
  );
  const { Name, Status, Opened } = f.source.fields;
  const message: RuleAction['message_template'] = {
    parts: [
      { type: 'text', value: 'Resolved in ' },
      { type: 'variable', name: 'elapsed' },
      { type: 'text', value: ' days on ' },
      { type: 'date' },
    ],
  };

  await f.draft('Tell the submitter', setStatus(Status, 'resolved'), [
    {
      type: 'define_variable',
      name: 'elapsed',
      value: { kind: 'expression', expression: `format(dateBetween(now(), prop("${Opened}"), "days"))` },
    },
    { type: 'notify', user_ids: [f.user], message_template: message },
    { type: 'email', recipient_id: f.user, subject: { parts: [{ type: 'field', field_id: Name }] }, message },
  ]);
  await f.enable('Calculate elapsed days once. Use the same value in the inbox and email.');
});
When('I resolve the ticket', async ({ page }) => cases.get(page)!.select('Resolved'));
Then('the submitter receives the same duration by email and in the inbox', async ({ page }) => {
  const f = cases.get(page)!;
  const run = await f.successful(undefined, 1);
  const message = 'Resolved in 3 days on ' + run.event_observed_at.slice(0, 10);

  await f.inbox(run, message);
  await expect(async () => expect((await smtpMessage(page, f.email, ticket)).Body).toContain(message)).toPass(worker);
  const mail = await smtpMessage(page, f.email, ticket);

  await showReceipts(page, { title: 'Submitter email', entries: mail });
  await f.cue('The email contains the same three-day resolution time and date.');
});

Given('an estimate rule limited to the open issues view', async ({ page }) => {
  const f = await start(page, 34);

  f.source = await f.grid(
    'Open issues',
    [field('Points', FieldType.Number), choice('Status', ['Issue open', 'Issue closed'])],
    tasks.map((t, i) => ({ ...t, Status: i === 2 ? 'issue-closed' : 'issue-open', Points: 2 }))
  );
  const { tab, database, fields } = f.source;

  await setIssueFilter(
    page.request,
    f.token,
    { workspace: f.workspace, externalDatabase: database, mountedTab: tab, statusField: fields.Status },
    'issue-open'
  );
  await f.draft(
    'Watch open work',
    { type: 'row_events', match: 'any', view_id: tab, triggers: [{ type: 'row_updated', field_ids: [fields.Points] }] },
    [
      {
        type: 'notify',
        user_ids: [f.user],
        message_template: {
          parts: [
            { type: 'field', field_id: fields.Name },
            { type: 'text', value: ' has a new estimate.' },
          ],
        },
      },
    ]
  );
  await f.enable('Watch Points only for records included in Open issues.');
});
When('I revise a hidden issue and then change a visible estimate', async ({ page }) => {
  const f = cases.get(page)!;

  await expect(grid.dataRows(page)).toHaveCount(2);
  await f.cue('A closed issue changes outside this view. It should send no alert.');
  await apiPatch(page.request, f.token, f.source.base + '/row/' + f.source.initialRowIds[2], {
    cells: f.cells(f.source, { Points: 8 }),
    parse_link_as_link_preview: false,
  });
  await expect.poll(async () => Number(await f.persisted('Points', 2)), worker).toBe(8);
  await f.cue('Increase the visible budget review estimate from two to five.');
  await f.setPoints('5');
});
Then('only the visible issue generates a message', async ({ page }) => {
  const f = cases.get(page)!;
  const history = async () => (await f.get<{ items: RuleRun[] }>(f.rule + '/runs')).items;
  const success = async () => (await history()).filter((r) => r.status === 'succeeded');

  await expect
    .poll(success, worker)
    .toEqual([expect.objectContaining({ row_id: f.source.initialRowIds[0], notified_count: 1 })]);
  const [run] = await success();

  await f.inbox(run, 'Review budget has a new estimate.');
  expect((await history()).filter((r) => r.notified_count > 0)).toEqual([run]);
});
