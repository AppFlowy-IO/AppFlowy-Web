import { getServerInfo } from '@/application/services/js-services/http/auth-api';
import { coordinateMeeting } from '@/application/services/js-services/http/meeting-api';

import { type CalendarEvent } from '../google-calendar';
import { openCalendarMeeting } from '../meeting-calendar-launch';
import { shouldCoordinateMeeting } from '../meeting-coordination';

let mockAvailable = true;
let mockCurrent = true;
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({}),
  isTokenSessionCurrent: () => mockCurrent,
}));

let mockEnabled: boolean | undefined = true;
let mockGrid = false;
let mockAI = true;
let mockMeetings = true;
jest.mock('@/utils/server-info', () => ({
  getServerInfoSnapshot: () => ({
    info: mockAvailable
      ? {
          enable_meeting: mockMeetings,
          ai_enabled: mockAI,
          enable_meeting_coordination: mockEnabled,
          supports_meeting_grid: mockGrid,
        }
      : undefined,
  }),
}));
jest.mock('@/application/services/domains/integration', () => ({}));
jest.mock('@/application/services/js-services/http/auth-api', () => ({ getServerInfo: jest.fn() }));
jest.mock('@/application/services/js-services/http/meeting-api', () => ({ coordinateMeeting: jest.fn() }));
const request = jest.mocked(coordinateMeeting);
const event: CalendarEvent = {
  id: 'google',
  workspaceId: 'workspace',
  connectionId: 'calendar',
  summary: 'Private planning',
  start: 1735689600000,
  meetUrl: 'https://meet.google.com/ABC-DEFG-HIJ/?authuser=1',
  attendees: [],
};
const occurrence_id = '2a5e22ad-ed2f-5993-b8bc-6bca677e138b';
const page = {
  viewId: 'd423b7ff-c781-4009-bb92-eea5e809552b',
  documentId: '25f24b73-52f2-55d3-808e-a3f0954fc4cc',
  rowId: '09e1d880-93ec-45e4-b753-a0aeef56d7af',
};
const reference = { view_id: page.viewId, document_id: page.documentId, row_id: page.rowId };
const create = jest.fn(async (beforeCreate: () => void, refreshCoordination?: () => Promise<void>) => {
  await refreshCoordination?.();
  beforeCreate();
  return page;
});
let controller: AbortController;
const open = () => openCalendarMeeting(event, controller.signal, create);

beforeEach(() => {
  jest.useFakeTimers();
  mockEnabled = true;
  mockGrid = false;
  mockAI = true;
  mockMeetings = true;
  mockAvailable = true;
  mockCurrent = true;
  jest.mocked(getServerInfo).mockReset().mockResolvedValue({
    enable_page_history: false,
    enable_meeting: true,
    enable_meeting_coordination: false,
  });
  controller = new AbortController();
  request.mockReset().mockResolvedValue({ status: 'granted', ttl_seconds: 120 });
  create.mockClear();
});
afterEach(() => {
  jest.useRealTimers();
});

it('reserves and publishes the same reference using the canonical Desktop occurrence ID', async () => {
  await expect(open()).resolves.toEqual({ status: 'created', page });
  expect(create).toHaveBeenCalledTimes(1);
  const session = request.mock.calls[0][1];

  expect(request.mock.calls).toEqual([
    ['workspace', session, { action: 'reserve', occurrence_id, link_calendar_note: true }],
    ['workspace', session, { action: 'publish', occurrence_id, ...reference }],
  ]);
});

it('reuses a prepared note with recorder coordination disabled and leaves recorder policy alone', async () => {
  mockGrid = true;
  mockEnabled = false;
  request.mockResolvedValueOnce({ status: 'existing', ...reference });
  await expect(open()).resolves.toEqual({ status: 'existing', page });
  expect(request).toHaveBeenCalledWith('workspace', expect.any(String), {
    action: 'reserve',
    occurrence_id,
    link_calendar_note: true,
  });
  expect(create).not.toHaveBeenCalled();
  await expect(shouldCoordinateMeeting(controller.signal)).resolves.toBe(false);
});

it('never creates a note during drain even with a Grid', async () => {
  mockGrid = true;
  mockEnabled = false;
  request.mockRejectedValueOnce({ httpStatus: 503 });
  await expect(open()).rejects.toEqual({ httpStatus: 503 });
  expect(create).not.toHaveBeenCalled();
});

it('still requires both meeting and AI availability before linking a Grid note', async () => {
  mockGrid = true;
  mockEnabled = false;
  mockAI = false;
  await expect(open()).rejects.toThrow('Meeting coordination unavailable');
  mockAI = true;
  mockMeetings = false;
  await expect(open()).rejects.toThrow('Meeting coordination unavailable');
  expect(request).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});

it('reopens a database row when Desktop publishes while Web is waiting', async () => {
  request.mockResolvedValueOnce({ status: 'busy' }).mockResolvedValueOnce({ status: 'existing', ...reference });
  const waiting = open();

  await jest.advanceTimersByTimeAsync(500);
  await expect(waiting).resolves.toEqual({ status: 'existing', page });
  expect(create).not.toHaveBeenCalled();
  expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
});

it('does not open an inconsistent mapping or silently replace it', async () => {
  request.mockResolvedValueOnce({ status: 'existing', ...reference, document_id: page.viewId });
  await expect(open()).rejects.toThrow('Invalid meeting page reference');
  expect(create).not.toHaveBeenCalled();
});

it('leaves the reminder available if the other client is still filing', async () => {
  request.mockResolvedValue({ status: 'busy' });
  const waiting = open();

  await jest.advanceTimersByTimeAsync(2500);
  await expect(waiting).resolves.toEqual({ status: 'busy' });
  expect(create).not.toHaveBeenCalled();
});

it('returns a late reservation after navigation interrupts the grant request', async () => {
  request.mockImplementationOnce(async (_, _session, _action, signal) => {
    controller.abort();
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    return { status: 'granted', ttl_seconds: 120 };
  });
  await expect(open()).rejects.toMatchObject({ name: 'AbortError' });
  expect(create).not.toHaveBeenCalled();
  expect(request.mock.calls[1]).toEqual(['workspace', request.mock.calls[0][1], { action: 'cancel', occurrence_id }]);
});

it('releases a possibly accepted reservation when its response is lost', async () => {
  request.mockRejectedValueOnce(new Error('Connection lost'));
  await expect(open()).rejects.toThrow('Connection lost');
  expect(create).not.toHaveBeenCalled();
  expect(request.mock.calls[1]).toEqual(['workspace', request.mock.calls[0][1], { action: 'cancel', occurrence_id }]);
});

it('does not send a late reservation through a changed account', async () => {
  request.mockImplementationOnce(async () => {
    mockCurrent = false;
    return { status: 'granted', ttl_seconds: 120 };
  });
  await expect(open()).rejects.toThrow('Meeting account changed');
  expect(create).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(1);
});

it('cancels a reservation when navigation interrupts destination validation', async () => {
  create.mockImplementationOnce(async (beforeCreate) => {
    controller.abort();
    beforeCreate();
    return page;
  });
  await expect(open()).rejects.toMatchObject({ name: 'AbortError' });
  expect(request.mock.calls[1]).toEqual(['workspace', request.mock.calls[0][1], { action: 'cancel', occurrence_id }]);
});

it('refuses to write once a reservation expires while loading a database', async () => {
  create.mockImplementationOnce(async (beforeCreate) => {
    jest.setSystemTime(Date.now() + 120000);
    beforeCreate();
    return page;
  });
  await expect(open()).rejects.toThrow('timed out');
  expect(request.mock.calls[1][2].action).toBe('cancel');
});

it('keeps an ambiguous create reserved and never dispatches twice', async () => {
  create.mockImplementationOnce(async (beforeCreate) => {
    beforeCreate();
    throw new Error('Response lost');
  });
  await expect(open()).rejects.toThrow('Response lost');
  expect(request).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledTimes(1);
});

it('retries a missing publication response without recreating a note or starting audio', async () => {
  request.mockResolvedValueOnce({ status: 'granted', ttl_seconds: 120 }).mockRejectedValue(new Error('offline'));
  await expect(open()).resolves.toEqual({ status: 'unpublished', page });
  expect(request.mock.calls[1]).toEqual(request.mock.calls[2]);
  expect(request.mock.calls[1][2].action).toBe('publish');
  expect(create).toHaveBeenCalledTimes(1);
});

it('does not fall back to uncoordinated creation after access is denied', async () => {
  request.mockRejectedValueOnce(new Error('Forbidden'));
  await expect(open()).rejects.toThrow('Forbidden');
  expect(create).not.toHaveBeenCalled();
});

it.each([404, 503])('does not file locally after an advertised coordinator returns HTTP %i', async (httpStatus) => {
  request.mockRejectedValueOnce({ httpStatus });
  await expect(open()).rejects.toEqual({ httpStatus });
  expect(create).not.toHaveBeenCalled();
});

it('checks an explicit off before launch and sees a newly active coordinator', async () => {
  mockEnabled = false;
  jest.mocked(getServerInfo).mockResolvedValueOnce({
    enable_page_history: false,
    enable_meeting: true,
    enable_meeting_coordination: true,
  });
  await expect(open()).resolves.toEqual({ status: 'created', page });
  expect(getServerInfo).toHaveBeenCalledWith(controller.signal);
  expect(request.mock.calls.map((call) => call[2].action)).toEqual(['reserve', 'publish']);
});

it('does not turn a failed refresh of a cached off into an uncoordinated note', async () => {
  mockEnabled = false;
  jest.mocked(getServerInfo).mockRejectedValueOnce(new Error('offline'));
  await expect(open()).rejects.toThrow('offline');
  expect(request).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});

it('requires a new reservation if coordination activates during a legacy filing lookup', async () => {
  mockEnabled = false;
  create.mockImplementationOnce(async (beforeCreate) => {
    mockEnabled = true;
    beforeCreate();
    return page;
  });
  await expect(open()).rejects.toThrow('Meeting coordination changed');
  expect(request).not.toHaveBeenCalled();
});

it('catches activation during filing even when the tab still caches an explicit off', async () => {
  mockEnabled = false;
  create.mockImplementationOnce(async (beforeCreate, refreshCoordination) => {
    jest.mocked(getServerInfo).mockResolvedValueOnce({
      enable_page_history: false,
      enable_meeting: true,
      enable_meeting_coordination: true,
    });
    await refreshCoordination?.();
    beforeCreate();
    return page;
  });
  await expect(open()).rejects.toThrow('Meeting coordination changed');
  expect(getServerInfo).toHaveBeenCalledTimes(2);
  expect(request).not.toHaveBeenCalled();
});

it('keeps the original filing path on a legacy server', async () => {
  mockEnabled = undefined;
  await expect(open()).resolves.toEqual({ status: 'created', page });
  expect(getServerInfo).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

it('rechecks the deadline on a transport retry without cancelling an ambiguous first dispatch', async () => {
  create.mockImplementationOnce(async (beforeCreate) => {
    jest.advanceTimersByTime(114_000);
    beforeCreate();
    jest.advanceTimersByTime(1_000);
    beforeCreate();
    return page;
  });
  await expect(open()).rejects.toThrow('Meeting creation timed out');
  expect(request).toHaveBeenCalledTimes(1);
});

it('publishes a committed page after its workspace UI was closed during creation', async () => {
  create.mockImplementationOnce(async (beforeCreate) => {
    beforeCreate();
    controller.abort();
    beforeCreate();
    return page;
  });
  await expect(open()).resolves.toEqual({ status: 'created', page });
  expect(request.mock.calls[1]).toEqual([
    'workspace',
    request.mock.calls[0][1],
    { action: 'publish', occurrence_id, ...reference },
  ]);
  expect(create).toHaveBeenCalledTimes(1);
});

it('does not publish an already committed page through a different account', async () => {
  create.mockImplementationOnce(async (beforeCreate) => {
    beforeCreate();
    controller.abort();
    mockCurrent = false;
    return page;
  });
  await expect(open()).resolves.toEqual({ status: 'unpublished', page });
  expect(request).toHaveBeenCalledTimes(1);
});

it('blocks a legacy write when server capabilities became unavailable during destination validation', async () => {
  mockEnabled = undefined;
  create.mockImplementationOnce(async (beforeCreate) => {
    mockAvailable = false;
    beforeCreate();
    return page;
  });
  await expect(open()).rejects.toThrow('Meeting coordination changed');
  expect(request).not.toHaveBeenCalled();
});
