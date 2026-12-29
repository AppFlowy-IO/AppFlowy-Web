import { readFile } from 'node:fs/promises';

import { expect, test } from '@playwright/test';

import { DEFAULT_LOCAL_FIXTURE_PASSWORD } from '../../support/auth-utils';
import { apiGet } from '../../support/dashboard-shared-helpers';
import { expectPageContextEvidence, expectWikiChecklist } from '../../support/page-context-evidence';
import { meetingDecision, readFixtureFolder } from '../../support/page-context-fixture';
import {
  type PageContextManifest, readDocumentTextBlock, requireLocalPageContextServices, signInPageContextActor,
} from '../../support/page-context-manifest';
import { expectRootedContext, readRootedContext } from '../../support/rooted-page-context';

test.use({ trace: 'off', video: 'off' });

test('restored Page A retains children, meeting decision, checklist and filtered external rows', async ({ request }) => {
  const path = process.env.APPFLOWY_PAGE_CONTEXT_MANIFEST;

  test.skip(!path, 'Provide the Page A manifest saved when the workspace was seeded');
  requireLocalPageContextServices();
  const fixture: PageContextManifest = JSON.parse(await readFile(path!, 'utf8'));
  const { root, meeting, checklist, milestones, issues, workspace_id: workspace } = fixture;
  const password = process.env.APPFLOWY_E2E_PASSWORD || DEFAULT_LOCAL_FIXTURE_PASSWORD;
  const login = async (role: 'owner' | 'reader') => {
    const member = fixture.members.find((actor) => actor.role === role);

    if (!member) throw new Error(`No ${role} in the Page A manifest`);
    const actor = await signInPageContextActor(request, member.email, password);

    expect(actor.id).toBe(member.user_id);
    return actor.token;
  };

  const [owner, reader] = await Promise.all([login('owner'), login('reader')]);
  const folder = (id: string) => readFixtureFolder(request, owner, workspace, id);
  const children = (await folder(root.view_id)).children.map((child) => child.view_id).sort();

  expect(children).toEqual([meeting.view_id, checklist.view_id, milestones.view_id].sort());
  expect(children).toEqual([...root.child_ids].sort());
  expect((await folder(issues.view_id)).parent_view_id).toBe(fixture.space_id);
  expect((await folder(issues.linked_tab_id)).parent_view_id).toBe(meeting.view_id);
  await expectWikiChecklist(request, reader, workspace, checklist.view_id, true);
  const todo = await readDocumentTextBlock(request, reader, workspace, checklist.view_id, 'todo_list', checklist.text);

  try {
    expect(todo.blockId).toBe(checklist.block_id);
    expect(JSON.parse(todo.block.get('data'))).toMatchObject({ checked: false });
  } finally {
    todo.doc.destroy();
  }

  type Row = { id: string; cells: Record<string, unknown> };
  const databaseRows = (id: string, rowIds: string[]) => apiGet<Row[]>(request, reader,
    `/api/workspace/${workspace}/database/${id}/row/detail?with_doc=false&ids=${rowIds.join(',')}`);
  const [milestone] = await databaseRows(milestones.database_id, [milestones.row_id]);

  expect(milestone.id).toBe(milestones.row_id);
  expect(Object.values(milestone.cells)).toContain(milestones.title);
  const current = await databaseRows(issues.database_id, issues.rows.map((row) => row.id));

  expect(current).toHaveLength(2);
  for (const expected of issues.rows) {
    const row = current.find(({ id }) => id === expected.id);

    expect(row?.cells['Issue status']).toBe(expected.status);
    expect(Object.values(row!.cells)).toContain(expected.title);
  }

  const open = issues.rows.filter((row) => row.status === 'Open');

  expect(open.map(({ id }) => id)).toEqual([issues.visible_row_id]);
  const excluded = issues.rows.filter((row) => row.status === 'Closed').map(({ title }) => title);
  const source = await expectPageContextEvidence(request, reader, {
    workspace, meeting: meeting.view_id, mountedTab: issues.linked_tab_id, externalDatabase: issues.database_id,
  }, { decision: meeting.decision, rows: open, excludedText: [meetingDecision, ...excluded] });

  expect(source).toEqual({ block_id: meeting.block_id, revision: meeting.revision });
  // The saved IDs are expectations. Only A is sent in these real Cloud and Search requests.
  for (const token of [owner, reader]) {
    const rooted = await readRootedContext(request, token, workspace, root.view_id);

    expectRootedContext(rooted, {
      workspace, root: root.view_id, meeting: meeting.view_id, checklist: checklist.view_id,
      milestones: milestones.view_id, milestoneTab: milestones.tab_id, milestoneDatabase: milestones.database_id,
      mountedTab: issues.linked_tab_id, externalDatabase: issues.database_id,
    }, {
      meeting: true, checklist: true, embedCount: 1, decision: meeting.decision,
      decisionBlockId: meeting.block_id, visibleRow: open[0],
    });
  }
});
