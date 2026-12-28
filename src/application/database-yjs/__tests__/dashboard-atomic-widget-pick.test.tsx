import 'fake-indexeddb/auto';
import { deserialize, serialize } from 'v8';

import { act, renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import * as Y from 'yjs';

import { type CreateDefaultDatabaseViewRequest } from '@/application/atomic-creation';
import { ERROR_CODE } from '@/application/constants';
import { DatabaseContext, type DatabaseContextState } from '@/application/database-yjs/context';
import { readPersistedDatabaseSource } from '@/application/database-yjs/creation/source-readiness';
import {
  readDashboardLayoutSetting,
  replaceDashboardWidgetView,
  sameDashboardRows,
  updateDashboardLayoutSetting,
} from '@/application/database-yjs/dashboard-layout';
import { type DashboardRow } from '@/application/database-yjs/dashboard.type';
import { db } from '@/application/db';
import { serverErrorCodes } from '@/application/errors/shared-error-codes';
import { readCollabStates } from '@/application/services/js-services/http/collab-api';
import { initAPIService, getAxios } from '@/application/services/js-services/http/core';
import { saveGoTrueAuth } from '@/application/session/token';
import {
  DatabaseViewLayout, Types, type View, ViewIconType, ViewLayout, type YDatabase, type YDatabaseView, type YDoc, YjsDatabaseKey,
} from '@/application/types';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { useAddDatabaseViewMenu } from '@/components/database/components/tabs/AddViewButton';
import { useOwnedWidgetViews } from '@/components/database/dashboard/hooks/useOwnedWidgetViews';
import { updateServerInfo } from '@/utils/server-info';

import type { InternalAxiosRequestConfig } from 'axios';
import type { ComponentProps, ReactNode } from 'react';

const SERVER = 'https://test.appflowy.cloud';
const WORKSPACE = '00000000-0000-4000-8000-000000000010';
const DATABASE = '00000000-0000-4000-8000-000000000011';
const CONTAINER = '00000000-0000-4000-8000-000000000012';
const DASHBOARD = '00000000-0000-4000-8000-000000000013';
const TASKS = '00000000-0000-4000-8000-000000000014';
const BOARD = '00000000-0000-4000-8000-000000000015';
const SHOWN = '00000000-0000-4000-8000-000000000016';
const USER = 'widget-pick-test';
const ICON = { ty: ViewIconType.Emoji, value: '🚀' };

jest.mock('@/application/sync-outbox', () => ({
  getCurrentOutboxSession: () => ({ userId: 'widget-pick-test' }),
  getCurrentOutboxSessionGeneration: () => 1,
}));
jest.mock('@/application/services/js-services/http/collab-api', () => ({ readCollabStates: jest.fn() }));
jest.mock('@/application/database-yjs/creation/source-readiness', () => ({
  ...jest.requireActual('@/application/database-yjs/creation/source-readiness'), readPersistedDatabaseSource: jest.fn(),
}));
jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));
jest.mock('@atlaskit/pragmatic-drag-and-drop-live-region', () => ({ announce: jest.fn(), cleanup: jest.fn() }));
jest.mock('@/utils/log', () => ({ Log: { warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() } }));

const database = (doc: YDoc) => (doc as Y.Doc).getMap('data').get('database') as YDatabase;
const view = (doc: YDoc, id: string) => database(doc).get(YjsDatabaseKey.views).get(id);

beforeAll(() => {
  Object.assign(globalThis, { structuredClone: (value: unknown) => deserialize(serialize(value)) });
  initAPIService({ baseURL: SERVER, gotrueURL: SERVER + '/gotrue', wsURL: 'wss://test.appflowy.cloud/ws' });
});
beforeEach(async () => {
  jest.clearAllMocks();
  saveGoTrueAuth(JSON.stringify({ access_token: 'test-owned-token', refresh_token: 'test-owned-refresh',
    expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: 'bearer', user: { id: USER } }));
  updateServerInfo(SERVER, { status: 'available', info: { enable_page_history: true, enable_atomic_creation: true, enable_atomic_creation_defaults: true } });
  await db.open();
  await db.atomic_creation.clear();
});
afterAll(() => db.close());

/** A dashboard with two widgets, and a server that makes the views. `refuse` holds a request back, or answers it with a code. */
function fixture() {
  const doc = new Y.Doc({ guid: DATABASE }) as YDoc;
  const root = new Y.Map();
  const views = new Y.Map<YDatabaseView>();
  const folder = new Map<string, View>([[CONTAINER, {
    view_id: CONTAINER, name: 'Database', extra: { database_id: DATABASE, is_database_container: true }, children: [],
  } as unknown as View]]);

  root.set('id', DATABASE);
  root.set('views', views);
  (doc as Y.Doc).getMap('data').set('database', root);
  ([[TASKS, 'Tasks', DatabaseViewLayout.Grid], [BOARD, 'Board', DatabaseViewLayout.Board],
    [SHOWN, 'Shown', DatabaseViewLayout.Grid], [DASHBOARD, 'Dashboard', DatabaseViewLayout.Dashboard]] as const).forEach(([id, name, layout]) => {
    const entry = new Y.Map() as YDatabaseView;

    entry.set(YjsDatabaseKey.id, id);
    entry.set(YjsDatabaseKey.database_id, DATABASE);
    entry.set(YjsDatabaseKey.name, name);
    entry.set(YjsDatabaseKey.layout, layout);
    views.set(id, entry);
    folder.set(id, { view_id: id, name, icon: ICON, parent_view_id: CONTAINER, extra: { database_id: DATABASE } } as View);
  });
  updateDashboardLayoutSetting(view(doc, DASHBOARD), { rows: [{ id: 'row', height: 360, widgets: [
    { id: 'widget', viewId: SHOWN, databaseId: DATABASE, width: 6 },
    { id: 'second', viewId: SHOWN, databaseId: DATABASE, width: 6 },
  ] }] });
  const remote = new Y.Doc() as YDoc;

  Y.applyUpdate(remote, Y.encodeStateAsUpdate(doc));
  doc.on('update', (update: Uint8Array) => Y.applyUpdate(remote, update));
  const requests: CreateDefaultDatabaseViewRequest[] = [];
  const deleted: string[] = [];
  const refuse = jest.fn<number | undefined | Promise<number | undefined>, []>();
  const deletePage = jest.fn(async (id: string) => { deleted.push(id); });

  jest.mocked(readPersistedDatabaseSource).mockImplementation(async () => Y.encodeStateAsUpdate(doc));
  jest.mocked(readCollabStates).mockImplementation(async () => [{ objectId: DATABASE, collabType: Types.Database,
    missingUpdate: Y.encodeStateAsUpdate(remote), serverStateVector: Y.encodeStateVector(remote) }]);
  getAxios()!.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const reply = (data: unknown, code = 0) =>
      ({ config, status: 200, statusText: 'OK', headers: {}, data: { data, code, message: code ? 'Refused' : 'OK' } });

    if (config.url?.endsWith('/restore-state')) return reply({ database_restore_id: null, version: null });
    if (config.method === 'get') return reply(folder.get(config.url!.split('/').pop()!));
    const request = JSON.parse(config.data as string) as CreateDefaultDatabaseViewRequest;
    const { view_id: id, source_view_id: source, name, layout } = request.view;

    requests.push(request);
    const code = await refuse();

    if (code) return reply(undefined, code);
    const created = (source ? view(remote, source).clone() : new Y.Map()) as YDatabaseView;

    created.set(YjsDatabaseKey.id, id);
    created.set(YjsDatabaseKey.database_id, DATABASE);
    created.set(YjsDatabaseKey.name, name);
    created.set(YjsDatabaseKey.layout, layout);
    database(remote).get(YjsDatabaseKey.views).set(id, created);
    folder.set(id, { view_id: id, parent_view_id: CONTAINER, name, extra: { database_id: DATABASE, ...request.extra },
      layout: layout === DatabaseViewLayout.Board ? ViewLayout.Board : ViewLayout.Grid } as View);
    return reply({ request_id: request.request_id, outcome: 'applied', result: { view_id: id, view_ids: [id],
      database_id: DATABASE, database_restore_id: request.database_restore_id, database_version: null,
      database_update_v1: 'AQ==', update_batch_id: '00000000-0000-4000-8000-000000000099' } });
  };

  const context: DatabaseContextState = { databaseDoc: doc, databasePageId: CONTAINER, activeViewId: DASHBOARD,
    workspaceId: WORKSPACE, rowMap: {}, readOnly: false, canWrite: true, loadViewMeta: async (id) => folder.get(id)!,
    deletePage, updatePage: jest.fn() };
  const outline = { ensureViewVisibleInOutline: async () => [CONTAINER] } as unknown as ComponentProps<typeof AppOutlineContext.Provider>['value'];
  const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter><AppOutlineContext.Provider value={outline}>
    <DatabaseContext.Provider value={context}>{children}</DatabaseContext.Provider>
  </AppOutlineContext.Provider></MemoryRouter>;
  const rows = () => readDashboardLayoutSetting(database(doc), DASHBOARD).rows;
  const updateRows = (update: (current: DashboardRow[]) => DashboardRow[]) => {
    const next = update(rows());

    if (sameDashboardRows(rows(), next)) return false;
    updateDashboardLayoutSetting(view(doc, DASHBOARD), { rows: next });
    return true;
  };

  const showInWidget = (widgetId: string, viewId: string) =>
    updateRows((current) => replaceDashboardWidgetView(current, widgetId, viewId, DATABASE));
  const openDashboard = () => renderHook(() => useOwnedWidgetViews({ dashboardViewId: DASHBOARD, hostDatabaseId: DATABASE,
    canEdit: true, mobileContext: false, getRows: rows, updateRows,
    ownerOfNow: (id) => view(doc, id)?.get(YjsDatabaseKey.dashboard_owner) ?? null, getSourceDoc: () => doc,
  }), { wrapper });
  let dashboard = openDashboard();

  const unmount = () => dashboard.unmount();
  const reopen = () => { dashboard = openDashboard(); };

  const pick = (viewId: string) =>
    dashboard.result.current.selectWidgetView({ widgetId: 'widget', viewId, databaseId: DATABASE });
  const fail = jest.fn();
  const addBoard = (widgetId: string) => dashboard.result.current.chooseNewWidgetView(widgetId,
    { databaseId: DATABASE, anchorViewId: DASHBOARD, layout: DatabaseViewLayout.Board, baseName: 'Board' },
    { show: (viewId) => showInWidget(widgetId, viewId), fail });
  const shown = (index = 0) => rows()[0].widgets[index].viewId;

  return { doc, requests, deleted, deletePage, refuse, pick, addBoard, fail, shown, showInWidget, unmount, reopen, wrapper };
}

function hold() {
  let release!: () => void;
  const held = new Promise<undefined>((resolve) => { release = () => resolve(undefined); });

  return { held, release };
}

it.each([
  serverErrorCodes.InvalidRequest, serverErrorCodes.RecordDeleted, serverErrorCodes.RecordNotFound,
  serverErrorCodes.RecordAlreadyExists, serverErrorCodes.FileStorageLimitExceeded, serverErrorCodes.InvalidSubscriptionPlan,
])('asks for the view as it is now after the server refused an earlier copy with %s', async (code) => {
  const f = fixture();

  f.refuse.mockReturnValueOnce(code);
  await act(async () => f.pick(TASKS));
  expect(f.shown()).toBe(SHOWN);
  view(f.doc, TASKS).set(YjsDatabaseKey.layout, DatabaseViewLayout.Board);
  await act(async () => f.pick(TASKS));

  expect(f.requests.map((request) => request.view.layout)).toEqual([DatabaseViewLayout.Grid, DatabaseViewLayout.Board]);
  expect(f.requests[1].request_id).not.toBe(f.requests[0].request_id);
  expect(f.shown()).toBe(f.requests[1].view.view_id);
  expect(toast.error).toHaveBeenCalledTimes(1);
  expect(await db.atomic_creation.count()).toBe(0);
  f.unmount();
});

it.each([
  serverErrorCodes.Internal, serverErrorCodes.TooManyRequests, serverErrorCodes.ServiceTemporaryUnavailable,
  serverErrorCodes.RequestTimeout,
])('repeats the same request after %s, which leaves open whether there is a copy', async (code) => {
  const f = fixture();

  f.refuse.mockReturnValueOnce(code);
  await act(async () => f.pick(TASKS));
  expect(f.shown()).toBe(SHOWN);
  await act(async () => f.pick(TASKS));

  expect(f.requests).toHaveLength(2);
  expect(f.requests[1]).toEqual(f.requests[0]);
  expect(f.shown()).toBe(f.requests[0].view.view_id);
  f.unmount();
});

it('makes a copy once the database of a picked view can be changed', async () => {
  const f = fixture();

  f.refuse.mockReturnValueOnce(ERROR_CODE.NOT_HAS_PERMISSION);
  await act(async () => f.pick(TASKS));
  expect(f.shown()).toBe(TASKS);
  expect(await db.atomic_creation.count()).toBe(0);
  await act(async () => f.pick(BOARD));
  await act(async () => f.pick(TASKS));

  expect(f.shown()).toBe(f.requests[2].view.view_id);
  expect(f.requests[2].request_id).not.toBe(f.requests[0].request_id);
  expect(view(f.doc, f.shown()).get(YjsDatabaseKey.dashboard_owner)).toBe(DASHBOARD);
  expect(f.deleted).not.toContain(TASKS);
  expect(toast.error).not.toHaveBeenCalled();
  f.unmount();
});

it('gives the copy the icon of the picked view, and a new view none', async () => {
  const f = fixture();

  await act(async () => f.pick(TASKS));
  await act(async () => { await f.addBoard('second'); });

  expect(f.requests.map((request) => request.icon)).toEqual([ICON, null]);
  f.unmount();
});

it('gives two widgets a board each when both ask for a new one at the same moment', async () => {
  const f = fixture();
  const first = hold();

  f.refuse.mockReturnValueOnce(first.held);
  await act(async () => {
    const boards = [f.addBoard('widget'), f.addBoard('second')];

    await waitFor(() => expect(f.requests).toHaveLength(1));
    first.release();
    await Promise.all(boards);
  });

  expect(f.fail).not.toHaveBeenCalled();
  expect(f.requests.map((request) => request.view.name)).toEqual(['Board (1)', 'Board (2)']);
  expect([f.shown(0), f.shown(1)]).toEqual(f.requests.map((request) => request.view.view_id));
  f.unmount();
});

it('repeats the request of a new board after a reload, for the widget that asks for one then', async () => {
  const before = fixture();

  before.refuse.mockReturnValueOnce(serverErrorCodes.Internal);
  await act(async () => before.addBoard('widget'));
  expect(before.fail).toHaveBeenCalledTimes(1);
  before.unmount();
  const after = fixture();

  await act(async () => after.addBoard('second'));

  expect(after.requests).toEqual(before.requests);
  expect(after.shown(1)).toBe(before.requests[0].view.view_id);
  after.unmount();
});

it.each([
  ['asks for another tab after a refusal', async () => serverErrorCodes.InvalidRequest, "This request isn't valid.", false],
  ['repeats the request for a tab after a lost reply', async () => { throw new Error('Network Error'); },
    'Creation is pending. Retry the original request to finish.', true],
] as const)('%s', async (_title, answer, message, isRepeated) => {
  const f = fixture();
  const onViewAdded = jest.fn();
  const { result } = renderHook(() => useAddDatabaseViewMenu({ databasePageId: CONTAINER, onViewAdded }), { wrapper: f.wrapper });
  const addBoard = () => act(async () => result.current.addView(DatabaseViewLayout.Board, 'Board'));

  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  f.refuse.mockImplementationOnce(answer);
  await addBoard();
  expect(toast.error).toHaveBeenCalledWith(message);
  await addBoard();

  expect(f.requests).toHaveLength(2);
  expect(f.requests[1].request_id === f.requests[0].request_id).toBe(isRepeated);
  expect(onViewAdded.mock.calls).toEqual([[f.requests[1].view.view_id]]);
  f.unmount();
});

describe('a view that is picked, left for another one and picked again', () => {
  it('is shown, from the copy that was already on its way', async () => {
    const f = fixture();
    const tasks = hold();
    const board = hold();

    f.refuse.mockReturnValueOnce(tasks.held).mockReturnValueOnce(board.held);
    await act(async () => {
      const first = f.pick(TASKS);

      await waitFor(() => expect(f.requests).toHaveLength(1));
      const second = f.pick(BOARD);

      await waitFor(() => expect(f.requests).toHaveLength(2));
      const again = f.pick(TASKS);

      tasks.release();
      board.release();
      await Promise.all([first, second, again]);
    });

    expect(f.requests.map((request) => request.view.source_view_id)).toEqual([TASKS, BOARD]);
    expect(f.shown()).toBe(f.requests[0].view.view_id);
    expect(f.deleted).toEqual([f.requests[1].view.view_id]);
    expect(toast.error).not.toHaveBeenCalled();
    f.unmount();
  });

  it('is shown when the other one was there first', async () => {
    const f = fixture();
    const tasks = hold();

    f.refuse.mockReturnValueOnce(tasks.held);
    await act(async () => {
      const first = f.pick(TASKS);

      await waitFor(() => expect(f.requests).toHaveLength(1));
      await f.pick(BOARD);
      expect(f.shown()).toBe(f.requests[1].view.view_id);
      const again = f.pick(TASKS);

      tasks.release();
      await Promise.all([first, again]);
    });

    expect(f.requests).toHaveLength(2);
    expect(f.shown()).toBe(f.requests[0].view.view_id);
    expect(toast.error).not.toHaveBeenCalled();
    f.unmount();
  });

  it('gets a new copy once the first one is being deleted', async () => {
    const f = fixture();
    const tasks = hold();
    const deletion = hold();

    f.refuse.mockReturnValueOnce(tasks.held);
    f.deletePage.mockImplementationOnce(() => deletion.held);
    await act(async () => {
      const first = f.pick(TASKS);

      await waitFor(() => expect(f.requests).toHaveLength(1));
      await f.pick(BOARD);
      tasks.release();
      await waitFor(() => expect(f.deletePage).toHaveBeenCalledWith(f.requests[0].view.view_id));
      await f.pick(TASKS);
      deletion.release();
      await first;
    });

    expect(f.requests.map((request) => request.view.source_view_id)).toEqual([TASKS, BOARD, TASKS]);
    expect(f.shown()).toBe(f.requests[2].view.view_id);
    expect(toast.error).not.toHaveBeenCalled();
    f.unmount();
  });
});

describe('a view that is picked just before the dashboard is left', () => {
  /** The copy is still on its way when the person leaves. */
  async function pickAndLeave() {
    const f = fixture();
    const tasks = hold();
    let picked!: Promise<void>;

    f.refuse.mockReturnValueOnce(tasks.held);
    await act(async () => {
      picked = f.pick(TASKS);
      await waitFor(() => expect(f.requests).toHaveLength(1));
    });
    f.unmount();
    return { ...f, picked, answer: tasks.release };
  }

  it('is shown when the person comes back and picks it again', async () => {
    const f = await pickAndLeave();

    f.reopen();
    await act(async () => {
      const again = f.pick(TASKS);

      f.answer();
      await Promise.all([f.picked, again]);
    });

    expect(toast.error).not.toHaveBeenCalled();
    expect(f.requests).toHaveLength(1);
    expect(f.shown()).toBe(f.requests[0].view.view_id);
    expect(f.deleted).toEqual([]);
    f.unmount();
  });

  it('does not replace the one that is picked after coming back', async () => {
    const f = await pickAndLeave();

    f.reopen();
    await act(async () => {
      await f.pick(BOARD);
      f.answer();
      await f.picked;
    });

    expect(f.shown()).toBe(f.requests[1].view.view_id);
    expect(f.deleted).toEqual([f.requests[0].view.view_id]);
    f.unmount();
  });

  it('is not kept when nobody asks for it again', async () => {
    const f = await pickAndLeave();

    f.reopen();
    await act(async () => {
      f.answer();
      await f.picked;
    });

    expect(f.shown()).toBe(SHOWN);
    expect(f.deleted).toEqual([f.requests[0].view.view_id]);
    f.unmount();
  });
});

it.each([
  ['a picked view', (f: ReturnType<typeof fixture>) => f.pick(TASKS)],
  ['a new view', (f: ReturnType<typeof fixture>) => f.addBoard('widget')],
])('keeps the copy of %s that another tab of the browser put into the widget first', async (_, choose) => {
  const f = fixture();
  const reply = hold();

  f.refuse.mockReturnValueOnce(reply.held);
  await act(async () => {
    const chosen = choose(f);

    await waitFor(() => expect(f.requests).toHaveLength(1));
    // Both tabs repeat the same request, so they get the same view.
    f.showInWidget('widget', f.requests[0].view.view_id);
    reply.release();
    await chosen;
  });

  expect(f.shown()).toBe(f.requests[0].view.view_id);
  expect(f.deleted).toEqual([]);
  expect(toast.error).not.toHaveBeenCalled();
  f.unmount();
});
