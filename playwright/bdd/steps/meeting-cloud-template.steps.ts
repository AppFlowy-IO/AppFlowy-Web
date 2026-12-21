import { readFileSync } from 'node:fs';

import { expect } from '@playwright/test';
import { createBdd } from 'playwright-bdd';
import { v5 as uuidv5 } from 'uuid';
import * as Y from 'yjs';

import type { PersistedDatabaseRowTemplate } from '../../../src/application/database-yjs/template/types';
import { BlockType, YjsDatabaseKey } from '../../../src/application/types';
import { syncFixtureDatabase } from '../../support/dashboard-fixture-api';
import { readServerDatabaseDoc, readServerDocument, readServerRowDoc } from '../../support/dashboard-shared-helpers';
import { waitForGridReady } from '../../support/database-ui-helpers';
import { createMeetingGrid, test, type MeetingCloud } from '../../support/meeting-cloud';
import { createRowAndGetId, selectTemplate } from '../../support/row-template-helpers';

const { Given, When, Then } = createBdd(test, { tags: '@meeting-template' });
const name = 'Blank meeting';
const preset = JSON.parse(
  readFileSync(
    new URL(
      '../../../src/application/database-yjs/template/__tests__/fixtures/desktop_meeting_template.json',
      import.meta.url
    ),
    'utf8'
  )
) as { docViewId: string; templateMeetingId: string; documentSnapshot: string };

type Grid = Awaited<ReturnType<typeof createMeetingGrid>>;
type Scenario = { grid: Grid; original: string; created: string[] };
const scenarios = new WeakMap<MeetingCloud, Scenario>();

// Use the real Desktop document archive. Only the surrounding database and
// template metadata are new for this isolated workspace.
async function seedMeetingTemplate({ request, token, workspaceId }: MeetingCloud, databaseId: string) {
  const template: PersistedDatabaseRowTemplate = {
    template_id: uuidv5('meeting_template', databaseId),
    name,
    doc_view_id: preset.docViewId,
    doc_data: Array.from(Buffer.from(preset.documentSnapshot, 'base64')),
    is_document_empty: false,
    default_cells: [],
    embedded_databases: [],
    created_at_ms: Date.now(),
    updated_at_ms: Date.now(),
  };
  const original = JSON.stringify([template]);
  const initial = await syncFixtureDatabase(request, token, workspaceId, databaseId);
  const doc = new Y.Doc();

  try {
    Y.applyUpdate(doc, initial.missingUpdate);
    const database = doc.getMap('data').get('database') as Y.Map<unknown>;

    expect(database.get('id')).toBe(databaseId);
    const before = Y.encodeStateVector(doc);
    const metadata = database.get(YjsDatabaseKey.metas) as Y.Map<unknown>;

    metadata.set(YjsDatabaseKey.row_templates, original);
    await syncFixtureDatabase(
      request,
      token,
      workspaceId,
      databaseId,
      Y.encodeStateAsUpdate(doc, before),
      initial.collabVersion
    );
    return original;
  } finally {
    doc.destroy();
  }
}

function readPreset(cloud: MeetingCloud, grid: Grid) {
  return readServerDatabaseDoc(
    cloud.request,
    cloud,
    grid.database,
    (database) => database?.toJSON().metas?.row_templates
  );
}

Given('a Cloud grid contains the blank AI meeting preset saved by Desktop', async ({ meetingCloud, page }) => {
  const grid = await createMeetingGrid(meetingCloud, 'Meeting archive');
  const original = await seedMeetingTemplate(meetingCloud, grid.database);

  await expect.poll(() => readPreset(meetingCloud, grid), { timeout: 20_000 }).toBe(original);
  scenarios.set(meetingCloud, { grid, original, created: [] });
  await meetingCloud.openApp(page);
  await page.goto('/app/' + meetingCloud.workspaceId + '/' + grid.container + '?v=' + grid.tab);
  await waitForGridReady(page);
});

When('I create two Web rows from that same AI meeting preset', async ({ meetingCloud, page }) => {
  const { created } = scenarios.get(meetingCloud)!;

  for (let index = 0; index < 2; index++) {
    created.push(await createRowAndGetId(page, () => selectTemplate(page, name)));
  }

  expect(new Set(created).size).toBe(2);
});

async function checkRowMeeting(cloud: MeetingCloud, grid: Grid, rowId: string) {
  const row = await readServerRowDoc(cloud.request, cloud, rowId, (data) => data?.toJSON());

  expect(row?.database_id).toBe(grid.database);
  const documentId = uuidv5('document_id', rowId);

  return readServerDocument(cloud.request, cloud, documentId, (document) => {
    const blocks = document.get('blocks') as Y.Map<Y.Map<unknown>>;
    const children = (document.get('meta') as Y.Map<unknown>).get('children_map') as Y.Map<Y.Array<string>>;
    const pageId = String(document.get('page_id'));
    const childIds = (id: string) => children.get(String(blocks.get(id)?.get('children')))?.toArray();
    // Desktop uses the destination row UUID as the namespace for the original
    // blank block ID. The map key, block ID and both directions of the tree must agree.
    const expected = uuidv5(preset.templateMeetingId, rowId);
    const meeting = blocks.get(expected);

    expect(blocks.has(preset.templateMeetingId)).toBe(false);
    expect(childIds(pageId)).toEqual([expected]);
    expect(meeting?.get('id')).toBe(expected);
    expect(meeting?.get('ty')).toBe(BlockType.AIMeetingBlock);
    expect(meeting?.get('parent')).toBe(pageId);
    const data = JSON.parse(String(meeting?.get('data')));

    expect(data.show_notes_directly).toBe(true);
    expect(new Date(data.date).toISOString()).toBe(data.date);
    const sections = childIds(expected)!;

    expect(sections.map((id) => blocks.get(id)?.get('ty'))).toEqual([
      BlockType.AIMeetingSummaryBlock,
      BlockType.AIMeetingNotesBlock,
      BlockType.AIMeetingTranscriptionBlock,
    ]);
    for (const id of sections) expect(blocks.get(id)?.get('parent')).toBe(expected);
    return meeting?.get('id');
  });
}

Then('each persisted row has a dated meeting with its own recording block ID', async ({ meetingCloud }) => {
  const { grid, created } = scenarios.get(meetingCloud)!;

  await expect(async () => {
    const rows = await readServerDatabaseDoc(
      meetingCloud.request,
      meetingCloud,
      grid.database,
      (database) => database?.toJSON().views[grid.tab].row_orders as Array<{ id: string; is_deleted?: boolean }>
    );

    expect(
      rows
        .filter((row) => !row.is_deleted)
        .map((row) => row.id)
        .sort()
    ).toEqual([...grid.initialRowIds, ...created].sort());
    const ids = await Promise.all(created.map((id) => checkRowMeeting(meetingCloud, grid, id)));

    expect(new Set(ids).size).toBe(2);
  }).toPass({ timeout: 30_000, intervals: [300, 600, 1000] });
});

Then('the original Desktop AI meeting preset remains unchanged in Cloud', async ({ meetingCloud }) => {
  const { grid, original } = scenarios.get(meetingCloud)!;

  expect(await readPreset(meetingCloud, grid)).toBe(original);
});
