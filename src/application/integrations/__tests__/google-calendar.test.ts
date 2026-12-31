import { getConfiguredProviders, listConnections, queryIntegration } from '@/application/services/domains/integration';
import { getServerInfo } from '@/application/services/js-services/http/auth-api';
import { coordinateMeeting } from '@/application/services/js-services/http/meeting-api';

import { notifyConnectionsChanged } from '../connection-events';
import { calendarReminderKey, CalendarReminders, fetchCalendarEvent, loadMeetingSeries, loadUpcomingMeetings, parseCalendarEvent } from '../google-calendar';

jest.mock('@/application/services/domains/integration', () => ({
  getConfiguredProviders: jest.fn(async () => ['google-calendar']),
  listConnections: jest.fn(),
  queryIntegration: jest.fn(),
}));
jest.mock('@/utils/server-info', () => ({
  getServerInfoSnapshot: () => ({ info: { enable_meeting: true, enable_meeting_coordination: mockCoordinate } }),
}));
let mockCoordinate: boolean | undefined;

jest.mock('@/application/services/js-services/http/auth-api', () => ({ getServerInfo: jest.fn() }));
jest.mock('@/application/services/js-services/http/meeting-api', () => ({ coordinateMeeting: jest.fn() }));
const api = jest.mocked({ listConnections, queryIntegration });
const now = Date.parse('2026-09-21T08:00:00Z');
const connection = { id: 'calendar', provider: 'google-calendar', status: 'active', connected_at: '' };
const event = (minutes = 5) => ({
  id: 'event',
  summary: 'Planning',
  hangoutLink: 'https://meet.google.com/abc-defg-hij',
  start: { dateTime: new Date(now + minutes * 60_000).toISOString() },
  attendees: [{ email: 'person@example.com', displayName: 'Person' }],
});
const flush = async () => {
  for (let i = 0; i < 15; i++) await Promise.resolve();
};

describe('Google Calendar recurring meeting choices', () => {
  let controller: AbortController;
  const recurring = (minutes: number, recurringEventId = 'weekly') => ({
    ...event(minutes),
    recurringEventId,
  });

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(now);
    controller = new AbortController();
    api.listConnections.mockReset().mockResolvedValue([connection]);
    api.queryIntegration.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('lists seven days of meetings in order, preserving successful calendars when another fails', async () => {
    api.listConnections.mockResolvedValue([connection, { ...connection, id: 'unavailable' }]);
    api.queryIntegration
      .mockResolvedValueOnce({ items: [event(90), event(7 * 24 * 60)], nextPageToken: 'next' })
      .mockRejectedValueOnce(new Error('provider error'))
      .mockResolvedValueOnce({ items: [event(90), event(45), event(-15)] });

    const result = await loadUpcomingMeetings('workspace', controller.signal);

    expect(result.connected).toBe(true);
    expect(result.incomplete).toBe(true);
    expect(result.events.map((item) => item.start)).toEqual([now + 45 * 60_000, now + 90 * 60_000]);
    expect(api.queryIntegration.mock.calls[2][3]).toMatchObject({
      timeMin: new Date(now).toISOString(),
      timeMax: new Date(now + 7 * 24 * 60 * 60_000).toISOString(),
      pageToken: 'next',
    });
  });

  it('reads 30 days on demand and follows empty pages using the same time window', async () => {
    const { signal } = controller;

    api.listConnections.mockResolvedValue([
      { ...connection, provider: 'google-drive', id: 'drive' },
      { ...connection, account_identifier: 'person@example.com' },
    ]);
    api.queryIntegration
      .mockResolvedValueOnce({ items: [event()], nextPageToken: 'next' })
      .mockResolvedValueOnce({ items: [], nextPageToken: 'last' })
      .mockResolvedValueOnce({
        items: [
          recurring(60),
          recurring(-1, 'past'),
          recurring(30 * 24 * 60, 'after-window'),
          recurring(10, '  '),
          { ...recurring(15, 'cancelled'), status: 'cancelled' },
          { ...recurring(20, 'not-meet'), hangoutLink: '' },
        ],
      });

    expect(api.listConnections).not.toHaveBeenCalled();
    await expect(loadMeetingSeries('workspace', signal)).resolves.toEqual([
      {
        connectionId: 'calendar',
        seriesId: 'weekly',
        title: 'Planning',
        account: 'person@example.com',
        start: now + 60 * 60_000,
      },
    ]);
    expect(api.listConnections).toHaveBeenCalledWith('workspace', expect.any(AbortSignal));
    expect(api.queryIntegration).toHaveBeenCalledTimes(3);
    for (const [index, pageToken] of [undefined, 'next', 'last'].entries()) {
      expect(api.queryIntegration).toHaveBeenNthCalledWith(
        index + 1,
        'workspace',
        'calendar',
        '/calendar/v3/calendars/primary/events',
        {
          timeMin: new Date(now).toISOString(),
          timeMax: new Date(now + 30 * 24 * 60 * 60_000).toISOString(),
          singleEvents: 'true',
          orderBy: 'startTime',
          maxResults: '250',
          ...(pageToken ? { pageToken } : {}),
        },
        signal
      );
    }
  });

  it('keeps the earliest occurrence per series and connection across pages', async () => {
    api.listConnections.mockResolvedValue([connection, { ...connection, id: 'second' }]);
    const pages: Record<string, unknown[]> = {
      calendar: [
        { items: [recurring(15)], nextPageToken: 'more' },
        { items: [{ ...recurring(10), summary: 'Earlier' }, recurring(20)] },
      ],
      second: [
        { items: [recurring(10)], nextPageToken: 'more' },
        { items: [{ ...recurring(20, 'standup'), summary: undefined }] },
      ],
    };

    api.queryIntegration.mockImplementation(async (_workspace, id) => pages[id].shift());

    await expect(loadMeetingSeries('workspace', controller.signal)).resolves.toEqual([
      { connectionId: 'calendar', seriesId: 'weekly', title: 'Earlier', start: now + 10 * 60_000 },
      { connectionId: 'second', seriesId: 'weekly', title: 'Planning', start: now + 10 * 60_000 },
      { connectionId: 'second', seriesId: 'standup', title: '', start: now + 20 * 60_000 },
    ]);
  });

  it('starts every account without waiting for a slow one', async () => {
    let finish!: (value: unknown) => void;

    api.listConnections.mockResolvedValue([connection, { ...connection, id: 'second' }]);
    api.queryIntegration.mockImplementation((_workspace, id) =>
      id === 'calendar' ? new Promise((resolve) => (finish = resolve)) : Promise.resolve({ items: [recurring(10)] })
    );
    const series = loadMeetingSeries('workspace', controller.signal);

    await flush();
    expect(api.queryIntegration.mock.calls.map((args) => args[1])).toEqual(['calendar', 'second']);
    finish({ items: [recurring(20)] });
    await expect(series).resolves.toMatchObject([{ connectionId: 'calendar' }, { connectionId: 'second' }]);
  });

  it('returns an empty list without calendar connections', async () => {
    api.listConnections.mockResolvedValue([]);

    await expect(loadMeetingSeries('workspace', controller.signal)).resolves.toEqual([]);
    expect(api.queryIntegration).not.toHaveBeenCalled();
  });

  it('rejects a repeating token instead of looping or returning an incomplete list', async () => {
    api.queryIntegration.mockResolvedValue({ items: [recurring(10)], nextPageToken: 'loop' });

    await expect(loadMeetingSeries('workspace', controller.signal)).rejects.toThrow('Unable to load recurring meetings');
    expect(api.queryIntegration).toHaveBeenCalledTimes(2);
  });

  it('does not expose provider errors or return partial results when a calendar fails', async () => {
    const providerError = new Error('sensitive calendar data');
    const expected = /^Unable to load recurring meetings$/;

    api.listConnections.mockRejectedValueOnce(providerError);
    await expect(loadMeetingSeries('workspace', controller.signal)).rejects.toThrow(expected);
    api.listConnections.mockResolvedValue([connection, { ...connection, id: 'second' }]);
    api.queryIntegration.mockResolvedValueOnce({ items: [recurring(10)] }).mockRejectedValueOnce(providerError);
    await expect(loadMeetingSeries('workspace', controller.signal)).rejects.toThrow(expected);
  });

  it('distinguishes a malformed provider response from an empty calendar', async () => {
    api.queryIntegration.mockResolvedValueOnce({ error: { message: 'sensitive calendar data' } });

    await expect(loadMeetingSeries('workspace', controller.signal)).rejects.toThrow('Unable to load recurring meetings');
  });

  it('stops reading on cancellation even if a provider returns a late result', async () => {
    api.queryIntegration.mockImplementation(async () => {
      controller.abort();
      return { items: [recurring(10)], nextPageToken: 'more' };
    });

    await expect(loadMeetingSeries('workspace', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(api.queryIntegration).toHaveBeenCalledTimes(1);
    await expect(loadMeetingSeries('workspace', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(api.listConnections).toHaveBeenCalledTimes(1);
  });
});

describe('Google Calendar meeting reminders', () => {
  let service: CalendarReminders;
  const show = jest.fn();
  const dismiss = jest.fn();

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(now);
    jest.clearAllMocks();
    localStorage.clear();
    api.listConnections.mockResolvedValue([connection]);
    api.queryIntegration.mockImplementation(async (_workspace, _connection, endpoint) =>
      endpoint.endsWith('/event') ? event() : { items: [event()] }
    );
    service = new CalendarReminders('workspace', 'user', show, dismiss);
  });
  afterEach(() => {
    service.dispose();
    mockCoordinate = undefined;
    jest.useRealTimers();
  });

  it('keeps the series separate from the occurrence and calendar for recurring filing rules', () => {
    const recurring = parseCalendarEvent({ ...event(), recurringEventId: 'weekly' }, 'workspace', 'calendar');

    expect(recurring).toMatchObject({ id: 'event', connectionId: 'calendar', seriesId: 'weekly' });
    expect(parseCalendarEvent(event(), 'workspace', 'calendar')?.seriesId).toBeUndefined();
  });

  it('shares only outstanding discovery reads between reminders and the upcoming list', async () => {
    service.start();
    const { signal } = new AbortController();

    await loadUpcomingMeetings('workspace', signal);
    expect(api.listConnections).toHaveBeenCalledTimes(1);
    expect(getConfiguredProviders).toHaveBeenCalledTimes(1);
    expect(api.queryIntegration).toHaveBeenCalledTimes(2);
    expect(api.queryIntegration.mock.calls.map((call) => call[3]?.timeMax)).toEqual(
      expect.arrayContaining([
        new Date(now + 30 * 60_000).toISOString(),
        new Date(now + 7 * 86_400_000).toISOString(),
      ])
    );
    await loadUpcomingMeetings('workspace', signal);
    expect(api.listConnections).toHaveBeenCalledTimes(2);
  });

  it('lets a list cancel without interrupting reminders waiting on the same connections', async () => {
    let finish!: () => void;

    api.listConnections.mockImplementationOnce(
      () => new Promise((resolve) => { finish = () => resolve([connection]); })
    );
    const list = new AbortController();
    const pending = loadUpcomingMeetings('workspace', list.signal);

    service.start();
    await flush();
    list.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(api.listConnections).toHaveBeenCalledTimes(1);
    expect(api.listConnections.mock.calls[0][1]?.aborted).toBe(false);
    finish();
    await flush();
    expect(api.queryIntegration).toHaveBeenCalledTimes(1);
  });

  it('discards stale discovery after a connection change without reusing it for new reads', async () => {
    let finish!: () => void;

    api.listConnections.mockImplementationOnce(
      () => new Promise((resolve) => { finish = () => resolve([connection]); })
    );
    const { signal } = new AbortController();
    const oldList = loadUpcomingMeetings('workspace', signal);

    await flush();
    notifyConnectionsChanged('workspace');
    api.listConnections.mockResolvedValueOnce([]);
    await expect(loadUpcomingMeetings('workspace', signal)).resolves.toMatchObject({ connected: false });
    finish();
    await expect(oldList).rejects.toMatchObject({ name: 'AbortError' });
    expect(api.listConnections).toHaveBeenCalledTimes(2);
    expect(api.queryIntegration).not.toHaveBeenCalled();
  });

  it('reads primary-calendar events and refreshes before reminding 90 seconds before start', async () => {
    service.start();
    await flush();
    expect(api.queryIntegration).toHaveBeenCalledWith(
      'workspace',
      'calendar',
      '/calendar/v3/calendars/primary/events',
      expect.objectContaining({ singleEvents: 'true', timeMax: new Date(now + 30 * 60_000).toISOString() }),
      expect.any(AbortSignal)
    );
    await jest.advanceTimersByTimeAsync(209_999);
    expect(show).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({
        summary: 'Planning',
        attendees: [{ email: 'person@example.com', displayName: 'Person' }],
      })
    );
    expect(api.queryIntegration).toHaveBeenLastCalledWith(
      'workspace',
      'calendar',
      '/calendar/v3/calendars/primary/events/event',
      {},
      expect.any(AbortSignal)
    );
  });

  it('keeps the other account’s recurring filing identity through deduplication and verification', async () => {
    api.listConnections.mockResolvedValue([connection, { ...connection, id: 'second' }]);
    api.queryIntegration.mockImplementation(async (_workspace, id, endpoint) => {
      const item = id === 'calendar'
        ? { ...event(), recurringEventId: 'private-series' }
        : { ...event(), attendees: [...event().attendees, { email: 'second@example.test' }] };

      return endpoint.endsWith('/event') ? item : { items: [item] };
    });
    const { events } = await loadUpcomingMeetings('workspace', new AbortController().signal);

    expect(events).toHaveLength(1);
    expect(await fetchCalendarEvent(events[0])).toMatchObject({
      connectionId: 'second',
      relatedSeries: [{ connectionId: 'calendar', seriesId: 'private-series' }],
    });
  });

  it('rechecks missing accounts before filing and drops stale series from previous reads', async () => {
    api.listConnections.mockResolvedValue([connection, { ...connection, id: 'other' }]);
    let other: string | undefined;

    api.queryIntegration.mockImplementation(async (_workspace, id, endpoint) => {
      if (id === 'other') {
        if (!other) throw new Error('Unavailable');
        return { items: [{ ...event(), id: 'copy', recurringEventId: other }] };
      }
      return endpoint.endsWith('/event') ? event() : { items: [event()] };
    });
    const schedule = await loadUpcomingMeetings('workspace', new AbortController().signal);

    expect(schedule.incomplete).toBe(true);
    const [invitation] = schedule.events;

    await expect(fetchCalendarEvent(invitation)).resolves.toMatchObject({ calendarReadIncomplete: true });
    other = 'private-series';
    const recovered = await fetchCalendarEvent(invitation);

    expect(recovered?.calendarReadIncomplete).toBeFalsy();
    expect(recovered?.relatedSeries).toEqual([{ connectionId: 'other', seriesId: other }]);
    other = 'replacement';
    expect((await fetchCalendarEvent(recovered!))?.relatedSeries).toEqual([{ connectionId: 'other', seriesId: other }]);
  });

  it('never substitutes a different account for a cancelled invitation at the same time', async () => {
    api.listConnections.mockResolvedValue([connection, { ...connection, id: 'other' }]);
    const { events } = await loadUpcomingMeetings('workspace', new AbortController().signal);

    api.queryIntegration.mockImplementation(async (_workspace, id, endpoint) => {
      const copy = id === 'calendar' ? { ...event(), status: 'cancelled' } : event();

      return endpoint.endsWith('/event') ? copy : { items: [copy] };
    });
    await expect(fetchCalendarEvent(events[0])).resolves.toBeUndefined();
  });

  it('rejects a verification if calendar selection changes during the occurrence read', async () => {
    const { events } = await loadUpcomingMeetings('workspace', new AbortController().signal);

    api.queryIntegration.mockImplementationOnce(async () => {
      notifyConnectionsChanged('workspace');
      return event();
    });
    await expect(fetchCalendarEvent(events[0])).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('keeps simultaneous Meet lookup invitations and their note reservations distinct', async () => {
    const invitations = ['team-a', 'team-b'].map((id) => ({
      ...event(), id, hangoutLink: `https://meet.google.com/lookup/${id}`,
    }));

    api.queryIntegration.mockResolvedValueOnce({ items: invitations });
    const { events } = await loadUpcomingMeetings('workspace', new AbortController().signal);

    expect(events.map(({ id }) => id)).toEqual(['team-a', 'team-b']);
    expect(calendarReminderKey(events[0])).not.toBe(calendarReminderKey(events[1]));
    const copy = { ...events[0], meetUrl: events[0].meetUrl + '/?authuser=1#join' };

    expect(calendarReminderKey(copy)).toBe(calendarReminderKey(events[0]));
  });

  it('uses the same meeting code and UTC start across accounts, casing and tracking parameters', () => {
    const original = parseCalendarEvent(event(), 'workspace', 'calendar')!;
    const other = {
      ...original,
      connectionId: 'work',
      meetUrl: 'https://meet.google.com/ABC-DEFG-HIJ/?authuser=1#test',
    };

    expect(calendarReminderKey(original)).toEqual(calendarReminderKey(other));
    expect(calendarReminderKey(original)).not.toEqual(calendarReminderKey({ ...other, start: other.start + 1 }));
  });

  it('honors a dismissal in another tab during the capability refresh', async () => {
    mockCoordinate = false;
    const other = new CalendarReminders('workspace', 'user', jest.fn(), jest.fn());

    jest.mocked(getServerInfo).mockImplementationOnce(async () => {
      other.dismiss(parseCalendarEvent(event(), 'workspace', 'calendar')!);
      return { enable_page_history: false, enable_meeting: true, enable_meeting_coordination: false };
    });
    service.start();
    await flush();
    await jest.advanceTimersByTimeAsync(210_000);
    other.dispose();
    expect(getServerInfo).toHaveBeenCalledTimes(1);
    expect(show).not.toHaveBeenCalled();
    expect(coordinateMeeting).not.toHaveBeenCalled();
  });

  it('defers to an active desktop and rechecks if its presence expires before the meeting', async () => {
    mockCoordinate = true;
    jest
      .mocked(coordinateMeeting)
      .mockResolvedValueOnce({ status: 'busy', client: 'desktop', ttl_seconds: 30 })
      .mockResolvedValueOnce({ status: 'granted' });
    service.start();
    await flush();
    await jest.advanceTimersByTimeAsync(210_000);
    expect(show).not.toHaveBeenCalled();
    expect(coordinateMeeting).toHaveBeenCalledWith(
      'workspace',
      expect.any(String),
      {
        action: 'remind',
        occurrence_id: calendarReminderKey(parseCalendarEvent(event(), 'workspace', 'calendar')!),
      },
      expect.any(AbortSignal)
    );
    await jest.advanceTimersByTimeAsync(30_000);
    expect(show).toHaveBeenCalledTimes(1);
    expect(jest.mocked(coordinateMeeting).mock.calls[1][1]).toBe(jest.mocked(coordinateMeeting).mock.calls[0][1]);
  });

  it('pauses polling without giving up a pending reminder during transient server discovery failures', async () => {
    mockCoordinate = true;
    jest.mocked(coordinateMeeting).mockResolvedValueOnce({ status: 'granted' });
    service.setAvailable(false);
    service.start();
    await flush();
    expect(api.listConnections).not.toHaveBeenCalled();
    service.setAvailable(true);
    await jest.advanceTimersByTimeAsync(210_000);
    expect(show).toHaveBeenCalledTimes(1);

    service.setAvailable(false);
    await service.refresh();
    expect(api.listConnections).toHaveBeenCalledTimes(1);
    service.setAvailable(true);
    await jest.advanceTimersByTimeAsync(5);
    expect(api.listConnections).toHaveBeenCalledTimes(2);
    expect(dismiss).not.toHaveBeenCalled();
    expect(show).toHaveBeenCalledTimes(1);
    expect(coordinateMeeting).toHaveBeenCalledTimes(1);
  });

  it('reclaims a grant interrupted by a server refresh with the same owner session', async () => {
    mockCoordinate = true;
    let grant!: () => void;

    jest
      .mocked(coordinateMeeting)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          grant = () => resolve({ status: 'granted' });
        })
      )
      .mockResolvedValueOnce({ status: 'granted' });
    service.start();
    await jest.advanceTimersByTimeAsync(210_000);
    service.setAvailable(false);
    grant();
    await flush();
    expect(show).not.toHaveBeenCalled();
    service.setAvailable(true);
    await jest.advanceTimersByTimeAsync(5);
    expect(show).toHaveBeenCalledTimes(1);
    expect(jest.mocked(coordinateMeeting).mock.calls[1][1]).toBe(jest.mocked(coordinateMeeting).mock.calls[0][1]);
  });

  it('suppresses a granted reminder if the workspace changed while waiting', async () => {
    mockCoordinate = true;
    let grant!: () => void;

    jest.mocked(coordinateMeeting).mockReturnValueOnce(
      new Promise((resolve) => {
        grant = () => resolve({ status: 'granted' });
      })
    );
    service.start();
    await flush();
    await jest.advanceTimersByTimeAsync(210_000);
    service.dispose();
    grant();
    await flush();
    expect(show).not.toHaveBeenCalled();
  });

  it.each([
    [-2, 20, 1],
    [-11, 10, 0],
    [-2, -1, 0],
  ])('limits late reminders for a meeting starting at %i and ending at %i minutes', async (start, end, count) => {
    const late = { ...event(start), end: { dateTime: new Date(now + end * 60_000).toISOString() } };

    api.queryIntegration.mockImplementation(async (_workspace, _connection, endpoint) =>
      endpoint.endsWith('/event') ? late : { items: [late] }
    );
    service.start();
    await flush();
    await jest.advanceTimersByTimeAsync(1);
    expect(show).toHaveBeenCalledTimes(count);
  });

  it('ignores cancelled, declined, all-day and non-Meet events', () => {
    for (const raw of [
      { ...event(), status: 'cancelled' },
      { ...event(), hangoutLink: 'https://evil.example/' },
      { ...event(), hangoutLink: '' },
      { ...event(), start: { dateTime: '' } },
      { ...event(), attendees: [{ email: 'person@example.com', self: true, responseStatus: 'declined' }] },
    ]) {
      expect(parseCalendarEvent(raw, 'workspace', 'calendar')).toBeUndefined();
    }
  });

  it('reschedules when the meeting moved before the reminder was displayed', async () => {
    service.start();
    await flush();
    api.queryIntegration.mockImplementation(async () => event(8));
    await jest.advanceTimersByTimeAsync(210_000);
    expect(show).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(180_000);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('updates an open reminder without showing a second notification when a richer invite recovers', async () => {
    api.listConnections.mockResolvedValue([connection, { ...connection, id: 'second' }]);
    const richer = { ...event(), attendees: [...event().attendees, { email: 'second@example.test' }] };
    let offline = true;

    api.queryIntegration.mockImplementation(async (_workspace, id, endpoint) => {
      if (offline && id === 'second') throw new Error('offline');
      const item = id === 'second' ? richer : event();

      return endpoint.endsWith('/event') ? item : { items: [item] };
    });
    service.start();
    await flush();
    await jest.advanceTimersByTimeAsync(210_000);
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ connectionId: 'calendar' }));
    offline = false;
    await service.refresh();
    await service.refresh();
    expect(show).toHaveBeenCalledTimes(2);
    expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ connectionId: 'second' }), true);
    expect(dismiss).not.toHaveBeenCalled();
  });

  it('deduplicates the same meeting across connected accounts and after dismissing', async () => {
    api.listConnections.mockResolvedValue([connection, { ...connection, id: 'second' }]);
    service.start();
    await flush();
    await jest.advanceTimersByTimeAsync(210_000);
    expect(show).toHaveBeenCalledTimes(1);
    service.dismiss(show.mock.calls[0][0]);
    await service.refresh();
    await jest.advanceTimersByTimeAsync(1000);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('cancels reminders immediately after disconnecting and releases requests on workspace exit', async () => {
    service.start();
    await flush();
    api.listConnections.mockResolvedValue([]);
    service.connectionsChanged();
    await flush();
    await jest.advanceTimersByTimeAsync(210_000);
    expect(show).not.toHaveBeenCalled();
    // Only a still-pending discovery belongs to the consumer being disposed.
    api.listConnections.mockImplementationOnce(() => new Promise(() => undefined));
    const refresh = service.refresh();

    await flush();
    const signal = api.listConnections.mock.calls.at(-1)?.[1];

    expect(signal?.aborted).toBe(false);
    service.dispose();
    await refresh;
    expect(signal?.aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each([
    ['workspace', 'user', 0],
    ['workspace', 'other-user', 1],
    ['other-workspace', 'user', 1],
  ] as const)(
    'remembers a dismissal after reopening only for its workspace and user (%s, %s)',
    async (workspace, user, count) => {
      service.start();
      await jest.advanceTimersByTimeAsync(210_000);
      expect(show).toHaveBeenCalledTimes(1);
      service.dismiss(show.mock.calls[0][0]);
      service.dispose();
      show.mockClear();

      service = new CalendarReminders(workspace, user, show, dismiss);
      service.start();
      await jest.advanceTimersByTimeAsync(1);
      expect(show).toHaveBeenCalledTimes(count);
    }
  );

  it('shows a rescheduled occurrence after dismissing the original time and reopening', async () => {
    service.start();
    await jest.advanceTimersByTimeAsync(210_000);
    service.dismiss(show.mock.calls[0][0]);
    service.dispose();
    show.mockClear();
    api.queryIntegration.mockImplementation(async (_workspace, _connection, endpoint) =>
      endpoint.endsWith('/event') ? event(8) : { items: [event(8)] }
    );

    service = new CalendarReminders('workspace', 'user', show, dismiss);
    service.start();
    await jest.advanceTimersByTimeAsync(180_000);
    expect(show).toHaveBeenCalledTimes(1);
    expect(show.mock.calls[0][0].start).toBe(now + 8 * 60_000);
  });

  it('preserves reminders through a transient list failure', async () => {
    service.start();
    await flush();
    api.listConnections.mockRejectedValueOnce(new Error('offline'));
    await service.refresh();
    await jest.advanceTimersByTimeAsync(210_000);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('ignores a reminder response that arrives after disconnecting the account', async () => {
    service.start();
    await flush();
    let resolve!: (value: unknown) => void;

    api.queryIntegration.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    await jest.advanceTimersByTimeAsync(210_000);
    api.listConnections.mockResolvedValue([]);
    service.connectionsChanged();
    await flush();
    resolve(event());
    await flush();
    expect(show).not.toHaveBeenCalled();
  });

  it('does not poll on focus or account changes before acquiring ownership', async () => {
    service.focus();
    service.connectionsChanged();
    await flush();
    expect(api.listConnections).not.toHaveBeenCalled();
  });

  it('removes expired dismissal records on startup and keeps unrelated browser data', async () => {
    const nextOccurrence = event();

    service.start();
    await jest.advanceTimersByTimeAsync(210_000);
    service.dismiss(show.mock.calls[0][0]);
    const [key] = Object.keys(localStorage);

    expect(key).toBeDefined();
    expect(key).not.toContain(nextOccurrence.hangoutLink);
    localStorage.setItem('unrelated-setting', 'value');
    service.dispose();

    jest.setSystemTime(now + 2 * 60 * 60_000);
    service = new CalendarReminders('workspace', 'user', show, dismiss);
    service.start();
    expect(localStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem('unrelated-setting')).toBe('value');
  });

  it.each([
    ['the original session', undefined],
    ['a reopened session', 'workspace'],
    ['another workspace', 'other-workspace'],
  ] as const)('expires stored dismissals on the next poll while offline in %s', async (_session, reopenedWorkspace) => {
    service.start();
    await jest.advanceTimersByTimeAsync(210_000);
    service.dismiss(show.mock.calls[0][0]);
    const [key] = Object.keys(localStorage);
    const expiry = now + 65 * 60_000;

    api.listConnections.mockRejectedValue(new Error('offline'));
    if (reopenedWorkspace) {
      service.dispose();
      service = new CalendarReminders(reopenedWorkspace, 'user', show, dismiss);
      service.start();
    }

    jest.setSystemTime(expiry - 1);
    await service.refresh();
    expect(localStorage.getItem(key)).toBe(String(expiry));
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('keeps a dismissal for the current session when browser storage is blocked', async () => {
    const blocked = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Blocked');
    });

    try {
      service.start();
      await jest.advanceTimersByTimeAsync(210_000);
      service.dismiss(show.mock.calls[0][0]);
      await service.refresh();
      await jest.advanceTimersByTimeAsync(1);
      expect(show).toHaveBeenCalledTimes(1);
    } finally {
      blocked.mockRestore();
    }
  });
});
