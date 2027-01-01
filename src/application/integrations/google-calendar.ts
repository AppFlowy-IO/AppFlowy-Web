import { v4 as uuid, v5 as uuidv5 } from 'uuid';

import { getConfiguredProviders, listConnections, queryIntegration } from '@/application/services/domains/integration';
import { coordinateMeeting } from '@/application/services/js-services/http/meeting-api';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import { createSharedRequest, type SharedRequest } from '@/application/utils/shared-request';
import { getCloudBaseURL } from '@/utils/cloud-base-url';

import { type CalendarRead, changedOccurrences, readSelectedCalendars, refreshCloudEvent, type UpcomingChange } from './calendar-events';
import { selectedCalendars } from './calendar-selection';
import { connectionsRevision } from './connection-events';
import { shouldCoordinateMeeting } from './meeting-coordination';
import { meetingApp } from './meeting-link';
import { accountLabel, type CalendarConnection, type CalendarProvider, isActiveCalendar } from './types';

export interface CalendarEvent {
  id: string;
  provider?: CalendarProvider;
  calendarId?: string;
  primary?: boolean;
  workspaceId: string;
  connectionId: string;
  seriesId?: string;
  relatedSeries?: Pick<MeetingSeries, 'connectionId' | 'seriesId'>[];
  calendarReadIncomplete?: boolean;
  summary: string;
  start: number;
  end?: number;
  meetUrl: string;
  attendees: { email: string; displayName?: string }[];
}

export interface MeetingSeries {
  connectionId: string;
  seriesId: string;
  title: string;
  account?: string;
  start: number;
}

interface GoogleEvent {
  recurringEventId?: string;
  id?: string;
  status?: string;
  summary?: string;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType: string; uri: string }[] };
  start?: { dateTime?: string };
  end?: { dateTime?: string };
  attendees?: { email?: string; displayName?: string; self?: boolean; responseStatus?: string }[];
}

export const CALENDAR_REMINDER_LEAD_MS = 90_000;
const POLL_INTERVAL = 10 * 60_000;
const LOOK_AHEAD = 30 * 60_000;
const SERIES_LOOK_AHEAD = 30 * 24 * 60 * 60_000;
const EVENTS_ENDPOINT = '/calendar/v3/calendars/primary/events';
const DISMISSAL_PREFIX = 'af-calendar-dismissal:';

export function parseCalendarEvent(
  raw: GoogleEvent,
  workspaceId: string,
  connectionId: string
): CalendarEvent | undefined {
  if (!raw?.id || raw.status === 'cancelled' || !raw.start?.dateTime) return;
  const attendees = Array.isArray(raw.attendees) ? raw.attendees : [];

  if (attendees.some((attendee) => attendee.self && attendee.responseStatus === 'declined')) return;
  const meetUrl =
    raw.hangoutLink || raw.conferenceData?.entryPoints?.find((item) => item.entryPointType === 'video')?.uri;

  if (!meetUrl || !meetingApp(meetUrl)) return;
  const start = Date.parse(raw.start.dateTime);
  const end = raw.end?.dateTime ? Date.parse(raw.end.dateTime) : undefined;

  if (!Number.isFinite(start)) return;
  return {
    id: raw.id,
    workspaceId,
    connectionId,
    ...(raw.recurringEventId ? { seriesId: raw.recurringEventId } : {}),
    summary: raw.summary || '',
    start,
    end: end !== undefined && Number.isFinite(end) ? end : undefined,
    meetUrl,
    attendees: attendees
      .filter(
        (person): person is typeof person & { email: string } => typeof person.email === 'string' && !!person.email
      )
      .map(({ email, displayName }) => ({ email, displayName })),
  };
}

export function calendarReminderKey(event: CalendarEvent) {
  // Keep Meet links out of browser storage and system notification tags.
  const url = new URL(event.meetUrl);
  let link = event.meetUrl;

  if (url.hostname === 'meet.google.com') {
    const code = /^\/([a-z]{3}-[a-z]{4}-[a-z]{3})\/?$/i.exec(url.pathname)?.[1];

    if (code) link = `https://meet.google.com/${code.toLowerCase()}`;
    else if (url.pathname.startsWith('/lookup/')) link = `https://meet.google.com${url.pathname.replace(/\/$/, '')}`;
  }

  return uuidv5(`${link}|${event.start}`, uuidv5.URL);
}

function invitationSource(event: CalendarEvent) {
  return JSON.stringify([event.connectionId, event.calendarId, event.id]);
}

// Display one invitation, but honor filing rules for every copy of the occurrence.
function withRelatedSeries(primary: CalendarEvent, other: CalendarEvent): CalendarEvent {
  const series = [...(primary.relatedSeries ?? [])];
  const add = (connectionId: string, seriesId?: string) => {
    if (!seriesId || (connectionId === primary.connectionId && seriesId === primary.seriesId)) return;
    if (!series.some((item) => item.connectionId === connectionId && item.seriesId === seriesId))
      series.push({ connectionId, seriesId });
  };

  add(other.connectionId, other.seriesId);
  other.relatedSeries?.forEach((item) => add(item.connectionId, item.seriesId));
  return series.length === (primary.relatedSeries?.length ?? 0) ? primary : { ...primary, relatedSeries: series };
}

// A shared occurrence has one filing reservation. Use the same account for
// reminders and the panel, even when calendar requests finish out of order.
function mergeInvitation(events: Map<string, CalendarEvent>, event: CalendarEvent) {
  const key = calendarReminderKey(event);
  const existing = events.get(key);

  if (existing) {
    const extra = event.attendees.length - existing.attendees.length;
    const replace = extra > 0 || (extra === 0 && invitationSource(event) < invitationSource(existing));
    const merged = replace ? withRelatedSeries(event, existing) : withRelatedSeries(existing, event);

    if (merged === existing) return false;
    events.set(key, merged);
    return true;
  }

  events.set(key, event);
  return true;
}

// Match Desktop's late reminder window, bounded by the event's actual end.
export function reminderWindowEnd(event: CalendarEvent) {
  return Math.min(event.start + 10 * 60_000, event.end ?? Infinity);
}

function hasSavedDismissal(storageKey: string): boolean {
  try {
    return Number(localStorage.getItem(storageKey)) > Date.now();
  } catch {
    return false;
  }
}

export async function fetchCalendarEvent(event: CalendarEvent, signal = new AbortController().signal) {
  const { workspaceId, start } = event;
  const revision = connectionsRevision(workspaceId);
  const connections = await calendarConnections(workspaceId, signal);
  const account = connections.findIndex(({ id }) => id === event.connectionId);

  if (account < 0) return;
  // A partial schedule may never have seen the copy with a private filing rule.
  // Rebuild the identities from a narrow window on every selected calendar.
  const [googleInstance, reads] = await Promise.all([
    event.calendarId ? undefined : refreshInvitation(event, signal),
    Promise.allSettled(connections.map((connection) => upcomingEvents(workspaceId, connection, signal, start, 60_000))),
  ]);

  checkCalendarRequest(signal);
  if (revision !== connectionsRevision(workspaceId)) throw new DOMException('Calendar connections changed', 'AbortError');

  // Keep the selected instance authoritative. A failed read should leave the
  // reminder available, while a confirmed cancellation should dismiss it.
  let latest = googleInstance;

  if (event.calendarId) {
    const selected = reads[account];

    if (selected.status === 'rejected' || selected.value.failed.has(event.calendarId))
      throw new Error('Could not verify calendar invitation');
    latest = selected.value.events.find((item) => item.calendarId === event.calendarId && item.id === event.id);
  }

  if (!latest || latest.id !== event.id) return;
  const key = calendarReminderKey(event);

  if (calendarReminderKey(latest) !== key) return latest;
  let incomplete = false;

  for (const read of reads) {
    if (read.status === 'rejected') {
      incomplete = true;
      continue;
    }

    if (read.value.failed.size) incomplete = true;
    for (const copy of read.value.events) {
      if (copy.start === start && calendarReminderKey(copy) === key) latest = withRelatedSeries(latest, copy);
    }
  }

  return incomplete ? { ...latest, calendarReadIncomplete: true } : latest;
}

async function refreshInvitation(event: CalendarEvent, signal?: AbortSignal) {
  const saved = selectedCalendars(event.workspaceId, event.connectionId);

  if (saved && !saved.some((item) => (event.calendarId ? item.id === event.calendarId : item.is_primary))) return;
  if (event.calendarId) return refreshCloudEvent(event, signal);
  const raw = await queryIntegration<GoogleEvent>(
    event.workspaceId,
    event.connectionId,
    `${EVENTS_ENDPOINT}/${encodeURIComponent(event.id)}`,
    {},
    signal
  );

  return parseCalendarEvent(raw, event.workspaceId, event.connectionId);
}

function checkCalendarRequest(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
}

// Reminders, the upcoming list and the series picker use different event
// windows. Only their in-flight discovery reads can be shared.
const discoveries = new Map<string, SharedRequest<CalendarConnection[]>>();

async function calendarConnections(workspaceId: string, signal: AbortSignal) {
  checkCalendarRequest(signal);
  const session = captureTokenSession();
  const server = getCloudBaseURL();
  const revision = connectionsRevision(workspaceId);
  const key = JSON.stringify([server, session.userId, session.generation, workspaceId, revision]);
  const checkScope = () => {
    if (!isTokenSessionCurrent(session) || server !== getCloudBaseURL() || revision !== connectionsRevision(workspaceId))
      throw new DOMException('Calendar connections changed', 'AbortError');
  };

  let request = discoveries.get(key);

  if (!request || request.signal.aborted) {
    request = createSharedRequest(async (sharedSignal) => {
      checkScope();
      const [connections, enabled] = await Promise.all([
        listConnections(workspaceId, sharedSignal),
        getConfiguredProviders(sharedSignal),
      ]);

      return connections.filter(isActiveCalendar).filter(({ provider }) => enabled.includes(provider));
    });
    discoveries.set(key, request);
    const release = () => {
      if (discoveries.get(key) === request) discoveries.delete(key);
    };

    void request.promise.then(release, release);
  }

  const connections = await request.join(signal);

  checkCalendarRequest(signal);
  checkScope();
  return connections;
}

async function upcomingEvents(
  workspaceId: string,
  connection: CalendarConnection,
  signal: AbortSignal,
  start = Date.now(),
  lookAhead = LOOK_AHEAD,
  onPage?: (items: CalendarEvent[]) => void
): Promise<CalendarRead> {
  const selected = await readSelectedCalendars(workspaceId, connection, start, start + lookAhead, signal, onPage);

  if (selected) return selected;
  const connectionId = connection.id;
  const events: CalendarEvent[] = [];
  const timeMin = new Date(start).toISOString();
  const timeMax = new Date(start + lookAhead).toISOString();
  const seenTokens = new Set<string>();
  let pageToken: string | undefined;

  do {
    checkCalendarRequest(signal);
    const result = await queryIntegration<{ items?: GoogleEvent[]; nextPageToken?: string }>(
      workspaceId,
      connectionId,
      EVENTS_ENDPOINT,
      {
        timeMin,
        timeMax,
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '250',
        ...(pageToken ? { pageToken } : {}),
      },
      signal
    );

    checkCalendarRequest(signal);
    if (!result || 'error' in result || (result.items !== undefined && !Array.isArray(result.items))) {
      throw new Error('Invalid calendar response');
    }

    const previous = events.length;

    for (const item of result.items ?? []) {
      const event = parseCalendarEvent(item, workspaceId, connectionId);

      if (event) events.push(event);
    }

    if (events.length > previous) onPage?.(events.slice(previous));
    pageToken = result.nextPageToken;
    if (pageToken) {
      if (typeof pageToken !== 'string' || seenTokens.has(pageToken)) throw new Error('Invalid calendar page token');
      seenTokens.add(pageToken);
    }
  } while (pageToken);

  return { events, failed: new Set() };
}

/** The Meetings list is independent of reminder ownership and dismissal state. */
export async function loadUpcomingMeetings(
  workspaceId: string,
  signal: AbortSignal,
  onProgress?: (events: CalendarEvent[]) => void
) {
  const connections = await calendarConnections(workspaceId, signal);
  const start = Date.now();
  const windowMs = 7 * 24 * 60 * 60_000;
  const events = new Map<string, CalendarEvent>();
  const ordered = () => Array.from(events.values()).sort((a, b) => a.start - b.start);
  const merge = (items: CalendarEvent[]) => {
    let changed = false;

    for (const event of items) {
      if ((event.end ?? event.start) < start || event.start >= start + windowMs) continue;
      if (mergeInvitation(events, event)) changed = true;
    }

    return changed;
  };

  const preview =
    onProgress &&
    ((items: CalendarEvent[]) => {
      checkCalendarRequest(signal);
      if (merge(items)) onProgress(ordered());
    });
  const responses = await Promise.allSettled(
    connections.map((connection) => upcomingEvents(workspaceId, connection, signal, start, windowMs, preview))
  );

  checkCalendarRequest(signal);
  // Rebuild in connection order. Drop any partial pages of a calendar whose
  // permissions were revoked or whose continuation failed.
  events.clear();
  for (const result of responses) {
    if (result.status === 'fulfilled') merge(result.value.events);
  }

  return {
    sources: responses.flatMap((result) => (result.status === 'fulfilled' ? result.value.sources ?? [] : [])),
    connected: connections.length > 0,
    incomplete: responses.some((result) => result.status === 'rejected' || result.value.failed.size > 0),
    events: ordered(),
  };
}

export function previewUpcomingChange(
  schedule: Awaited<ReturnType<typeof loadUpcomingMeetings>>,
  change: UpcomingChange,
  now = Date.now()
) {
  const changes = changedOccurrences(schedule.sources, change);

  if (!changes.length) return schedule;
  const events = new Map<string, CalendarEvent>();

  for (const item of schedule.events) {
    if (item.connectionId === change.connectionId && item.calendarId === change.calendarId &&
        changes.some(({ id }) => item.id === id)) continue;
    events.set(calendarReminderKey(item), item);
  }

  for (const { event } of changes) {
    if (event && (event.end ?? event.start) > now && event.start < now + 7 * 86_400_000) {
      mergeInvitation(events, event);
    }
  }

  return { ...schedule, events: Array.from(events.values()).sort((a, b) => a.start - b.start) };
}

/** Fetch the longer filing-rule window only when the user asks to choose a series. */
export async function loadMeetingSeries(workspaceId: string, signal: AbortSignal): Promise<MeetingSeries[]> {
  try {
    const connections = await calendarConnections(workspaceId, signal);
    const start = Date.now();
    const series = new Map<string, MeetingSeries>();

    const reads = await Promise.all(
      connections.map((connection) => upcomingEvents(workspaceId, connection, signal, start, SERIES_LOOK_AHEAD))
    );

    for (const [index, { events, failed }] of reads.entries()) {
      const account = accountLabel(connections[index]);

      if (failed.size) throw new Error('Incomplete meeting series');

      for (const event of events) {
        const { connectionId, seriesId } = event;

        if (typeof seriesId !== 'string' || !seriesId.trim()) continue;
        if (event.start < start || event.start >= start + SERIES_LOOK_AHEAD) continue;

        // The same invitation in two connected accounts can have distinct filing rules.
        const key = JSON.stringify([connectionId, seriesId]);
        const previous = series.get(key);

        if (previous && previous.start <= event.start) continue;
        series.set(key, {
          connectionId,
          seriesId,
          title: event.summary.trim(),
          account,
          start: event.start,
        });
      }
    }

    checkCalendarRequest(signal);
    return Array.from(series.values());
  } catch {
    checkCalendarRequest(signal);
    // Provider errors may contain private calendar or account details.
    throw new Error('Unable to load recurring meetings');
  }
}

/** Own all timers/requests in one workspace lifetime, independent of React renders. */
export class CalendarReminders {
  private readonly sessionId = uuid();
  private readonly lifetime = new AbortController();
  private request?: AbortController;
  private pollTimer?: ReturnType<typeof setInterval>;
  private reminders = new Map<string, { event: CalendarEvent; timer: ReturnType<typeof setTimeout> }>();
  private pending = new Map<string, CalendarEvent>();
  private dismissalExpiries = new Map<string, number>();
  private available = true;
  private lastPoll = 0;
  private connectionsVersion = 0;
  private readonly dismissalPrefix: string;

  constructor(
    private readonly workspaceId: string,
    userId: string,
    private readonly onReminder: (event: CalendarEvent, replace?: boolean) => void,
    private readonly onDismiss: (key: string) => void
  ) {
    this.dismissalPrefix = `${DISMISSAL_PREFIX}${workspaceId}:${userId}:`;
  }

  start() {
    if (this.pollTimer || this.lifetime.signal.aborted) return;
    try {
      // Another workspace may have closed before its dismissals expired.
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith(DISMISSAL_PREFIX)) this.dismissalExpiries.set(key, Number(localStorage.getItem(key)));
      }
    } catch {
      // Browser storage can be unavailable in restricted contexts.
    }

    this.pollTimer = setInterval(() => void this.refresh(), POLL_INTERVAL);
    void this.refresh();
  }

  // Keep the owner session and any visible grants while server discovery retries.
  setAvailable(available: boolean) {
    if (this.available === available || this.lifetime.signal.aborted) return;
    this.available = available;
    if (available) {
      if (this.pollTimer) void this.refresh();
      return;
    }

    this.connectionsVersion++;
    this.request?.abort();
    this.clearScheduled();
  }

  focus() {
    if (this.pollTimer && Date.now() - this.lastPoll >= 5 * 60_000) void this.refresh();
  }

  connectionsChanged() {
    this.connectionsVersion++;
    this.clearReminders();
    if (this.pollTimer) void this.refresh();
  }

  dismiss(event: CalendarEvent) {
    const key = calendarReminderKey(event);
    const storageKey = this.dismissalPrefix + key;
    const expiry = event.start + 60 * 60_000;

    this.dismissalExpiries.set(storageKey, expiry);
    try {
      localStorage.setItem(storageKey, String(expiry));
    } catch {
      // The current session still remembers the dismissal when storage is unavailable.
    }

    this.pending.delete(key);
    this.onDismiss(key);
  }

  async refresh() {
    if (!this.available || this.lifetime.signal.aborted) return;
    this.request?.abort();
    const request = new AbortController();

    this.request = request;
    this.lastPoll = Date.now();
    for (const [storageKey, expiry] of this.dismissalExpiries) {
      if (expiry > this.lastPoll) continue;
      this.dismissalExpiries.delete(storageKey);
      try {
        localStorage.removeItem(storageKey);
      } catch {
        // The next service start can retry when browser storage is available.
      }
    }

    try {
      const connections = await calendarConnections(this.workspaceId, request.signal);
      const responses = await Promise.allSettled(
        connections.map((connection) => upcomingEvents(this.workspaceId, connection, request.signal))
      );

      if (request.signal.aborted) return;
      const desired = new Map<string, CalendarEvent>();
      const failures = new Map<string, Set<string> | 'account'>();
      const unavailable = (event: CalendarEvent) => {
        const failure = failures.get(event.connectionId);

        return failure === 'account' || (event.calendarId && failure?.has(event.calendarId));
      };

      responses.forEach((response, index) => {
        if (response.status === 'rejected') {
          failures.set(connections[index].id, 'account');
          return;
        }

        failures.set(connections[index].id, response.value.failed);
        response.value.events.forEach((event) => {
          if (reminderWindowEnd(event) < Date.now()) return;
          mergeInvitation(desired, event);
        });
      });
      // Keep scheduled reminders during a transient provider failure; disconnected accounts are removed.
      for (const [key, { event }] of this.reminders) {
        if (!desired.has(key) && unavailable(event)) desired.set(key, event);
      }

      for (const [key, reminder] of this.reminders) {
        if (!desired.has(key)) {
          clearTimeout(reminder.timer);
          this.reminders.delete(key);
        }
      }

      for (const [key, event] of this.pending) {
        const latest = desired.get(key);

        if (latest && (
          invitationSource(latest) !== invitationSource(event) ||
          latest.seriesId !== event.seriesId ||
          JSON.stringify(latest.relatedSeries) !== JSON.stringify(event.relatedSeries)
        )) {
          // Keep the existing grant and notification. Only the copy used by
          // the visible reminder's Start action has changed.
          this.pending.set(key, latest);
          this.onReminder(latest, true);
        } else if (!latest && !unavailable(event)) {
          this.pending.delete(key);
          this.onDismiss(key);
        }
      }

      for (const event of desired.values()) this.schedule(event);
    } catch {
      /* Retry at the next poll or focus without turning network failures into notifications. */
    }
  }

  private schedule(event: CalendarEvent) {
    const key = calendarReminderKey(event);

    if (
      this.dismissalExpiries.has(this.dismissalPrefix + key) ||
      this.pending.has(key) ||
      reminderWindowEnd(event) < Date.now() ||
      this.lifetime.signal.aborted
    )
      return;
    const existing = this.reminders.get(key);

    if (existing) {
      existing.event = event;
      return;
    }

    const timer = setTimeout(
      () => void this.show(key),
      Math.max(0, event.start - CALENDAR_REMINDER_LEAD_MS - Date.now())
    );

    this.reminders.set(key, { event, timer });
  }

  private async show(key: string) {
    const scheduled = this.reminders.get(key);
    const version = this.connectionsVersion;

    if (!scheduled || this.lifetime.signal.aborted) return;
    this.reminders.delete(key);
    try {
      const event = await refreshInvitation(scheduled.event, this.lifetime.signal);

      if (
        !event ||
        this.lifetime.signal.aborted ||
        version !== this.connectionsVersion ||
        reminderWindowEnd(event) < Date.now()
      )
        return;
      if (event.start - CALENDAR_REMINDER_LEAD_MS > Date.now()) {
        this.schedule(event);
        return;
      }

      const currentKey = calendarReminderKey(event);
      const stale = () =>
        this.lifetime.signal.aborted ||
        version !== this.connectionsVersion ||
        reminderWindowEnd(event) < Date.now() ||
        this.pending.has(currentKey) ||
        this.dismissalExpiries.has(this.dismissalPrefix + currentKey) ||
        hasSavedDismissal(this.dismissalPrefix + currentKey);

      if (stale()) return;
      const coordinate = await shouldCoordinateMeeting(this.lifetime.signal);

      if (stale()) return;
      if (coordinate) {
        const decision = await coordinateMeeting(
          this.workspaceId,
          this.sessionId,
          { action: 'remind', occurrence_id: currentKey },
          this.lifetime.signal
        );

        if (stale()) return;

        if (decision.status !== 'granted') {
          // Desktop may have closed after its last heartbeat. Retry only within the reminder window.
          const wait = decision.status === 'busy' && decision.ttl_seconds ? decision.ttl_seconds * 1000 : 0;

          if (wait > 0 && Date.now() + wait < reminderWindowEnd(event) && !this.reminders.has(currentKey)) {
            const timer = setTimeout(() => void this.show(currentKey), wait);

            this.reminders.set(currentKey, { event, timer });
          }

          return;
        }
      }

      this.pending.set(currentKey, event);
      this.onReminder(event);
    } catch {
      /* A failed refresh must not launch a cancelled or inaccessible meeting. */
    }
  }

  private clearScheduled() {
    this.reminders.forEach(({ timer }) => clearTimeout(timer));
    this.reminders.clear();
  }

  private clearReminders() {
    this.clearScheduled();
    this.pending.forEach((_, key) => this.onDismiss(key));
    this.pending.clear();
  }

  dispose() {
    this.lifetime.abort();
    this.request?.abort();
    clearInterval(this.pollTimer);
    this.clearReminders();
  }
}
