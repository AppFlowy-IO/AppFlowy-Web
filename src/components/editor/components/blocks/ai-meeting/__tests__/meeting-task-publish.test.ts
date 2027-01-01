import { getAxios } from '@/application/services/js-services/http/core';
import { getView, listWorkspaceDatabases } from '@/application/services/js-services/http/view-api';
import { getMentionableUsers } from '@/application/services/js-services/http/workspace-api';
import { MentionPersonRole, ViewLayout } from '@/application/types';

import { loadTaskOptions, lookupTaskWiki, publishMeetingTasks, validateTaskTarget } from '../meeting-task-publish';

jest.mock('@/application/services/js-services/http/core', () => ({
  getAxios: jest.fn(),
  executeAPIRequest: (request: () => unknown) => request(),
}));
jest.mock('@/application/services/js-services/http/view-api', () => ({
  getView: jest.fn(), listWorkspaceDatabases: jest.fn(),
}));
jest.mock('@/application/services/js-services/http/workspace-api', () => ({ getMentionableUsers: jest.fn() }));

const get = jest.fn();
const post = jest.fn();
const input = {
  workspaceId: 'ws', sourceId: 'row', meetingBlockId: 'meeting', requestId: 'draft',
  destination: { kind: 'existing' as const, databaseId: 'grid' },
  sources: [{
    block_id: 'b', meeting_section: 'transcript' as const, revision: 'r1',
    speaker: { name: 'Private speaker', block_id: 'b' },
  }],
  tasks: [{ index: 3, title: 'Ship it', assigneeId: 'person', sourceBlockId: 'b', dueDate: '2027-01-02' }],
};
const path = '/api/workspace/ws/v2/meeting-tasks';
const signal = new AbortController().signal;

beforeEach(() => {
  jest.resetAllMocks();
  (getAxios as jest.Mock).mockReturnValue({ get, post });
});

it('offers only writable spaces, non-meeting grids and selectable workspace members', async () => {
  (getView as jest.Mock).mockResolvedValue({ children: [
    { view_id: 'space', name: 'My space', is_space: true },
    { view_id: 'locked', is_space: true, is_locked: true },
    { view_id: 'doc', is_space: false },
  ] });
  const grid = { view_id: 'view', name: 'Grid', parent_view_id: 'container', layout: ViewLayout.Grid };

  (listWorkspaceDatabases as jest.Mock).mockResolvedValue([
    { database_id: 'db', views: [grid, { is_container: true, view_id: 'container', name: 'Planning' }] },
    { database_id: 'other', views: [{ ...grid, database_kind: 'meeting' }] },
    { database_id: 'board', views: [{ ...grid, layout: ViewLayout.Board }] },
  ]);
  (getMentionableUsers as jest.Mock).mockResolvedValue([
    { role: MentionPersonRole.Member, uid: 42, person_id: 'person', name: 'Sam' },
    { role: MentionPersonRole.Guest, person_id: 'guest' },
    { role: MentionPersonRole.Contact, person_id: 'contact' },
  ]);
  expect(await loadTaskOptions('ws', signal)).toEqual({
    parents: [{ name: 'My space', id: 'space' }],
    databases: [{ name: 'Planning', id: 'db', tabs: [{ id: 'view', name: 'Grid' }] }],
    members: [{ name: 'Sam', id: 'person' }],
  });
  expect(get).not.toHaveBeenCalled();
});

it('preflights only the selected target and rejects an unavailable schema', async () => {
  get.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await expect(validateTaskTarget('ws', 'grid', signal)).rejects.toThrow();
  await validateTaskTarget('ws', 'grid', signal);
  expect(get).toHaveBeenCalledWith(path + '/grid', expect.objectContaining({ signal, skipResponseCache: true }));
  expect(post).not.toHaveBeenCalled();
});

it('sends only reviewed values and citation keys with stable retry IDs', async () => {
  const receipt = { viewId: 'v', databaseId: 'grid', rowIds: ['created'] };

  post.mockResolvedValue(receipt);
  const edited = { ...input, question: 'private', tasks: [{ ...input.tasks[0], speaker: 'private' }] };

  expect(await publishMeetingTasks(edited, signal)).toEqual(receipt);
  await publishMeetingTasks(edited, signal);
  expect(post).toHaveBeenCalledWith(path, {
    sourceId: 'row', meetingBlockId: 'meeting', requestId: 'draft', destination: input.destination,
    tasks: [{ ...input.tasks[0], revision: 'r1' }],
  }, expect.objectContaining({ signal }));
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
});

it('never posts after dismissal or without a verified transcript reference', async () => {
  const controller = new AbortController();

  controller.abort();
  await expect(publishMeetingTasks(input, controller.signal)).rejects.toThrow();
  await expect(publishMeetingTasks({ ...input, sources: [] }, signal)).rejects.toThrow();
  await expect(publishMeetingTasks({
    ...input, sources: [{ ...input.sources[0], meeting_section: 'notes' }],
  }, signal)).rejects.toThrow();
  expect(post).not.toHaveBeenCalled();
});

it('treats an incomplete receipt as a failed save', async () => {
  post.mockResolvedValue({ viewId: 'v', databaseId: 'grid', rowIds: [] });
  await expect(publishMeetingTasks(input, signal)).rejects.toThrow('Incomplete');
});

it('creates a checklist under a chosen parent without claiming to assign people', async () => {
  const destination = { kind: 'document' as const, name: 'Follow-up', parentId: 'project' };

  await expect(publishMeetingTasks({ ...input, destination }, signal)).rejects.toThrow();
  expect(post).not.toHaveBeenCalled();
  post.mockResolvedValue({ viewId: 'page' });
  const tasks = [{ ...input.tasks[0], assigneeId: undefined }];

  expect(await publishMeetingTasks({ ...input, tasks, destination }, signal)).toEqual({ viewId: 'page' });
  expect(post).toHaveBeenCalledWith(path, expect.objectContaining({ destination }), expect.anything());
});


it('uses one private workspace lookup with bounded terms and visible tab IDs only', async () => {
  const databases = [
    { id: 'db-1', name: 'Atlas tasks', tabs: [{ id: 'tab-1', name: 'Grid' }] },
    { id: 'db-2', name: 'Phoenix tasks', tabs: [{ id: 'tab-2', name: 'Grid' }] },
  ];

  post.mockResolvedValueOnce({ scope: 'workspace', pages: [
    { page_id: 'tab-1', title: 'Grid', claims: [], claims_truncated: false },
    { page_id: 'tab-2', title: 'Grid', claims: [], claims_truncated: false },
  ] });
  const topic = { title: 'Atlas planning', tasks: ['Publish notes'], sourceId: 'private-row' };

  expect(await lookupTaskWiki('ws', topic, databases, signal)).toEqual({ databaseId: 'db-1', reason: 'topic' });
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/api/workspace/ws/wiki/workspace/lookup', {
    page_ids: ['tab-1', 'tab-2'], terms: expect.arrayContaining(['atlas']),
  }, expect.objectContaining({ signal, skipResponseCache: true }));
  expect(JSON.stringify(post.mock.calls[0][1])).not.toMatch(/db-1|private-row|Publish notes/);
});

it.each([
  [['b'], { databaseId: 'b', reason: 'topic', preflighted: true }],
  [['a', 'b'], 'choose'], [['absent'], 'choose'], [[], 'choose'], [null, 'choose'],
])('preflights tied matches in one read and only suggests a unique eligible target %j', async (eligible, expected) => {
  const databases = ['a', 'b'].map((id) => ({
    id, name: 'Atlas tasks ' + id, tabs: [{ id: 'tab-' + id, name: 'Grid' }],
  }));
  const pages = databases.map((db) => ({
    page_id: db.tabs[0].id, title: 'Grid', claims: [], claims_truncated: false,
  }));

  post.mockResolvedValueOnce({ scope: 'workspace', pages });
  if (eligible) post.mockResolvedValueOnce(eligible);
  else post.mockRejectedValueOnce(new Error('timeout'));
  const topic = { title: 'Atlas planning', tasks: [], sourceId: 'row' };

  expect(await lookupTaskWiki('ws', topic, databases, signal)).toEqual(expected);
  expect(post).toHaveBeenCalledTimes(2);
  expect(post).toHaveBeenLastCalledWith(path + '/preflight', { databaseIds: ['a', 'b'] },
    expect.objectContaining({ signal, skipResponseCache: true }));
  expect(get).toHaveBeenCalledTimes(Array.isArray(eligible) && eligible.length === 2 ? 1 : 0);
});

const linked = { page_id: 'tab-a', title: 'Grid', claims: [], claims_truncated: false };
const grids = ['a', 'b'].map((id) => ({
  id, name: 'Atlas tasks ' + id, parentId: 'home', tabs: [{ id: 'tab-' + id, name: 'Grid' }],
}));
const atlas = { title: 'Atlas planning', tasks: [], sourceId: 'row', privateParentId: 'home' };

it('uses only a matching personal tab in the verified private location, without opening individual pages', async () => {
  post.mockResolvedValueOnce({ scope: 'workspace', pages: [] });
  get.mockResolvedValueOnce({ scope: 'personal', pages: [linked] });
  expect(await lookupTaskWiki('ws', atlas, grids, signal)).toEqual({ databaseId: 'a', reason: 'personal' });
  expect(get).toHaveBeenCalledWith('/api/workspace/ws/wiki/personal', expect.objectContaining({
    params: { limit: 50 }, signal, skipResponseCache: true,
  }));
  expect(post).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(post.mock.calls[0][1])).not.toContain('privateParentId');
});

it.each([
  { scope: 'workspace', pages: [linked] },
  { scope: 'personal', pages: [linked], next_cursor: 'partial' },
  { scope: 'personal', pages: [linked, { ...linked, page_id: 'tab-b' }] },
  { scope: 'personal', pages: [{ ...linked, title: 'Renamed' }] },
  { scope: 'personal', pages: [{ ...linked, page_id: 'row' }] },
  { scope: 'personal', pages: [{ ...linked, is_meeting_source: true }] },
  null,
])('does not rely on incomplete, stale or ambiguous personal context %j', async (wiki) => {
  post.mockResolvedValueOnce({ scope: 'workspace', pages: [] });
  if (wiki) get.mockResolvedValueOnce(wiki);
  else get.mockRejectedValueOnce(new Error('personal unavailable'));
  expect(await lookupTaskWiki('ws', atlas, grids, signal)).toBe('choose');
});

it('uses a personal link only among eligible tied candidates and never sends it to shared discovery', async () => {
  const pages = [linked, { ...linked, page_id: 'tab-b' }];

  post.mockResolvedValueOnce({ scope: 'workspace', pages }).mockResolvedValueOnce(['b', 'a']);
  get.mockResolvedValueOnce({ scope: 'personal', pages: [linked] });
  expect(await lookupTaskWiki('ws', atlas, grids, signal))
    .toEqual({ databaseId: 'a', reason: 'personal', preflighted: true });
  expect(post).toHaveBeenCalledTimes(2);
  expect(get).toHaveBeenCalledTimes(1);
});

it('never reads personal context just because there is one database, or to bypass missing shared guidance', async () => {
  post.mockResolvedValueOnce({ scope: 'workspace', pages: [] });
  expect(await lookupTaskWiki('ws', { ...atlas, privateParentId: 'elsewhere' }, grids, signal)).toBe('choose');
  post.mockResolvedValueOnce({ scope: 'workspace', pages: [{ ...linked, page_id: 'guide', claims: [{
    kind: 'decision', text: 'Atlas tasks are tracked in Another backlog.', cited_blocks: ['block'],
    source_complete: true, source_revision: 'a92891cc-fb49-42f1-bafc-8d982ebc7d1d',
  }] }] });
  expect(await lookupTaskWiki('ws', atlas, grids, signal)).toBe('choose');
  expect(get).not.toHaveBeenCalled();
});

it('rejects a receipt naming a different database', async () => {
  post.mockResolvedValueOnce({ databaseId: 'other', viewId: 'view', rowIds: ['id'] });
  await expect(publishMeetingTasks(input, signal)).rejects.toThrow('Incomplete');
});

it('allows an open page checkbox after review and excludes completed, unmarked or wrong-scope sources', async () => {
  const source = { block_id: 'b', meeting_section: 'page' as const, revision: 'r1', checked: false };
  const page = { ...input, meetingBlockId: undefined, sources: [source] };

  await expect(publishMeetingTasks({ ...input, sources: [source] }, signal)).rejects.toThrow();
  for (const checked of [true, undefined]) {
    await expect(publishMeetingTasks({ ...page, sources: [{ ...source, checked }] }, signal)).rejects.toThrow();
  }

  expect(post).not.toHaveBeenCalled();
  post.mockResolvedValue({ viewId: 'v', databaseId: 'grid', rowIds: ['created'] });
  await publishMeetingTasks(page, signal);
  expect(post).toHaveBeenCalledWith(path, {
    context: 'page', sourceId: 'row', requestId: 'draft', destination: input.destination,
    tasks: [{ ...input.tasks[0], revision: 'r1' }],
  }, expect.objectContaining({ signal }));
});
