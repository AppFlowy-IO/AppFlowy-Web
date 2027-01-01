import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';
import { v5 as uuidv5 } from 'uuid';

import { BlockType, SpacePermission } from '../../../src/application/types';
import {
  apiGet,
  apiHeaders,
  apiPost,
  readServerDatabaseDoc,
  readServerDocument,
  readServerRowDoc,
} from '../../support/dashboard-shared-helpers';
import { readDocumentBodyText } from '../../support/document-topology-helpers';
import { mockMeetingCalendar } from '../../support/meeting-calendar';
import { createMeetingGrid, joinMeetingWorkspace, test, type MeetingCloud } from '../../support/meeting-cloud';

import type { MeetingSettings } from '../../../src/application/integrations/meeting-settings';
import type * as Y from 'yjs';

const { Given, When, Then } = createBdd(test, { tags: '@meeting-filing' });
const gridName = 'Product planning meetings';
const speakers = (page: Page) => page.getByRole('switch', { name: 'Identify speakers' });
const save = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true });
const reload = (page: Page) => page.getByRole('button', { name: 'Reload settings' });
const settingsPath = ({ workspaceId }: MeetingCloud) => '/api/workspace/' + workspaceId + '/settings/meeting-notes';
const getSettings = (cloud: MeetingCloud) => apiGet<MeetingSettings>(cloud.request, cloud.token, settingsPath(cloud));

type Filing = {
  event: Awaited<ReturnType<typeof mockMeetingCalendar>>;
  grid: Awaited<ReturnType<typeof createMeetingGrid>>;
};

const filings = new WeakMap<MeetingCloud, Filing>();
const concurrentEdits = new WeakMap<MeetingCloud, MeetingSettings>();

async function openPreferences(page: Page) {
  const dialog = page.getByTestId('settings-dialog');
  const settings = page.getByTestId('settings-button');
  const attempt = { timeout: 3000 };

  // Opening the first workspace page can remount the menu after sign-in.
  // Retry only navigation, leaving every settings write outside this block.
  await expect(async () => {
    if (!(await dialog.isVisible())) {
      if (!(await settings.isVisible())) await page.getByTestId('workspace-dropdown-trigger').click(attempt);
      await settings.click(attempt);
    }

    await dialog.getByTestId('settings-menu-meeting_notes').click(attempt);
    await dialog.getByRole('tab', { name: 'Preferences' }).click(attempt);
    await expect(speakers(page)).toBeVisible(attempt);
  }).toPass({ timeout: 15_000 });
}

async function submit(page: Page, cloud: MeetingCloud) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (reply) => reply.request().method() === 'PUT' && new URL(reply.url()).pathname === settingsPath(cloud)
    ),
    save(page).click(),
  ]);

  return response.json() as Promise<{ code: number; data?: MeetingSettings }>;
}

Given("I have opened the signed-in workspace's meeting preferences", async ({ meetingCloud, page }) => {
  await meetingCloud.openApp(page);
  await openPreferences(page);
  await expect(speakers(page)).toBeChecked();
});

When('I save meeting preferences with speaker identification off', async ({ meetingCloud, page }) => {
  await speakers(page).click();
  const saved = await submit(page, meetingCloud);

  expect(saved.code).toBe(0);
  expect(saved.data?.revision).toBeTruthy();
  expect(saved.data?.preferences.speakerLabels).toBe(false);
  expect(await getSettings(meetingCloud)).toEqual(saved.data);
});

Then('the saved speaker preference survives reopening Web settings', async ({ page }) => {
  await page.keyboard.press('Escape');
  await expect(speakers(page)).toBeHidden();
  await openPreferences(page);
  await expect(speakers(page)).not.toBeChecked();
});

When('I turn speaker identification back on without saving', async ({ page }) => {
  await speakers(page).click();
  await expect(speakers(page)).toBeChecked();
  await expect(save(page)).toBeEnabled();
});

When('another device changes the default meeting language to Korean', async ({ meetingCloud }) => {
  const current = await getSettings(meetingCloud);
  const updated = { ...current.preferences, transcriptLanguage: 'ko' };
  const response = await meetingCloud.request.put(new URL(settingsPath(meetingCloud), meetingCloud.url).href, {
    headers: apiHeaders(meetingCloud.token),
    data: { revision: current.revision, preferences: updated },
  });
  const saved = await response.json();

  expect(saved.code).toBe(0);
  expect(saved.data.preferences).toEqual(updated);
  expect(saved.data.revision).not.toBe(current.revision);
  concurrentEdits.set(meetingCloud, saved.data);
});

When('I submit the older meeting preferences from Web', async ({ meetingCloud, page }) => {
  const result = await submit(page, meetingCloud);

  expect(result.code, 'Cloud should reject a stale revision as RecordAlreadyExists').toBe(-3);
});

Then(
  "Web offers to reload the newer meeting settings and Cloud keeps the other device's changes",
  async ({ meetingCloud, page }) => {
    await expect(reload(page)).toBeVisible();
    await expect(save(page)).toBeDisabled();
    expect(await getSettings(meetingCloud)).toEqual(concurrentEdits.get(meetingCloud));
  }
);

Then('reloading meeting preferences shows Korean with speaker identification off', async ({ page }) => {
  await reload(page).click();
  await page.getByRole('tab', { name: 'Preferences' }).click();
  await expect(page.getByRole('button', { name: /Default transcription language/ })).toContainText('Korean');
  await expect(speakers(page)).not.toBeChecked();
  await expect(save(page)).toBeDisabled();
});

Given('the workspace has a meeting grid and a scheduled Google Meet', async ({ meetingCloud, page }) => {
  const grid = await createMeetingGrid(meetingCloud, gridName, 'Grid');
  const event = await mockMeetingCalendar(page);

  filings.set(meetingCloud, { grid, event });
  await meetingCloud.openApp(page);
});

When('I choose that grid as the default meeting destination in Web', async ({ meetingCloud, page }) => {
  await openPreferences(page);
  await page.getByRole('tab', { name: 'Filing' }).click();
  await page.getByRole('button', { name: /Save meeting notes to/ }).click();
  await page.getByRole('textbox', { name: 'Search databases' }).fill(gridName);
  await page.getByRole('button', { name: /Product planning meetings · Database/ }).click();
  expect((await submit(page, meetingCloud)).code).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings-dialog')).toBeHidden();
});

Then('Cloud stores the concrete meeting grid tab as the destination', async ({ meetingCloud }) => {
  const { grid } = filings.get(meetingCloud)!;
  const settings = await getSettings(meetingCloud);

  expect(settings.preferences.defaultDestination).toEqual({
    kind: 'database',
    id: grid.tab,
    databaseId: grid.database,
    name: gridName,
  });
});

When('I start the scheduled meeting from its Web reminder', async ({ meetingCloud, page }) => {
  const { event } = filings.get(meetingCloud)!;
  const reminder = page.getByRole('status').filter({ hasText: event.summary });

  await reminder.getByRole('button', { name: 'Start transcribing' }).click({ timeout: 30_000 });
  await expect(reminder).toBeHidden({ timeout: 45_000 });
});

// Read the persisted Yjs objects directly. A row rendered from local changes
// or a coordination receipt alone cannot establish that its document survived.
async function checkMeetingRow(cloud: MeetingCloud, { grid, event }: Filing) {
  const database = await readServerDatabaseDoc(cloud.request, cloud, grid.database, (doc) => doc?.toJSON());

  if (!database) throw new Error('Meeting database unavailable');
  const rows = database.views?.[grid.tab]?.row_orders as Array<{ id: string; is_deleted?: boolean }>;
  const active = rows.filter((row) => !row.is_deleted).map((row) => row.id);
  const seeded = new Set<string>(grid.initialRowIds);
  const added = active.filter((id) => !seeded.has(id));

  expect(active).toEqual(expect.arrayContaining(grid.initialRowIds));
  expect(added).toHaveLength(1);
  const [rowId] = added;
  const primary = Object.keys(database.fields).find((id) => database.fields[id].is_primary);
  const row = await readServerRowDoc(cloud.request, cloud, rowId, (doc) => doc?.toJSON());

  expect(primary).toBeTruthy();
  expect(row?.database_id).toBe(grid.database);
  expect(row?.cells[primary!].data).toContain(event.summary);
  const documentId = uuidv5('document_id', rowId);

  return readServerDocument(cloud.request, cloud, documentId, (document) => {
    expect(readDocumentBodyText(document.doc!)).toContain(event.attendees[0].email);
    const blocks = document.get('blocks') as Y.Map<Y.Map<unknown>>;
    const meetings = Array.from(blocks.values()).filter((block) => block.get('ty') === BlockType.AIMeetingBlock);

    expect(meetings).toHaveLength(1);
    expect(JSON.parse(meetings[0].get('data') as string)).toMatchObject({
      meeting_source: 'google_calendar',
      scheduled_start_time: event.start.dateTime,
      show_notes_directly: true,
    });
  });
}

Then(
  'Cloud contains one new titled row in that grid with the meeting block and attendee notes',
  async ({ meetingCloud }) => {
    await expect(() => checkMeetingRow(meetingCloud, filings.get(meetingCloud)!)).toPass({
      timeout: 30_000,
      intervals: [250, 500, 1000],
    });
  }
);

const workspaceName = 'Team standups';
const personalName = 'My planning notes';
const replacementName = 'Project reviews';

type Grid = Filing['grid'];
function trackedGrid(cloud: MeetingCloud, grid: Grid) {
  return { ...grid, cloud, knownRows: new Set<string>(grid.initialRowIds) };
}

type TrackedGrid = ReturnType<typeof trackedGrid>;
type MemberFiling = {
  member: MeetingCloud;
  workspace: TrackedGrid;
  personal: TrackedGrid;
  replaced?: TrackedGrid;
  revision?: string | null;
};
const members = new WeakMap<MeetingCloud, MemberFiling>();
const destination = (page: Page) => page.getByRole('button', { name: /Save meeting notes to/ });
const inherited = (page: Page) => page.getByText('Set by workspace admin');
const meetingsPath = (cloud: MeetingCloud) => `/app/${cloud.workspaceId}/meetings`;

async function assign(owner: MeetingCloud, grid: Grid, required: boolean) {
  const policy = { mode: 'database', view_id: grid.tab, database_id: grid.database, required_for_all: required };

  const saved = await apiPost(owner.request, owner.token, `/api/workspace/${owner.workspaceId}/settings`, {
    meeting_database: policy,
  });

  expect(saved).toMatchObject({ meeting_database: policy });
}

async function setupMember(page: Page, owner: MeetingCloud, access: SpacePermission) {
  const member = await joinMeetingWorkspace(owner);
  const workspace = await createMeetingGrid(owner, workspaceName, 'Grid', access);
  const personal = await createMeetingGrid(member, personalName, 'Grid', SpacePermission.Private);

  await assign(owner, workspace, access === SpacePermission.Private);
  members.set(owner, {
    member,
    workspace: trackedGrid(owner, workspace),
    personal: trackedGrid(member, personal),
  });
  await member.openApp(page);
}

Given('the owner assigned an optional workspace meeting database', async ({ meetingCloud, page }) => {
  await setupMember(page, meetingCloud, SpacePermission.Public);
});

Given('the owner required a meeting database inaccessible to the member', async ({ meetingCloud, page }) => {
  await setupMember(page, meetingCloud, SpacePermission.Private);
});

Then('the member sees the inherited database without owner controls', async ({ page }) => {
  await openPreferences(page);
  const dialog = page.getByTestId('settings-dialog');

  await dialog.getByRole('tab', { name: 'Workspace' }).click();
  await expect(dialog.getByText(workspaceName, { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Workspace meetings database/ })).toHaveCount(0);
  await expect(dialog.getByRole('switch')).toHaveCount(0);
  await dialog.getByRole('tab', { name: 'Filing' }).click();
  await expect(destination(page)).toContainText(workspaceName);
  await expect(inherited(page)).toBeVisible();
  await page.keyboard.press('Escape');
});

When('the member saves a personal meeting database', async ({ page, meetingCloud }) => {
  const state = members.get(meetingCloud)!;

  await openPreferences(page);
  await page.getByRole('tab', { name: 'Filing' }).click();
  await destination(page).click();
  await page.getByRole('textbox', { name: 'Search databases' }).fill(personalName);
  await page.getByRole('button', { name: personalName + ' · Database' }).click();
  await expect(inherited(page)).toBeHidden();
  expect((await submit(page, state.member)).code).toBe(0);
  const saved = await getSettings(state.member);

  expect(saved.preferences.defaultDestination).toMatchObject({
    kind: 'database',
    id: state.personal.tab,
    databaseId: state.personal.database,
  });
  state.revision = saved.revision;
  expect((await getSettings(meetingCloud)).preferences.defaultDestination).toBeUndefined();
  await page.keyboard.press('Escape');
});

When('the member switches back to the workspace default', async ({ page, meetingCloud }) => {
  const { member } = members.get(meetingCloud)!;

  await openPreferences(page);
  await page.getByRole('tab', { name: 'Filing' }).click();
  await expect(destination(page)).toContainText(personalName);
  await destination(page).click();
  await page.getByRole('button', { name: 'Use workspace default' }).click();
  await expect(inherited(page)).toBeVisible();
  await expect(destination(page)).toContainText(workspaceName);
  expect((await submit(page, member)).code).toBe(0);
  expect((await getSettings(member)).preferences.defaultDestination).toBeUndefined();
  await page.keyboard.press('Escape');
});

When('the owner replaces the optional workspace meeting database', async ({ meetingCloud }) => {
  const state = members.get(meetingCloud)!;
  const replacement = await createMeetingGrid(meetingCloud, replacementName, 'Grid');

  await assign(meetingCloud, replacement, false);
  state.replaced = state.workspace;
  state.workspace = trackedGrid(meetingCloud, replacement);
});

async function expectPersonalChoiceReset(owner: MeetingCloud) {
  const { member, revision } = members.get(owner)!;
  const current = await getSettings(member);

  expect(revision).toBeTruthy();
  expect(current.revision).not.toBe(revision);
  expect(current.preferences.defaultDestination).toBeUndefined();
}

Then(
  'the member inherits the replacement database and can still choose a destination',
  async ({ page, meetingCloud }) => {
    await expectPersonalChoiceReset(meetingCloud);
    await openPreferences(page);
    await page.getByRole('tab', { name: 'Filing' }).click();
    await expect(inherited(page)).toBeVisible();
    await expect(destination(page)).toContainText(replacementName);
    await expect(destination(page)).toBeEnabled();
    await page.keyboard.press('Escape');
  }
);

When('the owner requires the assigned meeting database', async ({ meetingCloud }) => {
  const { workspace } = members.get(meetingCloud)!;

  await assign(meetingCloud, workspace, true);
});

Then('the member sees the required database without a destination or rule picker', async ({ page, meetingCloud }) => {
  await expectPersonalChoiceReset(meetingCloud);
  await openPreferences(page);
  await page.getByRole('tab', { name: 'Filing' }).click();
  await expect(inherited(page)).toBeVisible();
  await expect(page.getByTestId('settings-dialog').getByText(workspaceName, { exact: true })).toBeVisible();
  await expect(destination(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add rule' })).toHaveCount(0);
  await page.keyboard.press('Escape');
});

When('the member creates a new meeting', async ({ page, meetingCloud }) => {
  await page.getByTestId('meetings-new').click();
  await expect(page).not.toHaveURL(new RegExp(meetingsPath(meetingCloud) + '$'), { timeout: 30_000 });
});

async function newRows({ cloud, database, knownRows }: TrackedGrid) {
  const path = `/api/workspace/${cloud.workspaceId}/database/${database}/row`;
  const rows = await apiGet<{ id: string }[]>(cloud.request, cloud.token, path);
  const ids = rows.map(({ id }) => id);

  expect(ids).toEqual(expect.arrayContaining([...knownRows]));
  return ids.filter((id) => !knownRows.has(id));
}

Then(
  /^the new note is saved only in the (workspace|personal) database$/,
  async ({ page, meetingCloud }, target: 'workspace' | 'personal') => {
    const state = members.get(meetingCloud)!;
    const selected = state[target];
    const other = target === 'workspace' ? state.personal : state.workspace;

    await expect.poll(() => newRows(selected), { timeout: 30_000 }).toHaveLength(1);
    const [id] = await newRows(selected);

    expect(await newRows(other)).toEqual([]);
    if (state.replaced) expect(await newRows(state.replaced)).toEqual([]);
    const row = await readServerRowDoc(selected.cloud.request, selected.cloud, id, (doc) => doc?.toJSON());

    expect(row?.database_id).toBe(selected.database);
    selected.knownRows.add(id);
    await page.goto(meetingsPath(state.member));
    await expect(page.getByTestId('meetings-new')).toBeVisible();
  }
);

When('the member tries to create a new meeting', async ({ page }) => {
  await page.getByTestId('meetings-new').click();
});

Then('Web reports a filing error without creating a row or falling back', async ({ page, meetingCloud }) => {
  const { member, workspace, personal } = members.get(meetingCloud)!;

  await expect(page.getByText('Couldn’t open this meeting. Refresh and try again.')).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(new RegExp(meetingsPath(member) + '$'));
  expect(await newRows(workspace)).toEqual([]);
  expect(await newRows(personal)).toEqual([]);
  expect((await getSettings(member)).preferences.defaultDestination).toBeUndefined();
});
