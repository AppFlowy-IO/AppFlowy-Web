import { getDatabaseContainerView, getDatabasePrimaryView } from '@/application/services/domains/view';
import { WorkspaceDatabaseWithViews } from '@/application/services/services.type';
import { ViewIcon } from '@/application/types';
import { compareDashboardText, normalizeDashboardText } from '@/utils/normalize-text';

/** A database that a widget can show (Settings › Source). */
export interface WidgetSourceDatabase {
  databaseId: string;
  name: string;
  icon: ViewIcon | null;
  /** The page around the database: its location starts there. */
  parentViewId: string | null;
  /** A view of the database. */
  viewId: string;
  /** The page of the database, where a new view belongs. An older database has none. */
  containerViewId?: string;
}

export interface WidgetSourceDatabasesOptions {
  hostDatabaseId: string;
  dashboardViewId: string;
  /** The database that the widget shows now. */
  currentDatabaseId: string;
  /** The name of a database without a name. */
  untitled: string;
}

/**
 * The databases of the workspace catalog that a widget can show: its current
 * one first, the others by name. A database that only has dashboards is left
 * out, except for the database of this dashboard.
 */
export function listWidgetSourceDatabases(
  catalog: readonly WorkspaceDatabaseWithViews[],
  { hostDatabaseId, dashboardViewId, currentDatabaseId, untitled }: WidgetSourceDatabasesOptions
): WidgetSourceDatabase[] {
  const isCurrent = (database: WidgetSourceDatabase) => database.databaseId === currentDatabaseId;

  return catalog
    .flatMap<WidgetSourceDatabase>((database) => {
      const isHost = database.database_id === hostDatabaseId;
      const view =
        getDatabasePrimaryView(database) ?? (isHost ? database.views.find((entry) => !entry.is_container) : undefined);

      if (!view) return [];
      const container = getDatabaseContainerView(database);
      const page = container ?? view;

      return [
        {
          databaseId: database.database_id,
          name: page.name.trim() || untitled,
          icon: page.icon,
          parentViewId: page.parent_view_id,
          // A new view of the dashboard's own database goes next to the dashboard.
          ...(isHost ? { viewId: dashboardViewId } : { viewId: view.view_id, containerViewId: container?.view_id }),
        },
      ];
    })
    .sort((a, b) => Number(isCurrent(b)) - Number(isCurrent(a)) || compareDashboardText(a.name, b.name));
}

/** The databases whose name contains `query`, in the same order. */
export function matchWidgetSourceDatabases(databases: WidgetSourceDatabase[], query: string): WidgetSourceDatabase[] {
  const search = normalizeDashboardText(query);

  return search ? databases.filter((database) => normalizeDashboardText(database.name).includes(search)) : databases;
}
