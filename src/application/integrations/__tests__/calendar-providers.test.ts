import { v5 as uuidv5 } from 'uuid';

import * as service from '@/application/services/domains/integration';

import { saveCalendars, selectedCalendars } from '../calendar-selection';
import { calendarReminderKey, fetchCalendarEvent, loadMeetingSeries, loadUpcomingMeetings, previewUpcomingChange } from '../google-calendar';
import { calendarMeetingPage } from '../meeting-page-payload';

jest.mock('@/application/services/domains/integration', () => ({
  getConfiguredProviders: jest.fn(),
  listConnections: jest.fn(),
  listCalendars: jest.fn(),
  listCalendarEvents: jest.fn(),
  queryIntegration: jest.fn(),
}));

const api = jest.mocked(service);
const now = Date.parse('2026-12-12T09:00:00Z');
const day = 86400000;
const signal = new AbortController().signal;
const outlook = {
  id: 'ms',
  provider: 'outlook-calendar',
  status: 'active',
  connected_at: '',
  account_identifier: 'internal-id',
  metadata: { account_email: 'm@example.test' },
};
const icloud = { ...outlook, id: 'apple', provider: 'icloud-calendar' };
const primary = { id: 'main', name: 'Main', is_primary: true };
const secondary = { id: 'a+/b=', name: 'Shared', is_primary: false };
const event = {
  id: 'instance',
  title: 'Planning',
  series_id: 'weekly',
  meeting_url: 'https://teams.microsoft.com/l/meetup-join/team?context=abc',
  declined: false,
  start: new Date(now + 60000).toISOString(),
  end: new Date(now + 3600000).toISOString(),
  attendees: [{ email: 'guest@example.test', display_name: 'Guest' }],
};

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(now);
  jest.resetAllMocks();
  localStorage.clear();
  api.getConfiguredProviders.mockResolvedValue(['outlook-calendar', 'icloud-calendar', 'google-calendar']);
  api.listConnections.mockResolvedValue([outlook]);
  api.listCalendars.mockResolvedValue([primary, secondary]);
  api.listCalendarEvents.mockResolvedValue([event]);
});

afterEach(() => {
  jest.useRealTimers();
  localStorage.clear();
});

it('reads active, configured providers only and uses the native occurrence and conference identity', async () => {
  api.listConnections.mockResolvedValue([outlook, icloud, { ...outlook, id: 'expired', status: 'disconnected' }]);
  api.getConfiguredProviders.mockResolvedValue(['outlook-calendar']);
  const result = await loadUpcomingMeetings('ws', signal);

  expect(result.incomplete).toBe(false);
  expect(result.events).toHaveLength(1);
  const meeting = result.events[0];

  expect(api.listCalendars).toHaveBeenCalledTimes(1);
  const midnight = Math.floor(now / day) * day;

  expect(api.listCalendarEvents).toHaveBeenCalledWith('ws', 'ms', primary.id, midnight, midnight + 8 * day, signal, undefined);
  expect(api.queryIntegration).not.toHaveBeenCalled();
  expect(meeting).toMatchObject({
    id: 'instance',
    provider: 'outlook-calendar',
    calendarId: primary.id,
    seriesId: uuidv5(JSON.stringify(['outlook-calendar', 'main', 'weekly']), uuidv5.URL),
    attendees: [{ email: 'guest@example.test', displayName: 'Guest' }],
  });
  expect(calendarReminderKey(meeting)).toBe(uuidv5(event.meeting_url + '|' + (now + 60000), uuidv5.URL));
  expect(calendarMeetingPage(meeting, 'Test', 'Attendees').page_data.children[0].data).toMatchObject({
    meeting_source: 'outlook_calendar',
    meeting_app_name: 'Microsoft Teams',
    scheduled_start_time: event.start,
  });
  await expect(loadMeetingSeries('ws', signal)).resolves.toMatchObject([
    { connectionId: 'ms', account: 'm@example.test', seriesId: meeting.seriesId },
  ]);
  expect(api.listCalendarEvents).toHaveBeenLastCalledWith(
    'ws',
    'ms',
    primary.id,
    now,
    now + 30 * day,
    signal,
    undefined
  );
});

it('retains successful iCloud calendars when a sibling fails, and filters declined or unusable events', async () => {
  api.listConnections.mockResolvedValue([icloud]);
  api.listCalendars.mockResolvedValue([{ ...primary, is_primary: false }, secondary]);
  api.listCalendarEvents.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce([
    { ...event, declined: true },
    { ...event, meeting_url: 'https://teams.microsoft.com.example.test/join' },
    { ...event, meeting_url: 'http://zoom.us/j/123' },
    { ...event, start: '2026-12-12', end: '2026-12-13' },
    { ...event, meeting_url: 'https://facetime.apple.com/join#v=1' },
  ]);
  const result = await loadUpcomingMeetings('ws', signal);

  expect(result.incomplete).toBe(true);
  expect(result.events).toHaveLength(1);
  expect(result.events[0]).toMatchObject({
    provider: 'icloud-calendar',
    calendarId: secondary.id,
    meetUrl: 'https://facetime.apple.com/join#v=1',
  });
});

it('revalidates only the selected instance, then stops reading when all calendars are deselected', async () => {
  saveCalendars('ws', 'ms', [secondary]);
  expect(selectedCalendars('ws', 'ms')).toEqual([{ id: secondary.id, is_primary: false }]);
  expect(selectedCalendars('other', 'ms')).toBeUndefined();
  const { events } = await loadUpcomingMeetings('ws', signal);

  expect(api.listCalendars).not.toHaveBeenCalled();
  api.listCalendarEvents.mockResolvedValueOnce([{ ...event, id: 'other' }]);
  await expect(fetchCalendarEvent(events[0], signal)).resolves.toBeUndefined();
  expect(api.listCalendarEvents).toHaveBeenLastCalledWith(
    'ws',
    'ms',
    secondary.id,
    now + 60000,
    now + 120000,
    signal,
    undefined
  );
  saveCalendars('ws', 'ms', []);
  await expect(fetchCalendarEvent(events[0], signal)).resolves.toBeUndefined();
  await expect(loadUpcomingMeetings('ws', signal)).resolves.toMatchObject({ events: [], incomplete: false });
  expect(api.listCalendarEvents).toHaveBeenCalledTimes(2);
});

it('rechecks sibling calendars on the same account before filing', async () => {
  saveCalendars('ws', 'ms', [primary, secondary]);
  api.listCalendarEvents.mockImplementation(async (_workspace, _connection, id) => {
    if (id === secondary.id) throw new Error('Unavailable');
    return [event];
  });
  const { events } = await loadUpcomingMeetings('ws', signal);

  await expect(fetchCalendarEvent(events[0], signal)).resolves.toMatchObject({ calendarReadIncomplete: true });
  api.listCalendarEvents.mockResolvedValue([event]);
  const verified = await fetchCalendarEvent(events[0], signal);

  expect(verified?.relatedSeries).toEqual([{
    connectionId: 'ms',
    seriesId: uuidv5(JSON.stringify(['outlook-calendar', secondary.id, event.series_id]), uuidv5.URL),
  }]);

  // A transient read failure must not be treated as cancellation of the selected invitation.
  api.listCalendarEvents.mockRejectedValueOnce(new Error('Unavailable'));
  await expect(fetchCalendarEvent(events[0], signal)).rejects.toThrow();
});

it('keeps existing Google primary series rules while isolating identical IDs on secondary calendars', async () => {
  api.listConnections.mockResolvedValue([{ ...outlook, provider: 'google-calendar' }]);
  saveCalendars('ws', 'ms', [primary, secondary]);
  const series = await loadMeetingSeries('ws', signal);

  expect(series.map((item) => item.seriesId)).toEqual([
    event.series_id,
    uuidv5(JSON.stringify(['google-calendar', secondary.id, 'weekly']), uuidv5.URL),
  ]);
});

it.each(['ms', 'apple'])('keeps the same filing account for a shared invite when %s responds first', async (first) => {
  api.listConnections.mockResolvedValue([outlook, icloud]);
  const shared = { ...event, attendees: [...event.attendees, { email: 'second@example.test' }] };
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });

  api.listCalendarEvents.mockImplementation(async (_, connectionId, _calendar, _start, _end, _signal, onPage) => {
    if (connectionId !== first) await pending;
    const items = [connectionId === 'ms' ? event : shared];

    onPage?.(items);
    return items;
  });
  const previews: string[] = [];
  const result = await loadUpcomingMeetings('ws', signal, ([item]) => {
    previews.push(item.connectionId);
    release();
  });

  expect(previews[0]).toBe(first);
  expect(previews.at(-1)).toBe('apple');
  expect(result.events).toMatchObject([{ connectionId: 'apple' }]);
  const hint = { workspaceId: 'ws', connectionId: 'ms', calendarId: 'main', eventsJson: JSON.stringify([event]) };

  expect(previewUpcomingChange(result, hint).events).toMatchObject([{ connectionId: 'apple' }]);
});

it('breaks equal attendee counts consistently regardless of connection order', async () => {
  api.listConnections.mockResolvedValueOnce([outlook, icloud]).mockResolvedValueOnce([icloud, outlook]);
  const first = await loadUpcomingMeetings('ws', signal);
  const second = await loadUpcomingMeetings('ws', signal);

  expect(first.events).toHaveLength(1);
  expect(second.events).toEqual(first.events);
});

it('previews only a selected occurrence, replaces edits and ages events out of the same cached range', async () => {
  api.listCalendarEvents.mockResolvedValueOnce([]);
  const empty = await loadUpcomingMeetings('ws', signal);
  const hint = { workspaceId: 'ws', connectionId: 'ms', calendarId: 'main', eventsJson: JSON.stringify([event]) };

  expect(previewUpcomingChange(empty, { ...hint, workspaceId: 'other' })).toBe(empty);
  expect(previewUpcomingChange(empty, { ...hint, calendarId: 'other' })).toBe(empty);
  expect(previewUpcomingChange(empty, { ...hint, eventsJson: '{' })).toBe(empty);
  const shown = previewUpcomingChange(empty, hint);

  expect(shown.events.map((item) => item.summary)).toEqual(['Planning']);
  const update = { ...hint, eventsJson: JSON.stringify([{ ...event, title: 'Edited' }]) };

  expect(previewUpcomingChange(shown, update).events.map((item) => item.summary)).toEqual(['Edited']);
  jest.setSystemTime(now + 2 * 3600000);
  expect((await loadUpcomingMeetings('ws', signal)).events).toEqual([]);
  expect(api.listCalendarEvents.mock.calls[0]).toEqual(api.listCalendarEvents.mock.calls[1]);
});

it('uses the typed event route for an unconfigured Google primary selection on a current server', async () => {
  api.listConnections.mockResolvedValue([{ ...outlook, provider: 'google-calendar', metadata: { calendar_events_v2: true } }]);
  const result = await loadUpcomingMeetings('ws', signal);

  expect(result.events[0].calendarId).toBe('primary');
  expect(api.queryIntegration).not.toHaveBeenCalled();
});
