import { act, fireEvent, renderHook } from '@testing-library/react';
import { Fragment, type ReactNode, useMemo } from 'react';
import { toast } from 'sonner';
import * as Y from 'yjs';

import { AtomicCreationPendingError, type AtomicCreationRecord } from '@/application/atomic-creation';
import { ERROR_CODE } from '@/application/constants';
import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs';
import {
  readDashboardLayoutSetting,
  replaceDashboardWidgetView,
  updateDashboardLayoutSetting,
} from '@/application/database-yjs/dashboard-layout';
import {
  createOwnedDatabaseView,
  deleteOwnedDatabaseView,
  duplicateOwnedDatabaseView,
} from '@/application/database-yjs/dashboard-owned-view-ops';
import { DashboardRow } from '@/application/database-yjs/dashboard.type';
import { getOrCreateDatabaseHistoryManager } from '@/application/database-yjs/history';
import { DatabaseViewLayout, YDatabase, YDatabaseView, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import { desktopReminderButton, FreshDesktopReminder } from '@/components/feature-prompts/__tests__/desktopReminder';

import { DashboardProvider, useDashboardContext } from '../../DashboardContext';
import { selectPendingAdd, withPendingWidget } from '../../DashboardGrid';
import { useAddWidgetFlow, UseAddWidgetFlowOptions } from '../useAddWidgetFlow';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));
jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));
jest.mock('@/utils/log', () => ({ Log: { warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() } }));
jest.mock('@atlaskit/pragmatic-drag-and-drop-live-region', () => ({ announce: jest.fn(), cleanup: jest.fn() }));

let mockPlan: string | null = 'pro';
let mockOnline = true;

jest.mock('@/components/app/hooks/useSubscriptionPlan', () => ({
  useSubscriptionPlan: () => ({ loadSubscription: async () => mockPlan }),
}));
jest.mock('@/application/workspace-plan-policy', () => ({
  getWorkspacePlanPolicy: () => ({
    requiresOnlineViewCreation: () => !mockOnline,
    hasProAccess: (plan: string | null) => plan === 'pro',
    getUpgradeMessage: (message: string) => message,
  }),
}));
jest.mock('@/application/database-yjs/dashboard-owned-view-ops', () => ({
  ...jest.requireActual('@/application/database-yjs/dashboard-owned-view-ops'),
  createOwnedDatabaseView: jest.fn(),
  duplicateOwnedDatabaseView: jest.fn(),
  deleteOwnedDatabaseView: jest.fn(),
  repairDashboardOwnerMarkers: jest.fn().mockResolvedValue(0),
}));

const createMock = createOwnedDatabaseView as jest.Mock;
const copyMock = jest.mocked(duplicateOwnedDatabaseView);
const deleteMock = deleteOwnedDatabaseView as jest.Mock;
const toastError = toast.error as jest.Mock;

const DATABASE_ID = 'host-db';
const DASHBOARD = 'dash';

function rowOf(id: string, count: number): DashboardRow {
  return {
    id,
    height: 360,
    widgets: Array.from({ length: count }, (_, index) => ({
      id: `${id}-w${index}`,
      viewId: `${id}-v${index}`,
      databaseId: DATABASE_ID,
      width: 12 / count,
    })),
  };
}

function createDoc(rows: DashboardRow[]) {
  const doc = new Y.Doc() as unknown as YDoc;
  const database = new Y.Map() as YDatabase;
  const views = new Y.Map<YDatabaseView>();
  const view = new Y.Map() as YDatabaseView;

  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  database.set(YjsDatabaseKey.id, DATABASE_ID);
  database.set(YjsDatabaseKey.views, views as never);
  views.set(DASHBOARD, view);
  doc.transact(() => updateDashboardLayoutSetting(view, { rows }));
  return { doc, database, views, view };
}

/** The server's new view as it lands in the host doc: a layout, a name and the owner mirror. */
function addCreatedView(
  doc: YDoc,
  views: Y.Map<YDatabaseView>,
  viewId: string,
  layout: DatabaseViewLayout,
  name: string
) {
  const created = new Y.Map() as YDatabaseView;

  doc.transact(() => {
    created.set(YjsDatabaseKey.layout, layout as never);
    created.set(YjsDatabaseKey.name, name);
    created.set(YjsDatabaseKey.dashboard_owner, DASHBOARD);
    views.set(viewId, created);
  }, 'server');
}

/** `access.readOnly` is read on every render: a test flips it and re-renders. */
function renderFlow(
  doc: YDoc,
  database: YDatabase,
  access: { readOnly?: boolean; withReminder?: boolean } = {},
  flowOverrides: Partial<UseAddWidgetFlowOptions> = {}
) {
  const selectWidget = jest.fn();
  const announce = jest.fn();
  const updatePage = jest.fn().mockResolvedValue(undefined);
  const deletePage = jest.fn().mockResolvedValue(undefined);

  function Wrapper({ children }: { children: ReactNode }) {
    const readOnly = access.readOnly ?? false;
    const Reminder = access.withReminder ? FreshDesktopReminder : Fragment;
    const value = useMemo<DatabaseContextState>(
      () => ({
        readOnly,
        databaseDoc: doc,
        databasePageId: DASHBOARD,
        activeViewId: DASHBOARD,
        rowMap: {},
        workspaceId: 'ws',
        updatePage,
        deletePage,
      }),
      [readOnly]
    );

    return (
      <DatabaseContext.Provider value={value}>
        <Reminder><DashboardProvider>{children}</DashboardProvider></Reminder>
      </DatabaseContext.Provider>
    );
  }

  const hook = renderHook(
    () => {
      const context = useDashboardContext();
      const flow = useAddWidgetFlow({
        hostDoc: doc,
        hostDatabaseId: context.hostDatabaseId,
        canEnterEdit: context.canEnterEdit,
        editing: context.isEditing && context.canEdit,
        canEdit: context.canEdit,
        pinEditing: context.pinEditing,
        getRows: () => readDashboardLayoutSetting(database, DASHBOARD).rows,
        updateRows: context.updateRows,
        ownedViews: context.ownedViews,
        selectWidget,
        announce,
        scrollToWidget: jest.fn(),
        openSourcePanel: jest.fn(),
        preloadPicker: jest.fn(),
        workspaceId: 'ws',
        updatePage,
        ...flowOverrides,
      });

      return { context, ...flow };
    },
    { wrapper: Wrapper }
  );

  return { ...hook, selectWidget, announce, updatePage };
}

async function settle() {
  await act(async () => {
    for (let index = 0; index < 8; index += 1) await Promise.resolve();
  });
}

function stored(database: YDatabase) {
  return readDashboardLayoutSetting(database, DASHBOARD).rows;
}

function pendingCreationError(cause: unknown, state: AtomicCreationRecord['state'] = 'pending') {
  return new AtomicCreationPendingError({
    id: 'pending-chart', serverUrl: 'https://test.appflowy.cloud', userId: 'test-user', workspaceId: 'ws',
    kind: 'database-view', logicalTarget: 'default-chart', requestId: 'chart-request', requestJson: '{}',
    state, createdAt: Date.now(),
  }, cause);
}

beforeEach(() => {
  jest.clearAllMocks();
  createMock.mockReset();
  copyMock.mockReset();
  mockPlan = 'pro';
  mockOnline = true;
});

afterEach(() => jest.restoreAllMocks());

describe('useAddWidgetFlow', () => {
  it('keeps the dashboard unchanged when Add widget is cancelled', async () => {
    const { doc, database } = createDoc([]);
    const { result } = renderFlow(doc, database, { withReminder: true });

    act(() => result.current.startAddWidget({ type: 'new_row' }));
    fireEvent.click(await desktopReminderButton('cancel'));
    await settle();
    expect(result.current.api.flow.getState().kind).toBe('idle');
    expect(createMock).not.toHaveBeenCalled();
    expect(stored(database)).toEqual([]);
  });

  it.each([
    ['hosted Chart', 'cancel'], ['hosted Chart', 'continue'],
    ['another database', 'cancel'], ['another database', 'continue'],
  ] as const)('waits for %s replacement confirmation (%s) before creating a second view', async (target, choice) => {
    mockPlan = 'free';
    const { doc, database, views } = createDoc([]);
    const { result } = renderFlow(doc, database, { withReminder: true });

    createMock.mockImplementation(async (_deps, params) => {
      const id = params.layout === DatabaseViewLayout.Grid ? 'first' : 'replacement';

      if (params.databaseId === DATABASE_ID) addCreatedView(doc, views, id, params.layout, params.baseName);
      return id;
    });
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    const initial = await desktopReminderButton('continue');

    expect(createMock).not.toHaveBeenCalled();
    fireEvent.click(initial);
    await settle();
    expect(stored(database)[0].widgets[0].viewId).toBe('first');
    expect(result.current.api.flow.getState()).toMatchObject({ kind: 'open', viewId: 'first' });
    act(() => {
      if (target === 'hosted Chart') {
        result.current.bindFlowView({ viewId: 'first', switchLayout: jest.fn() });
        result.current.api.flow.dispatch({ type: 'pick_layout', layout: DatabaseViewLayout.Chart });
      } else {
        result.current.api.createInDatabase('other-db', 'other-anchor', DatabaseViewLayout.Board);
      }
    });
    const button = await desktopReminderButton(choice);

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(stored(database)[0].widgets[0].viewId).toBe('first');
    fireEvent.click(button);
    await settle();
    expect(createMock).toHaveBeenCalledTimes(choice === 'cancel' ? 1 : 2);
    expect(stored(database)[0].widgets[0].viewId).toBe(choice === 'cancel' ? 'first' : 'replacement');
  });

  it.each(['pro', 'free'])('never stores a shared reference when picking a view offline on %s', async (plan) => {
    mockPlan = plan;
    const { doc, database } = createDoc([]);
    const { result, selectWidget } = renderFlow(doc, database, { withReminder: true });
    const writes = jest.fn();

    doc.on('update', writes);
    jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();

    expect(createMock).not.toHaveBeenCalled();
    expect(deleteMock).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
    expect(result.current.api.flow.getState().kind).toBe('choosing_existing');
    const pending = selectPendingAdd(result.current.api.flow.getState());

    expect(pending).not.toBeNull();
    expect(selectWidget).toHaveBeenCalledWith(pending!.widgetId);
    // Creation choices cannot escape the existing-only state, including programmatic dispatches.
    act(() => result.current.api.flow.dispatch({ type: 'pick_layout', layout: DatabaseViewLayout.Board }));
    act(() => result.current.api.createInDatabase('other-db', 'other-grid', DatabaseViewLayout.Grid));
    expect(result.current.api.flow.getState().kind).toBe('choosing_existing');
    expect(writes).not.toHaveBeenCalled();

    act(() => result.current.api.flow.dispatch({ type: 'pick_existing', viewId: 'shared', databaseId: 'other-db' }));
    await settle();
    expect(stored(database)).toEqual([]);
    expect(copyMock).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
    expect(deleteMock).not.toHaveBeenCalled();
    expect(result.current.api.flow.getState()).toEqual({ kind: 'idle' });
    expect(toastError).toHaveBeenCalledWith('Connect to the internet to create dashboard widget views.');
  });

  it('dismisses an offline pending add without writing a widget or creating a view', async () => {
    const { doc, database } = createDoc([]);
    const { result } = renderFlow(doc, database);
    const writes = jest.fn();

    doc.on('update', writes);
    jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    act(() => result.current.api.flow.dispatch({ type: 'dismiss' }));
    await settle();
    expect(result.current.api.flow.getState()).toEqual({ kind: 'idle' });
    expect(stored(database)).toEqual([]);
    expect(writes).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it('copies a view after reconnecting while the pending picker is open', async () => {
    const { doc, database, view } = createDoc([rowOf('a', 4), rowOf('b', 4), rowOf('c', 3)]);
    const { result, announce } = renderFlow(doc, database);

    const online = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

    act(() => result.current.startAddWidget({ type: 'new_row' }));
    act(() => doc.transact(() => updateDashboardLayoutSetting(view, {
      rows: [rowOf('a', 4), rowOf('b', 4), rowOf('c', 4)],
    }), 'remote'));
    online.mockReturnValue(true);
    copyMock.mockResolvedValueOnce('owned-copy');
    act(() => result.current.api.flow.dispatch({ type: 'pick_existing', viewId: 'shared', databaseId: 'other-db' }));
    await settle();
    expect(stored(database).flatMap((row) => row.widgets)).toHaveLength(13);
    expect(stored(database)[3].widgets[0]).toMatchObject({ viewId: 'owned-copy', databaseId: 'other-db' });
    expect(announce).not.toHaveBeenCalled();
    expect(createMock).not.toHaveBeenCalled();
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it.each([
    { code: 1012, message: 'Permission denied', guidance: "You don't have permission to do this." },
    { code: 1028, message: 'Storage limit exceeded', guidance: 'This workspace has reached its storage limit.' },
    { code: 400, message: 'Dashboard is full', guidance: 'Error 400: Could not create the view' },
    { code: -1, message: 'Network unavailable', guidance: 'Error -1: Could not create the view' },
  ])('does not retry a rejected Chart as Table for $message', async ({ guidance, ...error }) => {
    const { doc, database } = createDoc([]);
    const { result } = renderFlow(doc, database);

    createMock.mockRejectedValue(error);
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(stored(database)).toEqual([]);
    expect(result.current.api.flow.getState()).toEqual({ kind: 'idle' });
    expect(toastError).toHaveBeenCalledWith(guidance);
  });

  it('creates a thirteenth widget', async () => {
    const { doc, database, views } = createDoc([rowOf('a', 4), rowOf('b', 4), rowOf('c', 4)]);
    const { result, announce } = renderFlow(doc, database);

    createMock.mockImplementation(async (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) => {
      addCreatedView(doc, views, 'extra-view', params.layout, params.baseName);
      return 'extra-view';
    });
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();
    expect(stored(database).flatMap((row) => row.widgets)).toHaveLength(13);

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(announce).not.toHaveBeenCalled();
    expect(result.current.api.flow.getState().kind).toBe('open');
  });

  it('adds a fifth widget to the same row', async () => {
    const { doc, database, views } = createDoc([rowOf('a', 4)]);
    const { result, announce } = renderFlow(doc, database);

    createMock.mockImplementation(async (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) => {
      addCreatedView(doc, views, 'extra-view', params.layout, params.baseName);
      return 'extra-view';
    });
    act(() => result.current.startAddWidget({ type: 'existing_row', rowId: 'a', index: 4 }));
    await settle();
    expect(stored(database).flatMap((row) => row.widgets)).toHaveLength(5);

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(announce).not.toHaveBeenCalled();
  });

  it('inserts one selected widget with the id it showed while pending, split 12 / n, as one undo step', async () => {
    const { doc, database, views } = createDoc([rowOf('a', 1)]);
    const history = getOrCreateDatabaseHistoryManager(doc);
    const { result, selectWidget } = renderFlow(doc, database);

    let release: () => void = () => undefined;

    createMock.mockImplementation(
      (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) =>
        new Promise<string>((resolve) => {
          release = () => {
            addCreatedView(doc, views, 'chart-1', params.layout, params.baseName);
            resolve('chart-1');
          };
        })
    );
    act(() => result.current.startAddWidget({ type: 'existing_row', rowId: 'a', index: 1 }));
    await settle();

    // Pending first: a preview at its place, selected, never persisted.
    const pending = selectPendingAdd(result.current.api.flow.getState());

    expect(pending).not.toBeNull();
    const widgetId = pending?.widgetId as string;

    expect(withPendingWidget(stored(database), pending)[0].widgets.map((widget) => [widget.id, widget.width])).toEqual([
      ['a-w0', 6],
      [widgetId, 6],
    ]);
    expect(stored(database)[0].widgets).toHaveLength(1);
    expect(selectWidget).toHaveBeenCalledWith(widgetId);
    await act(async () => {
      release();
      for (let index = 0; index < 6; index += 1) await Promise.resolve();
    });

    expect(createMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        databaseId: DATABASE_ID,
        anchorViewId: DASHBOARD,
        layout: DatabaseViewLayout.Chart,
        baseName: 'Chart',
        owner: DASHBOARD,
      })
    );
    expect(stored(database)[0].widgets.map((widget) => [widget.id, widget.viewId, widget.width])).toEqual([
      ['a-w0', 'a-v0', 6],
      [widgetId, 'chart-1', 6],
    ]);
    expect(result.current.api.flow.getState()).toMatchObject({ kind: 'open', widgetId, viewId: 'chart-1' });

    // The seeded chart is not in the history: undo removes the widget only, redo brings it back.
    const chart = () =>
      (views.get('chart-1')?.get(YjsDatabaseKey.layout_settings) as unknown as Y.Map<Y.Map<unknown>>).get('3');

    expect(chart()?.get('chart_type')).toBe(4n);
    act(() => {
      history.undo();
    });
    expect(stored(database)[0].widgets.map((widget) => widget.id)).toEqual(['a-w0']);
    expect(chart()?.get('show_title')).toBe(true);
    act(() => {
      history.redo();
    });
    expect(stored(database)[0].widgets.map((widget) => widget.id)).toEqual(['a-w0', widgetId]);
  });

  it('retries a Chart the plan refuses as a table named "Table"', async () => {
    const { doc, database, views } = createDoc([]);
    const { result } = renderFlow(doc, database);

    createMock
      .mockRejectedValueOnce({ code: 1076, message: 'Pro required' })
      .mockImplementationOnce(async (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) => {
        addCreatedView(doc, views, 'table-1', params.layout, params.baseName);
        return 'table-1';
      });
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();

    expect(createMock.mock.calls.map(([, params]) => [params.layout, params.baseName])).toEqual([
      [DatabaseViewLayout.Chart, 'Chart'],
      [DatabaseViewLayout.Grid, 'Table'],
    ]);
    expect(stored(database)[0].widgets[0].viewId).toBe('table-1');
    expect(toastError).not.toHaveBeenCalled();
  });

  it('falls back to one Table when an uncommitted atomic Chart is explicitly refused by the plan', async () => {
    createMock.mockReset();
    const { doc, database, views } = createDoc([]);
    const { result } = renderFlow(doc, database);
    const refusal = pendingCreationError({ code: ERROR_CODE.INVALID_SUBSCRIPTION_PLAN, message: 'Pro required' });

    createMock.mockRejectedValueOnce(refusal).mockImplementationOnce(async (_deps: unknown, params) => {
      addCreatedView(doc, views, 'table-1', params.layout, params.baseName);
      return 'table-1';
    });
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();

    expect(createMock.mock.calls.map(([, params]) => [params.layout, params.baseName])).toEqual([
      [DatabaseViewLayout.Chart, 'Chart'], [DatabaseViewLayout.Grid, 'Table'],
    ]);
    expect(stored(database).flatMap((row) => row.widgets).map((widget) => widget.viewId)).toEqual(['table-1']);
    expect(views.get('table-1')?.get(YjsDatabaseKey.name)).toBe('Table');
    expect(views.get('table-1')?.get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Grid);
    expect(deleteMock).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it.each([
    ['committed plan refusal', () => pendingCreationError({ code: ERROR_CODE.INVALID_SUBSCRIPTION_PLAN }, 'committed')],
    ['lost response', () => pendingCreationError(new Error('Network response lost'))],
    ['permission refusal', () => pendingCreationError({ code: 1012 })],
  ])('preserves %s for recovery without creating a fallback Table', async (_name, error) => {
    createMock.mockReset();
    const { doc, database } = createDoc([]);
    const { result } = renderFlow(doc, database);

    createMock.mockRejectedValue(error());
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(createMock.mock.calls[0][1].layout).toBe(DatabaseViewLayout.Chart);
    expect(stored(database)).toEqual([]);
    expect(deleteMock).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the default view', () => undefined],
    ['a Chart for the new table', ({ api }) => api.flow.dispatch({ type: 'pick_layout', layout: DatabaseViewLayout.Chart })],
    ['a view in another database', ({ api }) => api.createInDatabase('other-db', 'other-anchor', DatabaseViewLayout.Board)],
    ['a picked view', ({ api }) => api.flow.dispatch({ type: 'pick_existing', viewId: 'picked', databaseId: 'other-db' })],
    ['a duplicate', ({ context }, widgetId) => void context.ownedViews.duplicateWidget(widgetId)],
  ] satisfies [string, (flow: ReturnType<typeof renderFlow>['result']['current'], widgetId: string) => void][])(
    'says why the server refused %s',
    async (name, choose) => {
      mockPlan = 'free';
      const { doc, database, views } = createDoc([]);
      const { result } = renderFlow(doc, database);
      const refusal = pendingCreationError({ code: ERROR_CODE.FILE_STORAGE_LIMIT_EXCEEDED, message: 'Storage limit exceeded' });

      copyMock.mockRejectedValue(refusal);
      createMock.mockRejectedValue(refusal);
      if (name !== 'the default view') {
        createMock.mockImplementationOnce(async (_deps: unknown, params) => {
          addCreatedView(doc, views, 'table', params.layout, params.baseName);
          return 'table';
        });
      }

      act(() => result.current.startAddWidget({ type: 'new_row' }));
      await settle();
      act(() => result.current.bindFlowView({ viewId: 'table', switchLayout: jest.fn() }));
      act(() => {
        choose(result.current, stored(database)[0]?.widgets[0].id);
      });
      await settle();

      expect(toastError.mock.calls).toEqual([['This workspace has reached its storage limit.']]);
      expect(stored(database).flatMap((row) => row.widgets.map((widget) => widget.viewId))).toEqual(
        name === 'the default view' ? [] : ['table']
      );
    }
  );

  it.each([
    ['a server that is busy', () => pendingCreationError({ code: ERROR_CODE.RETRY_LATER }), 'Please try again later.'],
    ['a sign-in that has expired', () => pendingCreationError({ code: 401, httpStatus: 401, sourceDomain: 'http' }), 'Sign in to continue.'],
    ['a lost reply', () => pendingCreationError(new Error('Network response lost')), 'Creation is pending. Retry the original request to finish.'],
    ['a lost connection', () => pendingCreationError({ code: -1, sourceDomain: 'transport' }), 'Creation is pending. Retry the original request to finish.'],
    ['a timeout', () => pendingCreationError({ code: ERROR_CODE.REQUEST_TIMEOUT }), 'Creation is pending. Retry the original request to finish.'],
    ['a server that stopped', () => pendingCreationError({ code: 502, httpStatus: 502, sourceDomain: 'http' }), 'Creation is pending. Retry the original request to finish.'],
    ['a copy that exists', () => pendingCreationError({ code: ERROR_CODE.RECORD_NOT_FOUND }, 'committed'), 'Created, but it could not be opened. Retry to open it.'],
  ])('tells %s apart from a refusal when a picked view is not copied', async (_name, error, message) => {
    const { doc, database } = createDoc([rowOf('a', 1)]);
    const { result } = renderFlow(doc, database);

    copyMock.mockRejectedValueOnce(error());
    act(() => {
      void result.current.context.ownedViews.selectWidgetView({ widgetId: 'a-w0', databaseId: 'other-db', viewId: 'picked' });
    });
    await settle();

    expect(toastError.mock.calls).toEqual([[message]]);
    expect(stored(database)[0].widgets[0].viewId).toBe('a-v0');
  });

  it('starts with a table where Number charts are not available', async () => {
    mockPlan = 'free';
    const { doc, database } = createDoc([]);
    const { result } = renderFlow(doc, database);

    createMock.mockResolvedValue('table-1');
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();

    expect(createMock.mock.calls[0][1]).toMatchObject({ layout: DatabaseViewLayout.Grid, baseName: 'Table' });
  });

  it('rechecks connectivity after resolving the default plan without creating a local fallback', async () => {
    const { doc, database } = createDoc([]);
    const { result } = renderFlow(doc, database);

    act(() => result.current.startAddWidget({ type: 'new_row' }));
    jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await settle();

    expect(createMock).not.toHaveBeenCalled();
    expect(stored(database)).toEqual([]);
    expect(result.current.api.flow.getState()).toEqual({ kind: 'idle' });
    expect(toastError).toHaveBeenCalledWith('Connect to the internet to create dashboard widget views.');
  });

  it.each(['new-source-view', 'existing-source-view'])('handles an offline %s choice without creating a view', async (choice) => {
    const { doc, database, views } = createDoc([rowOf('a', 1)]);
    const { result } = renderFlow(doc, database);

    createMock.mockImplementation(async (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) => {
      addCreatedView(doc, views, 'chart-1', params.layout, params.baseName);
      return 'chart-1';
    });
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();
    const before = stored(database);

    createMock.mockClear();
    jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => {
      if (choice === 'new-source-view') {
        result.current.api.createInDatabase('other-db', 'other-anchor', DatabaseViewLayout.Board);
      } else {
        result.current.api.flow.dispatch({ type: 'pick_existing', viewId: 'a-v0', databaseId: DATABASE_ID });
      }
    });
    await settle();

    expect(createMock).not.toHaveBeenCalled();
    expect(copyMock).not.toHaveBeenCalled();
    expect(stored(database)).toEqual(before);
    expect(toastError).toHaveBeenCalledWith('Connect to the internet to create dashboard widget views.');
  });

  it('removes the pending widget and says so when the view cannot be created', async () => {
    const { doc, database } = createDoc([]);
    const { result } = renderFlow(doc, database);
    const writes = jest.fn();

    doc.on('update', writes);
    createMock.mockRejectedValue(new Error('offline'));
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();

    expect(result.current.api.flow.getState()).toEqual({ kind: 'idle' });
    expect(toastError).toHaveBeenCalledWith('Could not create the view');
    expect(stored(database)).toEqual([]);
  });

  it('retains the created view after a collaborator adds the twelfth widget', async () => {
    const { doc, database, view } = createDoc([rowOf('a', 4), rowOf('b', 4), rowOf('c', 3)]);
    const { result, announce } = renderFlow(doc, database);

    createMock.mockImplementation(async () => {
      doc.transact(
        () => updateDashboardLayoutSetting(view, { rows: [rowOf('a', 4), rowOf('b', 4), rowOf('c', 4)] }),
        'remote'
      );
      return 'late-view';
    });
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();

    expect(deleteMock).not.toHaveBeenCalled();
    expect(stored(database).flatMap((row) => row.widgets.map((widget) => widget.viewId))).toContain('late-view');
    expect(announce).not.toHaveBeenCalled();
  });

  it('keeps the requested row after a collaborator adds its fourth widget', async () => {
    const { doc, database, view } = createDoc([rowOf('a', 3), rowOf('b', 1)]);
    const { result, announce } = renderFlow(doc, database);

    createMock.mockImplementation(async () => {
      doc.transact(() => updateDashboardLayoutSetting(view, { rows: [rowOf('a', 4), rowOf('b', 1)] }), 'remote');
      return 'late-view';
    });
    act(() => result.current.startAddWidget({ type: 'existing_row', rowId: 'a', index: 3 }));
    await settle();

    const rows = stored(database);

    expect(rows.map((row) => row.widgets.map((widget) => widget.viewId))).toEqual([
      ['a-v0', 'a-v1', 'a-v2', 'late-view', 'a-v3'],
      ['b-v0'],
    ]);
    // A move to a new row is not a refusal: nothing is deleted or announced.
    expect(deleteMock).not.toHaveBeenCalled();
    expect(announce).not.toHaveBeenCalled();
  });

  it('still inserts the widget when Edit mode is left during the creation, without a picker', async () => {
    const { doc, database } = createDoc([]);
    const { result } = renderFlow(doc, database);
    let resolve: (id: string) => void = () => undefined;

    createMock.mockImplementation(() => new Promise<string>((done) => (resolve = done)));
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();
    act(() => result.current.context.setEditing(false));
    await act(async () => {
      resolve('chart-1');
      for (let index = 0; index < 6; index += 1) await Promise.resolve();
    });

    expect(stored(database)[0].widgets[0].viewId).toBe('chart-1');
    expect(result.current.api.flow.getState()).toEqual({ kind: 'idle' });
  });

  it('swaps to an owned copy in one write and queues the default view', async () => {
    const { doc, database, views } = createDoc([rowOf('a', 1)]);
    const { result } = renderFlow(doc, database);
    const enqueue = jest.spyOn(result.current.context.ownedViews, 'enqueueOwnedViewDeletion');

    createMock.mockImplementation(async (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) => {
      addCreatedView(doc, views, 'chart-1', params.layout, params.baseName);
      return 'chart-1';
    });
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();
    const writes = jest.fn();

    doc.on('update', writes);
    copyMock.mockResolvedValueOnce('owned-copy');
    act(() => result.current.api.flow.dispatch({ type: 'pick_existing', viewId: 'a-v0', databaseId: DATABASE_ID }));
    await settle();

    expect(copyMock).toHaveBeenCalledWith(expect.anything(), {
      sourceViewId: 'a-v0',
      owner: DASHBOARD,
      databaseId: DATABASE_ID,
      widgetId: stored(database)[1].widgets[0].id,
    });
    expect(writes).toHaveBeenCalledTimes(1);
    expect(stored(database)[0].widgets[0].viewId).toBe('a-v0');
    expect(stored(database)[1].widgets[0].viewId).toBe('owned-copy');
    expect(enqueue).toHaveBeenCalledWith('chart-1', DATABASE_ID);
  });

  it('cleans up a late Source panel copy after a newer selection without touching the source', async () => {
    const { doc, database } = createDoc([rowOf('a', 2)]);
    const { result } = renderFlow(doc, database);
    const pick = result.current.context.ownedViews.selectWidgetView;
    let finish!: (copyId: string) => void;

    copyMock.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    copyMock.mockResolvedValueOnce('latest-copy');
    act(() => {
      void pick({ widgetId: 'a-w0', databaseId: 'other-db', viewId: 'first' });
      void pick({ widgetId: 'a-w0', databaseId: DATABASE_ID, viewId: 'second' });
    });
    await settle();
    finish('late-copy');
    await settle();

    expect(stored(database)[0].widgets.map((widget) => widget.viewId)).toEqual(['latest-copy', 'a-v1']);
    expect(deleteMock).toHaveBeenCalledTimes(1);
    expect(deleteMock).toHaveBeenCalledWith(expect.anything(), { viewId: 'late-copy', databaseId: 'other-db' });
  });

  it('shows the picked view itself when its database cannot be changed', async () => {
    const { doc, database } = createDoc([rowOf('a', 2)]);
    const { result } = renderFlow(doc, database);

    copyMock.mockRejectedValueOnce(pendingCreationError({ code: ERROR_CODE.NOT_HAS_PERMISSION }));
    act(() => {
      void result.current.context.ownedViews.selectWidgetView({ widgetId: 'a-w0', databaseId: 'other-db', viewId: 'theirs' });
    });
    await settle();

    expect(stored(database)[0].widgets[0]).toMatchObject({ id: 'a-w0', viewId: 'theirs', databaseId: 'other-db' });
    expect(toastError).not.toHaveBeenCalled();
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it('adds a widget that shows the picked view itself when its database cannot be changed', async () => {
    const { doc, database, views } = createDoc([]);
    const { result } = renderFlow(doc, database);
    const enqueue = jest.spyOn(result.current.context.ownedViews, 'enqueueOwnedViewDeletion');

    createMock.mockImplementation(async (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) => {
      addCreatedView(doc, views, 'chart-1', params.layout, params.baseName);
      return 'chart-1';
    });
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();
    copyMock.mockRejectedValueOnce(pendingCreationError({ code: ERROR_CODE.NOT_HAS_PERMISSION }));
    act(() => result.current.api.flow.dispatch({ type: 'pick_existing', viewId: 'theirs', databaseId: 'other-db' }));
    await settle();

    expect(stored(database)[0].widgets[0]).toMatchObject({ viewId: 'theirs', databaseId: 'other-db' });
    expect(enqueue).toHaveBeenCalledWith('chart-1', DATABASE_ID);
    expect(toastError).not.toHaveBeenCalled();
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it('never deletes a view it could not copy when a newer selection replaced it', async () => {
    const { doc, database } = createDoc([rowOf('a', 1)]);
    const { result } = renderFlow(doc, database);
    const pick = result.current.context.ownedViews.selectWidgetView;
    let refuse!: (error: unknown) => void;

    copyMock.mockReturnValueOnce(new Promise((_resolve, reject) => { refuse = reject; }));
    copyMock.mockResolvedValueOnce('latest-copy');
    act(() => {
      void pick({ widgetId: 'a-w0', databaseId: 'other-db', viewId: 'theirs' });
      void pick({ widgetId: 'a-w0', databaseId: DATABASE_ID, viewId: 'second' });
    });
    await settle();
    refuse(pendingCreationError({ code: ERROR_CODE.NOT_HAS_PERMISSION }));
    await settle();

    expect(stored(database)[0].widgets[0].viewId).toBe('latest-copy');
    expect(deleteMock).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it.each([
    ['the view cannot be opened', () => ({ code: ERROR_CODE.NOT_HAS_PERMISSION })],
    ['its copy exists already', () => pendingCreationError({ code: ERROR_CODE.NOT_HAS_PERMISSION }, 'committed')],
  ])('keeps the widget and says why when access is missing but %s', async (_name, error) => {
    const { doc, database } = createDoc([rowOf('a', 1)]);
    const { result } = renderFlow(doc, database);

    copyMock.mockRejectedValueOnce(error());
    act(() => {
      void result.current.context.ownedViews.selectWidgetView({ widgetId: 'a-w0', databaseId: 'other-db', viewId: 'theirs' });
    });
    await settle();

    expect(stored(database)[0].widgets[0].viewId).toBe('a-v0');
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it('switches its own view for a type pick and renames an untouched name, outside the undo history', async () => {
    const { doc, database, views } = createDoc([]);
    const history = getOrCreateDatabaseHistoryManager(doc);
    const { result, updatePage } = renderFlow(doc, database);
    const switchLayout = jest.fn();

    createMock.mockImplementation(async (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) => {
      addCreatedView(doc, views, 'chart-1', params.layout, params.baseName);
      return 'chart-1';
    });
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();
    act(() => result.current.bindFlowView({ viewId: 'chart-1', switchLayout }));
    const undoState = history.getSnapshot();
    const rowsBefore = stored(database);

    act(() => result.current.api.flow.dispatch({ type: 'pick_layout', layout: DatabaseViewLayout.Board }));
    await settle();

    expect(switchLayout).toHaveBeenCalledWith(DatabaseViewLayout.Board);
    expect(updatePage).toHaveBeenCalledWith('chart-1', { name: 'Board' });
    expect(views.get('chart-1')?.get(YjsDatabaseKey.name)).toBe('Board');
    expect(stored(database)).toBe(rowsBefore);
    expect(history.getSnapshot()).toBe(undoState);
  });

  it('creates an admitted Chart before replacing its table and keeps the configuration panel on the new view', async () => {
    mockPlan = 'free';
    const { doc, database, views } = createDoc([]);
    const history = getOrCreateDatabaseHistoryManager(doc);
    const { result, updatePage } = renderFlow(doc, database);
    const switchLayout = jest.fn();

    createMock.mockImplementation(async (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) => {
      const id = params.layout === DatabaseViewLayout.Chart ? 'admitted-chart' : 'table';

      addCreatedView(doc, views, id, params.layout, params.baseName);
      return id;
    });
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();
    act(() => result.current.bindFlowView({ viewId: 'table', switchLayout }));
    act(() => result.current.api.flow.dispatch({ type: 'pick_layout', layout: DatabaseViewLayout.Chart }));
    await settle();

    expect(createMock).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        anchorViewId: 'table',
        layout: DatabaseViewLayout.Chart,
        owner: DASHBOARD,
      })
    );
    expect(switchLayout).not.toHaveBeenCalled();
    expect(stored(database)[0].widgets[0].viewId).toBe('admitted-chart');
    expect(result.current.api.flow.getState()).toMatchObject({ kind: 'configuring', viewId: 'admitted-chart' });
    expect(views.get('table')?.get(YjsDatabaseKey.name)).toBe('Table');
    expect(updatePage).not.toHaveBeenCalled();
    await act(async () => {
      history.undo();
    });
    expect(stored(database)).toEqual([]);
    await act(async () => {
      history.redo();
    });
    expect(stored(database)[0].widgets[0].viewId).toBe('admitted-chart');
  });

  it('leaves the table name, layout and reference intact when Chart admission fails', async () => {
    mockPlan = 'free';
    const { doc, database, views } = createDoc([]);
    const { result, updatePage } = renderFlow(doc, database);

    createMock
      .mockImplementationOnce(async (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) => {
        addCreatedView(doc, views, 'table', params.layout, params.baseName);
        return 'table';
      })
      .mockRejectedValueOnce(new Error('Chart quota reached'));
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();
    act(() => result.current.bindFlowView({ viewId: 'table', switchLayout: jest.fn() }));
    act(() => result.current.api.flow.dispatch({ type: 'pick_layout', layout: DatabaseViewLayout.Chart }));
    await settle();

    expect(stored(database)[0].widgets[0].viewId).toBe('table');
    expect(views.get('table')?.get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Grid);
    expect(views.get('table')?.get(YjsDatabaseKey.name)).toBe('Table');
    expect(result.current.api.flow.getState()).toMatchObject({ layout: DatabaseViewLayout.Grid });
    expect(updatePage).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it.each(['before', 'after'])('saves the name typed %s a Chart fails', async (when) => {
    mockPlan = 'free';
    const { doc, database, views } = createDoc([]);
    const { result, updatePage } = renderFlow(doc, database);
    let refuse: (error: Error) => void = () => undefined;

    createMock
      .mockImplementationOnce(async (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) => {
        addCreatedView(doc, views, 'table', params.layout, params.baseName);
        return 'table';
      })
      .mockImplementationOnce(() => new Promise<string>((_resolve, reject) => { refuse = reject; }));
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();
    act(() => result.current.bindFlowView({ viewId: 'table', switchLayout: jest.fn() }));
    const typeName = () => act(() => result.current.api.flow.dispatch({ type: 'rename', name: 'Sales' }));

    act(() => result.current.api.flow.dispatch({ type: 'pick_layout', layout: DatabaseViewLayout.Chart }));
    await settle();
    if (when === 'before') typeName();
    act(() => refuse(new Error('Chart quota reached')));
    await settle();
    if (when === 'after') typeName();
    await settle();

    expect(updatePage).toHaveBeenCalledWith('table', { name: 'Sales' });
    expect(views.get('table')?.get(YjsDatabaseKey.name)).toBe('Sales');
  });

  it('discards a late Chart creation when the user has already selected Board', async () => {
    mockPlan = 'free';
    const { doc, database, views } = createDoc([]);
    const { result } = renderFlow(doc, database);
    let resolveChart!: (id: string) => void;

    createMock
      .mockImplementationOnce(async (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) => {
        addCreatedView(doc, views, 'table', params.layout, params.baseName);
        return 'table';
      })
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveChart = resolve;
          })
      );
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();
    const switchLayout = jest.fn();

    act(() => result.current.bindFlowView({ viewId: 'table', switchLayout }));
    act(() => result.current.api.flow.dispatch({ type: 'pick_layout', layout: DatabaseViewLayout.Chart }));
    await settle();
    act(() => result.current.api.flow.dispatch({ type: 'pick_tile', layout: DatabaseViewLayout.Board }));
    await settle();
    await act(async () => resolveChart('late-chart'));
    await settle();

    expect(switchLayout).toHaveBeenCalledWith(DatabaseViewLayout.Board);
    expect(stored(database)[0].widgets[0].viewId).toBe('table');
    expect(deleteMock).toHaveBeenCalledWith(expect.anything(), { viewId: 'late-chart', databaseId: DATABASE_ID });
    expect(result.current.api.flow.getState()).toMatchObject({ viewId: 'table', layout: DatabaseViewLayout.Board });
  });

  it('does not rename the view when an asynchronous in-place layout change fails', async () => {
    const { doc, database, views } = createDoc([]);
    const { result, updatePage } = renderFlow(doc, database);

    createMock.mockImplementation(async (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) => {
      addCreatedView(doc, views, 'chart', params.layout, params.baseName);
      return 'chart';
    });
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();
    act(() =>
      result.current.bindFlowView({ viewId: 'chart', switchLayout: () => Promise.reject(new Error('No access')) })
    );
    act(() => result.current.api.flow.dispatch({ type: 'pick_layout', layout: DatabaseViewLayout.Board }));
    await settle();

    expect(views.get('chart')?.get(YjsDatabaseKey.name)).toBe('Chart');
    expect(result.current.api.flow.getState()).toMatchObject({ layout: DatabaseViewLayout.Chart });
    expect(updatePage).not.toHaveBeenCalled();
  });

  it('deletes the created view without an announcement when write access went during the creation', async () => {
    const { doc, database } = createDoc([]);
    const access = { readOnly: false };
    const { result, rerender, announce } = renderFlow(doc, database, access);
    let resolve: (id: string) => void = () => undefined;

    createMock.mockImplementation(() => new Promise<string>((done) => (resolve = done)));
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();
    access.readOnly = true;
    rerender();
    await act(async () => {
      resolve('chart-1');
      for (let index = 0; index < 6; index += 1) await Promise.resolve();
    });

    // The view never got its widget: deleted, but the dashboard is not full.
    expect(deleteMock).toHaveBeenCalledWith(expect.anything(), { viewId: 'chart-1', databaseId: DATABASE_ID });
    expect(stored(database)).toEqual([]);
    expect(announce).not.toHaveBeenCalled();
    expect(result.current.api.flow.getState()).toEqual({ kind: 'idle' });
  });

  it('deletes a view created in another database when its widget went before the creation landed', async () => {
    const { doc, database, views } = createDoc([]);
    const { result } = renderFlow(doc, database);
    let resolve: (id: string) => void = () => undefined;

    createMock.mockImplementationOnce(async (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) => {
      addCreatedView(doc, views, 'chart-1', params.layout, params.baseName);
      return 'chart-1';
    });
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();
    expect(result.current.api.flow.getState()).toMatchObject({ kind: 'open', viewId: 'chart-1' });
    const enqueue = jest.spyOn(result.current.context.ownedViews, 'enqueueOwnedViewDeletion');

    createMock.mockImplementationOnce(() => new Promise<string>((done) => (resolve = done)));
    act(() => result.current.api.createInDatabase('other-db', 'other-anchor', DatabaseViewLayout.Board));
    expect(createMock).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ databaseId: 'other-db', anchorViewId: 'other-anchor', layout: DatabaseViewLayout.Board })
    );

    // The widget is removed while the request is in flight (Delete, undo, a collaborator).
    act(() => {
      result.current.context.updateRows(() => []);
    });
    await act(async () => {
      resolve('other-1');
      for (let index = 0; index < 6; index += 1) await Promise.resolve();
    });

    // Nothing references the new view, and the queue never saw it: it goes now.
    expect(deleteMock).toHaveBeenCalledWith(expect.anything(), { viewId: 'other-1', databaseId: 'other-db' });
    expect(stored(database)).toEqual([]);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('keeps a newer source choice and deletes a view whose creation finished afterwards', async () => {
    const { doc, database, views } = createDoc([]);
    const { result } = renderFlow(doc, database);
    let resolve: (id: string) => void = () => undefined;

    createMock.mockImplementationOnce(async (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) => {
      addCreatedView(doc, views, 'chart-1', params.layout, params.baseName);
      return 'chart-1';
    });
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();
    const widgetId = stored(database)[0].widgets[0].id;
    const enqueue = jest.spyOn(result.current.context.ownedViews, 'enqueueOwnedViewDeletion');

    createMock.mockImplementationOnce(() => new Promise<string>((done) => { resolve = done; }));
    act(() => result.current.api.createInDatabase('other-db', 'other-anchor', DatabaseViewLayout.Board));
    expect(result.current.api.flow.getState()).toEqual({ kind: 'idle' });
    // Source settings stay usable while the other database creates the view.
    act(() => {
      result.current.context.updateRows((rows) => replaceDashboardWidgetView(rows, widgetId, 'chosen-view', 'chosen-db'));
    });
    await act(async () => {
      resolve('late-created-view');
      for (let index = 0; index < 6; index += 1) await Promise.resolve();
    });

    expect(stored(database)[0].widgets[0]).toMatchObject({ viewId: 'chosen-view', databaseId: 'chosen-db' });
    expect(deleteMock).toHaveBeenCalledWith(expect.anything(), { viewId: 'late-created-view', databaseId: 'other-db' });
    expect(enqueue).not.toHaveBeenCalled();
  });

  describe('when another view is chosen for a widget before the first one is there', () => {
    /** A new widget that shows a table; every view asked for after that waits for its `finish` or `fail`. */
    async function chooseSlowly() {
      mockPlan = 'free';
      const { doc, database, views } = createDoc([]);
      const flow = renderFlow(doc, database);
      const waiting: { finish: (viewId: string) => void; fail: (error: unknown) => void }[] = [];
      const wait = () => new Promise<string>((finish, fail) => { waiting.push({ finish, fail }); });

      createMock.mockImplementationOnce(async (_deps: unknown, params) => {
        addCreatedView(doc, views, 'table', params.layout, params.baseName);
        return 'table';
      }).mockImplementation(wait);
      copyMock.mockImplementation(wait);
      act(() => flow.result.current.startAddWidget({ type: 'new_row' }));
      await settle();
      act(() => flow.result.current.bindFlowView({ viewId: 'table', switchLayout: jest.fn() }));
      const widget = () => stored(database)[0].widgets[0];
      const run = async (action: () => void) => {
        act(action);
        await settle();
      };

      return {
        flow, widget, run,
        finish: (index: number, viewId: string) => run(() => waiting[index].finish(viewId)),
        fail: (index: number, error: unknown) => run(() => waiting[index].fail(error)),
        createElsewhere: () => run(() => flow.result.current.api.createInDatabase('other-db', 'other-anchor', DatabaseViewLayout.Board)),
        chooseChartAndGoBack: async () => {
          await run(() => flow.result.current.api.flow.dispatch({ type: 'pick_layout', layout: DatabaseViewLayout.Chart }));
          await run(() => flow.result.current.api.flow.dispatch({ type: 'back' }));
        },
        pickInPicker: () => run(() => flow.result.current.api.flow.dispatch({ type: 'pick_existing', viewId: 'picked', databaseId: 'picked-db' })),
        pickInSourcePanel: (viewId: string, databaseId: string) => run(() => {
          void flow.result.current.context.ownedViews.selectWidgetView({ widgetId: widget().id, viewId, databaseId });
        }),
      };
    }

    it('keeps the view picked after a new one in another database', async () => {
      const f = await chooseSlowly();

      await f.createElsewhere();
      await f.pickInSourcePanel('picked', 'picked-db');
      await f.finish(0, 'older');
      expect(f.widget()).toMatchObject({ viewId: 'table', databaseId: DATABASE_ID });
      await f.finish(1, 'newest');

      expect(f.widget()).toMatchObject({ viewId: 'newest', databaseId: 'picked-db' });
      expect(deleteMock.mock.calls.map(([, view]) => view)).toEqual([{ viewId: 'older', databaseId: 'other-db' }]);
      expect(toastError).not.toHaveBeenCalled();
    });

    it('keeps the view picked after going back from a Chart', async () => {
      const f = await chooseSlowly();

      await f.chooseChartAndGoBack();
      await f.pickInPicker();
      await f.finish(0, 'older');
      expect(f.widget()).toMatchObject({ viewId: 'table', databaseId: DATABASE_ID });
      await f.finish(1, 'newest');

      expect(f.widget()).toMatchObject({ viewId: 'newest', databaseId: 'picked-db' });
      expect(deleteMock.mock.calls.map(([, view]) => view)).toEqual([{ viewId: 'older', databaseId: DATABASE_ID }]);
      expect(toastError).not.toHaveBeenCalled();
    });

    it('keeps the new view in another database chosen after going back from a Chart', async () => {
      const f = await chooseSlowly();

      await f.chooseChartAndGoBack();
      await f.createElsewhere();
      await f.finish(0, 'older');
      await f.finish(1, 'newest');

      expect(f.widget()).toMatchObject({ viewId: 'newest', databaseId: 'other-db' });
      expect(deleteMock.mock.calls.map(([, view]) => view)).toEqual([{ viewId: 'older', databaseId: DATABASE_ID }]);
    });

    it('keeps the view that is shown when it is picked again', async () => {
      const f = await chooseSlowly();

      await f.createElsewhere();
      await f.pickInSourcePanel('table', DATABASE_ID);
      await f.finish(0, 'older');

      expect(f.widget()).toMatchObject({ viewId: 'table', databaseId: DATABASE_ID });
      expect(copyMock).not.toHaveBeenCalled();
      expect(deleteMock.mock.calls.map(([, view]) => view)).toEqual([{ viewId: 'older', databaseId: 'other-db' }]);
    });

    it.each(['createElsewhere', 'chooseChartAndGoBack', 'pickInPicker'] as const)(
      'says nothing when the older choice fails (%s)',
      async (choose) => {
        const f = await chooseSlowly();

        await f[choose]();
        await f.pickInSourcePanel('newest', 'picked-db');
        await f.fail(0, new Error('Too late'));
        await f.finish(1, 'newest-copy');

        expect(f.widget()).toMatchObject({ viewId: 'newest-copy', databaseId: 'picked-db' });
        expect(toastError).not.toHaveBeenCalled();
      }
    );

    it('no longer names a Chart that failed in the panel, also when another view was picked meanwhile', async () => {
      const f = await chooseSlowly();

      await f.chooseChartAndGoBack();
      await f.pickInSourcePanel('newest', 'picked-db');
      await f.fail(0, new Error('Too late'));

      expect(f.flow.result.current.api.flow.getState()).toMatchObject({ viewId: 'table', layout: DatabaseViewLayout.Grid });
    });

    it('shows a Chart that is chosen, left for a board and chosen again', async () => {
      const f = await chooseSlowly();
      const pickTile = (layout: DatabaseViewLayout) =>
        f.run(() => f.flow.result.current.api.flow.dispatch({ type: 'pick_tile', layout }));

      await f.run(() => f.flow.result.current.api.flow.dispatch({ type: 'pick_layout', layout: DatabaseViewLayout.Chart }));
      await pickTile(DatabaseViewLayout.Board);
      await pickTile(DatabaseViewLayout.Chart);
      await f.run(() => f.flow.result.current.api.flow.dispatch({ type: 'rename', name: 'Sales' }));
      expect(createMock).toHaveBeenCalledTimes(2);
      await f.finish(0, 'chart');

      expect(f.widget()).toMatchObject({ viewId: 'chart', databaseId: DATABASE_ID });
      expect(f.flow.result.current.api.flow.getState()).toMatchObject({ viewId: 'chart', layout: DatabaseViewLayout.Chart });
      expect(f.flow.updatePage).toHaveBeenLastCalledWith('chart', { name: 'Sales' });
      expect(deleteMock).not.toHaveBeenCalled();
      expect(toastError).not.toHaveBeenCalled();
    });

    it('deletes the copy of a picked view after the dashboard was closed', async () => {
      const f = await chooseSlowly();

      await f.pickInSourcePanel('picked', 'picked-db');
      f.flow.unmount();
      deleteMock.mockClear();
      await f.finish(0, 'copy');

      expect(f.widget()).toMatchObject({ viewId: 'table', databaseId: DATABASE_ID });
      expect(deleteMock.mock.calls.map(([, view]) => view)).toEqual([{ viewId: 'copy', databaseId: 'picked-db' }]);
    });

    it('still shows a new view in another database after the dashboard was closed', async () => {
      const f = await chooseSlowly();

      await f.createElsewhere();
      f.flow.unmount();
      await f.finish(0, 'created');

      expect(f.widget()).toMatchObject({ viewId: 'created', databaseId: 'other-db' });
      expect(deleteMock).not.toHaveBeenCalledWith(expect.anything(), { viewId: 'created', databaseId: 'other-db' });
    });
  });

  it.each(['workspace', 'host', 'dashboard'] as const)('does not apply a created source after the %s changes', async (scope) => {
    const { doc, database, views } = createDoc([]);
    const overrides: Partial<UseAddWidgetFlowOptions> = {};
    const { result, rerender } = renderFlow(doc, database, { readOnly: false }, overrides);
    let resolve: (id: string) => void = () => undefined;

    createMock.mockImplementationOnce(async (_deps: unknown, params: { layout: DatabaseViewLayout; baseName: string }) => {
      addCreatedView(doc, views, 'chart-1', params.layout, params.baseName);
      return 'chart-1';
    });
    act(() => result.current.startAddWidget({ type: 'new_row' }));
    await settle();
    const originatingOwnedViews = result.current.context.ownedViews;
    const newerCleanup = jest.fn();
    const newerUpdate = jest.fn();

    createMock.mockImplementationOnce(() => new Promise<string>((done) => { resolve = done; }));
    act(() => result.current.api.createInDatabase('other-db', 'other-anchor', DatabaseViewLayout.Board));
    overrides.updateRows = newerUpdate;
    overrides.ownedViews = { ...originatingOwnedViews, deleteOwnedViewNow: newerCleanup };
    if (scope === 'workspace') overrides.workspaceId = 'new-workspace';
    if (scope === 'host') overrides.hostDoc = createDoc([]).doc;
    if (scope === 'dashboard') overrides.ownedViews.createWidgetView = jest.fn();
    rerender();

    await act(async () => {
      resolve('late-created-view');
      for (let index = 0; index < 6; index += 1) await Promise.resolve();
    });

    expect(newerUpdate).not.toHaveBeenCalled();
    expect(newerCleanup).not.toHaveBeenCalled();
    expect(deleteMock).toHaveBeenCalledWith(expect.anything(), { viewId: 'late-created-view', databaseId: 'other-db' });
    expect(stored(database)[0].widgets[0].viewId).toBe('chart-1');
  });
});
