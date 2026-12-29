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
const note = { meeting_id: meetingId, title: 'Planning', started_at_ms: 200, filing_label: '', target };

beforeEach(() => jest.clearAllMocks());

it('revalidates paged history within the session and rechecks the latest target before opening', async () => {
  mockHttp.get
    .mockResolvedValueOnce({ items: [], next_cursor: 'more' })
    .mockResolvedValueOnce({ items: [] })
    .mockResolvedValueOnce({ meeting_id: meetingId, target });

  const first = await listMeetingNotes(workspace, signal, 'design', 'oldest');

  expect(mockHttp.get.mock.calls[0][1].params.filing_label).toBeUndefined();
  await listMeetingNotes(workspace, signal, 'design', 'oldest', first.next_cursor);
  await expect(getMeetingPage(workspace, meetingId, signal)).resolves.toEqual({ ...page, blockId: 'meeting' });
  expect(mockHttp.get).toHaveBeenNthCalledWith(
    2,
    '/api/meeting/work/v2/notes',
    expect.objectContaining({
      sessionResponseCache: true,
      authSessionWitness: expect.any(Object),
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

describe('temporary meeting history errors', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    mockHttp.get.mockReset();
  });

  it('retries the same page within the original time budget', async () => {
    mockHttp.get.mockRejectedValueOnce({ code: 1054 }).mockRejectedValueOnce({ code: -5 }).mockResolvedValueOnce({
      items: [note],
    });
    const result = listMeetingNotes(workspace, signal, 'plan', 'oldest', 'next', '');

    await jest.advanceTimersByTimeAsync(100);
    expect(mockHttp.get).toHaveBeenCalledTimes(1);
    await jest.runAllTimersAsync();
    await expect(result).resolves.toEqual({ items: [note] });
    expect(mockHttp.get).toHaveBeenCalledTimes(3);
    const [first, , last] = mockHttp.get.mock.calls;

    expect(last[0]).toBe(first[0]);
    expect(last[1].params).toEqual(first[1].params);
    expect(last[1].timeout).toBeLessThan(first[1].timeout);
  });

  it('stops waiting when the dialog closes or the search changes', async () => {
    const controller = new AbortController();

    mockHttp.get.mockRejectedValueOnce({ code: 1054 });
    const result = listMeetingNotes(workspace, controller.signal, '', 'newest');

    await jest.advanceTimersByTimeAsync(1);
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    await jest.runAllTimersAsync();
    expect(mockHttp.get).toHaveBeenCalledTimes(1);
  });

  it.each([
    [1054, 4],
    [403, 1],
    [401, 1],
  ])('surfaces error %i after %i requests', async (code, attempts) => {
    mockHttp.get.mockRejectedValue({ code });
    const failure = expect(listMeetingNotes(workspace, signal, '', 'newest')).rejects.toMatchObject({ code });

    await jest.runAllTimersAsync();
    await failure;
    expect(mockHttp.get).toHaveBeenCalledTimes(attempts);
  });
});

it.each(['', 'R&D / 2026'])('passes the exact filing label %j and returns metadata from the list', async (location) => {
  const entry = { ...note, filing_label: location, created_at_ms: 100, attendees: ['Lin', 'May'] };

  mockHttp.get.mockResolvedValueOnce({ items: [entry] });
  await expect(listMeetingNotes(workspace, signal, 'review', 'newest', 'more', location)).resolves.toEqual({
    items: [entry],
  });
  expect(mockHttp.get).toHaveBeenCalledTimes(1);
  expect(mockHttp.get.mock.calls[0][1].params).toEqual({
    order: 'newest',
    query: 'review',
    cursor: 'more',
    limit: 20,
    filing_label: location,
  });
});

it('accepts older notes with no creation date or attendee labels', async () => {
  const items = [note, { ...note, meeting_id: 'second', created_at_ms: null }];

  mockHttp.get.mockResolvedValueOnce({ items });
  await expect(listMeetingNotes(workspace, signal, '', 'newest')).resolves.toEqual({ items });
});

it.each([
  { items: [], next_cursor: 'more' },
  { items: [], next_cursor: '' },
  { items: [], next_cursor: 123 },
  { items: Array(21).fill(note) },
  { items: [{ ...note, created_at_ms: 1e20 }] },
  { items: [{ ...note, attendees: [{}] }] },
])('rejects invalid pages before displaying private history %#', async (data) => {
  mockHttp.get.mockResolvedValueOnce(data);
  await expect(listMeetingNotes(workspace, signal, '', 'newest', 'more')).rejects.toThrow('Invalid meeting notes');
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

it('sends inclusive and exclusive creation dates unchanged along with the opaque continuation', async () => {
  mockHttp.get.mockResolvedValueOnce({ items: [] });
  await listMeetingNotes(workspace, signal, '', 'newest', 'cursor', '', { fromMs: 1000, untilMs: 3000 });
  expect(mockHttp.get.mock.calls[0][1].params).toMatchObject({
    from_ms: 1000,
    until_ms: 3000,
    cursor: 'cursor',
    filing_label: '',
    order: 'newest',
  });
});

it.each([
  ['google-calendar', true, 'primary'],
  ['google-calendar', false, 'calendar/id'],
  ['outlook-calendar', true, 'calendar/id'],
  ['icloud-calendar', false, 'calendar/id'],
] as const)('resolves %s primary=%s using the calendar and event instance', async (provider, primary, calendar) => {
  mockHttp.post.mockResolvedValueOnce({ note: null });
  await resolveOccurrence(
    {
      provider,
      primary,
      calendarId: 'calendar/id',
      workspaceId: workspace,
      connectionId: 'account',
      id: 'instance',
      seriesId: 'recurring',
      start: 1,
      attendees: [],
      summary: '',
      meetUrl: '',
    },
    signal
  );
  expect(mockHttp.post.mock.calls[0][1].occurrence).toEqual({
    connection_id: 'account',
    calendar_id: calendar,
    event_id: 'instance',
  });
});
