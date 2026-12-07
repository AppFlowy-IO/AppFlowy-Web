import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

import { type APIRequestContext, expect, test } from '@playwright/test';
import * as Y from 'yjs';

import { FieldType, FilterType } from '../../../src/application/database-yjs/database.type';
import { SelectOptionFilterCondition } from '../../../src/application/database-yjs/fields/select-option/select_option.type';
import { type YDatabase, type YDatabaseFilter, ViewLayout, YjsDatabaseKey } from '../../../src/application/types';
import { createConfirmedPasswordUser, DEFAULT_LOCAL_FIXTURE_PASSWORD } from '../../support/auth-utils';
import { syncFixtureDatabase } from '../../support/dashboard-fixture-api';
import { apiGet, apiHeaders, apiPost } from '../../support/dashboard-shared-helpers';
import { expectPageContextEvidence, expectWikiChecklist, selectWikiPage } from '../../support/page-context-evidence';
import {
  checklistItem, closedIssue, meetingDecision, milestoneTitle, openIssue, putIssueRow, readFixtureFolder, seedPageContextSources,
} from '../../support/page-context-fixture';
import { readDocumentTextBlock, requireLocalPageContextServices, signInPageContextActor, type PageContextManifest } from '../../support/page-context-manifest';
import { expectMixedRootAndSourcesRejected, expectRootedContext, readRootedContext, removeFixtureEmbed, shareFixturePage } from '../../support/rooted-page-context';
import { benchmarkRootManifest } from '../../support/rooted-page-context-benchmark';
import { TestConfig } from '../../support/test-config';

test.use({ trace: 'off', video: 'off' });

type Fixture = Awaited<ReturnType<typeof seedPageContextSources>>;
const revisedDecision = 'The crew postponed the navigation repair until Thursday.';

async function signInActor(request: APIRequestContext, role: string, existingEmail?: string) {
  const email = existingEmail || `wiki-${role}-${randomUUID()}@example.test`;
  const password = process.env.APPFLOWY_E2E_PASSWORD || DEFAULT_LOCAL_FIXTURE_PASSWORD;

  if (!existingEmail) await createConfirmedPasswordUser(request, email, password);
  const actor = await signInPageContextActor(request, email, password);
  const { token } = actor;
  const verified = await request.get(`${TestConfig.apiUrl}/api/user/verify/${token}`, { maxRetries: 0 });

  expect(verified.ok()).toBe(true);
  expect((await verified.json()).code).toBe(0);
  return actor;
}

async function setIssueFilter(
  request: APIRequestContext, token: string, fixture: Fixture, option: 'issue-open' | 'issue-closed',
) {
  const state = await syncFixtureDatabase(request, token, fixture.workspace, fixture.externalDatabase);
  const doc = new Y.Doc();

  try {
    Y.applyUpdate(doc, state.missingUpdate);
    const database = doc.getMap('data').get('database') as YDatabase;
    const tab = database.get(YjsDatabaseKey.views).get(fixture.mountedTab);

    if (!tab) throw new Error('Missing linked database tab');
    const filters = tab.get(YjsDatabaseKey.filters);

    expect(filters.length).toBeLessThanOrEqual(1);
    const vector = Y.encodeStateVector(doc);

    if (filters.length) {
      const filter = filters.get(0);

      expect(filter.get(YjsDatabaseKey.field_id)).toBe(fixture.statusField);
      filter.set(YjsDatabaseKey.content, option);
    } else {
      const filter = new Y.Map() as YDatabaseFilter;

      filter.set(YjsDatabaseKey.id, randomUUID());
      filter.set(YjsDatabaseKey.field_id, fixture.statusField);
      filter.set(YjsDatabaseKey.type, FieldType.SingleSelect);
      filter.set(YjsDatabaseKey.filter_type, FilterType.Data);
      filter.set(YjsDatabaseKey.condition, SelectOptionFilterCondition.OptionIs);
      filter.set(YjsDatabaseKey.content, option);
      filters.push([filter]);
    }

    const update = Y.encodeStateAsUpdate(doc, vector);

    await syncFixtureDatabase(request, token, fixture.workspace, fixture.externalDatabase, update, state.collabVersion);
  } finally {
    doc.destroy();
  }
}

/** Change the original CRDT text at its original block ID, as a native Web client does. */
async function editMeeting(request: APIRequestContext, token: string, fixture: Fixture) {
  const { route, doc, blockId, text } = await readDocumentTextBlock(
    request, token, fixture.workspace, fixture.meeting, 'paragraph', meetingDecision,
  );

  try {
    const vector = Y.encodeStateVector(doc);

    doc.transact(() => {
      text.delete(0, text.length);
      text.insert(0, revisedDecision);
    });
    await apiPost(request, token, route + '/web-update', {
      collab_type: 0, doc_state: Array.from(Y.encodeStateAsUpdate(doc, vector)),
    });
    return blockId;
  } finally {
    doc.destroy();
  }
}

interface RowDetail { id: string; cells: Record<string, unknown> }

async function readRows(request: APIRequestContext, reader: string, fixture: Fixture) {
  const ids = [fixture.openRow, fixture.closedRow];
  const result = await apiGet<RowDetail[]>(request, reader,
    `/api/workspace/${fixture.workspace}/database/${fixture.externalDatabase}/row/detail?with_doc=false&ids=${ids.join(',')}`);

  expect(result.map((r) => r.id).sort()).toEqual(ids.sort());
  return new Map(result.map((r) => [r.id, r.cells]));
}

const ownerEmail = process.env.APPFLOWY_PAGE_CONTEXT_OWNER_EMAIL;
const readerEmail = process.env.APPFLOWY_PAGE_CONTEXT_READER_EMAIL;
const accountLabel = ownerEmail || readerEmail ? 'existing accounts' : 'fresh accounts';

test(`${accountLabel} edit a linked document and database row and read current Page A sources over HTTP`, async ({ request }, testInfo) => {
  test.setTimeout(120_000);
  requireLocalPageContextServices();
  if (Boolean(ownerEmail) !== Boolean(readerEmail) || (ownerEmail && ownerEmail === readerEmail)) {
    throw new Error('Set two distinct Page A owner and reader emails together, or omit both for fresh signup');
  }

  const [owner, reader] = await Promise.all([
    signInActor(request, 'owner', ownerEmail), signInActor(request, 'reader', readerEmail),
  ]);
  const fixture = await seedPageContextSources(request, owner.token);

  await testInfo.attach('fresh-page-context-fixture', {
    body: JSON.stringify({ workspace: fixture.workspace, root: fixture.root, owner: owner.email, reader: reader.email }),
    contentType: 'application/json',
  });
  const base = `/api/workspace/${fixture.workspace}`;
  const folder = (id: string) => readFixtureFolder(request, owner.token, fixture.workspace, id);
  const direct = async () => (await folder(fixture.root)).children.map((v) => v.view_id).sort();

  const denied = await request.get(`${TestConfig.apiUrl}${base}/folder`, {
    headers: apiHeaders(reader.token), params: { root_view_id: fixture.root, depth: 1 },
  });

  expect([-2, 1012, 1024]).toContain((await denied.json()).code);
  // A free workspace can grant a page to a guest without consuming a regular member seat.
  for (const viewId of [fixture.root, fixture.external]) {
    await shareFixturePage(request, owner.token, fixture.workspace, viewId, reader.email);
  }

  expect(await direct()).toEqual([fixture.meeting, fixture.checklist, fixture.milestones].sort());
  expect((await folder(fixture.mountedTab)).parent_view_id).toBe(fixture.meeting);
  expect((await folder(fixture.external)).parent_view_id).toBe(fixture.space);

  await selectWikiPage(request, owner.token, fixture.workspace, fixture.root);
  await expectWikiChecklist(request, reader.token, fixture.workspace, fixture.checklist, true);
  await setIssueFilter(request, owner.token, fixture, 'issue-open');
  const initialRows = await readRows(request, reader.token, fixture);

  expect(initialRows.get(fixture.openRow)?.['Issue status']).toBe('Open');
  expect(initialRows.get(fixture.closedRow)?.['Issue status']).toBe('Closed');
  const before = await expectPageContextEvidence(request, reader.token, fixture, {
    decision: meetingDecision, rows: [{ id: fixture.openRow, title: openIssue }], excludedText: [closedIssue, revisedDecision],
  });

  const blockId = await editMeeting(request, owner.token, fixture);

  expect(blockId).toBe(before.block_id);
  const updatedRow = await putIssueRow(request, owner.token, fixture.workspace, fixture.externalDatabase, fixture.openRowKey, {
    [fixture.titleField]: openIssue, [fixture.statusField]: ['issue-closed'],
  });

  expect(updatedRow).toBe(fixture.openRow);
  const after = await expectPageContextEvidence(request, reader.token, fixture, {
    decision: revisedDecision, rows: [], excludedText: [meetingDecision, openIssue, closedIssue],
  });

  expect(after.block_id).toBe(blockId);
  expect(after.revision).not.toEqual(before.revision);
  const updatedRows = await readRows(request, reader.token, fixture);

  expect(updatedRows.get(fixture.openRow)?.['Issue status']).toBe('Closed');

  const reopened = await putIssueRow(request, owner.token, fixture.workspace, fixture.externalDatabase, fixture.closedRowKey, {
    [fixture.titleField]: closedIssue, [fixture.statusField]: ['issue-open'],
  });

  expect(reopened).toBe(fixture.closedRow);
  await apiPost(request, owner.token, base + `/page-view/${fixture.checklist}/move-to-trash`, {});
  expect(await direct()).toEqual([fixture.meeting, fixture.milestones].sort());
  await expectWikiChecklist(request, reader.token, fixture.workspace, fixture.checklist, false);
  expect((await folder(fixture.mountedTab)).parent_view_id).toBe(fixture.meeting);
  await expectPageContextEvidence(request, reader.token, fixture, {
    decision: revisedDecision, rows: [{ id: fixture.closedRow, title: closedIssue }], excludedText: [meetingDecision, openIssue],
  });
  await apiPost(request, owner.token, base + `/page-view/${fixture.checklist}/restore-from-trash`, {});
  expect(await direct()).toEqual([fixture.meeting, fixture.checklist, fixture.milestones].sort());
  await expectWikiChecklist(request, reader.token, fixture.workspace, fixture.checklist, true);
  const checklist = await readDocumentTextBlock(
    request, reader.token, fixture.workspace, fixture.checklist, 'todo_list', checklistItem,
  );

  try {
    expect(JSON.parse(checklist.block.get('data'))).toMatchObject({ checked: false });
  } finally {
    checklist.doc.destroy();
  }

  const [milestone] = await apiGet<RowDetail[]>(request, reader.token,
    `${base}/database/${fixture.milestoneDatabase}/row/detail?with_doc=false&ids=${fixture.milestoneRow}`);

  expect(milestone.id).toBe(fixture.milestoneRow);
  expect(Object.values(milestone.cells)).toContain(milestoneTitle);

  const manifest = {
    workspace_id: fixture.workspace, workspace_name: fixture.workspaceName, space_id: fixture.space,
    members: [{ role: 'owner', email: owner.email, user_id: owner.id }, { role: 'reader', email: reader.email, user_id: reader.id }],
    root: { view_id: fixture.root, child_ids: [fixture.meeting, fixture.checklist, fixture.milestones] },
    meeting: { view_id: fixture.meeting, block_id: blockId, revision: after.revision, decision: revisedDecision },
    checklist: { view_id: fixture.checklist, block_id: checklist.blockId, text: checklistItem, checked: false, restored: true },
    milestones: { view_id: fixture.milestones, tab_id: fixture.milestoneTab, database_id: fixture.milestoneDatabase,
      row_id: fixture.milestoneRow, title: milestoneTitle },
    issues: { view_id: fixture.external, tab_id: fixture.externalTab, database_id: fixture.externalDatabase,
      linked_tab_id: fixture.mountedTab, linked_parent_id: fixture.meeting,
      filter: 'Issue status is Open', visible_row_id: fixture.closedRow,
      rows: [{ id: fixture.openRow, title: openIssue, status: 'Closed' }, { id: fixture.closedRow, title: closedIssue, status: 'Open' }] },
  } satisfies PageContextManifest;
  const path = testInfo.outputPath('page-context-manifest.json');

  await writeFile(path, JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
  await testInfo.attach('page-context-final-state', { path, contentType: 'application/json' });
});

test('a root-only workspace wiki query follows live children and a filtered external database through edits and revocation', async ({ request }, testInfo) => {
  const benchmark = process.env.APPFLOWY_WIKI_CONTEXT_BENCHMARK === '1';

  test.setTimeout(benchmark ? 240_000 : 120_000);
  requireLocalPageContextServices();
  const [owner, reader] = await Promise.all([signInActor(request, 'owner'), signInActor(request, 'reader')]);
  const fixture = await seedPageContextSources(request, owner.token);

  await testInfo.attach('fresh-rooted-fixture', {
    body: JSON.stringify({ workspace: fixture.workspace, root: fixture.root, owner: owner.email, reader: reader.email }),
    contentType: 'application/json',
  });
  const base = `/api/workspace/${fixture.workspace}`;
  const guest = reader.token;
  const timings: { state: string; manifest_ms: number; evidence_ms: number }[] = [];
  const check = async (state: string, actor: string, expected: Parameters<typeof expectRootedContext>[2]) => {
    const result = await readRootedContext(request, actor, fixture.workspace, fixture.root);

    const revision = expectRootedContext(result, fixture, expected);

    timings.push({ state, ...result.timings });
    return { sources: result.manifest.sources, revision };
  };

  const visible = {
    meeting: true, checklist: true, embedCount: 1, decision: meetingDecision,
    visibleRow: { id: fixture.openRow, title: openIssue },
  };

  await selectWikiPage(request, owner.token, fixture.workspace, fixture.root);
  await shareFixturePage(request, owner.token, fixture.workspace, fixture.root, reader.email);
  await shareFixturePage(request, owner.token, fixture.workspace, fixture.external, reader.email);
  await setIssueFilter(request, owner.token, fixture, 'issue-open');

  // A readable grandchild and the canonical database outside A may not enter the agent's context.
  await apiPost(request, owner.token, base + '/page-view', {
    view_id: randomUUID(), parent_view_id: fixture.meeting, layout: ViewLayout.Document, name: 'Excluded grandchild',
    page_data: { type: 'page', children: [{ type: 'paragraph', data: { delta: [{ insert: 'Grandchild-only beacon note' }] } }] },
  });
  const initial = await check('initial', guest, visible);

  await expectMixedRootAndSourcesRejected(request, guest, fixture);
  const blockId = initial.sources.find((s) => s.view_id === fixture.mountedTab)!.paths[0].block_id!;

  const exact = await apiGet<{ pages: { page_id: string }[] }>(
    request, guest, base + `/wiki/workspace?page_id=${fixture.root}`,
  );

  expect(exact.pages.map((p) => p.page_id)).toEqual([fixture.root]);
  const ownerManifestSamples = benchmark
    ? await benchmarkRootManifest(request, owner.token, fixture.workspace, fixture.root, initial.sources.map((s) => s.view_id))
    : [];

  if (benchmark) {
    for (let sample = 0; sample < 20; sample++) await check('warm', guest, visible);
  }

  await setIssueFilter(request, owner.token, fixture, 'issue-closed');
  await check('first read after changing the saved tab filter', guest, {
    ...visible, visibleRow: { id: fixture.closedRow, title: closedIssue },
  });
  await setIssueFilter(request, owner.token, fixture, 'issue-open');
  await check('first read after restoring the saved tab filter', guest, visible);

  const editedBlock = await editMeeting(request, owner.token, fixture);

  await putIssueRow(request, owner.token, fixture.workspace, fixture.externalDatabase, fixture.openRowKey, {
    [fixture.titleField]: openIssue, [fixture.statusField]: ['issue-closed'],
  });
  const revised = { ...visible, decision: revisedDecision, decisionBlockId: editedBlock };

  await check('closed matching row', guest, { ...revised, visibleRow: null });
  await putIssueRow(request, owner.token, fixture.workspace, fixture.externalDatabase, fixture.closedRowKey, {
    [fixture.titleField]: closedIssue, [fixture.statusField]: ['issue-open'],
  });
  const reopened = { ...revised, visibleRow: { id: fixture.closedRow, title: closedIssue } };

  await apiPost(request, owner.token, base + `/page-view/${fixture.checklist}/move-to-trash`, {});
  await check('first read after trash', guest, { ...reopened, checklist: false });
  await apiPost(request, owner.token, base + `/page-view/${fixture.checklist}/restore-from-trash`, {});
  await check('first read after restore', guest, reopened);

  const move = (parent: string) => apiPost(request, owner.token, base + `/page-view/${fixture.checklist}/move`, {
    new_parent_view_id: parent,
  });

  await move(fixture.meeting);
  await check('first read after moving C below B', guest, { ...reopened, checklist: false });
  await move(fixture.root);
  await check('first read after moving C back under A', guest, reopened);

  // A readable host does not grant access to a revoked mounted tab, even if the reader
  // can still open the original database elsewhere in the workspace.
  await apiPost(request, owner.token, `/api/sharing/workspace/${fixture.workspace}/view/${fixture.mountedTab}/revoke-access`, {
    emails: [reader.email],
  });
  await check('guest after mounted tab permission revocation', guest, { ...reopened, embedCount: 0 });
  await shareFixturePage(request, owner.token, fixture.workspace, fixture.mountedTab, reader.email);
  await check('guest after restoring the mounted tab grant', guest, reopened);

  await apiPost(request, owner.token, `/api/sharing/workspace/${fixture.workspace}/view/${fixture.meeting}/revoke-access`, {
    emails: [reader.email],
  });
  await check('guest after host permission revocation', guest, { ...reopened, meeting: false, embedCount: 0 });
  await check('owner after guest permission revocation', owner.token, reopened);
  await apiPost(request, owner.token, base + `/page-view/${fixture.meeting}/append-block`, {
    blocks: [{
      type: 'grid',
      data: { parent_id: fixture.meeting, database_id: fixture.externalDatabase, view_ids: [fixture.mountedTab], view_id: fixture.mountedTab },
    }],
  });
  const duplicate = await check('first read after adding a second path to the same tab', owner.token, { ...reopened, embedCount: 2 });
  const mountedPaths = duplicate.sources.find((s) => s.view_id === fixture.mountedTab)!.paths;
  const otherBlock = mountedPaths.find((path) => path.block_id !== blockId)!.block_id!;

  await removeFixtureEmbed(request, owner.token, fixture, blockId);
  const remaining = await check('first read after removing one host block', owner.token, reopened);

  // Removing one host block changes the cache dependency even while both manifests contain the same view IDs.
  expect(remaining.revision).not.toBe(duplicate.revision);
  expect(remaining.sources.find((s) => s.view_id === fixture.mountedTab)!.paths[0].block_id).toBe(otherBlock);
  await removeFixtureEmbed(request, owner.token, fixture, otherBlock);
  await check('first owner read after embed removal', owner.token, { ...reopened, embedCount: 0 });
  // The guest retains direct access to the outside database, and its Folder tab still exists.
  const rows = await readRows(request, guest, fixture);

  expect(rows.get(fixture.closedRow)?.['Issue status']).toBe('Open');
  expect((await readFixtureFolder(request, owner.token, fixture.workspace, fixture.external)).parent_view_id).toBe(fixture.space);
  expect((await readFixtureFolder(request, owner.token, fixture.workspace, fixture.mountedTab)).parent_view_id).toBe(fixture.meeting);
  const path = testInfo.outputPath('rooted-page-context-timings.json');

  await writeFile(path, JSON.stringify({
    workspace: fixture.workspace, root: fixture.root, exact_page_sources: exact.pages.length,
    resolved_sources: initial.sources.length, concurrent_manifest_and_evidence_requests: timings,
    paired_owner_manifest_requests: ownerManifestSamples,
  }, null, 2));
  await testInfo.attach('rooted-page-context-timings', { path, contentType: 'application/json' });
});
