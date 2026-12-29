import { v5 as uuidv5 } from 'uuid';

import { listCalendarEvents, listCalendars } from '@/application/services/domains/integration';
import { throwIfAborted } from '@/application/utils/shared-request';

import { defaultCalendars, selectedCalendars } from './calendar-selection';
import { meetingApp } from './meeting-link';

import type { CalendarEvent } from './google-calendar';
import type { CalendarConnection, CalendarProvider, CloudCalendarEvent } from './types';

export interface CalendarSource {
  workspaceId: string;
  connectionId: string;
  provider: CalendarProvider;
  calendarId: string;
  primary: boolean;
}

function fromCloud(raw: CloudCalendarEvent, source: CalendarSource): CalendarEvent | undefined {
  if (raw.declined !== false || !raw.meeting_url || !meetingApp(raw.meeting_url)) return;
  const start = Date.parse(raw.start);
  const end = Date.parse(raw.end);

  // An all-day date has no scheduled call time. Don't turn it into midnight UTC.
  if (!raw.id || !raw.start.includes('T') || !raw.end.includes('T') || !(end > start)) return;
  const series = raw.series_id;
  const { provider, calendarId, primary } = source;

  return {
    ...source,
    id: raw.id,
    // Match Desktop's filing rules. Only Google primary used bare series IDs.
    seriesId: series
      ? provider === 'google-calendar' && primary
        ? series
        : uuidv5(JSON.stringify([provider, calendarId, series]), uuidv5.URL)
      : undefined,
    summary: raw.title,
    start,
    end,
    meetUrl: raw.meeting_url,
    attendees: raw.attendees.map(({ email, display_name }) => ({ email, displayName: display_name ?? undefined })),
  };
}

async function readCalendar(
  source: CalendarSource,
  start: number,
  end: number,
  signal?: AbortSignal,
  onPage?: (items: CalendarEvent[]) => void
) {
  const meetings = (events: CloudCalendarEvent[]) =>
    events.map((raw) => fromCloud(raw, source)).filter((item): item is CalendarEvent => !!item);
  const events = await listCalendarEvents(
    source.workspaceId,
    source.connectionId,
    source.calendarId,
    start,
    end,
    signal,
    onPage && ((items) => onPage(meetings(items)))
  );

  if (signal) throwIfAborted(signal);
  return meetings(events);
}

export interface CalendarRead {
  events: CalendarEvent[];
  failed: Set<string>;
  sources?: CalendarSource[];
}

export async function readSelectedCalendars(
  workspaceId: string,
  connection: CalendarConnection,
  start: number,
  end: number,
  signal: AbortSignal,
  onPage?: (items: CalendarEvent[]) => void
): Promise<CalendarRead | undefined> {
  const { id: connectionId, provider } = connection;
  const saved = selectedCalendars(workspaceId, connectionId);

  // Existing installations can still read Google primary via the proxy.
  const google = provider === 'google-calendar';

  if (!saved && google && !connection.metadata?.calendar_events_v2) return;
  const calendars = saved ?? (google ? [{ id: 'primary', is_primary: true }] :
    defaultCalendars(await listCalendars(workspaceId, connectionId, signal)));
  const sources: CalendarSource[] = [];
  // Keep the provider range stable for a UTC day. The UI still applies its
  // rolling seven-day window after every read, including a 304.
  const day = 86_400_000;
  const weekly = end - start === 7 * day;
  const from = weekly ? Math.floor(start / day) * day : start;
  const until = weekly ? from + 8 * day : end;
  const events: CalendarEvent[] = [];
  const failed = new Set<string>();

  // Keep concurrent provider work bounded to one request per account.
  for (const { id: calendarId, is_primary: primary } of calendars) {
    throwIfAborted(signal);
    try {
      const source = { workspaceId, connectionId, provider, calendarId, primary };

      events.push(...(await readCalendar(source, from, until, signal, onPage)));
      sources.push(source);
    } catch {
      throwIfAborted(signal);
      failed.add(calendarId);
    }
  }

  return { events, failed, sources };
}

export interface UpcomingChange {
  workspaceId?: string | null;
  connectionId?: string | null;
  calendarId?: string | null;
  eventsJson?: string | null;
}

// Only preview events for a calendar that the last successful read selected.
// Removed, oversized or malformed payloads still trigger reconciliation.
export function changedOccurrences(sources: CalendarSource[], change: UpcomingChange) {
  const source = sources.find((item) => item.workspaceId === change.workspaceId &&
    item.connectionId === change.connectionId && item.calendarId === change.calendarId);

  if (!source) return [];
  try {
    const raw: CloudCalendarEvent[] = JSON.parse(change.eventsJson || '[]');

    return raw.map((entry) => ({ id: entry.id, event: fromCloud(entry, source) }));
  } catch {
    return [];
  }
}

export async function refreshCloudEvent(event: CalendarEvent, signal?: AbortSignal) {
  const { workspaceId, connectionId, provider, calendarId, primary } = event;

  if (!provider || !calendarId) return;
  // Read the same instance again before preparing or sharing notes. A cancelled
  // or rescheduled invitation must not be replaced by an overlapping call.
  const source = { workspaceId, connectionId, provider, calendarId, primary: !!primary };
  const events = await readCalendar(source, event.start, event.start + 60_000, signal);

  return events.find((item) => item.id === event.id);
}
