import { notifyConnectionsChanged } from './connection-events';

import type { ConnectedCalendar } from './types';

type Choice = Pick<ConnectedCalendar, 'id' | 'is_primary'>;

// Connection UUIDs identify the account in this workspace. Persist only opaque
// IDs and the primary flag needed for backwards-compatible Google series keys.
function selectionKey(workspace: string, connection: string) {
  return `af-calendar-selection:${workspace}:${connection}`;
}

export function defaultCalendars(calendars: ConnectedCalendar[]) {
  const primary = calendars.filter((calendar) => calendar.is_primary);

  // CalDAV may not identify a primary calendar.
  return primary.length ? primary : calendars;
}

export function selectedCalendars(workspace: string, connection: string): Choice[] | undefined {
  const value = localStorage.getItem(selectionKey(workspace, connection));

  if (value === null) return;
  const selection: unknown = JSON.parse(value);

  if (
    !Array.isArray(selection) ||
    !selection.every((entry) => typeof entry?.id === 'string' && entry.id && typeof entry.is_primary === 'boolean')
  )
    throw new Error('Invalid calendar selection');

  return selection;
}

export function saveCalendars(workspace: string, connection: string, selected: ConnectedCalendar[]) {
  // An explicit empty list turns off reminders and upcoming events for this account.
  localStorage.setItem(
    selectionKey(workspace, connection),
    JSON.stringify(selected.map(({ id, is_primary }) => ({ id, is_primary })))
  );
  notifyConnectionsChanged(workspace);
}

export function forgetCalendars(workspace: string, connection: string) {
  try {
    localStorage.removeItem(selectionKey(workspace, connection));
  } catch {
    // Disconnecting still succeeds when this browser has disabled storage.
  }
}
