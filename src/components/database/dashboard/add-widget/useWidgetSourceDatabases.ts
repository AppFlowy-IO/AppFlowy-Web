import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useDashboardContext } from '../DashboardContext';
import { useDashboardHost } from '../DashboardUiContext';
import { usePageLocations } from '../hooks/usePageLocations';
import { useWorkspaceDatabases } from '../hooks/useWorkspaceDatabases';

import { listWidgetSourceDatabases, WidgetSourceDatabase } from './source-databases';

export interface WidgetSourceDatabasesState {
  databases: WidgetSourceDatabase[];
  /** Where the page around a database (`parentViewId`) is, once that is known. */
  locations: ReadonlyMap<string, string[]>;
  /** Nothing to show yet. */
  loading: boolean;
  failed: boolean;
}

/** The databases that a widget can show (Settings › Source), and where they are. */
export function useWidgetSourceDatabases(currentDatabaseId: string): WidgetSourceDatabasesState {
  const { t } = useTranslation();
  const { hostDatabaseId, dashboardViewId } = useDashboardContext();
  const { workspaceId } = useDashboardHost();
  const { databases: catalog, loading, error } = useWorkspaceDatabases(workspaceId, true);
  // Any change of a page empties the catalog until it is loaded again. The list stays until then.
  const [lastCatalog, setLastCatalog] = useState(catalog);
  const untitled = t('untitled');

  if (catalog.length > 0 && catalog !== lastCatalog) setLastCatalog(catalog);

  const databases = useMemo(
    () => listWidgetSourceDatabases(lastCatalog, { hostDatabaseId, dashboardViewId, currentDatabaseId, untitled }),
    [currentDatabaseId, dashboardViewId, hostDatabaseId, lastCatalog, untitled]
  );
  const pageIds = useMemo(() => databases.flatMap((database) => database.parentViewId ?? []), [databases]);
  const locations = usePageLocations(pageIds);
  const empty = databases.length === 0;

  return { databases, locations, loading: empty && loading, failed: empty && error !== null };
}
