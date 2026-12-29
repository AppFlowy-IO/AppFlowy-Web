import { getWorkspaceDatabaseCatalog } from '@/application/services/domains/view';
import { WorkspaceDatabaseWithViews } from '@/application/services/services.type';
import { View, ViewLayout } from '@/application/types';

import { buildRelationDatabaseCandidates, loadRelationDatabaseCandidates } from './relationDatabaseCandidates';

// Use the real catalog projections so relation targets follow the same
// primary-view policy (e.g. skipping dashboards) as the rest of the app.
jest.mock('@/application/services/domains/view', () => {
  const catalog = jest.requireActual('@/application/services/js-services/workspace-database-catalog');

  return {
    databaseCatalogViewToView: catalog.databaseCatalogViewToView,
    getDatabaseContainerEntries: catalog.getDatabaseContainerEntries,
    getDatabasePrimaryView: catalog.getDatabasePrimaryView,
    getWorkspaceDatabaseCatalog: jest.fn(),
  };
});

function makeView({
  viewId,
  name,
  databaseId,
  parentViewId,
  isContainer = false,
  children = [],
}: {
  viewId: string;
  name: string;
  databaseId?: string;
  parentViewId?: string;
  isContainer?: boolean;
  children?: View[];
}): View {
  return {
    view_id: viewId,
    parent_view_id: parentViewId,
    name,
    layout: ViewLayout.Grid,
    children,
    icon: null,
    extra: databaseId
      ? {
          database_id: databaseId,
          is_database_container: isContainer,
          is_space: false,
        }
      : null,
    is_published: false,
    is_private: false,
  };
}

function remoteDatabase(databaseId: string, name: string): WorkspaceDatabaseWithViews {
  return {
    database_id: databaseId,
    views: [
      {
        view_id: `${databaseId}-container`,
        layout: ViewLayout.Grid,
        is_container: true,
        embedded: false,
        name,
        icon: null,
        parent_view_id: 'space-1',
      },
      {
        view_id: `${databaseId}-grid`,
        layout: ViewLayout.Grid,
        is_container: false,
        embedded: false,
        name: 'Grid',
        icon: null,
        parent_view_id: `${databaseId}-container`,
      },
    ],
  };
}

describe('loadRelationDatabaseCandidates', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows one server database under its container name', async () => {
    const database = remoteDatabase('database-1', 'Projects');
    const grid = makeView({
      viewId: 'database-1-grid',
      name: 'Grid',
      databaseId: 'database-1',
      parentViewId: 'database-1-container',
    });
    const container = makeView({
      viewId: 'database-1-container',
      name: 'Projects',
      databaseId: 'database-1',
      parentViewId: 'space-1',
      isContainer: true,
      children: [grid],
    });
    const space = makeView({ viewId: 'space-1', name: 'General', children: [container] });

    jest.mocked(getWorkspaceDatabaseCatalog).mockResolvedValue([database]);

    const result = await loadRelationDatabaseCandidates({
      workspaceId: 'workspace-1',
      loadViews: jest.fn().mockResolvedValue([space]),
    });

    expect(getWorkspaceDatabaseCatalog).toHaveBeenCalledWith('workspace-1');
    expect(result.candidates).toEqual([
      expect.objectContaining({
        databaseId: 'database-1',
        viewId: 'database-1-grid',
        displayView: expect.objectContaining({
          view_id: 'database-1-container',
          name: 'Projects',
          extra: expect.objectContaining({ is_database_container: true }),
        }),
        path: ['General', 'Projects'],
      }),
    ]);
    expect(result.relations).toEqual({ 'database-1': 'database-1-grid' });
  });

  it('uses fresh outline metadata when the catalog still has the previous database name', () => {
    const database = remoteDatabase('database-1', 'Projects');
    const grid = makeView({
      viewId: 'database-1-grid',
      name: 'Grid',
      databaseId: 'database-1',
      parentViewId: 'database-1-container',
    });
    const container = makeView({
      viewId: 'database-1-container',
      name: 'Renamed Projects',
      databaseId: 'database-1',
      parentViewId: 'space-1',
      isContainer: true,
      children: [grid],
    });
    const space = makeView({ viewId: 'space-1', name: 'General', children: [container] });

    const result = buildRelationDatabaseCandidates([database], [space]);

    expect(result.candidates[0]).toEqual(
      expect.objectContaining({
        displayView: expect.objectContaining({
          view_id: 'database-1-container',
          name: 'Renamed Projects',
          extra: expect.objectContaining({
            database_id: 'database-1',
            is_database_container: true,
          }),
        }),
        path: ['General', 'Renamed Projects'],
      })
    );
  });

  it('opens a database with a tab, and not with the older view of a dashboard widget', () => {
    const database = remoteDatabase('database-1', 'Projects');
    const [remoteContainer, remoteGrid] = database.views;
    const child = (viewId: string) =>
      makeView({ viewId, name: viewId, databaseId: 'database-1', parentViewId: 'database-1-container' });
    const widget = child('widget-view');

    widget.extra = { ...widget.extra, is_space: false, dashboard_owner: 'dashboard' };
    // The first tab was deleted. The server does not say that a widget owns the oldest view.
    database.views = [
      remoteContainer,
      { ...remoteGrid, view_id: 'widget-view' },
      { ...remoteGrid, view_id: 'board', layout: ViewLayout.Board },
    ];
    const container = makeView({
      viewId: 'database-1-container',
      name: 'Projects',
      databaseId: 'database-1',
      isContainer: true,
      children: [widget, child('board')],
    });

    const result = buildRelationDatabaseCandidates([database], [container]);

    expect(result.candidates.map((candidate) => candidate.viewId)).toEqual(['board']);
    expect(result.relations).toEqual({ 'database-1': 'board' });
  });

  it('routes sequential picker loads through the shared workspace catalog', async () => {
    const database = remoteDatabase('database-1', 'Projects');

    jest.mocked(getWorkspaceDatabaseCatalog).mockResolvedValue([database]);

    await loadRelationDatabaseCandidates({ workspaceId: 'workspace-1' });
    await loadRelationDatabaseCandidates({ workspaceId: 'workspace-1' });

    expect(getWorkspaceDatabaseCatalog).toHaveBeenNthCalledWith(1, 'workspace-1');
    expect(getWorkspaceDatabaseCatalog).toHaveBeenNthCalledWith(2, 'workspace-1');
  });

  it('keeps the primary-view relation mapping without exposing a database that has no container', async () => {
    const database = remoteDatabase('database-1', 'Projects');

    database.views = database.views.filter((view) => !view.is_container);
    jest.mocked(getWorkspaceDatabaseCatalog).mockResolvedValue([database]);

    const result = await loadRelationDatabaseCandidates({ workspaceId: 'workspace-1' });

    expect(result.candidates).toEqual([]);
    expect(result.relations).toEqual({ 'database-1': 'database-1-grid' });
  });

  it('targets a regular view instead of a dashboard that is the first tab, as desktop does', () => {
    const database = remoteDatabase('database-1', 'Projects');
    const [container, grid] = database.views;
    const dashboard = { ...grid, view_id: 'database-1-dashboard', layout: ViewLayout.Dashboard, name: 'Dashboard' };
    const dashboardOnly = remoteDatabase('database-2', 'Overview');

    database.views = [container, dashboard, grid];
    dashboardOnly.views = [dashboardOnly.views[0], { ...dashboard, view_id: 'database-2-dashboard' }];

    const result = buildRelationDatabaseCandidates([database, dashboardOnly], []);

    expect(result.candidates).toEqual([
      expect.objectContaining({ databaseId: 'database-1', viewId: 'database-1-grid' }),
    ]);
    expect(result.relations).toEqual({ 'database-1': 'database-1-grid' });
  });

  it('does not merge outline-only databases into the web catalog', async () => {
    const localContainer = makeView({
      viewId: 'local-container',
      name: 'Local database',
      databaseId: 'local-database',
      isContainer: true,
    });

    jest.mocked(getWorkspaceDatabaseCatalog).mockResolvedValue([]);

    const result = await loadRelationDatabaseCandidates({
      workspaceId: 'workspace-1',
      loadViews: jest.fn().mockResolvedValue([localContainer]),
    });

    expect(result.candidates).toEqual([]);
  });

  it('does not substitute folder data when the server catalog request fails', async () => {
    jest.mocked(getWorkspaceDatabaseCatalog).mockRejectedValue(new Error('Unavailable'));

    await expect(
      loadRelationDatabaseCandidates({
        workspaceId: 'workspace-1',
        loadViews: jest.fn().mockResolvedValue([]),
      })
    ).rejects.toThrow('Unavailable');
  });
});
