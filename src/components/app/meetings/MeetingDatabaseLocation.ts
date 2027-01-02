import { createContext, useMemo } from 'react';

import { databaseCatalogViewToView } from '@/application/services/domains/view';
import type { WorkspaceDatabaseWithViews } from '@/application/services/services.type';
import type { View } from '@/application/types';
import { isDashboardOwnedView, isDatabaseContainer } from '@/application/view-utils';
import { findView } from '@/components/_shared/outline/utils';
import { useWorkspaceDatabases } from '@/components/database/dashboard/hooks/useWorkspaceDatabases';

import type { MeetingSource } from './meeting-source-rows';

export const MeetingSourceContext = createContext<MeetingSource | undefined>(undefined);

// The container owns the title and icon. The child tab remains the route, since
// opening the container directly can select a different view of the database.
export class MeetingDatabaseLocation {
  private readonly catalog: Map<string, WorkspaceDatabaseWithViews>;

  constructor(
    private readonly workspaceId: string,
    private readonly outline: View[] = [],
    databases: WorkspaceDatabaseWithViews[] = []
  ) {
    this.catalog = new Map(databases.map((database) => [database.database_id, database]));
  }

  private matches(view: View, databaseId: string) {
    return !view.deleted_at && !isDashboardOwnedView(view) && !view.extra?.linked_dashboard_source &&
      (!view.workspace_id || view.workspace_id === this.workspaceId) &&
      (!view.extra?.database_id || view.extra.database_id === databaseId);
  }

  resolve(databaseId: string, viewId: string) {
    const route = { databaseId, viewId };
    const tab = findView(this.outline, viewId);
    const views = this.catalog.get(databaseId)?.views;
    const listed = views?.find((item) => item.view_id === viewId && !item.dashboard_owner && !item.is_container);
    const parentId = tab?.parent_view_id || listed?.parent_view_id;
    const parent = parentId ? findView(this.outline, parentId) : null;

    if ((tab && !this.matches(tab, databaseId)) || (parent && !this.matches(parent, databaseId))) {
      return { ...route, name: '', display: undefined, locked: undefined };
    }

    const container = parentId && listed?.parent_view_id === parentId
      ? views?.find((item) => item.view_id === parentId && item.is_container && !item.dashboard_owner)
      : undefined;
    const display = isDatabaseContainer(parent)
      ? parent
      : !parent && container ? databaseCatalogViewToView(databaseId, container) : undefined;
    // A catalog entry is a label, never permission to edit the source.
    const locked = tab?.is_locked || parent?.is_locked
      ? true
      : tab && (!parentId || parent || parentId === this.workspaceId) ? false : undefined;

    return { ...route, name: display?.name || tab?.name || '', display, locked };
  }

  static forPeek(databaseId: string, viewId: string, source: MeetingSource, fromMeetings: boolean) {
    if (source.databaseId !== databaseId || source.viewId !== viewId || !source.name) return;
    const extra = source.display?.extra;

    if (!extra?.is_database_container || extra.database_id !== databaseId) return;
    // The aggregate can explicitly link an ordinary database. Outside it only
    // dedicated meeting databases should add a property to their row peeks.
    if (!fromMeetings && extra.database_kind !== 'meeting') return;
    return source;
  }
}

// A page can arrive before any of the linked databases have been expanded.
// Read the shared catalog once, without opening each database or row.
export function useMeetingDatabaseLocations(
  workspaceId: string,
  outline: View[] | undefined,
  routes: [string, string][],
  allowCatalog: boolean
) {
  const outlineSources = useMemo(() => {
    const locations = new MeetingDatabaseLocation(workspaceId, outline);

    return routes.map(([databaseId, viewId]) => locations.resolve(databaseId, viewId));
  }, [routes, workspaceId, outline]);
  const { databases } = useWorkspaceDatabases(workspaceId, allowCatalog && outlineSources.some((s) => !s.display));

  return useMemo(() => {
    if (!databases.length) return outlineSources;
    const locations = new MeetingDatabaseLocation(workspaceId, outline, databases);

    return outlineSources.map((source) => source.display ? source : locations.resolve(source.databaseId, source.viewId));
  }, [outlineSources, databases, workspaceId, outline]);
}
