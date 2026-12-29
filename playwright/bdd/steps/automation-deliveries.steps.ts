import { randomUUID } from 'node:crypto';

import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { FieldType } from '../../../src/application/database-yjs/database.type';
import {
  channelPost,
  checkDeliveryServer,
  receiver as captured,
  deliveries,
  type Gmail,
  senderCopy,
  setupReceiver,
  showReceipts,
  signedPayload,
  type Slack,
  smtpMessage,
  type Webhook,
} from '../../support/automation-deliveries';
import { desktopPeer } from '../../support/automation-peer';
import { openRoute, scene } from '../../support/automation-walkthrough';
import { createFixtureFields, type FixtureField } from '../../support/dashboard-fixture-api';
import { apiGet, apiPost, apiPatch } from '../../support/dashboard-shared-helpers';
import { signInFixtureAccount, signBrowserInWithSession } from '../../support/dashboard-test-helpers';
import { typeTextIntoCell } from '../../support/field-type-helpers';
import {
  addFilterByFieldName,
  changeFilterCondition,
  enterFilterText,
  TextFilterCondition,
} from '../../support/filter-test-helpers';
import { createFixtureGrid } from '../../support/page-context-fixture';
import { getVisibleDataRowIds } from '../../support/row-detail-helpers';
import { DatabaseGridSelectors as grid, PublicFormSelectors as form } from '../../support/selectors';
import { grantTestWorkspaceProSubscription } from '../../support/subscription-test-helpers';
import { installRuntimeTestConfig } from '../../support/test-config';

const { Given, When, Then } = createBdd();
const webhookUrl = 'https://example.org/private/callback';
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Automations', exact: true });
const field = (page: Page, label: string) => dialog(page).getByLabel(label, { exact: true }).last();
const button = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });
const receiver = 'intake@example.org';
const lead = 'lead@example.org';
const message = 'A new task is ready for triage.';

interface Endpoint {
  endpoint: { id: string; name: string; key_version: number };
  signing_secret: string;
}

interface Intake {
  token: string;
  email: string;
  title: string;
  base: string;
  container: string;
  columns: Record<string, string>;
  assignee?: { email: string; id: string };
  form?: string;
  workspace: string;
  row: string;
  ruleId: string;
  name: string;
  id: number;
  endpoint?: Endpoint;
  retiredKey?: string;
}

const workspaces = new WeakMap<Page, Intake>();
const intake = (page: Page) => workspaces.get(page)!;
const cue = (page: Page, text: string) => scene(page, intake(page).id, text);
const rulePath = (state: Intake) => state.base + '/automation/' + state.ruleId;

async function confirmOutcome(page: Page, caption: string) {
  await cue(page, caption);
  // Use the owner's session even after the anonymous form or the delivery receipt replaces the grid.
  const { id, token, base, ruleId } = intake(page);

  await desktopPeer(page, id, token, base, ruleId, 'history');
}

Given('a task grid on the isolated delivery server', async ({ page, request }) => {
  checkDeliveryServer();
  const email = `sam-${randomUUID().slice(0, 6)}@example.org`;

  const owner = await signInFixtureAccount(request, email);
  const token = owner.accessToken;

  await setupReceiver(page, token);
  const { latest_workspace_id: workspace } = await apiGet<{ latest_workspace_id: string }>(
    request,
    token,
    '/api/user/profile'
  );

  await apiPost(request, token, '/api/user/update', { name: 'Sam Taylor' });
  await installRuntimeTestConfig(page.context());
  await openRoute(page, () => signBrowserInWithSession(page, owner));
  workspaces.set(page, {
    email,
    token,
    title: '',
    base: '',
    container: '',
    columns: {},
    workspace,
    row: '',
    ruleId: '',
    name: '',
    id: 0,
  });
});

async function prepareGrid(page: Page, name: string, specs: FixtureField[], sample: Record<string, unknown>) {
  const state = intake(page);
  const { token, workspace } = state;
  const folder = await apiGet<{ children: { view_id: string }[] }>(
    page.request,
    token,
    '/api/workspace/' + workspace + '/folder?depth=2'
  );
  const db = await createFixtureGrid(page.request, token, workspace, folder.children[0].view_id, name);
  const base = '/api/workspace/' + workspace + '/database/' + db.database;
  const fields = await apiGet<{ id: string; is_primary: boolean }[]>(page.request, token, base + '/fields');
  const title = fields.find((f) => f.is_primary)!.id;
  const columns = await createFixtureFields(page.request, token, workspace, db.database, specs);

  columns.Name = title;
  const row = db.initialRowIds[0];

  Object.assign(state, { container: db.container, base, title, columns, row });
  const cells = Object.fromEntries(Object.entries(sample).map(([key, value]) => [columns[key], value]));

  await apiPatch(page.request, token, base + '/row/' + row, { cells, parse_link_as_link_preview: false });
  const firstCell = grid.cellByIds(page, row, title);

  await openRoute(page, async () => {
    await page.goto('/app/' + workspace + '/' + db.container, { waitUntil: 'domcontentloaded' });
    await expect(firstCell).toHaveText(String(sample.Name), { timeout: 60_000 });
  });
  await expect(grid.dataRows(page)).toHaveCount(3, { timeout: 20_000 });
}

async function start(page: Page, id: number, name: string, type: string, caption: string) {
  if (!intake(page).base) await prepareGrid(page, 'Editorial tasks', [], { Name: 'Prepare the newsletter' });
  Object.assign(intake(page), { id, name });
  // A freshly synced grid can remount its toolbar as the folder projection catches up.
  // Reopen an unsaved draft only if the dialog disappeared during that transition.
  await expect(async () => {
    if (!(await dialog(page).isVisible())) {
      await page.getByRole('button', { name: 'Automations', exact: true }).click();
    }

    if (!(await field(page, 'Name').isVisible())) await button(page, 'New automation').click({ timeout: 4000 });
    await expect(field(page, 'Name')).toBeVisible({ timeout: 4000 });
  }).toPass({ timeout: 30_000 });
  await field(page, 'Name').fill(name);
  await cue(page, caption);
  await field(page, 'Action').selectOption(type);
}

async function save(page: Page) {
  const state = intake(page);
  const [response] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/automation')),
    button(page, 'Save').click(),
  ]);
  const result = await response.json();

  expect(result).toMatchObject({ code: 0, data: { name: state.name, enabled: true } });
  await expect(button(page, state.name)).toBeVisible();
  expect(new URL(response.url()).pathname).toBe(state.base + '/automation');
  state.ruleId = result.data.id;
  await expect
    .poll(
      async () => {
        const rule = await apiGet<{ status: string }>(page.request, state.token, rulePath(state));

        return rule.status;
      },
      { timeout: 45_000 }
    )
    .toBe('active');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await desktopPeer(page, state.id, state.token, state.base, state.ruleId, 'inspect');
}

async function send(page: Page, body: string, caption: string, subject?: string) {
  if (subject) await field(page, 'Subject').fill(subject);
  await field(page, 'Message').fill(body);
  await cue(page, caption);
  await save(page);
}

async function receipts(page: Page, status?: string) {
  const state = intake(page);

  return deliveries(page, state.token, rulePath(state), state.row, status);
}

When('I create a task named {string}', async ({ page }, name: string) => {
  const state = intake(page);

  await cue(page, 'Create a new row to trigger the saved rule.');
  await grid.newRowButton(page).click();
  await expect(grid.dataRows(page)).toHaveCount(4, { timeout: 20_000 });
  state.row = (await getVisibleDataRowIds(page))[3];
  await typeTextIntoCell(page, state.title, 3, name);
  await expect(grid.rowById(page, state.row)).toContainText(name);
  if (![17, 20, 37, 38].includes(state.id))
    await cue(page, 'The task is now in the database. Check the delivery result.');
});

async function pickSlack(page: Page) {
  await field(page, 'Slack connection').selectOption({ label: 'Editorial Team' });
  await field(page, 'Slack channel').selectOption('C12345678');
}

When('I announce new tasks to the triage Slack channel', async ({ page }) => {
  await start(page, 4, 'Announce new tasks', 'slack', 'Announce each new task in a Slack channel.');
  await pickSlack(page);
  await send(page, message, 'Choose #team-triage from the local Slack directory and write the post.');
});

Then('the triage channel receives exactly one announcement', async ({ page }) => {
  const posts = await receipts(page);

  expect(posts).toEqual([expect.objectContaining({ text: message })]);
  await showReceipts(page, channelPost(posts[0] as Slack));
  await confirmOutcome(page, 'One post reached the local Slack receiver for #team-triage.');
});

When('I choose a workspace coordinator for new task emails', async ({ page }) => {
  await start(page, 15, 'Email our coordinator', 'email', 'Send a workspace email when a task arrives.');
  await field(page, 'Workspace members').selectOption({ index: 1 });
  await send(page, 'Please assign an owner.', 'Choose Sam as the recipient and ask for an owner.', 'New task');
});

Then('the coordinator receives the assignment request by SMTP', async ({ page }) => {
  expect(await receipts(page)).toEqual([]);
  const mail = await smtpMessage(page, intake(page).email, 'New task');

  expect(mail.Body).toBe('Please assign an owner.');
  await showReceipts(page, { title: 'Mailpit · SMTP inbox', entries: mail });
  await confirmOutcome(page, 'Mailpit received the assignment request at Sam’s workspace address.');
});

async function gmailAccount(page: Page) {
  await field(page, 'Gmail account').selectOption({ label: receiver });
}

When('I address a new task update to the project lead', async ({ page }) => {
  await start(page, 16, 'Email the project lead', 'connected_email', 'Send an update from a connected Gmail account.');
  await gmailAccount(page);
  await field(page, 'Recipient address').fill(lead);
  await send(page, 'A task is ready to review.', 'Send the project lead a private copy for each new task.', 'New task');
});

Then('the connected Gmail account sends one private update', async ({ page }) => {
  const mails = await receipts(page);

  expect(mails).toEqual([
    expect.objectContaining({
      kind: 'Gmail',
      From: receiver,
      Bcc: lead,
      Subject: 'New task',
      body: 'A task is ready to review.',
    }),
  ]);
  expect(mails[0]).not.toHaveProperty('To');
  expect(mails[0]).not.toHaveProperty('Cc');
  await showReceipts(page, senderCopy(mails[0] as Gmail));
  await confirmOutcome(page, 'The local Gmail receiver confirms the sender and blind copy.');
});

When('I address an intake summary to the lead, team and archive', async ({ page }) => {
  await start(
    page,
    17,
    'Send an intake summary',
    'addressed_email',
    'Send addressed Gmail from the editorial intake account.'
  );
  await gmailAccount(page);
  await field(page, 'To').fill(lead);
  for (const [group, address] of [
    ['Cc', 'team@example.org'],
    ['Bcc', 'archive@example.org'],
  ]) {
    await button(page, 'Add ' + group + ' recipient').click();
    await field(page, group).fill(address);
  }

  await cue(page, 'Copy the team visibly and include the archive as a blind copy.');
  await field(page, 'Reply-To').fill('inbox@example.org');
  await field(page, 'Sender name').fill('Editorial intake');
  await send(
    page,
    'Please review the new request.',
    'Set a sender name and direct replies to the shared inbox.',
    'New request'
  );
});

Then('Gmail receives all three addresses and the shared reply inbox', async ({ page }) => {
  const mails = await receipts(page);

  expect(mails).toEqual([
    expect.objectContaining({
      kind: 'Gmail',
      From: 'Editorial intake <intake@example.org>',
      To: lead,
      Cc: 'team@example.org',
      Bcc: 'archive@example.org',
      'Reply-To': 'inbox@example.org',
      Subject: 'New request',
      body: 'Please review the new request.',
    }),
  ]);
  await showReceipts(page, senderCopy(mails[0] as Gmail));
  await confirmOutcome(page, 'The outgoing message shows all addresses, including the private copy.');
});

const hookPath = (page: Page) => '/api/workspace/' + intake(page).workspace + '/automation-webhooks';

async function prepareWebhook(page: Page, name = 'Project intake') {
  const state = intake(page);

  state.endpoint = await apiPost<Endpoint>(page.request, state.token, hookPath(page), { name, url: webhookUrl });
}

async function selectEndpoint(page: Page) {
  await field(page, 'Webhook endpoint').selectOption(intake(page).endpoint!.endpoint.id);
}

async function confirmSecret(page: Page, rotate = false) {
  // Apply before the confirmation request so even the first painted frame masks the secret.
  await page.addStyleTag({ content: '[role="dialog"] input[readonly] {-webkit-text-security:disc!important}' });
  const state = intake(page);
  const url = hookPath(page) + (rotate ? '/' + state.endpoint!.endpoint.id + '/rotate' : '');
  const [result] = await Promise.all([
    page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === url),
    button(page, 'Confirm').click(),
  ]);
  const data = await result.json();

  expect(data.code).toBe(0);
  state.endpoint = data.data;
  await expect(button(page, 'Hide secret')).toBeVisible();
  await cue(page, 'Store the one-time signing secret securely. It is masked in this recording.');
  await button(page, 'Hide secret').click();
  await expect(dialog(page).locator('input[readonly]')).toHaveCount(0);
}

async function receiveWebhook(page: Page) {
  const state = intake(page);
  const results = await receipts(page);

  expect(results).toHaveLength(1);
  const hook = results[0] as Webhook;
  const payload = signedPayload(hook, state.endpoint!.signing_secret, state.retiredKey);

  expect(payload).toMatchObject({
    workspace_id: state.workspace,
    database_id: state.base.split('/').pop(),
    row_id: state.row,
  });
  return { payload, hook };
}

When('I choose a simple message for the intake webhook', async ({ page }) => {
  await prepareWebhook(page);
  await start(page, 70, 'Notify project intake', 'webhook', 'Send a fixed message for each new task.');
  await selectEndpoint(page);
  await send(page, message, 'Choose the intake receiver and keep the message free of row values.');
});

Then('the intake receiver gets a signed message without row properties', async ({ page }) => {
  const { payload, hook } = await receiveWebhook(page);

  expect(payload.message).toBe(message);
  expect(payload).not.toHaveProperty('properties');
  expect(hook.team).toBeNull();
  await showReceipts(page, {
    title: 'Webhook · project intake',
    entries: {
      Path: hook.path,
      Message: payload.message,
      Signature: 'Verified',
      Properties: 'None',
    },
  });
  await confirmOutcome(page, 'The signed message arrived without any row properties.');
});

When('I register a signed archive endpoint with an editorial header', async ({ page }) => {
  await start(
    page,
    20,
    'Notify the archive',
    'webhook',
    'Register a webhook for the archive on this local test server.'
  );
  await button(page, 'Register endpoint').click();
  await field(page, 'Name').fill('Archive intake');
  await field(page, 'HTTPS URL').fill(webhookUrl);
  await button(page, 'Add header').click();
  await field(page, 'Header name').fill('X-Team');
  await field(page, 'Header value').fill('editorial');
  await cue(page, 'Add X-Team so the archive can route the task to the editorial team.');
  await confirmSecret(page);
  await expect(field(page, 'Webhook endpoint')).toHaveValue(intake(page).endpoint!.endpoint.id);
  await send(page, 'A new task arrived.', 'Save the rule with the newly registered endpoint.');
});

Then('the archive receives a signed request with the editorial header', async ({ page }) => {
  const { payload, hook } = await receiveWebhook(page);

  expect(payload.message).toBe('A new task arrived.');
  expect(hook.team).toBe('editorial');
  expect(hook.payload).not.toContain('editorial');
  await showReceipts(page, {
    title: 'Webhook · archive intake',
    entries: {
      Path: hook.path,
      'X-Team': hook.team!,
      Message: payload.message,
      Signature: 'Verified',
    },
  });
  await confirmOutcome(page, 'The archive verified the signature and received X-Team as a header.');
});

When('I replace the signing secret of the intake endpoint', async ({ page }) => {
  await prepareWebhook(page);
  const state = intake(page);
  const old = state.endpoint!;

  state.retiredKey = old.signing_secret;
  await start(
    page,
    37,
    'Secure project intake',
    'webhook',
    'Select the endpoint whose signing secret needs replacement.'
  );
  await selectEndpoint(page);
  await button(page, 'Rotate signing secret').click();
  await cue(page, 'Confirm rotation once the receiver is ready to switch secrets.');
  await confirmSecret(page, true);
  expect(state.endpoint!.endpoint.id).toEqual(old.endpoint.id);
  expect(state.endpoint!.endpoint.key_version).toBeGreaterThan(old.endpoint.key_version);
  await send(page, message, 'Keep the same destination and send a new task with the replacement key.');
});

Then('only the replacement secret authenticates the new request', async ({ page }) => {
  const { payload, hook } = await receiveWebhook(page);

  expect(payload.message).toBe(message);
  await showReceipts(page, {
    title: 'Webhook · project intake',
    entries: {
      Path: hook.path,
      Message: payload.message,
      'New key': 'Signature verified',
      'Old key': 'Signature rejected',
    },
  });
  await confirmOutcome(page, 'Only the new key verified this delivery.');
});

When('I delete the intake endpoint used by the task rule', async ({ page }) => {
  await prepareWebhook(page);
  const state = intake(page);

  await start(page, 38, 'Notify project intake', 'webhook', 'This rule will send new tasks to the intake webhook.');
  await selectEndpoint(page);
  await send(page, message, 'Save the rule so we can check how removing its destination affects it.');
  await page.getByRole('button', { name: 'Automations', exact: true }).click();
  await button(page, state.name).click();
  await button(page, 'Delete endpoint').click();
  await cue(page, 'Confirm deletion. Canceling the draft will not bring this endpoint back.');
  const [response] = await Promise.all([
    page.waitForResponse(
      (res) => res.request().method() === 'DELETE' && res.url().endsWith(state.endpoint!.endpoint.id)
    ),
    button(page, 'Confirm').click(),
  ]);

  expect((await response.json()).code).toBe(0);
  await expect(field(page, 'Webhook endpoint')).toHaveValue('');
  await page.keyboard.press('Escape');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toBeHidden();
  await expect(dialog(page)).toBeHidden();
});

Then('the saved rule cannot send to the retired endpoint', async ({ page }) => {
  expect(await receipts(page, 'failed')).toEqual([]);
  const state = intake(page);
  const history = await apiGet<{ items: unknown[] }>(page.request, state.token, rulePath(state) + '/runs');

  expect(history.items).toEqual([expect.objectContaining({ reason: 'webhook_unavailable' })]);
  await page.getByRole('button', { name: 'Automations', exact: true }).click();
  await dialog(page).getByRole('button', { name: /^Options for / }).click();
  await page.getByRole('menuitem', { name: 'Run history' }).click();
  await expect(dialog(page)).toContainText('Failed');
  await confirmOutcome(page, 'Run history shows the unavailable endpoint. No request reached it.');
});

function column(name: string, type: FieldType): FixtureField {
  return { name, type, typeOptionData: {} };
}

function stage(name: string, target: string): FixtureField {
  const options = [
    { id: 'open', name: 'Open', color: 'Blue' },
    { id: 'ready', name: target, color: 'Green' },
  ];

  return {
    name,
    type: FieldType.SingleSelect,
    typeOptionData: { content: JSON.stringify({ options, disable_color: false }) },
  };
}

async function onStage(page: Page, name: string, option: string) {
  await field(page, 'When').selectOption('status_set_to');
  await dialog(page).getByLabel('Property', { exact: true }).first().selectOption(intake(page).columns[name]);
  await dialog(page).getByLabel('Option', { exact: true }).first().selectOption({ label: option });
}

async function changeStage(page: Page, name: string, option: string) {
  const state = intake(page);
  const cell = grid.cellByIds(page, state.row, state.columns[name]);

  await expect(cell).toHaveText('Open');
  await cell.click();
  await page.getByTestId('select-option-menu').getByText(option, { exact: true }).click();
  await expect(cell).toHaveText(option);
}

async function addAssignee(page: Page) {
  const state = intake(page);
  const email = `avery-${randomUUID().slice(0, 6)}@example.org`;
  const member = await signInFixtureAccount(page.request, email);

  grantTestWorkspaceProSubscription(state.workspace);
  await apiPost(page.request, member.accessToken, '/api/user/update', { name: 'Avery Lee' });
  const { code } = await apiPost<{ code: string }>(
    page.request,
    state.token,
    '/api/workspace/' + state.workspace + '/invite-code',
    { validity_period_hours: 24 }
  );

  await apiPost(page.request, member.accessToken, '/api/workspace/join-by-invite-code', { code });
  state.assignee = { email, id: member.tokenData.user!.id! };
  return state.assignee;
}

async function assignToRecipient(page: Page) {
  await gmailAccount(page);
  await field(page, 'To recipient source').selectOption('person_field');
  await field(page, 'Property').selectOption(intake(page).columns.Assignee);
}

When('I configure Gmail to follow the person on each task', async ({ page }) => {
  const teammate = await addAssignee(page);

  await prepareGrid(page, 'Review requests', [stage('Status', 'In review'), column('Assignee', FieldType.Person)], {
    Name: 'Review the spring brief',
    Status: 'open',
    Assignee: [teammate.id],
  });
  await start(
    page,
    18,
    'Email task owners',
    'member_addressed_email',
    'Email the assignee when a task moves into review.'
  );
  await onStage(page, 'Status', 'In review');
  await assignToRecipient(page);
  await cue(page, 'Read the recipient from the task’s Assignee field.');
  await button(page, 'Add Cc recipient').click();
  await field(page, 'Cc recipient source').selectOption('actor');
  await field(page, 'Reply-To recipient source').selectOption('workspace_user');
  await field(page, 'Workspace members').selectOption({ label: 'Sam Taylor' });
  await send(
    page,
    'Please check the brief.',
    'Copy the person who changed the task and send replies to Sam.',
    'A task for you'
  );
});

When("I request review of a teammate's assigned task", async ({ page }) => {
  await cue(page, 'Sam moves Avery’s task into review.');
  await changeStage(page, 'Status', 'In review');
});

Then('Gmail addresses the assignee and copies the editor', async ({ page }) => {
  const state = intake(page);
  const emails = await receipts(page);

  expect(emails).toEqual([
    expect.objectContaining({
      kind: 'Gmail',
      From: receiver,
      To: state.assignee!.email,
      Cc: state.email,
      'Reply-To': state.email,
      Subject: 'A task for you',
      body: 'Please check the brief.',
    }),
  ]);
  await showReceipts(page, senderCopy(emails[0] as Gmail));
  await confirmOutcome(page, 'The local Gmail receiver confirms Avery in To and Sam in Cc and Reply-To.');
});

const review = 'Review the spring brief';
const confidential = 'Internal budget pending';

When('I select just the task name and points for the intake webhook', async ({ page }) => {
  await prepareWebhook(page);
  await prepareGrid(
    page,
    'Task approvals',
    [stage('Status', 'Approved'), column('Points', FieldType.Number), column('Private notes', FieldType.RichText)],
    {
      Name: review,
      Status: 'open',
      Points: 8,
      'Private notes': confidential,
    }
  );
  const { columns } = intake(page);

  await start(
    page,
    19,
    'Send intake details',
    'webhook_properties',
    'Send a limited set of task details when a reviewer approves a task.'
  );
  await onStage(page, 'Status', 'Approved');
  await selectEndpoint(page);
  await field(page, 'Webhook properties').selectOption([columns.Name, columns.Points]);
  await send(page, 'A new task is ready.', 'Share Name and Points. Leave Private notes out of the payload.');
});

When('I approve a task with confidential notes', async ({ page }) => {
  const { row, columns } = intake(page);

  await expect(grid.cellByIds(page, row, columns['Private notes'])).toHaveText(confidential);
  await cue(page, 'This task has private notes. Approve it to send the selected fields.');
  await changeStage(page, 'Status', 'Approved');
});

Then('the signed intake request contains only the two selected properties', async ({ page }) => {
  const { columns } = intake(page);
  const { payload, hook } = await receiveWebhook(page);

  expect(payload.message).toBe('A new task is ready.');
  expect(payload.properties).toEqual({ [columns.Name]: review, [columns.Points]: '8' });
  expect(hook.payload).not.toContain(confidential);
  await showReceipts(page, {
    title: 'Webhook · selected properties',
    entries: {
      Message: payload.message,
      Name: payload.properties[columns.Name],
      Points: String(payload.properties[columns.Points]),
      Signature: 'Verified',
    },
  });
  await confirmOutcome(page, 'Only the approved name and eight points reached the intake receiver.');
});

async function addAction(page: Page, type: string) {
  await button(page, 'Add action').click();
  await field(page, 'Action').selectOption(type);
}

async function postRowName(page: Page, prefix: string) {
  await addAction(page, 'slack');
  await pickSlack(page);
  await field(page, 'Message').fill(prefix);
  await button(page, 'Use a template').last().click();
  await button(page, 'Add a part').last().click();
  await field(page, 'Value source').selectOption('field');
  await field(page, 'Value').selectOption(intake(page).title);
}

const dealName = 'Juniper enterprise renewal';
const approvedCopy = 'A new partnership in education';

When('I set up a closing date, publication webhook and internal Slack message', async ({ page }) => {
  await prepareWebhook(page, 'Publisher');
  await prepareGrid(
    page,
    'Sales pipeline',
    [stage('Deal stage', 'Closed'), column('Date closed', FieldType.DateTime), column('Final copy', FieldType.RichText)],
    {
      Name: dealName,
      'Deal stage': 'open',
      'Final copy': approvedCopy,
    }
  );
  const { columns } = intake(page);

  await start(page, 59, 'Announce a sale', 'set_property', 'Record a sale when its deal stage changes to Closed.');
  await onStage(page, 'Deal stage', 'Closed');
  await field(page, 'Property').selectOption(columns['Date closed']);
  await cue(page, 'Stamp Date closed with the time of the change.');
  await addAction(page, 'webhook_properties');
  await selectEndpoint(page);
  await field(page, 'Webhook properties').selectOption(columns['Final copy']);
  await field(page, 'Message').fill('Publish');
  await cue(page, 'Publish only the approved Final copy through the webhook.');
  await postRowName(page, 'Closed: ');
  await cue(page, 'Include the private deal name in the internal Slack message.');
  await save(page);
});

When('I close the sale', async ({ page }) => {
  await cue(page, 'Close the Juniper renewal to run all three actions.');
  await changeStage(page, 'Deal stage', 'Closed');
});

Then('the deal is dated, only the final copy is published and Slack gets the name', async ({ page }) => {
  const state = intake(page);
  const results = await receipts(page);

  expect(results.map((item) => item.kind)).toEqual(['Webhook', 'Slack']);
  const hook = results[0] as Webhook;
  const payload = signedPayload(hook, state.endpoint!.signing_secret);
  const post = results[1] as Slack;

  expect(payload).toMatchObject({ workspace_id: state.workspace, row_id: state.row, message: 'Publish' });
  expect(payload.properties).toEqual({ [state.columns['Final copy']]: approvedCopy });
  expect(hook.payload).not.toContain(dealName);
  expect(post.text).toBe('Closed: ' + dealName);
  const history = await apiGet<{ items: { event_observed_at: string }[] }>(
    page.request,
    state.token,
    rulePath(state) + '/runs'
  );
  const observed = Math.floor(Date.parse(history.items[0].event_observed_at) / 1000) * 1000;

  await expect
    .poll(
      async () => {
        const [details] = await apiGet<{ cells: { 'Date closed'?: { start: string } } }[]>(
          page.request,
          state.token,
          state.base + '/row/detail?ids=' + state.row
        );

        return Date.parse(details.cells['Date closed']?.start || '');
      },
      { timeout: 30_000 }
    )
    .toBe(observed);
  await expect(grid.cellByIds(page, state.row, state.columns['Date closed'])).not.toHaveText('');
  await showReceipts(
    page,
    {
      title: 'Webhook · publisher',
      entries: {
        Message: payload.message,
        'Final copy': payload.properties[state.columns['Final copy']],
        Signature: 'Verified',
      },
    },
    channelPost(post)
  );
  await confirmOutcome(page, 'The publisher got the public copy. Only Slack received the deal name.');
});

const urgent = 'Urgent request';
const routine = 'Routine request';

When('I configure an urgent intake rule to assign, email and post to Slack', async ({ page }) => {
  const teammate = await addAssignee(page);

  await prepareGrid(page, 'Request intake', [column('Assignee', FieldType.Person)], { Name: 'Previous request' });
  const state = intake(page);
  const view = randomUUID();

  await apiPost(page.request, state.token, '/api/workspace/' + state.workspace + '/v2/page-view/database-view/default', {
    schema_version: 'v1',
    request_id: randomUUID(),
    database_restore_id: '00000000-0000-0000-0000-000000000000',
    view: {
      parent_view_id: state.container,
      database_id: state.base.split('/').pop(),
      layout: 7,
      name: 'Submit a request',
      embedded: false,
      view_id: view,
      responses_view_id: randomUUID(),
    },
  });
  const share = await apiPost<{ token: string }>(
    page.request,
    state.token,
    state.base + '/view/' + view + '/form/share',
    {
      tier: 'public',
      anonymous: true,
    }
  );

  state.form = '/form/' + encodeURIComponent(share.token);
  await addFilterByFieldName(page, 'Name');
  await changeFilterCondition(page, TextFilterCondition.TextIs);
  await enterFilterText(page, urgent);
  await page.keyboard.press('Escape');
  await start(
    page,
    60,
    'Triage urgent requests',
    'set_property',
    'Use the intake view’s filter to match urgent form submissions.'
  );
  await dialog(page).getByRole('button', { name: /^Conditions/ }).click();
  await button(page, 'Use this view’s filters').click();
  await expect(dialog(page)).toContainText(urgent);
  await cue(page, 'New rows qualify only when Name is “Urgent request”.');
  await dialog(page).getByRole('button', { name: /^Conditions/ }).click();
  await field(page, 'Property').selectOption(state.columns.Assignee);
  await field(page, 'Workspace members').selectOption(teammate.id);
  await addAction(page, 'member_addressed_email');
  await assignToRecipient(page);
  await button(page, 'Use a template').nth(1).click();
  await field(page, 'Value source').selectOption('field');
  await field(page, 'Value').selectOption(state.title);
  await field(page, 'Message').fill('Assigned through the public form');
  await cue(page, 'Assign Avery, then email the new assignee with the request as the subject.');
  await postRowName(page, 'New request: ');
  await cue(page, 'Post the request name to the triage channel as the final action.');
  await save(page);
});

When('a visitor submits a routine request and an urgent request', async ({ page }) => {
  const state = intake(page);

  // Switch the recorded tab to a signed-out visitor. The API assertions retain a separate
  // owner token, but neither form submission may carry a user identity.
  await page.context().clearCookies();
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await openRoute(page, async () => {
    await page.goto(state.form!, { waitUntil: 'domcontentloaded' });
    await expect(form.questionByKind(page, 'text').first()).toBeVisible({ timeout: 45_000 });
  });
  for (const name of [routine, urgent]) {
    const question = form.questionByKind(page, 'text').first();

    await expect(question).toBeVisible({ timeout: 30_000 });
    await question.locator('input, textarea').first().fill(name);
    if (name === urgent) await cue(page, 'The visitor sends an urgent request after a routine one.');
    const [res] = await Promise.all([
      page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/submit')),
      form.submitButton(page).click(),
    ]);

    expect(res.status()).toBe(200);
    expect(await res.request().headerValue('authorization')).toBeNull();
    await expect(form.confirmation(page)).toBeVisible();
    if (name === routine) await page.getByRole('button', { name: /Submit another response/i }).click();
  }
});

Then('only the urgent submission reaches the assignee and the triage channel', async ({ page }) => {
  const state = intake(page);
  const runs = async () =>
    (
      await apiGet<{ items: { status: string; reason?: string; row_id: string }[] }>(
        page.request,
        state.token,
        rulePath(state) + '/runs'
      )
    ).items;

  await expect
    .poll(async () => (await runs()).map((r) => r.status).sort(), { timeout: 60_000 })
    .toEqual(['skipped', 'succeeded']);
  const history = await runs();
  const skipped = history.find((r) => r.status === 'skipped')!;
  const delivered = history.find((r) => r.status === 'succeeded')!;

  expect(skipped.reason).toBe('conditions_not_met');
  await expect
    .poll(
      async () => {
        const rows = await apiGet<{ id: string; cells: { Name: string; Assignee?: string[] } }[]>(
          page.request,
          state.token,
          state.base + '/row/detail?ids=' + delivered.row_id + ',' + skipped.row_id
        );

        return rows.map(({ id, cells }) => ({ id, name: cells.Name, assigned: cells.Assignee || [] }));
      },
      { timeout: 30_000 }
    )
    .toEqual(
      expect.arrayContaining([
        { id: delivered.row_id, name: urgent, assigned: [state.assignee!.id] },
        { id: skipped.row_id, name: routine, assigned: [] },
      ])
    );
  const results = await captured(page, state.token, 'messages');

  expect(results).toEqual([
    expect.objectContaining({
      kind: 'Gmail',
      From: receiver,
      To: state.assignee!.email,
      Subject: urgent,
      body: 'Assigned through the public form',
    }),
    expect.objectContaining({ kind: 'Slack', text: 'New request: ' + urgent }),
  ]);
  await showReceipts(page, senderCopy(results[0] as Gmail), channelPost(results[1] as Slack));
  await confirmOutcome(page, 'Only the urgent request reached Avery and the Slack channel.');
});
