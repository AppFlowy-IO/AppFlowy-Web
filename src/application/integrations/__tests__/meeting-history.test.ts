import { v5 as uuidv5 } from 'uuid';

import { executeAPIRequest } from '@/application/services/js-services/http/core';
import { insertBlock, withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { type YDoc } from '@/application/types';

import { getMeetingPage, listMeetingNotes, publishMeeting, resolveOccurrence } from '../meeting-history';
import { calendarMeetingPage } from '../meeting-page-payload';

const mockHttp = { get: jest.fn(), post: jest.fn(), put: jest.fn() };

jest.mock('@/application/services/js-services/http/core', () => ({
  executeAPIRequest: jest.fn((request: () => unknown) => request()),
  getAxios: () => mockHttp,
}));

const signal = new AbortController().signal;
const workspace = 'work';
const documentId = '25f24b73-52f2-55d3-808e-a3f0954fc4cc';
const page = { documentId, viewId: 'database', rowId: 'row' };
const target = { document_id: documentId, view_id: page.viewId, row_id: page.rowId, block_id: 'meeting' };
const meetingId = uuidv5('meeting', documentId);

beforeEach(() => jest.clearAllMocks());

it('bypasses the response cache for paged history and rechecks the latest target before opening', async () => {
  mockHttp.get
    .mockResolvedValueOnce({ items: [], next_cursor: 'more' })
    .mockResolvedValueOnce({ items: [] })
    .mockResolvedValueOnce({ meeting_id: meetingId, target });

  const first = await listMeetingNotes(workspace, signal, 'design', 'oldest');

  await listMeetingNotes(workspace, signal, 'design', 'oldest', first.next_cursor);
  await expect(getMeetingPage(workspace, meetingId, signal)).resolves.toEqual({ ...page, blockId: 'meeting' });
  expect(mockHttp.get).toHaveBeenNthCalledWith(
    2,
    '/api/meeting/work/v2/notes',
    expect.objectContaining({
      skipResponseCache: true,
      params: { order: 'oldest', query: 'design', cursor: 'more', limit: 20 },
    })
  );
  expect(mockHttp.get).toHaveBeenLastCalledWith(
    '/api/meeting/work/v2/notes/' + meetingId,
    expect.objectContaining({ signal, skipResponseCache: true })
  );
  for (const [, options] of jest.mocked(executeAPIRequest).mock.calls) {
    expect(options?.suppressResponseDataLogging).toBe(true);
  }
});

it('uses the stable calendar event instance and accepts the winning link after a race', async () => {
  const event = {
    workspaceId: workspace,
    connectionId: 'connection',
    id: 'event',
    seriesId: 'series',
    start: 45,
    attendees: [],
    summary: 'Private',
    meetUrl: 'https://meet.google.com/test',
  };

  mockHttp.post.mockResolvedValueOnce({ note: null }).mockResolvedValueOnce({ note: { meeting_id: 'winner', target } });
  await expect(resolveOccurrence(event, signal)).resolves.toBeUndefined();
  await expect(resolveOccurrence(event, signal, meetingId)).resolves.toEqual({ ...page, blockId: 'meeting' });
  expect(mockHttp.post).toHaveBeenLastCalledWith(
    '/api/meeting/work/v2/occurrence',
    {
      occurrence: { connection_id: 'connection', calendar_id: 'primary', event_id: 'event' },
      meeting_id: meetingId,
    },
    expect.objectContaining({ signal })
  );
});

it('publishes the committed Yjs block with a stable id, with no extra calendar or ad hoc metadata', async () => {
  const source = calendarMeetingPage({ workspaceId: workspace, start: 0, attendees: [] }, 'New meeting', 'Attendees');
  const data = source.page_data.children[0].data;

  expect(data.date).toBe(new Date(0).toISOString());
  expect(data).not.toHaveProperty('scheduled_start_time');
  expect(data).not.toHaveProperty('meeting_source');
  const doc = withTestingYDoc('root') as YDoc;
  const operations = { loadView: jest.fn(), loadRowDocument: jest.fn().mockResolvedValue(doc) };

  await expect(publishMeeting(operations, workspace, page, signal)).rejects.toThrow();
  expect(mockHttp.put).not.toHaveBeenCalled();
  insertBlock({
    doc,
    blockObject: { id: 'meeting', ty: 'ai_meeting', relation_id: 'rel', text_id: '', data: JSON.stringify(data) },
  });
  await publishMeeting(operations, workspace, page, signal);
  await publishMeeting(operations, workspace, page, signal);
  expect(operations.loadRowDocument).toHaveBeenCalledWith(documentId, { requireServerFetch: true });
  expect(operations.loadView).not.toHaveBeenCalled();
  for (const [url, payload] of mockHttp.put.mock.calls) {
    expect(url).toBe('/api/meeting/work/v2/notes/' + meetingId);
    expect(payload).toEqual({ target });
  }
  expect(mockHttp.put).toHaveBeenCalledTimes(2);
  doc.destroy();
});
