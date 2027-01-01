import { parseDashboardOwner } from '@/application/database-yjs/dashboard-owned-views';
import { db } from '@/application/db';
import { WorkspaceDatabaseCatalogRecord } from '@/application/db/tables/workspace_database_catalog';
import { WorkspaceDatabaseViewItem, WorkspaceDatabaseWithViews } from '@/application/services/services.type';
import { EventType, on } from '@/application/session/event';
import { getTokenParsed } from '@/application/session/token';
import { View, ViewLayout } from '@/application/types';
import { isDashboardOwnedView } from '@/application/view-utils';
import { Log } from '@/utils/log';

import { listWorkspaceDatabases } from './http/view-api';
import { getCachedWorkspaceViewMetadata } from './workspace-view-metadata';

const ANONYMOUS_CATALOG_SCOPE = 'anonymous';
const refreshRequests = new Map<string, Promise<WorkspaceDatabaseWithViews[]>>();
const successfulRefreshes = new Map<string, WorkspaceDatabaseWithViews[]>();
const catalogGenerations = new Map<string, number>();
const catalogSnapshotRevisions = new Map<string, number>();
const invalidatedCatalogs = new Set<string>();
const catalogListeners = new Set<() => void>();
let sessionGeneration = 0;

on(EventType.SESSION_INVALID, () => {
  sessionGeneration += 1;
  refreshRequests.clear();
  successfulRefreshes.clear();
  catalogGenerations.clear();
  catalogSnapshotRevisions.clear();
  invalidatedCatalogs.clear();
  catalogListeners.forEach((listener) => listener());
});

function currentUserId(): string | undefined {
  return getTokenParsed()?.user?.id;
}

function requestKey(userId: string | undefined, workspaceId: string): string {
  return `${userId ?? ANONYMOUS_CATALOG_SCOPE}:${workspaceId}`;
}

function getSuccessfulRefresh(userId: string | undefined, workspaceId: string) {
  return successfulRefreshes.get(requestKey(userId, workspaceId));
}

/** Return the current in-memory catalog object without reading disk or network. */
export function getCachedWorkspaceDatabaseCatalog(workspaceId: string): WorkspaceDatabaseWithViews[] | undefined {
  return getSuccessfulRefresh(currentUserId(), workspaceId);
}

/** Stable primitive used by external-store consumers, including empty snapshots. */
export function getWorkspaceDatabaseCatalogRevision(workspaceId: string): string {
  const key = requestKey(currentUserId(), workspaceId);

  return `${sessionGeneration}:${catalogSnapshotRevisions.get(key) ?? 0}`;
}

export function subscribeWorkspaceDatabaseCatalog(listener: () => void): () => void {
  catalogListeners.add(listener);
  return () => {
    catalogListeners.delete(listener);
  };
}

function sessionChangedError(): DOMException {
  return new DOMException('The workspace database catalog request was superseded by a session change', 'AbortError');
}

function isSameSession(requestSessionGeneration: number, userId: string | undefined): boolean {
  return sessionGeneration === requestSessionGeneration && currentUserId() === userId;
}

/** Mark the shared snapshot stale after a remote or local catalog mutation. */
export function invalidateWorkspaceDatabaseCatalog(workspaceId: string): void {
  const key = requestKey(currentUserId(), workspaceId);

  catalogGenerations.set(key, (catalogGenerations.get(key) ?? 0) + 1);
  invalidatedCatalogs.add(key);
  successfulRefreshes.delete(key);
  // A response started before the invalidation must not be shared by the next
  // reader. Its captured generation also prevents it from repopulating the
  // memory or IndexedDB snapshots when it eventually settles.
  refreshRequests.delete(key);
  catalogSnapshotRevisions.set(key, (catalogSnapshotRevisions.get(key) ?? 0) + 1);
  catalogListeners.forEach((listener) => listener());
}

function catalogRecords(
  userId: string,
  workspaceId: string,
  databases: WorkspaceDatabaseWithViews[]
): WorkspaceDatabaseCatalogRecord[] {
  const updatedAt = Date.now();

  return databases.flatMap((database, databaseOrder) =>
    database.views.map((view, viewOrder) => ({
      user_id: userId,
      workspace_id: workspaceId,
      database_id: database.database_id,
      view_id: view.view_id,
      database_order: databaseOrder,
      view_order: viewOrder,
      view,
      updated_at: updatedAt,
    }))
  );
}

async function replaceCachedCatalog(
  userId: string,
  workspaceId: string,
  databases: WorkspaceDatabaseWithViews[],
  isCurrent: () => boolean
): Promise<void> {
  const records = catalogRecords(userId, workspaceId, databases);

  await db.transaction('rw', db.workspace_database_catalog, async () => {
    if (!isCurrent()) return;

    await db.workspace_database_catalog.where('[user_id+workspace_id]').equals([userId, workspaceId]).delete();

    if (records.length > 0 && isCurrent()) {
      await db.workspace_database_catalog.bulkPut(records);
    }
  });
}

async function cachedViewRecord(
  userId: string | undefined,
  workspaceId: string,
  viewId: string
): Promise<WorkspaceDatabaseCatalogRecord | undefined> {
  if (!userId) return undefined;

  try {
    return await db.workspace_database_catalog.get([userId, workspaceId, viewId]);
  } catch (error) {
    Log.warn('[WorkspaceDatabaseCatalog] failed to read a view mapping from IndexedDB', {
      userId,
      workspaceId,
      viewId,
      error,
    });
    return undefined;
  }
}

async function cachedDatabaseRecords(
  userId: string | undefined,
  workspaceId: string,
  databaseId: string
): Promise<WorkspaceDatabaseCatalogRecord[]> {
  if (!userId) return [];

  try {
    return await db.workspace_database_catalog
      .where('[user_id+workspace_id+database_id]')
      .equals([userId, workspaceId, databaseId])
      .toArray();
  } catch (error) {
    Log.warn('[WorkspaceDatabaseCatalog] failed to read database mappings from IndexedDB', {
      userId,
      workspaceId,
      databaseId,
      error,
    });
    return [];
  }
}

function parseCatalogExtra(extra: unknown): Record<string, unknown> | undefined {
  if (typeof extra === 'string') {
    try {
      const parsed: unknown = JSON.parse(extra);

      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : undefined;
    } catch {
      return undefined;
    }
  }

  return extra && typeof extra === 'object' ? (extra as Record<string, unknown>) : undefined;
}

/**
 * Read a view's dashboard owner (WP05 §1.1) from the catalog item itself or
 * from a projected folder `extra` (an object or its JSON string). The server
 * does not send it yet; parsing it now lets owned views be told apart as soon
 * as it does. Items without an owner are returned unchanged.
 */
export function parseWorkspaceDatabaseViewItem(
  view: WorkspaceDatabaseViewItem & { extra?: unknown }
): WorkspaceDatabaseViewItem {
  const owner =
    parseDashboardOwner(view.dashboard_owner) ?? parseDashboardOwner(parseCatalogExtra(view.extra)?.dashboard_owner);

  return owner === null || owner === view.dashboard_owner ? view : { ...view, dashboard_owner: owner };
}

function parseWorkspaceDatabases(databases: WorkspaceDatabaseWithViews[]): WorkspaceDatabaseWithViews[] {
  return databases.map((database) => {
    const views = database.views.map(parseWorkspaceDatabaseViewItem);

    return views.every((view, index) => view === database.views[index]) ? database : { ...database, views };
  });
}

export function getDatabaseContainerView(database: WorkspaceDatabaseWithViews): WorkspaceDatabaseViewItem | undefined {
  return database.views.find((view) => view.is_container);
}

/**
 * Whether the loaded pages know a view as the view of a dashboard widget. The
 * catalog itself only tells it when the server sends `dashboard_owner`.
 */
export type IsWidgetView = (viewId: string) => boolean;

// A dashboard shows other views and has no rows of its own, so, as on desktop,
// it never becomes the view that relations or linked databases target.
function isQueryableDatabaseView(view: WorkspaceDatabaseViewItem): boolean {
  return !view.is_container && Number(view.layout) !== ViewLayout.Dashboard;
}

function findQueryableView(
  database: WorkspaceDatabaseWithViews,
  isListed: (view: WorkspaceDatabaseViewItem) => boolean = () => true
): WorkspaceDatabaseViewItem | undefined {
  const matches = (view: WorkspaceDatabaseViewItem) => isQueryableDatabaseView(view) && isListed(view);

  return database.views.find((view) => !view.embedded && matches(view)) ?? database.views.find(matches);
}

/** The view of a widget goes away with its widget, so it never stands for the database when a tab can. */
function listedBy(isWidgetView?: IsWidgetView) {
  return (view: WorkspaceDatabaseViewItem) => !view.dashboard_owner && !isWidgetView?.(view.view_id);
}

export function getDatabasePrimaryView(
  database: WorkspaceDatabaseWithViews,
  isWidgetView?: IsWidgetView
): WorkspaceDatabaseViewItem | undefined {
  return findQueryableView(database, listedBy(isWidgetView)) ?? findQueryableView(database);
}

/** Like desktop's `default_view_id`: a dashboard-only database still resolves to a view. */
function getDatabaseDefaultView(
  database: WorkspaceDatabaseWithViews,
  workspaceId: string
): WorkspaceDatabaseViewItem | undefined {
  const isListed = listedBy((viewId) => isDashboardOwnedView(getCachedWorkspaceViewMetadata(workspaceId, viewId)));

  return (
    findQueryableView(database, isListed) ??
    database.views.find((view) => !view.is_container && isListed(view)) ??
    database.views.find((view) => !view.is_container)
  );
}

export interface DatabaseContainerCatalogEntry {
  databaseId: string;
  container: WorkspaceDatabaseViewItem;
  primaryView: WorkspaceDatabaseViewItem;
}

/** Return one selectable entry per database, optionally including legacy standalone views. */
export function getDatabaseContainerEntries(
  databases: WorkspaceDatabaseWithViews[],
  { includeStandalone = false, isWidgetView }: { includeStandalone?: boolean; isWidgetView?: IsWidgetView } = {}
): DatabaseContainerCatalogEntry[] {
  const isListed = listedBy(isWidgetView);

  return databases.flatMap((database) => {
    const primaryView = getDatabasePrimaryView(database, isWidgetView);
    const container =
      getDatabaseContainerView(database) ??
      (includeStandalone && primaryView && !primaryView.embedded && isListed(primaryView) ? primaryView : undefined);

    return container && primaryView ? [{ databaseId: database.database_id, container, primaryView }] : [];
  });
}

export function databaseCatalogViewToView(databaseId: string, view: WorkspaceDatabaseViewItem): View {
  return {
    view_id: view.view_id,
    name: view.name,
    icon: view.icon,
    layout: view.layout,
    extra: {
      database_id: databaseId,
      embedded: view.embedded,
      is_database_container: view.is_container,
      is_space: false,
      ...(view.is_container && view.database_kind ? { database_kind: view.database_kind } : {}),
      ...(view.dashboard_owner ? { dashboard_owner: view.dashboard_owner } : {}),
    },
    children: [],
    is_published: false,
    is_private: false,
    parent_view_id: view.parent_view_id ?? undefined,
  };
}

/**
 * Refresh the complete server catalog and atomically replace its IndexedDB
 * snapshot. Web has no offline database creation, so the server response is
 * authoritative; local data is only a lookup cache and is never merged into it.
 */
export async function refreshWorkspaceDatabaseCatalog(workspaceId: string): Promise<WorkspaceDatabaseWithViews[]> {
  const userId = currentUserId();
  const key = requestKey(userId, workspaceId);
  const requestSessionGeneration = sessionGeneration;
  const requestCatalogGeneration = catalogGenerations.get(key) ?? 0;
  const pending = refreshRequests.get(key);

  if (pending) return pending;

  const request = (async () => {
    const isSessionCurrent = () => isSameSession(requestSessionGeneration, userId);
    const isCurrent = () => isSessionCurrent() && (catalogGenerations.get(key) ?? 0) === requestCatalogGeneration;
    const useReplacementCatalog = () => {
      // Catalog invalidations within the same signed-in session may join the
      // replacement request. A session transition belongs to a different
      // principal, so the old caller must terminate instead of starting or
      // receiving a request under the new session.
      if (!isSessionCurrent()) throw sessionChangedError();
      return getWorkspaceDatabaseCatalog(workspaceId);
    };

    let databases: WorkspaceDatabaseWithViews[];

    try {
      databases = parseWorkspaceDatabases(await listWorkspaceDatabases(workspaceId));
    } catch (error) {
      if (!isCurrent()) return useReplacementCatalog();
      throw error;
    }

    if (!isCurrent()) return useReplacementCatalog();

    if (userId) {
      try {
        await replaceCachedCatalog(userId, workspaceId, databases, isCurrent);
      } catch (error) {
        if (!isCurrent()) return useReplacementCatalog();
        // IndexedDB is an optimization. Browser storage failures must not hide
        // a successful authoritative response from the caller.
        Log.warn('[WorkspaceDatabaseCatalog] failed to persist the server catalog', {
          userId,
          workspaceId,
          error,
        });
      }
    }

    // Persistence is asynchronous; re-check after it settles so an
    // invalidation that arrived mid-transaction cannot publish the old list.
    if (!isCurrent()) return useReplacementCatalog();

    // Keep the complete successful response so every workspace consumer shares
    // positive and negative lookup results. IndexedDB stores positive view
    // mappings, but cannot represent that a database or view was absent from a
    // catalog snapshot. Explicit refreshes replace this object atomically.
    successfulRefreshes.set(key, databases);
    invalidatedCatalogs.delete(key);
    catalogSnapshotRevisions.set(key, (catalogSnapshotRevisions.get(key) ?? 0) + 1);
    catalogListeners.forEach((listener) => listener());

    return databases;
  })();

  refreshRequests.set(key, request);

  try {
    return await request;
  } finally {
    if (refreshRequests.get(key) === request) {
      refreshRequests.delete(key);
    }
  }
}

/**
 * Return the shared workspace catalog snapshot, refreshing it only when no
 * successful snapshot exists. Every consumer receives the same array object,
 * so relation cells, property menus, and linked-database pickers do not independently
 * request the workspace-wide list. Call `refreshWorkspaceDatabaseCatalog`
 * explicitly after a catalog-changing mutation or permission change.
 */
export async function getWorkspaceDatabaseCatalog(workspaceId: string): Promise<WorkspaceDatabaseWithViews[]> {
  return getSuccessfulRefresh(currentUserId(), workspaceId) ?? refreshWorkspaceDatabaseCatalog(workspaceId);
}

/** Resolve a database ID from the shared snapshot or its positive disk cache. */
export async function getDatabaseIdFromWorkspaceCatalog(workspaceId: string, viewId: string): Promise<string | null> {
  const userId = currentUserId();
  const key = requestKey(userId, workspaceId);
  const requestSessionGeneration = sessionGeneration;
  const requestCatalogGeneration = catalogGenerations.get(key) ?? 0;
  const catalogSnapshot = getSuccessfulRefresh(userId, workspaceId);

  if (catalogSnapshot) {
    return (
      catalogSnapshot.find((database) => database.views.some((view) => view.view_id === viewId))?.database_id ?? null
    );
  }

  const cached = invalidatedCatalogs.has(key) ? undefined : await cachedViewRecord(userId, workspaceId, viewId);

  if (!isSameSession(requestSessionGeneration, userId)) throw sessionChangedError();

  const cachedMappingIsCurrent =
    !invalidatedCatalogs.has(key) && (catalogGenerations.get(key) ?? 0) === requestCatalogGeneration;

  if (cached && cachedMappingIsCurrent) return cached.database_id;

  const databases = await getWorkspaceDatabaseCatalog(workspaceId);

  if (!isSameSession(requestSessionGeneration, userId)) throw sessionChangedError();

  return databases.find((database) => database.views.some((view) => view.view_id === viewId))?.database_id ?? null;
}

/** The list can be older than the deletion of `goneViewId`, so this view is left out. */
function findDefaultViewId(
  databases: WorkspaceDatabaseWithViews[],
  workspaceId: string,
  databaseId: string,
  goneViewId?: string
): string | null {
  const database = databases.find((entry) => entry.database_id === databaseId);

  if (!database) return null;
  const views = database.views.filter((view) => view.view_id !== goneViewId);

  return getDatabaseDefaultView({ ...database, views }, workspaceId)?.view_id ?? null;
}

/**
 * Resolve the primary, non-container view used to open a database. The disk cache is outdated when
 * it still names `goneViewId`, a view that the server does not know any more.
 */
export async function getViewIdFromWorkspaceCatalog(
  workspaceId: string,
  databaseId: string,
  goneViewId?: string
): Promise<string | null> {
  const userId = currentUserId();
  const key = requestKey(userId, workspaceId);
  const requestSessionGeneration = sessionGeneration;
  const requestCatalogGeneration = catalogGenerations.get(key) ?? 0;
  const catalogSnapshot = getSuccessfulRefresh(userId, workspaceId);

  if (catalogSnapshot) return findDefaultViewId(catalogSnapshot, workspaceId, databaseId, goneViewId);

  const cached = invalidatedCatalogs.has(key) ? [] : await cachedDatabaseRecords(userId, workspaceId, databaseId);

  if (!isSameSession(requestSessionGeneration, userId)) throw sessionChangedError();

  const cachedMappingIsCurrent =
    !invalidatedCatalogs.has(key) &&
    (catalogGenerations.get(key) ?? 0) === requestCatalogGeneration &&
    !cached.some(({ view }) => view.view_id === goneViewId);

  if (cached.length > 0 && cachedMappingIsCurrent) {
    const cachedDatabase: WorkspaceDatabaseWithViews = {
      database_id: databaseId,
      views: cached.sort((left, right) => left.view_order - right.view_order).map((record) => record.view),
    };
    const cachedView = getDatabaseDefaultView(cachedDatabase, workspaceId);

    if (cachedView) return cachedView.view_id;
  }

  const databases = await getWorkspaceDatabaseCatalog(workspaceId);

  if (!isSameSession(requestSessionGeneration, userId)) throw sessionChangedError();
  return findDefaultViewId(databases, workspaceId, databaseId, goneViewId);
}
