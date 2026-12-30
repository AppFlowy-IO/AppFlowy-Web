import { act, renderHook } from '@testing-library/react';
import { type ReactNode } from 'react';
import { toast } from 'sonner';
import * as Y from 'yjs';

import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs';
import { ChartType } from '@/application/database-yjs/chart.type';
import { readDashboardLayoutSetting, updateDashboardLayoutSetting } from '@/application/database-yjs/dashboard-layout';
import { deleteOwnedDatabaseView, resolveDashboardViewOwner } from '@/application/database-yjs/dashboard-owned-view-ops';
import { createReplacementWidgetView } from '@/application/database-yjs/dashboard-replacement-view';
import { seedChartType } from '@/application/database-yjs/dashboard-widget-seed';
import { DashboardRow } from '@/application/database-yjs/dashboard.type';
import { getDatabaseFromDoc } from '@/application/database-yjs/database-view-doc-ops';
import { getOrCreateDatabaseHistoryManager } from '@/application/database-yjs/history';
import {
  DatabaseViewLayout,
  YDatabase,
  YDatabaseView,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
  YSharedRoot,
} from '@/application/types';

import { DashboardProvider, useDashboardContext } from '../DashboardContext';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));
jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));
jest.mock('@/utils/log', () => ({ Log: { warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() } }));
jest.mock('@/application/database-yjs/dashboard-owned-view-ops', () => ({
  ...jest.requireActual('@/application/database-yjs/dashboard-owned-view-ops'),
  deleteOwnedDatabaseView: jest.fn(),
  repairDashboardOwnerMarkers: jest.fn().mockResolvedValue(0),
  resolveDashboardViewOwner: jest.fn(),
}));
jest.mock('@/application/database-yjs/dashboard-replacement-view', () => ({
  ...jest.requireActual('@/application/database-yjs/dashboard-replacement-view'),
  createReplacementWidgetView: jest.fn(),
}));

const createMock = createReplacementWidgetView as jest.MockedFunction<typeof createReplacementWidgetView>;
const deleteMock = deleteOwnedDatabaseView as jest.Mock;

const HOST_DB = 'host-db';
const DASHBOARD = 'dash';
const TASKS = { widgetId: 'w1', databaseId: 'tasks-db', viewId: 'tasks-table', containerViewId: 'tasks-page' };
const CRM = { widgetId: 'w1', databaseId: 'crm-db', viewId: 'crm-table', containerViewId: 'crm-page' };

/** A dashboard with a Board, `w1`, and a Donut chart, `w2`, of its own database. */
function createDoc() {
  const doc = new Y.Doc() as unknown as YDoc;
  const sharedRoot = doc.getMap(YjsEditorKey.data_section) as YSharedRoot;
  const database = new Y.Map() as YDatabase;
  const views = new Y.Map<YDatabaseView>();
  const addView = (viewId: string, layout: DatabaseViewLayout) => {
    const view = new Y.Map() as YDatabaseView;

    view.set(YjsDatabaseKey.layout, layout as never);
    views.set(viewId, view);
    return view;
  };

  sharedRoot.set(YjsEditorKey.database, database);
  database.set(YjsDatabaseKey.id, HOST_DB);
  database.set(YjsDatabaseKey.views, views as never);
  const dashboard = addView(DASHBOARD, DatabaseViewLayout.Dashboard);
  const board = addView('board', DatabaseViewLayout.Board);

  addView('chart', DatabaseViewLayout.Chart);
  seedChartType(sharedRoot, 'chart', ChartType.Donut);
  const widgets = [
    { id: 'w1', viewId: 'board', databaseId: HOST_DB, width: 5 },
    { id: 'w2', viewId: 'chart', databaseId: HOST_DB, width: 7 },
  ];
  const writeRows = (rows: DashboardRow[]) => doc.transact(() => updateDashboardLayoutSetting(dashboard, { rows }));

  writeRows([{ id: 'r1', height: 360, widgets }]);
  const stored = () => readDashboardLayoutSetting(database, DASHBOARD).rows.flatMap((row) => row.widgets);
  /** What every widget shows: `<widget> <database> <view>`. */
  const shown = () => stored().map(({ id, databaseId, viewId }) => `${id} ${databaseId} ${viewId}`);

  return { doc, addView, board, widgets, writeRows, stored, shown };
}

const BEFORE = ['w1 host-db board', 'w2 host-db chart'];

function render(doc: YDoc, access: { readOnly: boolean; dashboard?: string } = { readOnly: false }) {
  const wrapper = ({ children }: { children: ReactNode }) => {
    const dashboard = access.dashboard ?? DASHBOARD;
    const value: DatabaseContextState = {
      readOnly: access.readOnly,
      databaseDoc: doc,
      databasePageId: dashboard,
      activeViewId: dashboard,
      rowMap: {},
      workspaceId: 'ws',
      deletePage: jest.fn().mockResolvedValue(undefined),
    };

    return (
      <DatabaseContext.Provider value={value}>
        <DashboardProvider>{children}</DashboardProvider>
      </DatabaseContext.Provider>
    );
  };

  return renderHook(() => useDashboardContext(), { wrapper });
}

/** Every creation waits until the test ends it with `finish` or `fail`. */
function holdCreations() {
  const running: { finish: (viewId: string) => void; fail: (error: unknown) => void }[] = [];

  createMock.mockImplementation(() => new Promise((resolve, reject) => running.push({ finish: resolve, fail: reject })));
  return {
    finish: (index: number, viewId: string) => act(async () => running[index].finish(viewId)),
    fail: (index: number, error: unknown) => act(async () => running[index].fail(error)),
  };
}

const DESKTOP_WIDTH = window.innerWidth;

function resizeTo(width: number) {
  act(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    window.dispatchEvent(new Event('resize'));
  });
}

afterEach(() => resizeTo(DESKTOP_WIDTH));
beforeEach(() => {
  jest.clearAllMocks();
  createMock.mockReset();
  deleteMock.mockResolvedValue(undefined);
  (resolveDashboardViewOwner as jest.Mock).mockResolvedValue(null);
});

describe('selectWidgetDatabase', () => {
  it('shows a new view of the database with the layout of the widget, in one undo step', async () => {
    const { doc, stored, shown } = createDoc();
    const history = getOrCreateDatabaseHistoryManager(doc);
    const { result } = render(doc);

    createMock.mockResolvedValue('new-view');
    await act(() => result.current.ownedViews.selectWidgetDatabase(TASKS));

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock).toHaveBeenCalledWith(expect.objectContaining({ databaseDoc: doc }), {
      ...TASKS,
      owner: DASHBOARD,
      kind: { layout: DatabaseViewLayout.Board },
      baseName: 'Board',
      isWanted: expect.any(Function),
    });
    expect(shown()).toEqual(['w1 tasks-db new-view', 'w2 host-db chart']);
    expect(stored().map((widget) => widget.width)).toEqual([5, 7]);
    expect(deleteMock).not.toHaveBeenCalled();
    act(() => void history.undo());
    expect(shown()).toEqual(BEFORE);
    expect(history.canUndo()).toBe(false);
    act(() => void history.redo());
    expect(shown()).toEqual(['w1 tasks-db new-view', 'w2 host-db chart']);
  });

  it('deletes the old view of the widget on Done, if the dashboard owns it', async () => {
    const { doc, board } = createDoc();

    board.set(YjsDatabaseKey.dashboard_owner, DASHBOARD);
    (resolveDashboardViewOwner as jest.Mock).mockResolvedValue(DASHBOARD);
    const { result } = render(doc);

    createMock.mockResolvedValue('new-view');
    act(() => result.current.setEditing(true));
    await act(() => result.current.ownedViews.selectWidgetDatabase(TASKS));
    expect(deleteMock).not.toHaveBeenCalled();
    await act(async () => result.current.setEditing(false));
    expect(deleteMock.mock.calls.map(([, view]) => view)).toEqual([{ viewId: 'board', databaseId: HOST_DB }]);
  });

  it('keeps the type of a chart', async () => {
    const { doc } = createDoc();
    const { result } = render(doc);

    createMock.mockResolvedValue('new-view');
    await act(() => result.current.ownedViews.selectWidgetDatabase({ ...TASKS, widgetId: 'w2' }));
    expect(createMock.mock.calls[0][1]).toMatchObject({
      kind: { layout: DatabaseViewLayout.Chart, chartType: ChartType.Donut },
      baseName: 'Chart',
    });
  });

  it('uses a layout that was chosen a moment before', async () => {
    const { doc, board } = createDoc();
    const { result } = render(doc);

    createMock.mockResolvedValue('new-view');
    await act(async () => {
      board.set(YjsDatabaseKey.layout, DatabaseViewLayout.List as never);
      await result.current.ownedViews.selectWidgetDatabase(TASKS);
    });
    expect(createMock.mock.calls[0][1]).toMatchObject({ kind: { layout: DatabaseViewLayout.List }, baseName: 'List' });
  });

  it('shows the newest choice and deletes the view of an older one that comes later', async () => {
    const { doc, shown } = createDoc();
    const { result } = render(doc);
    const { finish } = holdCreations();

    act(() => {
      void result.current.ownedViews.selectWidgetDatabase(TASKS);
      void result.current.ownedViews.selectWidgetDatabase(CRM);
    });
    // The older one creates nothing if it has not started yet.
    expect(createMock.mock.calls.map(([, params]) => params.isWanted())).toEqual([false, true]);
    await finish(1, 'crm-view');
    await finish(0, 'tasks-view');

    expect(shown()[0]).toBe('w1 crm-db crm-view');
    expect(deleteMock.mock.calls.map(([, view]) => view)).toEqual([{ viewId: 'tasks-view', databaseId: 'tasks-db' }]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('shows the running creation of a database that is chosen again after another one', async () => {
    const { doc, shown } = createDoc();
    const { result } = render(doc);
    const { finish } = holdCreations();

    act(() => {
      void result.current.ownedViews.selectWidgetDatabase(TASKS);
      void result.current.ownedViews.selectWidgetDatabase(CRM);
      void result.current.ownedViews.selectWidgetDatabase(TASKS);
    });
    expect(createMock).toHaveBeenCalledTimes(2);
    expect(createMock.mock.calls.map(([, params]) => params.isWanted())).toEqual([true, false]);
    await finish(0, 'tasks-view');
    await finish(1, 'crm-view');

    expect(shown()[0]).toBe('w1 tasks-db tasks-view');
    expect(deleteMock.mock.calls.map(([, view]) => view)).toEqual([{ viewId: 'crm-view', databaseId: 'crm-db' }]);
  });

  it('creates another view for a database that is chosen again while its late view is being deleted', async () => {
    const { doc, shown } = createDoc();
    const { result } = render(doc);
    const { finish } = holdCreations();
    let endDeletion!: () => void;

    deleteMock.mockImplementationOnce(() => new Promise<void>((resolve) => (endDeletion = resolve)));
    act(() => {
      void result.current.ownedViews.selectWidgetDatabase(TASKS);
      void result.current.ownedViews.selectWidgetDatabase(CRM);
    });
    await finish(0, 'late-view');
    act(() => void result.current.ownedViews.selectWidgetDatabase(TASKS));
    await act(async () => endDeletion());
    expect(createMock.mock.calls.map(([, params]) => params.isWanted())).toEqual([false, false, true]);
    await finish(2, 'tasks-view');
    expect(shown()[0]).toBe('w1 tasks-db tasks-view');
  });

  it('keeps the view of the current database and drops an older choice', async () => {
    const { doc, shown } = createDoc();
    const { result } = render(doc);
    const { finish } = holdCreations();

    act(() => {
      void result.current.ownedViews.selectWidgetDatabase(TASKS);
      void result.current.ownedViews.selectWidgetDatabase({ widgetId: 'w1', databaseId: HOST_DB, viewId: DASHBOARD });
    });
    expect(createMock).toHaveBeenCalledTimes(1);
    await finish(0, 'tasks-view');
    expect(shown()).toEqual(BEFORE);
    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('serves two widgets at the same time', async () => {
    const { doc, shown } = createDoc();
    const { result } = render(doc);
    const { finish } = holdCreations();

    act(() => {
      void result.current.ownedViews.selectWidgetDatabase(TASKS);
      void result.current.ownedViews.selectWidgetDatabase({ ...TASKS, widgetId: 'w2' });
    });
    await finish(1, 'chart-view');
    await finish(0, 'board-view');
    expect(shown()).toEqual(['w1 tasks-db board-view', 'w2 tasks-db chart-view']);
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it('shows a choice made just before Done', async () => {
    const { doc, shown } = createDoc();
    const { result } = render(doc);
    const { finish } = holdCreations();

    act(() => result.current.setEditing(true));
    act(() => void result.current.ownedViews.selectWidgetDatabase(TASKS));
    act(() => result.current.setEditing(false));
    await finish(0, 'tasks-view');
    expect(shown()[0]).toBe('w1 tasks-db tasks-view');
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it.each([
    'the widget is removed',
    'the widget shows another view',
    'write access ends',
    'the phone layout starts',
    'the dashboard is closed',
  ])('deletes the new view and changes nothing if %s meanwhile', async (event) => {
    const { doc, widgets, writeRows, shown } = createDoc();
    const access = { readOnly: false };
    const { result, rerender, unmount } = render(doc, access);
    const { finish } = holdCreations();

    act(() => void result.current.ownedViews.selectWidgetDatabase(TASKS));
    act(() => {
      if (event === 'the widget is removed') writeRows([{ id: 'r1', height: 360, widgets: [widgets[1]] }]);
      if (event === 'the widget shows another view') {
        writeRows([{ id: 'r1', height: 360, widgets: [{ ...widgets[0], viewId: 'theirs' }, widgets[1]] }]);
      }

      if (event === 'write access ends') access.readOnly = true;
      if (event === 'the phone layout starts') resizeTo(390);
      if (event === 'the dashboard is closed') unmount();
      else rerender();
    });
    const before = shown();

    expect(createMock.mock.calls[0][1].isWanted()).toBe(false);
    await finish(0, 'tasks-view');
    expect(shown()).toEqual(before);
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(deleteMock).toHaveBeenCalledWith(expect.anything(), { viewId: 'tasks-view', databaseId: 'tasks-db' });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('creates another view for the copy of the dashboard, whose widgets have the same ids', async () => {
    const { doc, addView, widgets, shown } = createDoc();
    const access = { readOnly: false, dashboard: DASHBOARD };
    const { result, rerender } = render(doc, access);
    const { finish } = holdCreations();
    const rows = [{ id: 'r1', height: 360, widgets }];

    act(() => void result.current.ownedViews.selectWidgetDatabase(TASKS));
    act(() => {
      doc.transact(() => updateDashboardLayoutSetting(addView('copy', DatabaseViewLayout.Dashboard), { rows }));
      access.dashboard = 'copy';
      rerender();
    });
    act(() => void result.current.ownedViews.selectWidgetDatabase(TASKS));
    expect(createMock.mock.calls.map(([, { owner }]) => owner)).toEqual([DASHBOARD, 'copy']);
    await finish(0, 'first-view');
    await finish(1, 'second-view');
    expect(shown()).toEqual(BEFORE);
    expect(readDashboardLayoutSetting(getDatabaseFromDoc(doc), 'copy').rows[0].widgets[0]).toMatchObject({
      databaseId: 'tasks-db',
      viewId: 'second-view',
    });
    expect(deleteMock.mock.calls.map(([, view]) => view)).toEqual([{ viewId: 'first-view', databaseId: 'tasks-db' }]);
  });

  it('writes and deletes nothing if the creation stopped because the view was not wanted any more', async () => {
    const { doc, shown } = createDoc();
    const { result } = render(doc);

    createMock.mockResolvedValue(null);
    await act(() => result.current.ownedViews.selectWidgetDatabase(TASKS));
    expect(shown()).toEqual(BEFORE);
    expect(deleteMock).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('tells about a failure, keeps the old view and can be tried again', async () => {
    const { doc, shown } = createDoc();
    const { result } = render(doc);

    createMock.mockRejectedValueOnce(new Error('no connection')).mockResolvedValueOnce('new-view');
    await act(() => result.current.ownedViews.selectWidgetDatabase(TASKS));
    expect(shown()).toEqual(BEFORE);
    expect((toast.error as jest.Mock).mock.calls).toEqual([['Could not create the view']]);
    await act(() => result.current.ownedViews.selectWidgetDatabase(TASKS));
    expect(shown()[0]).toBe('w1 tasks-db new-view');
  });

  it('says that a connection is needed while offline', async () => {
    const { doc, shown } = createDoc();
    const { result } = render(doc);
    const online = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

    createMock.mockImplementation(
      jest.requireActual('@/application/database-yjs/dashboard-replacement-view').createReplacementWidgetView
    );
    await act(() => result.current.ownedViews.selectWidgetDatabase(TASKS));
    online.mockRestore();
    expect(shown()).toEqual(BEFORE);
    expect((toast.error as jest.Mock).mock.calls).toEqual([
      ['Connect to the internet to create dashboard widget views.'],
    ]);
  });

  it('is silent about the failure of an older choice', async () => {
    const { doc, shown } = createDoc();
    const { result } = render(doc);
    const { finish, fail } = holdCreations();

    act(() => {
      void result.current.ownedViews.selectWidgetDatabase(TASKS);
      void result.current.ownedViews.selectWidgetDatabase(CRM);
    });
    await fail(0, new Error('no connection'));
    expect(toast.error).not.toHaveBeenCalled();
    await finish(1, 'crm-view');
    expect(shown()[0]).toBe('w1 crm-db crm-view');
  });

  it('creates nothing without the view of the widget, whose layout the new view takes over', async () => {
    const { doc, widgets, writeRows } = createDoc();
    const { result } = render(doc);

    act(() => writeRows([{ id: 'r1', height: 360, widgets: [{ ...widgets[0], viewId: 'gone' }] }]));
    await act(() => result.current.ownedViews.selectWidgetDatabase(TASKS));
    expect(createMock).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('Could not create the view');
  });

  it('does nothing for a reader, on a phone and for a widget that is gone', async () => {
    const reader = render(createDoc().doc, { readOnly: true });
    const editor = render(createDoc().doc);

    await act(() => reader.result.current.ownedViews.selectWidgetDatabase(TASKS));
    await act(() => editor.result.current.ownedViews.selectWidgetDatabase({ ...TASKS, widgetId: 'gone' }));
    resizeTo(390);
    expect(editor.result.current.mobileContext).toBe(true);
    await act(() => editor.result.current.ownedViews.selectWidgetDatabase(TASKS));
    expect(createMock).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});
