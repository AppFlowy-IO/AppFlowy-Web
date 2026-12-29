import { expect } from '@jest/globals';

import { WorkspaceDatabaseViewItem } from '@/application/services/services.type';
import { getTokenParsed } from '@/application/session/token';
import { ViewLayout } from '@/application/types';

import { listWorkspaceDatabases } from '../http/view-api';
import {
  databaseCatalogViewToView,
  getDatabaseContainerEntries,
  getDatabasePrimaryView,
  getViewIdFromWorkspaceCatalog,
  parseWorkspaceDatabaseViewItem,
  refreshWorkspaceDatabaseCatalog,
} from '../workspace-database-catalog';
import { primeWorkspaceViewMetadata } from '../workspace-view-metadata';

jest.mock('@/application/db', () => ({
  db: {
    transaction: jest.fn(async (_mode: string, _table: unknown, callback: () => Promise<void>) => callback()),
    workspace_database_catalog: {
      bulkPut: jest.fn(),
      get: jest.fn(),
      where: jest.fn(() => ({ equals: () => ({ delete: jest.fn() }) })),
    },
  },
}));

jest.mock('@/application/session/token', () => ({
  getTokenParsed: jest.fn(),
}));

jest.mock('../http/view-api', () => ({
  listWorkspaceDatabases: jest.fn(),
}));

const item = {
  view_id: 'owned-board',
  layout: ViewLayout.Board,
  is_container: false,
  embedded: false,
  name: 'Board',
  icon: null,
  parent_view_id: 'container',
};

describe('workspace database catalog: dashboard owner (WP05 E2)', () => {
  beforeEach(() => {
    jest.mocked(getTokenParsed).mockReturnValue(null);
  });

  it('keeps an item without an owner as it is', () => {
    expect(parseWorkspaceDatabaseViewItem(item)).toBe(item);
    expect(parseWorkspaceDatabaseViewItem({ ...item, extra: '{"embedded":false}' })).toEqual({
      ...item,
      extra: '{"embedded":false}',
    });
  });

  it('reads the owner from the item, a projected extra object or its JSON string', () => {
    expect(parseWorkspaceDatabaseViewItem({ ...item, dashboard_owner: 'dash' }).dashboard_owner).toBe('dash');
    expect(parseWorkspaceDatabaseViewItem({ ...item, extra: { dashboard_owner: 'dash' } }).dashboard_owner).toBe('dash');
    expect(
      parseWorkspaceDatabaseViewItem({ ...item, extra: JSON.stringify({ dashboard_owner: 'dash', other: 1 }) })
        .dashboard_owner
    ).toBe('dash');
    expect(parseWorkspaceDatabaseViewItem({ ...item, extra: '{not json' }).dashboard_owner).toBeUndefined();
    expect(parseWorkspaceDatabaseViewItem({ ...item, dashboard_owner: '' }).dashboard_owner).toBe('');
  });

  it('carries the owner into the folder view a catalog item maps to', () => {
    expect(databaseCatalogViewToView('db', { ...item, dashboard_owner: 'dash' }).extra?.dashboard_owner).toBe('dash');
    expect(databaseCatalogViewToView('db', item).extra).not.toHaveProperty('dashboard_owner');
  });

  it('parses the owner of every refreshed catalog item', async () => {
    jest.mocked(listWorkspaceDatabases).mockResolvedValue([
      { database_id: 'db', views: [item, { ...item, view_id: 'other', extra: { dashboard_owner: 'dash' } } as never] },
    ]);

    const [database] = await refreshWorkspaceDatabaseCatalog('workspace-owner-test');

    expect(database.views[0]).toBe(item);
    expect(database.views[1].dashboard_owner).toBe('dash');
  });
});

describe('workspace database catalog: the view that stands for a database', () => {
  // The first tab was deleted, so the view of a widget is older than the tab that is left.
  const container = { ...item, view_id: 'container', is_container: true, name: 'Tasks', parent_view_id: 'space' };
  const hidden = { ...item, view_id: 'hidden', layout: ViewLayout.Grid };
  const dashboard = { ...item, view_id: 'dashboard', layout: ViewLayout.Dashboard };
  const board = { ...item, view_id: 'board' };
  const tasks = (...views: WorkspaceDatabaseViewItem[]) => ({ database_id: 'tasks', views: [container, ...views] });
  const isWidgetView = (viewId: string) => viewId === 'hidden';

  beforeEach(() => {
    jest.mocked(getTokenParsed).mockReturnValue(null);
  });

  it('is a tab, and not the older view of a widget', () => {
    expect(getDatabasePrimaryView(tasks({ ...hidden, dashboard_owner: 'dashboard' }, board))?.view_id).toBe('board');
    // Older servers do not send the owner. The loaded pages know it.
    expect(getDatabasePrimaryView(tasks(hidden, board), isWidgetView)?.view_id).toBe('board');
  });

  it('is a tab in a document before the view of a widget', () => {
    expect(getDatabasePrimaryView(tasks(hidden, { ...board, embedded: true }), isWidgetView)?.view_id).toBe('board');
  });

  it('is the view of a widget when the database has nothing else to read its rows with', () => {
    expect(getDatabasePrimaryView(tasks(hidden), isWidgetView)?.view_id).toBe('hidden');
  });

  it('lists each database with a tab, and no view of a widget as a database', () => {
    const alone = { database_id: 'alone', views: [hidden] };

    expect(
      getDatabaseContainerEntries([tasks(hidden, board), alone], { includeStandalone: true, isWidgetView })
    ).toEqual([{ databaseId: 'tasks', container, primaryView: board }]);
  });

  it.each([
    ['a tab', 'catalog-tab', [hidden, dashboard, board], 'board'],
    ['the dashboard when no other tab is left', 'catalog-dashboard', [hidden, dashboard], 'dashboard'],
    ['the view of a widget when nothing else is left', 'catalog-hidden', [hidden], 'hidden'],
  ])('opens %s for a database, with the owner from the loaded pages', async (_name, workspaceId, views, expected) => {
    primeWorkspaceViewMetadata(
      workspaceId,
      databaseCatalogViewToView('tasks', { ...hidden, dashboard_owner: 'dashboard' })
    );
    jest.mocked(listWorkspaceDatabases).mockResolvedValue([tasks(...views)]);

    expect(await getViewIdFromWorkspaceCatalog(workspaceId, 'tasks')).toBe(expected);
  });

  it('is no view that is gone, also while the list of the server and the one in memory still name it', async () => {
    const getViewId = (goneViewId?: string) => getViewIdFromWorkspaceCatalog('catalog-gone', 'tasks', goneViewId);

    jest
      .mocked(listWorkspaceDatabases)
      .mockClear()
      .mockResolvedValue([tasks({ ...board, view_id: 'gone' }, board)]);
    expect(await getViewId('gone')).toBe('board');
    expect(await getViewId('gone')).toBe('board');
    expect(await getViewId()).toBe('gone');
    expect(listWorkspaceDatabases).toHaveBeenCalledTimes(1);
  });
});
