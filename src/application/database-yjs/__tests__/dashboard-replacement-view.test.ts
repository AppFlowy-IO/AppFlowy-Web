import { expect } from '@jest/globals';
import * as Y from 'yjs';

import { ERROR_CODE } from '@/application/constants';
import { ChartType } from '@/application/database-yjs/chart.type';
import { createDefaultDatabaseView } from '@/application/database-yjs/creation/create-default-view';
import { DashboardOwnedViewDeps } from '@/application/database-yjs/dashboard-owned-view-ops';
import {
  createReplacementWidgetView,
  CreateReplacementWidgetViewParams,
  readWidgetViewKind,
} from '@/application/database-yjs/dashboard-replacement-view';
import { readChartType, seedChartType } from '@/application/database-yjs/dashboard-widget-seed';
import { getDatabaseFromDoc } from '@/application/database-yjs/database-view-doc-ops';
import { SyncContext } from '@/application/services/js-services/sync-protocol';
import {
  DatabaseViewLayout,
  View,
  ViewLayout,
  YDatabaseView,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
  YSharedRoot,
} from '@/application/types';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));
jest.mock('@/application/database-yjs/creation/create-default-view', () => ({ createDefaultDatabaseView: jest.fn() }));

const HOST_DB = 'db:host';
const TASKS_DB = 'db:tasks';
const createView = jest.mocked(createDefaultDatabaseView);

function databaseView(name: string, layout: DatabaseViewLayout) {
  const view = new Y.Map() as YDatabaseView;

  view.set(YjsDatabaseKey.name, name);
  view.set(YjsDatabaseKey.layout, layout as never);
  return view;
}

function databaseDoc(databaseId: string, views: Record<string, YDatabaseView>) {
  const doc = new Y.Doc({ guid: databaseId }) as unknown as YDoc;
  const database = new Y.Map<unknown>();

  database.set(YjsDatabaseKey.id, databaseId);
  database.set(YjsDatabaseKey.views, new Y.Map(Object.entries(views)));
  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  return doc;
}

const viewOf = (doc: YDoc, viewId: string) => getDatabaseFromDoc(doc)!.get(YjsDatabaseKey.views).get(viewId);

/**
 * The page `Tasks` holds the views of its database. One more view of it is in
 * the document `Meeting notes`.
 */
function setup() {
  const hostDoc = databaseDoc(HOST_DB, { 'v:dash': databaseView('Dashboard', DatabaseViewLayout.Dashboard) });
  const tasksDoc = databaseDoc(TASKS_DB, {
    'v:tasks': databaseView('Table', DatabaseViewLayout.Grid),
    'v:linked': databaseView('Board', DatabaseViewLayout.Board),
  });
  const folder = new Map<string, View>();
  const add = (view_id: string, parent_view_id: string, view: Partial<View> = {}) =>
    folder.set(view_id, {
      view_id,
      parent_view_id,
      name: view_id,
      icon: null,
      layout: ViewLayout.Grid,
      ...view,
    } as View);
  const page = (database_id: string) => ({ is_space: false, is_database_container: true, database_id });

  add('space', 'workspace', { name: 'General', layout: ViewLayout.Document, extra: { is_space: true } });
  add('c:projects', 'space', { name: 'Projects', extra: page(HOST_DB) });
  add('v:dash', 'c:projects', { name: 'Dashboard', layout: ViewLayout.Dashboard });
  add('c:tasks', 'space', { name: 'Tasks', extra: page(TASKS_DB) });
  add('v:tasks', 'c:tasks', { name: 'Table' });
  add('doc', 'space', { name: 'Meeting notes', layout: ViewLayout.Document });
  add('v:linked', 'doc', { name: 'Board', extra: { is_space: false, embedded: true, database_id: TASKS_DB } });

  const loadViewMeta = jest.fn(async (viewId: string) => {
    const view = folder.get(viewId);

    if (!view) throw Object.assign(new Error('not found'), { code: ERROR_CODE.RECORD_NOT_FOUND });
    return { ...view, children: Array.from(folder.values()).filter((child) => child.parent_view_id === viewId) };
  });
  const flush = jest.fn(async () => true);
  const deps = {
    workspaceId: 'workspace',
    databaseDoc: hostDoc,
    databasePageId: 'v:dash',
    activeViewId: 'v:dash',
    readOnly: false,
    loadViewMeta,
    loadView: jest.fn(async () => tasksDoc),
    bindViewSync: jest.fn((doc: YDoc) => ({ doc, flush } as unknown as SyncContext)),
    scheduleDeferredCleanup: jest.fn(),
  } satisfies DashboardOwnedViewDeps;

  createView.mockImplementation(async ({ databaseDoc: doc, name, layout }) => {
    getDatabaseFromDoc(doc)!.get(YjsDatabaseKey.views).set('v:new', databaseView(name, layout));
    return 'v:new';
  });
  const create = (params: Partial<CreateReplacementWidgetViewParams> = {}) =>
    createReplacementWidgetView(deps, {
      widgetId: 'w1',
      owner: 'v:dash',
      databaseId: TASKS_DB,
      viewId: 'v:tasks',
      containerViewId: 'c:tasks',
      kind: { layout: DatabaseViewLayout.List },
      baseName: 'List',
      isWanted: () => true,
      ...params,
    });

  return { deps, flush, folder, hostDoc, tasksDoc, create };
}

const intentOf = (call = 0) => createView.mock.calls[call][0];

beforeEach(() => createView.mockReset());

afterEach(() => jest.restoreAllMocks());

describe('createReplacementWidgetView', () => {
  it('creates one view of the picked database, owned by the dashboard, with the layout of the widget', async () => {
    const { create, deps, flush, tasksDoc } = setup();

    expect(await create()).toBe('v:new');
    expect(createView).toHaveBeenCalledTimes(1);
    expect(intentOf()).toMatchObject({
      databaseDoc: tasksDoc,
      databaseId: TASKS_DB,
      parentViewId: 'c:tasks',
      layout: DatabaseViewLayout.List,
      name: 'List',
      embedded: false,
      dashboardOwner: 'v:dash',
    });
    // Nothing is copied from another view.
    expect(intentOf().sourceViewId).toBeUndefined();
    expect(flush).toHaveBeenCalledTimes(1);
    expect(deps.scheduleDeferredCleanup).toHaveBeenCalledWith(TASKS_DB);
  });

  it('puts the view into the page of the database, also if the known view is in another document', async () => {
    const { create, deps } = setup();

    await create({ viewId: 'v:linked' });
    expect(deps.loadView).toHaveBeenCalledWith('v:linked', false, false, { databaseId: TASKS_DB });
    expect(intentOf()).toMatchObject({ parentViewId: 'c:tasks', embedded: false });
  });

  it('finds the page of the database itself if nobody names it', async () => {
    const { create } = setup();

    await create({ viewId: 'v:linked', containerViewId: undefined });
    expect(intentOf()).toMatchObject({ parentViewId: 'c:tasks', embedded: false });
  });

  it('puts the view next to the known one if the database has no page', async () => {
    const { create, folder } = setup();

    folder.delete('c:tasks');
    folder.delete('v:tasks');
    await create({ viewId: 'v:linked', containerViewId: undefined });
    expect(intentOf()).toMatchObject({ parentViewId: 'doc', embedded: true });
  });

  it("puts a view of the dashboard's own database next to the dashboard, without opening the database again", async () => {
    const { create, deps, hostDoc } = setup();

    await create({ databaseId: HOST_DB, viewId: 'v:dash', containerViewId: undefined });
    expect(deps.loadView).not.toHaveBeenCalled();
    expect(intentOf()).toMatchObject({ databaseDoc: hostDoc, databaseId: HOST_DB, parentViewId: 'c:projects' });
  });

  it('numbers a name that a view of the database already has', async () => {
    const { create } = setup();

    await create({ kind: { layout: DatabaseViewLayout.Board }, baseName: 'Board' });
    expect(intentOf().name).toBe('Board (1)');
  });

  it.each([ChartType.Line, ChartType.Number])('keeps the chart type %s', async (chartType) => {
    const { create, tasksDoc } = setup();

    await create({ kind: { layout: DatabaseViewLayout.Chart, chartType }, baseName: 'Chart' });
    expect(intentOf().layout).toBe(DatabaseViewLayout.Chart);
    expect(readChartType(viewOf(tasksDoc, 'v:new'))).toBe(chartType);
  });

  it('continues a creation that was cut off, separately for every widget and layout', async () => {
    const { create } = setup();

    await create();
    await create();
    await create({ widgetId: 'w2' });
    await create({ kind: { layout: DatabaseViewLayout.Board } });
    const keys = createView.mock.calls.map(([intent]) => intent.recoveryKey);

    expect(keys[1]).toBe(keys[0]);
    expect(new Set(keys).size).toBe(3);
  });

  it('creates nothing if the view is not wanted any more', async () => {
    const { create, deps } = setup();

    expect(await create({ isWanted: () => false })).toBeNull();
    expect(createView).not.toHaveBeenCalled();
    expect(deps.scheduleDeferredCleanup).toHaveBeenCalledWith(TASKS_DB);
  });

  it('refuses offline before anything is loaded', async () => {
    const { create, deps } = setup();

    jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await expect(create()).rejects.toThrow('Connect to the internet to create dashboard widget views.');
    expect(deps.loadView).not.toHaveBeenCalled();
    expect(deps.loadViewMeta).not.toHaveBeenCalled();
    expect(createView).not.toHaveBeenCalled();
  });

  it('lets go of the database if the view cannot be created', async () => {
    const { create, deps } = setup();

    createView.mockRejectedValue(new Error('refused'));
    await expect(create()).rejects.toThrow('refused');
    expect(deps.scheduleDeferredCleanup).toHaveBeenCalledWith(TASKS_DB);
  });
});

describe('readWidgetViewKind', () => {
  it('is the layout of the view and, for a chart, its type', () => {
    const doc = databaseDoc(TASKS_DB, {
      'v:board': databaseView('Board', DatabaseViewLayout.Board),
      'v:chart': databaseView('Chart', DatabaseViewLayout.Chart),
      'v:broken': new Y.Map() as YDatabaseView,
    });
    const kindOf = (viewId: string) => readWidgetViewKind(getDatabaseFromDoc(doc), viewId);

    expect(kindOf('v:board')).toEqual({ layout: DatabaseViewLayout.Board });
    expect(kindOf('v:chart')).toEqual({ layout: DatabaseViewLayout.Chart, chartType: ChartType.Bar });
    seedChartType(doc.getMap(YjsEditorKey.data_section) as YSharedRoot, 'v:chart', ChartType.Donut);
    expect(kindOf('v:chart')).toEqual({ layout: DatabaseViewLayout.Chart, chartType: ChartType.Donut });
    expect(kindOf('v:broken')).toBeNull();
    expect(kindOf('missing')).toBeNull();
    expect(readWidgetViewKind(undefined, 'v:board')).toBeNull();
  });
});
