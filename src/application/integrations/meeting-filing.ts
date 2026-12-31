import {
  databaseRowDestinationForView,
  databaseRowView,
  isWritableDestination,
} from '@/application/database-row-destination';
import type { DatabaseContainerCatalogEntry } from '@/application/services/domains/view';
import { View, ViewLayout } from '@/application/types';
import { throwIfAborted } from '@/application/utils/shared-request';
import { isDatabaseContainer, isEmbeddedView } from '@/application/view-utils';
import { getServerInfoSnapshot } from '@/utils/server-info';

import {
  ensureDefaultMeetingDatabase,
  getMeetingPolicy,
  getMeetingSettings,
  MeetingDatabasePolicy,
  MeetingDestination,
  MeetingPreferences,
} from './meeting-settings';

import type { MeetingSource } from './meeting-page-payload';

export type MeetingDestinationPurpose = 'file' | 'move';

export function meetingDestinationForView(
  view: View,
  preferred?: MeetingDestination,
  entry?: DatabaseContainerCatalogEntry,
  purpose: MeetingDestinationPurpose = 'file'
): MeetingDestination | undefined {
  if (view.layout === ViewLayout.Document && !isDatabaseContainer(view)) {
    const name = view.name.trim();

    if (purpose === 'file' && name && !isEmbeddedView(view) && isWritableDestination(view)) {
      return { kind: 'page', id: view.view_id, name };
    }

    return;
  }

  const target = databaseRowDestinationForView(view, entry, preferred?.kind === 'database' ? preferred : undefined);

  if (target) return { kind: 'database', ...target };
}

export async function meetingFilingView(
  workspaceId: string,
  view: View | null | undefined,
  destination: Exclude<MeetingDestination, { kind: 'privateSpace' }>
): Promise<View | undefined> {
  if (destination.kind === 'page') {
    if (!view || view.view_id !== destination.id || (view.workspace_id && view.workspace_id !== workspaceId)) return;
    return sameMeetingDestination(destination, meetingDestinationForView(view)) ? view : undefined;
  }

  return databaseRowView(workspaceId, view, destination);
}

export { databaseRowView as meetingDatabaseView };

type FilingSource = Pick<MeetingSource, 'connectionId' | 'seriesId' | 'relatedSeries' | 'calendarReadIncomplete'>;

function seriesDestination(event: FilingSource, preferences: MeetingPreferences): MeetingDestination | undefined {
  const matches = preferences.filingRules.filter(({ connectionId, seriesId }) =>
    (event.connectionId === connectionId && event.seriesId === seriesId) ||
    event.relatedSeries?.some((item) => item.connectionId === connectionId && item.seriesId === seriesId)
  );
  const first = matches[0]?.destination;

  // Conflicting personal rules must never choose a shared destination by
  // calendar response order. Mandatory workspace filing is checked first.
  if (first && matches.some((rule) => !sameMeetingDestination(first, rule.destination))) return { kind: 'privateSpace' };
  return first;
}

export function resolveMeetingDestination(
  event: FilingSource,
  policy: MeetingDatabasePolicy | undefined,
  preferences?: MeetingPreferences
): MeetingDestination {
  const database =
    policy?.mode === 'database'
      ? { kind: 'database' as const, id: policy.view_id, databaseId: policy.database_id, name: '' }
      : undefined;

  if (database && policy?.mode === 'database' && policy.required_for_all) return database;
  // A failed read must not silently replace someone's private choice with a shared default.
  if (!preferences || event.calendarReadIncomplete) return { kind: 'privateSpace' };
  return seriesDestination(event, preferences) ?? preferences.defaultDestination ?? database ?? { kind: 'privateSpace' };
}

export async function loadMeetingDestination(event: MeetingSource, signal: AbortSignal, setup = false) {
  // The Grid's New meeting action files into the open database. Mandatory
  // workspace policy still takes precedence, including on the pre-write check.
  if ('grid' in event && event.grid) {
    const policy = await getMeetingPolicy(event.workspaceId, signal);

    throwIfAborted(signal);
    return policy?.mode === 'database' && policy.required_for_all
      ? resolveMeetingDestination(event, policy)
      : event.grid;
  }

  const [policy, personal] = await Promise.all([
    getMeetingPolicy(event.workspaceId, signal),
    getMeetingSettings(event.workspaceId, signal).catch(() => undefined),
  ]);

  throwIfAborted(signal);
  const preferences = personal?.preferences;

  if (
    setup &&
    !event.calendarReadIncomplete &&
    preferences &&
    !preferences.defaultDestination &&
    !seriesDestination(event, preferences) &&
    policy?.mode === 'disabled' &&
    getServerInfoSnapshot().info?.supports_meeting_grid === true
  ) {
    await ensureDefaultMeetingDatabase(event.workspaceId, signal);
    throwIfAborted(signal);
    // Always read both again. Another client can win the race, including with a
    // mandatory workspace destination. Don't fall through to a loose page here.
    const [current, saved] = await Promise.all([
      getMeetingPolicy(event.workspaceId, signal),
      getMeetingSettings(event.workspaceId, signal),
    ]);

    throwIfAborted(signal);
    if (!saved || !current || (current.mode === 'disabled' && !saved.preferences.defaultDestination)) {
      throw new Error('Meeting destination unavailable after setup');
    }

    return resolveMeetingDestination(event, current, saved.preferences);
  }

  return resolveMeetingDestination(event, policy, preferences);
}

export function sameMeetingDestination(left: MeetingDestination, right?: MeetingDestination) {
  if (!right || left.kind !== right.kind) return false;
  if (left.kind === 'privateSpace' || right.kind === 'privateSpace') return true;
  if (left.id !== right.id) return false;
  return left.kind !== 'database' || (right.kind === 'database' && left.databaseId === right.databaseId);
}
