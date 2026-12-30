import 'fake-indexeddb/auto';
import { deserialize, serialize } from 'v8';

import { act, renderHook } from '@testing-library/react';
import { toast } from 'sonner';
import * as Y from 'yjs';

import { CreateDefaultDatabaseViewRequest } from '@/application/atomic-creation';
import { ERROR_CODE } from '@/application/constants';
import { ChartType } from '@/application/database-yjs/chart.type';
import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { readPersistedDatabaseSource } from '@/application/database-yjs/creation/source-readiness';
import { readDashboardLayoutSetting, updateDashboardLayoutSetting } from '@/application/database-yjs/dashboard-layout';
import { readChartType, seedChartType } from '@/application/database-yjs/dashboard-widget-seed';
import { getDatabaseFromDoc } from '@/application/database-yjs/database-view-doc-ops';
import { db } from '@/application/db';
import { readCollabStates } from '@/application/services/js-services/http/collab-api';
import { getAxios, initAPIService } from '@/application/services/js-services/http/core';
import { SyncContext } from '@/application/services/js-services/sync-protocol';
import { saveGoTrueAuth } from '@/application/session/token';
import {
  DatabaseViewLayout,
  Types,
  View,
  ViewLayout,
  YDatabaseView,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
  YSharedRoot,
} from '@/application/types';
import { useOwnedWidgetViews } from '@/components/database/dashboard/hooks/useOwnedWidgetViews';
import { updateServerInfo } from '@/utils/server-info';

const SERVER = 'https://test.appflowy.cloud';
const USER = 'source-pick-test';
const id = (number: number) => `00000000-0000-4000-8000-0000000000${number}`;
const [WORKSPACE, HOST_DB, DASHBOARD, CHART] = [id(10), id(11), id(12), id(13)];
const [TASKS_DB, TASKS_PAGE, LINKED, DOCUMENT] = [id(21), id(22), id(23), id(24)];

jest.mock('@/application/sync-outbox', () => ({
  getCurrentOutboxSession: () => ({ userId: 'source-pick-test' }),
  getCurrentOutboxSessionGeneration: () => 1,
}));
jest.mock('@/application/services/js-services/http/collab-api', () => ({ readCollabStates: jest.fn() }));
jest.mock('@/application/database-yjs/creation/source-readiness', () => ({
  ...jest.requireActual('@/application/database-yjs/creation/source-readiness'),
  readPersistedDatabaseSource: jest.fn(),
}));
jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));
jest.mock('@atlaskit/pragmatic-drag-and-drop-live-region', () => ({ announce: jest.fn(), cleanup: jest.fn() }));
jest.mock('@/utils/log', () => ({ Log: { warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() } }));

beforeAll(() => {
  Object.assign(globalThis, { structuredClone: (value: unknown) => deserialize(serialize(value)) });
  initAPIService({ baseURL: SERVER, gotrueURL: `${SERVER}/gotrue`, wsURL: 'wss://test.appflowy.cloud/ws' });
});
beforeEach(async () => {
  jest.clearAllMocks();
  const expires_at = Math.floor(Date.now() / 1000) + 3600;

  saveGoTrueAuth(JSON.stringify({ access_token: 'token', refresh_token: 'refresh', expires_at, user: { id: USER } }));
  updateServerInfo(SERVER, {
    status: 'available',
    info: { enable_page_history: true, enable_atomic_creation: true, enable_atomic_creation_defaults: true },
  });
  await db.open();
  await db.atomic_creation.clear();
});
afterAll(() => db.close());

const viewsOf = (doc: YDoc) => getDatabaseFromDoc(doc)!.get(YjsDatabaseKey.views);
const rootOf = (doc: YDoc) => doc.getMap(YjsEditorKey.data_section) as YSharedRoot;

function addView(doc: YDoc, databaseId: string, viewId: string, layout: DatabaseViewLayout, name: string) {
  const view = new Y.Map() as YDatabaseView;

  view.set(YjsDatabaseKey.id, viewId);
  view.set(YjsDatabaseKey.database_id, databaseId);
  view.set(YjsDatabaseKey.layout, layout);
  view.set(YjsDatabaseKey.name, name);
  viewsOf(doc).set(viewId, view);
  return view;
}

/** A database in this browser, and the one of the server that every change of it reaches. */
function databaseOf(databaseId: string) {
  const local = new Y.Doc({ guid: databaseId }) as YDoc;
  const remote = new Y.Doc() as YDoc;

  local.on('update', (update: Uint8Array) => Y.applyUpdate(remote, update));
  rootOf(local).set(YjsEditorKey.database, new Y.Map([[YjsDatabaseKey.id as string, databaseId]]) as never);
  getDatabaseFromDoc(local)!.set(YjsDatabaseKey.views, new Y.Map() as never);
  return { local, remote };
}

/**
 * A dashboard with one widget, a Donut chart of its own database. The other
 * database has a page, and its only view is in a document. The server can
 * `refuse` a view, and `reply` can fail after it has created the view.
 */
function setup() {
  const databases = { [HOST_DB]: databaseOf(HOST_DB), [TASKS_DB]: databaseOf(TASKS_DB) };
  const host = databases[HOST_DB].local;
  const tasks = databases[TASKS_DB].local;
  const dashboard = addView(host, HOST_DB, DASHBOARD, DatabaseViewLayout.Dashboard, 'Dashboard');

  addView(host, HOST_DB, CHART, DatabaseViewLayout.Chart, 'Chart');
  seedChartType(rootOf(host), CHART, ChartType.Donut);
  addView(tasks, TASKS_DB, LINKED, DatabaseViewLayout.Grid, 'Table');
  updateDashboardLayoutSetting(dashboard, {
    rows: [{ id: 'r1', height: 360, widgets: [{ id: 'w1', viewId: CHART, databaseId: HOST_DB, width: 12 }] }],
  });
  const page = { is_space: false, is_database_container: true, database_id: TASKS_DB };
  const linked = { is_space: false, embedded: true, database_id: TASKS_DB };
  const folder = new Map<string, Partial<View>>([
    [TASKS_PAGE, { view_id: TASKS_PAGE, name: 'Tasks', extra: page, children: [] }],
    [DOCUMENT, { view_id: DOCUMENT, name: 'Meeting notes', layout: ViewLayout.Document, children: [] }],
    [LINKED, { view_id: LINKED, name: 'Table', parent_view_id: DOCUMENT, extra: linked, children: [] }],
  ]);
  const requests: CreateDefaultDatabaseViewRequest[] = [];
  const refuse = jest.fn((): number | null => null);
  const reply = jest.fn(async () => undefined);

  jest.mocked(readPersistedDatabaseSource).mockImplementation(async (doc) => Y.encodeStateAsUpdate(doc));
  jest.mocked(readCollabStates).mockImplementation(async (_workspaceId, [{ objectId }]) => {
    const { remote } = databases[objectId];

    return [
      {
        objectId,
        collabType: Types.Database,
        missingUpdate: Y.encodeStateAsUpdate(remote),
        serverStateVector: Y.encodeStateVector(remote),
      },
    ];
  });
  getAxios()!.defaults.adapter = async (config) => {
    const answer = (data: unknown) => ({
      config,
      status: 200,
      statusText: 'OK',
      headers: {},
      data: { data, code: 0, message: 'OK' },
    });

    if (config.url!.endsWith('/restore-state')) return answer({ database_restore_id: null, version: null });
    if (config.method === 'get') return answer(folder.get(config.url!.split('/').pop()!));
    const request = JSON.parse(config.data as string) as CreateDefaultDatabaseViewRequest;
    const { view_id, database_id, parent_view_id, layout, name } = request.view;
    const code = refuse();

    requests.push(request);
    if (code !== null) return { ...answer(null), data: { code, message: 'refused' } };
    if (!folder.has(view_id)) {
      addView(databases[database_id].remote, database_id, view_id, layout, name);
      folder.set(view_id, {
        view_id,
        parent_view_id,
        name,
        layout: ViewLayout.Chart,
        extra: { ...request.extra, is_space: false, database_id },
      });
    }

    await reply();
    return answer({
      request_id: request.request_id,
      outcome: 'applied',
      result: {
        view_id,
        view_ids: [view_id],
        database_id,
        database_restore_id: request.database_restore_id,
        database_version: null,
        database_update_v1: 'AQ==',
        update_batch_id: id(99),
      },
    });
  };

  const context: DatabaseContextState = {
    databaseDoc: host,
    databasePageId: DASHBOARD,
    activeViewId: DASHBOARD,
    workspaceId: WORKSPACE,
    rowMap: {},
    readOnly: false,
    canWrite: true,
    loadViewMeta: async (viewId) => folder.get(viewId) as View,
    loadView: async () => tasks,
    bindViewSync: (doc) => ({ doc, flush: async () => true } as unknown as SyncContext),
  };
  const rows = () => readDashboardLayoutSetting(getDatabaseFromDoc(host), DASHBOARD).rows;
  const { result, unmount } = renderHook(
    () =>
      useOwnedWidgetViews({
        dashboardViewId: DASHBOARD,
        hostDatabaseId: HOST_DB,
        canEdit: true,
        mobileContext: false,
        getRows: rows,
        updateRows: (update) => {
          updateDashboardLayoutSetting(dashboard, { rows: update(rows()) });
          return true;
        },
        ownerOfNow: () => null,
        getSourceDoc: (databaseId) => databases[databaseId]?.local,
      }),
    {
      wrapper: ({ children }) => <DatabaseContext.Provider value={context}>{children}</DatabaseContext.Provider>,
    }
  );
  const choice = { widgetId: 'w1', databaseId: TASKS_DB, viewId: LINKED, containerViewId: TASKS_PAGE };

  return {
    remote: databases[TASKS_DB].remote,
    requests,
    refuse,
    reply,
    unmount,
    pick: () => act(() => result.current.selectWidgetDatabase(choice)),
    shown: () => rows()[0].widgets.map(({ databaseId, viewId }) => ({ databaseId, viewId })),
  };
}

it('asks the server for one new view on the page of the picked database, and shows it', async () => {
  const { pick, remote, requests, shown, unmount } = setup();

  await pick();
  expect(requests).toHaveLength(1);
  const [{ view, extra }] = requests;

  expect(view).toMatchObject({
    database_id: TASKS_DB,
    parent_view_id: TASKS_PAGE,
    source_view_id: null,
    layout: DatabaseViewLayout.Chart,
    name: 'Chart',
    embedded: false,
  });
  expect(extra).toEqual({ dashboard_owner: DASHBOARD });
  expect(shown()).toEqual([{ databaseId: TASKS_DB, viewId: view.view_id }]);
  // The chart type reaches the server too.
  expect(readChartType(viewsOf(remote).get(view.view_id))).toBe(ChartType.Donut);
  expect(await db.atomic_creation.count()).toBe(0);
  unmount();
});

it('shows the same view after a lost reply and another pick, and creates no second one', async () => {
  const { pick, remote, reply, requests, shown, unmount } = setup();

  reply.mockRejectedValueOnce(new Error('connection lost'));
  await pick();
  expect(shown()).toEqual([{ databaseId: HOST_DB, viewId: CHART }]);
  expect(jest.mocked(toast.error).mock.calls).toEqual([['Creation is pending. Retry the original request to finish.']]);
  await pick();
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(shown()).toEqual([{ databaseId: TASKS_DB, viewId: requests[0].view.view_id }]);
  expect(Array.from(viewsOf(remote).keys()).sort()).toEqual([LINKED, requests[0].view.view_id].sort());
  unmount();
});

it('tells why the server refused the view, and asks again at the next pick', async () => {
  const { pick, refuse, requests, shown, unmount } = setup();

  refuse.mockReturnValueOnce(ERROR_CODE.NOT_HAS_PERMISSION);
  await pick();
  expect(shown()).toEqual([{ databaseId: HOST_DB, viewId: CHART }]);
  expect(jest.mocked(toast.error).mock.calls).toEqual([["You don't have permission to do this."]]);
  await pick();
  expect(requests).toHaveLength(2);
  expect(shown()).toEqual([{ databaseId: TASKS_DB, viewId: requests[1].view.view_id }]);
  unmount();
});
