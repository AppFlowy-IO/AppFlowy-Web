import { WorkspaceDatabaseViewItem, WorkspaceDatabaseWithViews } from '@/application/services/services.type';
import { ViewIconType, ViewLayout } from '@/application/types';

import { listWidgetSourceDatabases, matchWidgetSourceDatabases } from '../source-databases';

const ROCKET = { ty: ViewIconType.Emoji, value: '🚀' };

function item(view_id: string, overrides: Partial<WorkspaceDatabaseViewItem> = {}): WorkspaceDatabaseViewItem {
  return {
    view_id,
    name: view_id,
    layout: ViewLayout.Grid,
    is_container: false,
    embedded: false,
    icon: null,
    parent_view_id: null,
    ...overrides,
  };
}

/** A database with a page, `c:<id>`, in the page `space`, and one view in it. */
function databaseOf(id: string, name: string, views: WorkspaceDatabaseViewItem[] = []): WorkspaceDatabaseWithViews {
  return {
    database_id: id,
    views: [
      item(`c:${id}`, { name, is_container: true, parent_view_id: 'space' }),
      item(`v:${id}`, { name: `${name} Table`, parent_view_id: `c:${id}` }),
      ...views,
    ],
  };
}

function list(catalog: WorkspaceDatabaseWithViews[], currentDatabaseId = 'host-db') {
  return listWidgetSourceDatabases(catalog, {
    hostDatabaseId: 'host-db',
    dashboardViewId: 'dash',
    currentDatabaseId,
    untitled: 'Untitled',
  });
}

const HOST = databaseOf('host-db', 'Projects', [
  item('dash', { layout: ViewLayout.Dashboard, parent_view_id: 'c:host-db' }),
]);

describe('listWidgetSourceDatabases', () => {
  it('lists every database once: the current one first, the others by name', () => {
    const catalog = [
      databaseOf('tasks', 'tasks', [item('v:more', { name: 'A view', parent_view_id: 'c:tasks' })]),
      databaseOf('crm', 'CRM'),
      HOST,
      databaseOf('nameless', '  '),
    ];

    expect(list(catalog).map((database) => database.name)).toEqual(['Projects', 'CRM', 'tasks', 'Untitled']);
    expect(list(catalog, 'tasks').map((database) => database.name)).toEqual(['tasks', 'CRM', 'Projects', 'Untitled']);
  });

  it('names the page of the database, its icon and the page around it', () => {
    const catalog = [
      {
        database_id: 'tasks',
        views: [
          item('v:tasks', { name: 'Overdue', parent_view_id: 'c:tasks', icon: { ty: ViewIconType.Emoji, value: '⏰' } }),
          item('c:tasks', { name: 'Tasks', is_container: true, icon: ROCKET, parent_view_id: 'people' }),
        ],
      },
    ];

    expect(list(catalog)).toEqual([
      {
        databaseId: 'tasks',
        name: 'Tasks',
        icon: ROCKET,
        parentViewId: 'people',
        viewId: 'v:tasks',
        containerViewId: 'c:tasks',
      },
    ]);
  });

  it('names the page of a database whose only listed view is in another document', () => {
    const catalog = [
      {
        database_id: 'tasks',
        views: [
          item('v:linked', { name: 'Linked', embedded: true, parent_view_id: 'doc' }),
          item('c:tasks', { name: 'Tasks', is_container: true, parent_view_id: 'people' }),
        ],
      },
    ];

    expect(list(catalog)).toMatchObject([
      { name: 'Tasks', parentViewId: 'people', viewId: 'v:linked', containerViewId: 'c:tasks' },
    ]);
  });

  it('uses the view itself for an older database without a page', () => {
    const catalog = [{ database_id: 'old', views: [item('v:old', { name: 'Old', parent_view_id: 'people' })] }];

    expect(list(catalog)).toMatchObject([{ name: 'Old', parentViewId: 'people', viewId: 'v:old' }]);
    expect(list(catalog)[0].containerViewId).toBeUndefined();
  });

  it("puts a new view of the dashboard's own database next to the dashboard", () => {
    expect(list([HOST])).toMatchObject([{ databaseId: 'host-db', parentViewId: 'space', viewId: 'dash' }]);
    expect(list([HOST])[0].containerViewId).toBeUndefined();
  });

  it('leaves out a database that only has dashboards, except the one of this dashboard', () => {
    const onlyDashboard = (id: string) => ({
      database_id: id,
      views: [
        item(`c:${id}`, { name: id, is_container: true }),
        item(`dash:${id}`, { layout: ViewLayout.Dashboard, parent_view_id: `c:${id}` }),
      ],
    });

    expect(list([onlyDashboard('other-db'), onlyDashboard('host-db')]).map((database) => database.databaseId)).toEqual([
      'host-db',
    ]);
    expect(list([{ database_id: 'empty', views: [] }])).toEqual([]);
  });
});

describe('matchWidgetSourceDatabases', () => {
  const databases = list([
    HOST,
    databaseOf('menu', 'Café menu'),
    databaseOf('best', 'Best cafés'),
    databaseOf('crm', 'CRM'),
  ]);
  const names = (query: string) => matchWidgetSourceDatabases(databases, query).map((database) => database.name);

  it('finds a part of the name without regard to case, accents and spaces around it, in the same order', () => {
    expect(names('CAFE')).toEqual(['Best cafés', 'Café menu']);
    expect(names('  café m ')).toEqual(['Café menu']);
    expect(names('view of nothing')).toEqual([]);
  });

  it('does not find a database by the name of a view', () => {
    expect(names('table')).toEqual([]);
  });

  it('is the same list for an empty search', () => {
    expect(matchWidgetSourceDatabases(databases, ' ')).toBe(databases);
  });
});
