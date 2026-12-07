import { randomUUID } from 'node:crypto';

import { type APIRequestContext, expect } from '@playwright/test';

import { FieldType } from '../../src/application/database-yjs/database.type';
import { DatabaseViewLayout, ViewLayout } from '../../src/application/types';

import { createFixtureFields } from './dashboard-fixture-api';
import { apiGet, apiHeaders, apiPost } from './dashboard-shared-helpers';
import { TestConfig } from './test-config';

export const meetingDecision = 'We agreed to fix the open navigation issue.';
export const openIssue = 'Repair the blue navigation lamp';
export const checklistItem = 'Verify the tide forecast before departure.';
export const milestoneTitle = 'Approve the lighthouse release';
export const closedIssue = 'Replace the dock ladder';

export async function seedPageContextSources(request: APIRequestContext, token: string) {
  const workspaceName = `Wiki page context ${randomUUID().slice(0, 8)}`;
  const { workspace_id: workspace } = await apiPost<{ workspace_id: string }>(request, token, '/api/workspace', {
    workspace_name: workspaceName,
  });
  const base = `/api/workspace/${workspace}`;
  const post = <T>(path: string, body: unknown) => apiPost<T>(request, token, base + path, body);
  const space = randomUUID();

  await post('/space', { view_id: space, name: 'Release', space_permission: 0, space_icon: '', space_icon_color: '' });
  const createDocument = async (parent: string, name: string, children: unknown[], id = randomUUID()) => {
    await post('/page-view', {
      view_id: id,
      collab_id: id,
      parent_view_id: parent,
      layout: ViewLayout.Document,
      name,
      page_data: { type: 'page', children },
    });
    return id;
  };

  const createGrid = async (parent: string, name: string) => {
    const container = randomUUID();
    const tab = randomUUID();
    const database = randomUUID();

    await post('/v2/page-view/database/default', {
      schema_version: 'v1',
      request_id: randomUUID(),
      container_id: container,
      parent_view_id: parent,
      name,
      database: {
        database_id: database,
        view_id: tab,
        layout: DatabaseViewLayout.Grid,
        name,
        embedded: false,
        initial_row_ids: [randomUUID(), randomUUID(), randomUUID()],
      },
    });
    return { container, tab, database };
  };

  const para = (text: string) => ({ type: 'paragraph', data: { delta: [{ insert: text }] } });
  const root = await createDocument(space, 'A · Release plan', [para('Release work for the lighthouse.')]);
  const external = await createGrid(space, 'Harbor issues');
  const mountedTab = randomUUID();
  const meeting = randomUUID();

  await createDocument(
    root,
    'B · Meeting notes',
    [
      para(meetingDecision),
      {
        type: 'grid',
        data: { parent_id: meeting, database_id: external.database, view_id: mountedTab, view_ids: [mountedTab] },
      },
    ],
    meeting
  );
  await post('/v2/page-view/database-view/default', {
    schema_version: 'v1',
    request_id: randomUUID(),
    database_restore_id: '00000000-0000-0000-0000-000000000000',
    view: {
      database_id: external.database,
      view_id: mountedTab,
      parent_view_id: meeting,
      source_view_id: external.tab,
      name: 'Open issues',
      layout: DatabaseViewLayout.Grid,
      embedded: true,
    },
  });
  const checklist = await createDocument(root, 'C · Launch checklist', [
    { type: 'todo_list', data: { checked: false, delta: [{ insert: checklistItem }] } },
  ]);
  const milestones = await createGrid(root, 'D · Milestones');

  async function primaryField(database: string) {
    const fields = await apiGet<Array<{ id: string; is_primary: boolean }>>(
      request,
      token,
      `${base}/database/${database}/fields`
    );
    const primary = fields.find((field) => field.is_primary);

    if (!primary) throw new Error(`No primary field in database ${database}`);
    return primary.id;
  }

  const addRow = (database: string, cells: Record<string, string | string[]>) =>
    post<string>(`/database/${database}/row`, { cells, parse_link_as_link_preview: false });

  const milestoneRow = await addRow(milestones.database, { [await primaryField(milestones.database)]: milestoneTitle });
  const options = [
    { id: 'issue-open', name: 'Open', color: 'Blue' },
    { id: 'issue-closed', name: 'Closed', color: 'Green' },
  ];
  const fields = await createFixtureFields(request, token, workspace, external.database, [
    {
      name: 'Issue status',
      type: FieldType.SingleSelect,
      typeOptionData: { content: JSON.stringify({ options, disable_color: false }) },
    },
  ]);
  const titleField = await primaryField(external.database);
  const statusField = fields['Issue status'];
  const openRowKey = randomUUID();
  const openRow = await putIssueRow(request, token, workspace, external.database, openRowKey, {
    [titleField]: openIssue, [statusField]: [options[0].id],
  });
  const closedRowKey = randomUUID();
  const closedRow = await putIssueRow(request, token, workspace, external.database, closedRowKey, {
    [titleField]: closedIssue, [statusField]: [options[1].id],
  });

  return {
    workspace,
    workspaceName,
    root,
    meeting,
    checklist,
    milestones: milestones.container,
    milestoneDatabase: milestones.database,
    milestoneTab: milestones.tab,
    milestoneRow,
    external: external.container,
    externalTab: external.tab,
    mountedTab,
    space,
    externalDatabase: external.database,
    titleField,
    statusField,
    openRow,
    closedRow,
    openRowKey,
    closedRowKey,
  };
}

export async function putIssueRow(
  request: APIRequestContext, token: string, workspace: string, databaseId: string,
  preHash: string, cells: Record<string, string | string[]>,
): Promise<string> {
  const response = await request.put(`${TestConfig.apiUrl}/api/workspace/${workspace}/database/${databaseId}/row`, {
    headers: apiHeaders(token), data: { pre_hash: preHash, cells },
  });

  expect(response.ok()).toBe(true);
  const body = await response.json();

  expect(body.code).toBe(0);
  return body.data;
}

export interface FixtureFolderView {
  view_id: string;
  parent_view_id: string;
  children: FixtureFolderView[];
}

/** Read once after a mutation so a stale first projection cannot be hidden by retries. */
export async function readFixtureFolder(
  request: APIRequestContext, token: string, workspace: string, root: string,
): Promise<FixtureFolderView> {
  const response = await request.get(`${TestConfig.apiUrl}/api/workspace/${workspace}/folder`, {
    headers: apiHeaders(token), params: { root_view_id: root, depth: 1 }, maxRetries: 0,
  });

  expect(response.ok()).toBe(true);
  const body = await response.json();

  expect(body.code).toBe(0);
  return body.data;
}
