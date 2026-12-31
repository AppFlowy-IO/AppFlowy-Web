import { expect, type Page } from '@playwright/test';
import { createBdd } from 'playwright-bdd';
import { v5 as uuidv5 } from 'uuid';
import type * as Y from 'yjs';

import type { MeetingNotePage, MeetingNoteRow } from '../../../src/application/integrations/meeting-rows';
import { BlockType } from '../../../src/application/types';
import {
  apiGet,
  readServerDatabaseDoc,
  readServerDocument,
  readServerRowDoc,
} from '../../support/dashboard-shared-helpers';
import { waitForGridReady } from '../../support/database-ui-helpers';
import { createMeetingGrid, test, type MeetingCloud } from '../../support/meeting-cloud';
import { addFixtureTitledRow } from '../../support/page-context-fixture';
import {
  closeRelationMenu,
  createRelationViaCreationDialog,
  getCurrentDatabaseInfo,
  getRelationTypeOption,
  openRelationCellMenu,
  selectRelationRowById,
} from '../../support/relation-test-helpers';

const { Given, When, Then } = createBdd(test, { tags: '@meeting-move' });
const timeout = 30_000;

interface Note {
  original: MeetingNoteRow;
  meetingBlockId: string;
  requests: string[];
  current: MeetingNoteRow;
  name: string;
  count: number;
  project?: { id: string; relation: string; backlink: string };
}

const notes = new WeakMap<Page, Note>();
const filedIn = (page: Page) => page.getByTestId('meeting-filed-in-' + notes.get(page)!.original.row_id);

async function onlyRow(cloud: MeetingCloud) {
  const path = '/api/workspace/' + cloud.workspaceId + '/aggregate-databases/meeting_notes/rows';
  const data = await apiGet<MeetingNotePage>(cloud.request, cloud.token, path);

  expect(data.items).toHaveLength(1);
  expect(data.has_more).toBe(false);
  return data.items[0];
}

async function blockId(cloud: MeetingCloud, row: string) {
  const id = uuidv5('document_id', row);

  return readServerDocument(cloud.request, cloud, id, (document) => {
    const blocks = document.get('blocks') as Y.Map<Y.Map<unknown>>;
    const meetings = [...blocks.entries()].filter(([, block]) => block.get('ty') === BlockType.AIMeetingBlock);

    expect(meetings).toHaveLength(1);
    return meetings[0][0];
  });
}

async function expectFiling(page: Page, cloud: MeetingCloud, data: Note) {
  await expect(page).toHaveURL(new RegExp('/app/' + cloud.workspaceId + '/meetings$'));
  await expect(page.locator('[data-meeting-row-id]')).toHaveCount(1, { timeout });
  await expect(filedIn(page)).toHaveText(data.name, { timeout });
  await expect(page.getByTestId('meeting-row-' + data.original.row_id)).toHaveAttribute(
    'data-database-id',
    data.current.database_id
  );
  expect(data.requests).toHaveLength(data.count);
}

Given('I create one note in My meetings from the Web Meetings page', async ({ page, meetingCloud }) => {
  await meetingCloud.openApp(page);
  await page.getByRole('button', { name: 'Meetings', exact: true }).click();
  await expect(page.getByText('No meeting notes yet.', { exact: false })).toBeVisible({ timeout });
  await page.getByTestId('meetings-new').click();
  await expect(page).not.toHaveURL(/\/meetings$/, { timeout });
  const original = await onlyRow(meetingCloud);
  const meetingBlockId = await blockId(meetingCloud, original.row_id);
  const requests: string[] = [];

  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;

    if (request.method() === 'POST' && path.endsWith('/row/' + original.row_id + '/move')) requests.push(path);
  });
  const data = { original, meetingBlockId, requests, current: original, name: 'My meetings', count: 0 };

  notes.set(page, data);
  await page.goto('/app/' + meetingCloud.workspaceId + '/meetings');
  await expectFiling(page, meetingCloud, data);
});

async function relationIds(cloud: MeetingCloud, rowId: string, field: string) {
  return readServerRowDoc(cloud.request, cloud, rowId, (doc) => {
    const row = doc?.toJSON();

    expect(row?.id).toBe(rowId);
    return row.cells?.[field]?.data ?? [];
  });
}

Given('the meeting has a two-way relation with a project in another database', async ({ page, meetingCloud }) => {
  const note = notes.get(page)!;
  const { request, token, workspaceId } = meetingCloud;
  const projects = await createMeetingGrid(meetingCloud, 'Release projects');
  const project = await addFixtureTitledRow(request, token, workspaceId, projects.database, 'Winter release');

  await page.goto('/app/' + workspaceId + '/' + note.original.view_id);
  await waitForGridReady(page);
  const grid = await getCurrentDatabaseInfo(page);

  expect(grid.databaseId).toBe(note.original.database_id);
  expect(grid.rowIds).toEqual([note.original.row_id]);
  const relation = await createRelationViaCreationDialog(page, {
    fieldName: 'Project',
    relatedDatabaseId: projects.database,
    relatedDatabaseName: 'Release projects',
    reciprocalFieldName: 'Project meetings',
  });
  const { reciprocal_field_id: backlink } = await getRelationTypeOption(page, relation);

  if (!backlink) throw new Error('Missing reciprocal project field');
  await openRelationCellMenu(page, relation, 0);
  await selectRelationRowById(page, project, 'Winter release');
  await closeRelationMenu(page);

  // Wait for both persisted directions before leaving the editor and starting a move.
  await expect.poll(() => relationIds(meetingCloud, note.original.row_id, relation), { timeout }).toEqual([project]);
  await expect.poll(() => relationIds(meetingCloud, project, backlink), { timeout }).toEqual([note.original.row_id]);
  note.project = { id: project, relation, backlink };
  await page.goto('/app/' + workspaceId + '/meetings');
  await expectFiling(page, meetingCloud, note);
});

Then('Web warns about omitted properties and the project no longer links to the note', async ({ page, meetingCloud }) => {
  const { original, project } = notes.get(page)!;

  if (!project) throw new Error('Missing linked project');
  await expect(page.getByText('Meeting moved. Some properties couldn’t be transferred.')).toBeVisible({ timeout });
  expect(await relationIds(meetingCloud, original.row_id, project.relation)).toEqual([]);
  expect(await relationIds(meetingCloud, project.id, project.backlink)).toEqual([]);
});

When("I create a meeting database called {string} from that note's Filed in cell", async ({ page }, name: string) => {
  await filedIn(page).click();
  await page.getByRole('button', { name: 'Create database', exact: true }).click();
  const dialog = page.getByTestId('meeting-database-dialog');

  await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('combobox').selectOption({ index: 1 });
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout });
});

Then(
  'the same meeting is filed only in {string} without leaving Meetings',
  async ({ page, meetingCloud }, name: string) => {
    const data = notes.get(page)!;
    const previous = data.current;

    await expect(filedIn(page)).toHaveText(name, { timeout });
    const current = await onlyRow(meetingCloud);

    expect(current.database_id).not.toBe(previous.database_id);
    if (name === 'My meetings') expect(current.database_id).toBe(data.original.database_id);
    expect(current.row_id).toBe(data.original.row_id);
    expect(current.title).toBe(data.original.title);
    expect(current.created_at).toBe(data.original.created_at);
    data.name = name;
    data.current = current;
    data.count++;
    await expectFiling(page, meetingCloud, data);
    expect(data.requests.at(-1)).toBe(
      '/api/workspace/' +
        meetingCloud.workspaceId +
        '/v2/database/' +
        previous.database_id +
        '/row/' +
        current.row_id +
        '/move'
    );
    for (const source of [previous, current]) {
      const db = await readServerDatabaseDoc(meetingCloud.request, meetingCloud, source.database_id, (doc) =>
        doc?.toJSON()
      );
      const orders = db?.views?.[source.view_id]?.row_orders as Array<{ id: string; is_deleted?: boolean }>;

      expect(orders.filter((r) => !r.is_deleted && r.id === current.row_id)).toHaveLength(source === current ? 1 : 0);
    }
  }
);

Then('the new filing and the meeting block survive a reload', async ({ page, meetingCloud }) => {
  const data = notes.get(page)!;

  await page.reload();
  await expectFiling(page, meetingCloud, data);
  const row = await readServerRowDoc(meetingCloud.request, meetingCloud, data.original.row_id, (doc) => doc?.toJSON());

  expect(row?.database_id).toBe(data.current.database_id);
  expect(await blockId(meetingCloud, data.original.row_id)).toBe(data.meetingBlockId);
});

When("I select the note's current database in Filed in", async ({ page }) => {
  await filedIn(page).click();
  await page.getByRole('dialog').getByRole('button', { pressed: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

Then('Web stays on Meetings and sends no additional move', async ({ page, meetingCloud }) => {
  await expectFiling(page, meetingCloud, notes.get(page)!);
});

When('I move the note back to My meetings using Filed in', async ({ page }) => {
  await filedIn(page).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /My meetings/ })
    .click();
});
