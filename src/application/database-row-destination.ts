import {
  type DatabaseContainerCatalogEntry,
  databaseCatalogViewToView,
  getDatabaseContainerEntries,
  getWorkspaceDatabaseCatalog,
} from '@/application/services/domains/view';
import type { WorkspaceDatabaseWithViews } from '@/application/services/services.type';
import { AccessLevel, type LoadViewMeta, View, ViewLayout } from '@/application/types';
import { isDashboardOwnedView, isDatabaseContainer, isEmbeddedView, isSpaceView } from '@/application/view-utils';

export interface DatabaseRowDestination {
  /** The concrete row tab inside the named database container. */
  id: string;
  databaseId: string;
  name: string;
}

const rowLayouts = new Set([
  ViewLayout.Grid,
  ViewLayout.Board,
  ViewLayout.List,
  ViewLayout.Calendar,
  ViewLayout.Gallery,
  ViewLayout.Timeline,
  ViewLayout.Feed,
]);

// Legacy tabs can omit database_id, so the catalog primary used to confirm
// membership must itself be a row tab, even in a chart-first database.
function rowContainerEntries(databases: WorkspaceDatabaseWithViews[]) {
  return getDatabaseContainerEntries(
    databases.map(({ database_id, views }) => ({
      database_id,
      views: views.filter((tab) => tab.is_container || (rowLayouts.has(tab.layout) && !tab.dashboard_owner)),
    })),
    { includeStandalone: true }
  );
}

export function isWritableDestination(view: View) {
  return Boolean(
    view.view_id &&
      !view.is_locked &&
      !view.deleted_at &&
      (view.access_level === undefined || view.access_level >= AccessLevel.ReadAndWrite) &&
      !isDashboardOwnedView(view) &&
      !view.extra?.linked_dashboard_source &&
      !view.extra?.database_row_template &&
      !view.extra?.row_document
  );
}

function isRowTab(view: View) {
  return isWritableDestination(view) && !isDatabaseContainer(view) && !isSpaceView(view) && rowLayouts.has(view.layout);
}

// Check both the folder and its own tab. A linked view elsewhere can have
// different access, and moves and filing require a writable, unlocked destination.
function databaseTarget(view: View, preferred?: DatabaseRowDestination, entry?: DatabaseContainerCatalogEntry) {
  if (!isWritableDestination(view) || isSpaceView(view)) return;
  if (entry && (entry.container.view_id !== view.view_id || entry.container.dashboard_owner)) return;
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
  const saved = preferred?.databaseId === databaseId ? preferred.id : undefined;
  const tab =
    matches.find((child) => child.view_id === saved) ??
    matches.find((child) => child.view_id === primary?.view_id) ??
    matches[0];

  if (tab) return { tab, databaseId };
}

export function databaseRowDestinationForView(
  view: View,
  entry?: DatabaseContainerCatalogEntry,
  preferred?: DatabaseRowDestination
): DatabaseRowDestination | undefined {
  const name = view.name.trim();

  // A document-owned database and its row tabs are all marked embedded.
  // Offer the container once, but allow opening the exact saved tab below.
  if (!name || (isEmbeddedView(view) && !isDatabaseContainer(view))) return;
  const target = databaseTarget(view, preferred, entry);

  if (target) return { id: target.tab.view_id, name, databaseId: target.databaseId };
}

export async function databaseRowView(
  workspaceId: string,
  view: View | null | undefined,
  destination: DatabaseRowDestination,
  viewId = destination.id
): Promise<View | undefined> {
  if (!view || view.view_id !== viewId || (view.workspace_id && view.workspace_id !== workspaceId)) return;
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

      if (tab && !tab.is_container && !tab.dashboard_owner && isRowTab(view)) return view;
      return;
    }

    entry = rowContainerEntries(catalog).find((item) => item.container.view_id === view.view_id);
  }

  const target = databaseTarget(view, destination, entry);

  if (target?.databaseId !== destination.databaseId) return;
  if (target.tab.workspace_id && target.tab.workspace_id !== workspaceId) return;
  return target.tab;
}

export interface DatabaseChoice<T extends DatabaseRowDestination> {
  item: T;
  containerId?: string;
  display: View;
  path: string;
  label: string;
  fromCatalog: boolean;
}

// A catalog entry can outlive a move, lock, or permission change. Refresh
// the folder and its exact tab independently before handing off a selection.
export async function verifyDatabaseChoice(
  workspaceId: string,
  loadViewMeta: LoadViewMeta,
  { item, containerId }: DatabaseChoice<DatabaseRowDestination>
) {
  const ids = containerId ? [containerId, item.id] : [item.id];
  const tabs = await Promise.all(
    ids.map(async (id) => {
      const meta = await loadViewMeta(id, undefined, { authoritative: true });

      return databaseRowView(workspaceId, meta, item, id);
    })
  );

  return tabs.every(
    (tab) => tab?.view_id === item.id && (!containerId || !tab.parent_view_id || tab.parent_view_id === containerId)
  );
}

export type ResolveDatabaseChoice<T extends DatabaseRowDestination> = (
  view: View,
  entry: DatabaseContainerCatalogEntry | undefined,
  containerId: string | undefined
) => T | undefined;

/** An unloaded or collapsed branch still has entries in the workspace catalog.
 * Loaded outline metadata takes precedence, especially permissions and locks. */
export class DatabaseDestinationCatalog {
  private readonly entries: Map<string, DatabaseContainerCatalogEntry>;
  private readonly databases: Map<string, WorkspaceDatabaseWithViews>;

  constructor(databases: WorkspaceDatabaseWithViews[]) {
    const entries = rowContainerEntries(databases);

    this.entries = new Map(entries.map((entry) => [entry.container.view_id, entry]));
    this.databases = new Map(databases.map((database) => [database.database_id, database]));
  }

  // A linked tab can be a named meeting source. For a regular row move
  // only the owning container should represent that database.
  static forMove(excluding: string, untitled: string): ResolveDatabaseChoice<DatabaseRowDestination> {
    return (view, entry, containerId) => {
      if (containerId && containerId !== view.view_id) return;
      const item = databaseRowDestinationForView(view.name.trim() ? view : { ...view, name: untitled }, entry);

      if (item && item.databaseId !== excluding) return item;
    };
  }

  private withTabs(view: View, entry: DatabaseContainerCatalogEntry, loaded: Map<string, View>) {
    const views = this.databases.get(entry.databaseId)?.views ?? [];
    const children = views
      .filter(
        (tab) =>
          !tab.is_container && !tab.dashboard_owner && (!tab.parent_view_id || tab.parent_view_id === view.view_id)
      )
      .map((tab) => loaded.get(tab.view_id) ?? databaseCatalogViewToView(entry.databaseId, tab));

    return { ...view, children };
  }

  choices<T extends DatabaseRowDestination>(outline: View[], resolve: ResolveDatabaseChoice<T>) {
    const loaded = new Map<string, View>();
    const parents = new Map<string, string>();
    const containers = new Map<string, string>();

    for (const entry of this.entries.values()) {
      if (entry.container.is_container) containers.set(entry.databaseId, entry.container.view_id);
    }

    const path = (parent: string | undefined, name: string) => [parent, name].filter(Boolean).join(' / ');
    const visit = (views: View[], parent = '') => {
      for (const view of views) {
        loaded.set(view.view_id, view);
        parents.set(view.view_id, parent);
        if (isDatabaseContainer(view)) {
          const databaseId =
            view.extra?.database_id || view.children?.find((tab) => tab.extra?.database_id)?.extra?.database_id;

          if (databaseId && !containers.has(databaseId)) containers.set(databaseId, view.view_id);
        } else if (view.children?.length) visit(view.children, path(parent, view.name.trim()));
      }
    };

    visit(outline);
    // Collapsed spaces do not necessarily include child metadata.
    for (const { databaseId, container } of this.entries.values()) {
      if (!loaded.has(container.view_id))
        loaded.set(container.view_id, databaseCatalogViewToView(databaseId, container));
    }

    const options: DatabaseChoice<T>[] = [];
    const seen = new Set<string>();
    const names = new Map<string, number>();

    for (const view of loaded.values()) {
      const entry = this.entries.get(view.view_id);
      const container = isDatabaseContainer(view);
      const shallowEntry = container && !view.children?.length && entry;
      const candidate = shallowEntry ? this.withTabs(view, shallowEntry, loaded) : view;
      const databaseId = view.extra?.database_id || entry?.databaseId;
      const item = resolve(candidate, entry, databaseId && containers.get(databaseId));

      if (!item || seen.has(item.databaseId)) continue;
      seen.add(item.databaseId);
      names.set(item.name, (names.get(item.name) ?? 0) + 1);
      const parent = view.parent_view_id && loaded.get(view.parent_view_id);
      const parentPath = parents.get(view.view_id) ?? (parent && path(parents.get(parent.view_id), parent.name.trim()));

      options.push({
        item,
        containerId: container ? view.view_id : undefined,
        display:
          container && entry && !view.extra?.database_kind
            ? {
                ...databaseCatalogViewToView(entry.databaseId, entry.container),
                icon: view.icon ?? entry.container.icon,
              }
            : view,
        path: path(parentPath, item.name),
        label: item.name,
        fromCatalog: !!shallowEntry || !parents.has(view.view_id),
      });
    }

    // Disambiguate names against the unfiltered list so labels stay stable while searching.
    for (const option of options) {
      if (names.get(option.item.name) !== 1) option.label = option.path;
    }

    return options;
  }
}
