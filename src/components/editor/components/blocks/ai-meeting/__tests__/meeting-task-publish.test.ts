import { getAxios } from '@/application/services/js-services/http/core';
import { getView, listWorkspaceDatabases } from '@/application/services/js-services/http/view-api';
import { getMentionableUsers } from '@/application/services/js-services/http/workspace-api';
import { MentionPersonRole, ViewLayout } from '@/application/types';

import { loadTaskOptions, publishMeetingTasks, validateTaskTarget } from '../meeting-task-publish';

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
    databases: [{ name: 'Planning', id: 'db' }],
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
