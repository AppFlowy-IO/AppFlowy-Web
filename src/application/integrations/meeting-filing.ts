import {
  DatabaseContainerCatalogEntry,
  getDatabaseContainerEntries,
  getWorkspaceDatabaseCatalog,
} from '@/application/services/domains/view';
import { AccessLevel, View, ViewLayout } from '@/application/types';
import { throwIfAborted } from '@/application/utils/shared-request';
import { isDashboardOwnedView, isDatabaseContainer, isEmbeddedView, isSpaceView } from '@/application/view-utils';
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

const rowLayouts = new Set([
  ViewLayout.Grid,
  ViewLayout.Board,
  ViewLayout.List,
  ViewLayout.Calendar,
  ViewLayout.Gallery,
  ViewLayout.Timeline,
  ViewLayout.Feed,
]);

export type MeetingDestinationPurpose = 'file' | 'open';

function eligible(view: View, purpose: MeetingDestinationPurpose) {
  const minimum = purpose === 'open' ? AccessLevel.ReadOnly : AccessLevel.ReadAndWrite;

  return Boolean(
    view.view_id &&
      (purpose === 'open' || !view.is_locked) &&
      (view.access_level === undefined || view.access_level >= minimum) &&
      !isDashboardOwnedView(view) &&
      !view.extra?.linked_dashboard_source &&
      !view.extra?.database_row_template &&
      !view.extra?.row_document
  );
}

/** Reuse filing eligibility for follow-up parents and exclude deleted locations. */
export function isWritableDestination(view: View) {
  return !view.deleted_at && eligible(view, 'file');
}

function isRowTab(view: View, purpose: MeetingDestinationPurpose) {
  return eligible(view, purpose) && !isDatabaseContainer(view) && !isSpaceView(view) && rowLayouts.has(view.layout);
}

// Check both the folder and its own tab. A linked view elsewhere can have
// different access, and only filing requires a writable, unlocked destination.
function meetingDatabaseTarget(
  view: View,
  purpose: MeetingDestinationPurpose,
  preferred?: MeetingDestination,
  entry?: DatabaseContainerCatalogEntry
) {
  if (!eligible(view, purpose) || isSpaceView(view)) return;
  if (entry && (entry.container.view_id !== view.view_id || entry.container.dashboard_owner)) return;
  const knownId = view.extra?.database_id || entry?.databaseId;

  if (entry && entry.databaseId !== knownId) return;
  if (!isDatabaseContainer(view)) {
    return isRowTab(view, purpose) && knownId ? { tab: view, databaseId: knownId } : undefined;
  }

  const primary = entry?.primaryView;
  const tabs = (view.children ?? []).filter(
    (child) =>
      isRowTab(child, purpose) &&
      (child.view_id !== primary?.view_id ||
        (!primary.dashboard_owner && (!primary.parent_view_id || primary.parent_view_id === view.view_id))) &&
      (child.parent_view_id ? child.parent_view_id === view.view_id : !isEmbeddedView(child)) &&
      (!child.workspace_id || !view.workspace_id || child.workspace_id === view.workspace_id)
  );
  const databaseId = knownId || tabs.find((child) => child.extra?.database_id)?.extra?.database_id;

  if (
    !databaseId ||
    (!knownId && tabs.some((child) => child.extra?.database_id && child.extra.database_id !== databaseId))
  )
    return;
  const matches = tabs.filter((child) =>
    child.extra?.database_id ? child.extra.database_id === databaseId : child.view_id === primary?.view_id
  );
  const saved = preferred?.kind === 'database' && preferred.databaseId === databaseId ? preferred.id : undefined;
  const tab =
    matches.find((child) => child.view_id === saved) ??
    matches.find((child) => child.view_id === primary?.view_id) ??
    matches[0];

  if (tab) return { tab, databaseId };
}

export function meetingDestinationForView(
  view: View,
  preferred?: MeetingDestination,
  entry?: DatabaseContainerCatalogEntry,
  purpose: MeetingDestinationPurpose = 'file'
): MeetingDestination | undefined {
  const name = view.name.trim();

  // A document-owned database and its row tabs are all marked embedded.
  // Offer the container once, but allow filing into the exact saved tab below.
  if (!name || (isEmbeddedView(view) && !isDatabaseContainer(view))) return;
  if (view.layout === ViewLayout.Document && !isDatabaseContainer(view)) {
    return purpose === 'file' && eligible(view, purpose) ? { kind: 'page', id: view.view_id, name } : undefined;
  }

  const target = meetingDatabaseTarget(view, purpose, preferred, entry);

  if (target) return { kind: 'database', id: target.tab.view_id, name, databaseId: target.databaseId };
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

  return meetingDatabaseView(workspaceId, view, destination, 'file');
}

export async function meetingDatabaseView(
  workspaceId: string,
  view: View | null | undefined,
  destination: Extract<MeetingDestination, { kind: 'database' }>,
  purpose: MeetingDestinationPurpose
): Promise<View | undefined> {
  if (!view || view.view_id !== destination.id || (view.workspace_id && view.workspace_id !== workspaceId)) return;
  let entry: DatabaseContainerCatalogEntry | undefined;

  // Older saved rules name the folder container, and some legacy tabs lack
  // database_id. Catalog metadata never grants access to a missing folder view.
  if (isDatabaseContainer(view) || !view.extra?.database_id) {
    const catalog = await getWorkspaceDatabaseCatalog(workspaceId).catch((error: unknown) => {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      return [];
    });
    const database = catalog.find((item) => item.database_id === destination.databaseId);

    if (database && !isDatabaseContainer(view)) {
      const tab = database.views.find((item) => item.view_id === view.view_id);

      if (tab && !tab.is_container && !tab.dashboard_owner && isRowTab(view, purpose)) return view;
      return;
    }

    entry = getDatabaseContainerEntries(catalog).find((item) => item.container.view_id === view.view_id);
  }

  const target = meetingDatabaseTarget(view, purpose, destination, entry);

  if (target?.databaseId !== destination.databaseId) return;
  if (target.tab.workspace_id && target.tab.workspace_id !== workspaceId) return;
  return target.tab;
}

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
