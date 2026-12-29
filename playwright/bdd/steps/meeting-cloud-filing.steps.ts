import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';
import { v5 as uuidv5 } from 'uuid';
import type * as Y from 'yjs';

import type { MeetingSettings } from '../../../src/application/integrations/meeting-settings';
import { BlockType } from '../../../src/application/types';
import {
  apiGet,
  apiHeaders,
  readServerDatabaseDoc,
  readServerDocument,
  readServerRowDoc,
} from '../../support/dashboard-shared-helpers';
import { readDocumentBodyText } from '../../support/document-topology-helpers';
import { mockMeetingCalendar } from '../../support/meeting-calendar';
import { createMeetingGrid, test, type MeetingCloud } from '../../support/meeting-cloud';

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
