import {
  DatabaseContainerCatalogEntry,
  getDatabaseContainerEntries,
  getWorkspaceDatabaseCatalog,
} from '@/application/services/domains/view';
import { AccessLevel, View, ViewLayout } from '@/application/types';
import { throwIfAborted } from '@/application/utils/shared-request';
import { isDashboardOwnedView, isDatabaseContainer, isEmbeddedView, isSpaceView } from '@/application/view-utils';

import {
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

function eligible(view: View) {
  return Boolean(
    view.view_id &&
      !view.is_locked &&
      (view.access_level === undefined || view.access_level >= AccessLevel.ReadAndWrite) &&
      !isEmbeddedView(view) &&
      !isDashboardOwnedView(view) &&
      !view.extra?.database_row_template &&
      !view.extra?.row_document
  );
}

function isRowTab(view: View) {
  return eligible(view) && !isDatabaseContainer(view) && !isSpaceView(view) && rowLayouts.has(view.layout);
}

// A database container owns navigation, not rows. Restrict the catalog hint
// to writable, visible children; a linked view elsewhere may have different access.
function meetingDatabaseTarget(view: View, preferred?: MeetingDestination, entry?: DatabaseContainerCatalogEntry) {
  if (!eligible(view) || isSpaceView(view)) return;
  if (entry && (entry.container.view_id !== view.view_id || entry.container.embedded || entry.container.dashboard_owner))
    return;
  const knownId = view.extra?.database_id || entry?.databaseId;

  if (entry && entry.databaseId !== knownId) return;
  if (!isDatabaseContainer(view)) {
    return isRowTab(view) && knownId ? { tab: view, databaseId: knownId } : undefined;
  }

  const primary = entry?.primaryView;
  const tabs = (view.children ?? []).filter(
    (child) =>
      isRowTab(child) &&
      (child.view_id !== primary?.view_id ||
        (!primary.embedded &&
          !primary.dashboard_owner &&
          (!primary.parent_view_id || primary.parent_view_id === view.view_id))) &&
      (!child.parent_view_id || child.parent_view_id === view.view_id) &&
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
  entry?: DatabaseContainerCatalogEntry
): MeetingDestination | undefined {
  const name = view.name.trim();

  if (!name) return;
  if (view.layout === ViewLayout.Document && !isDatabaseContainer(view)) {
    return eligible(view) ? { kind: 'page', id: view.view_id, name } : undefined;
  }

  const target = meetingDatabaseTarget(view, preferred, entry);

  if (target) return { kind: 'database', id: target.tab.view_id, name, databaseId: target.databaseId };
}

export async function meetingFilingView(
  workspaceId: string,
  view: View | null | undefined,
  destination: Exclude<MeetingDestination, { kind: 'privateSpace' }>
): Promise<View | undefined> {
  if (!view || view.view_id !== destination.id || (view.workspace_id && view.workspace_id !== workspaceId)) return;
  if (destination.kind === 'page')
    return sameMeetingDestination(destination, meetingDestinationForView(view)) ? view : undefined;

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

      if (tab && !tab.is_container && !tab.embedded && !tab.dashboard_owner && isRowTab(view)) return view;
      return;
    }

    entry = getDatabaseContainerEntries(catalog).find((item) => item.container.view_id === view.view_id);
  }

  const target = meetingDatabaseTarget(view, destination, entry);

  if (target?.databaseId !== destination.databaseId) return;
  if (target.tab.workspace_id && target.tab.workspace_id !== workspaceId) return;
  return target.tab;
}

export function resolveMeetingDestination(
  event: Pick<MeetingSource, 'connectionId' | 'seriesId'>,
  policy: MeetingDatabasePolicy | undefined,
  preferences?: MeetingPreferences
): MeetingDestination {
  const database =
    policy?.mode === 'database'
      ? { kind: 'database' as const, id: policy.view_id, databaseId: policy.database_id, name: '' }
      : undefined;

  if (database && policy?.mode === 'database' && policy.required_for_all) return database;
  // A failed read must not silently replace someone's private choice with a shared default.
  if (!preferences) return { kind: 'privateSpace' };
  const rule =
    event.seriesId &&
    preferences.filingRules.find((item) => item.connectionId === event.connectionId && item.seriesId === event.seriesId);

  return (rule && rule.destination) || preferences.defaultDestination || database || { kind: 'privateSpace' };
}

export async function loadMeetingDestination(event: MeetingSource, signal: AbortSignal) {
  const [policy, personal] = await Promise.all([
    getMeetingPolicy(event.workspaceId, signal),
    getMeetingSettings(event.workspaceId, signal).catch(() => undefined),
  ]);

  throwIfAborted(signal);
  return resolveMeetingDestination(event, policy, personal?.preferences);
}

export function sameMeetingDestination(left: MeetingDestination, right?: MeetingDestination) {
  if (!right || left.kind !== right.kind) return false;
  if (left.kind === 'privateSpace' || right.kind === 'privateSpace') return true;
  if (left.id !== right.id) return false;
  return left.kind !== 'database' || (right.kind === 'database' && left.databaseId === right.databaseId);
}
