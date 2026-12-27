import { expect } from '@jest/globals';
import * as Y from 'yjs';

import { AtomicCreationPendingError, type AtomicCreationRecord } from '@/application/atomic-creation';
import { ERROR_CODE } from '@/application/constants';
import {
  convertViewToDashboard,
  copyLinkedDashboardLayout,
  createOwnedDatabaseView,
  deleteOwnedDatabaseView,
  duplicateDashboardOwnedWidgets,
  duplicateDatabaseViewWithOwnedWidgets,
  duplicateOwnedDatabaseView,
  renameDatabaseViewInDoc,
  repairDashboardOwnerMarkers,
  resolveDashboardViewOwner,
} from '@/application/database-yjs/dashboard-owned-view-ops';
import { createDefaultDatabaseView } from '@/application/database-yjs/creation/create-default-view';
import { filterOwnedTabViewIds } from '@/application/database-yjs/dashboard-owned-views';
import { DashboardWidgetCopyError } from '@/application/database-yjs/dashboard-copy-error';
import { readDashboardLayoutSetting } from '@/application/database-yjs/dashboard-layout';
import { DASHBOARD_LAYOUT_KEY } from '@/application/database-yjs/dashboard.type';
import {
  DASHBOARD_OWNER_RETRY_DELAYS_MS,
  DATABASE_VIEW_LAYOUT_TO_VIEW_LAYOUT,
  DatabaseViewDocDeps,
  createDatabaseViewInDoc,
  copyDatabaseViewConfiguration,
  deleteDatabaseViewInDoc,
  markDashboardOwnedView,
} from '@/application/database-yjs/database-view-doc-ops';
import { executeDatabaseOperations, getOrCreateDatabaseHistoryManager, runDatabaseAction } from '@/application/database-yjs/history';
import { toPlainValue } from '@/application/database-yjs/layout-codec';
import { readErrorIdentity } from '@/application/errors/error-message';
import { SyncContext } from '@/application/services/js-services/sync-protocol';
import {
  CreateDatabaseViewPayload,
  DatabaseViewLayout,
  UpdatePagePayload,
  View,
  ViewLayout,
  YDatabase,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
  YSharedRoot,
} from '@/application/types';
import { isAPIErrorCode } from '@/utils/errors';
import { Log } from '@/utils/log';

import { normalizeNumbers, setParityValue } from './dashboard-parity-helpers';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));
jest.mock('@/application/database-yjs/creation/create-default-view', () => ({ createDefaultDatabaseView: jest.fn() }));

const workspaces = new WeakMap<YDoc, FakeWorkspace>();

beforeEach(() => {
  jest.mocked(createDefaultDatabaseView).mockImplementation(async (intent) => {
    const workspace = workspaces.get(intent.databaseDoc)!;
    const created = await workspace.createDatabaseView(intent.sourceViewId ?? intent.parentViewId, {
      parent_view_id: intent.parentViewId, database_id: intent.databaseId,
      layout: DATABASE_VIEW_LAYOUT_TO_VIEW_LAYOUT[intent.layout], name: intent.name, embedded: intent.embedded,
    });

    Y.applyUpdate(intent.databaseDoc, Uint8Array.from(created.database_update));
    const target = getView(intent.databaseDoc, created.view_id);

    if (intent.sourceViewId) copyDatabaseViewConfiguration(getView(intent.databaseDoc, intent.sourceViewId), target);
    target.set(YjsDatabaseKey.dashboard_owner, intent.dashboardOwner!);
    const folder = workspace.folder.get(created.view_id)!;

    workspace.folder.set(created.view_id, { ...folder,
      extra: { ...folder.extra, dashboard_owner: intent.dashboardOwner } as View['extra'] });
    return created.view_id;
  });
});

const HOST_DB = 'db:host';
const FOREIGN_DB = 'db:tasks';
const CONTAINER = 'c:projects';
const FOREIGN_CONTAINER = 'c:tasks';

const VIEW_LAYOUT_TO_DATABASE_LAYOUT = new Map(
  Object.entries(DATABASE_VIEW_LAYOUT_TO_VIEW_LAYOUT).map(([layout, viewLayout]) => [viewLayout, Number(layout)])
);

function getDatabase(doc: YDoc) {
  return doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
}

function getView(doc: YDoc, viewId: string) {
  return getDatabase(doc).get(YjsDatabaseKey.views).get(viewId);
}

function createDatabaseDoc(databaseId: string, views: { id: string; name: string; layout: DatabaseViewLayout }[]) {
  const doc = new Y.Doc() as unknown as YDoc;
  const database = new Y.Map<unknown>();
  const viewMap = new Y.Map<Y.Map<unknown>>();

  database.set(YjsDatabaseKey.id, databaseId);
  database.set(YjsDatabaseKey.views, viewMap);
  views.forEach(({ id, name, layout }) => {
    const view = new Y.Map<unknown>();

    view.set(YjsDatabaseKey.id, id);
    view.set(YjsDatabaseKey.name, name);
    view.set(YjsDatabaseKey.layout, layout);
    view.set(YjsDatabaseKey.field_orders, Y.Array.from([{ id: 'f:name' }]));
    view.set(YjsDatabaseKey.layout_settings, new Y.Map());
    viewMap.set(id, view);
  });
  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  return doc;
}

/**
 * A server that owns the folder: creating a database view adds a folder view
 * and returns the database update that creates it; `updatePage` replaces the
 * `extra` like the real server does.
 */
class FakeWorkspace {
  folder = new Map<string, View>();

  docs = new Map<string, YDoc>();

  private nextId = 1;

  addFolderView(view: Partial<View> & { view_id: string; parent_view_id?: string }) {
    this.folder.set(view.view_id, {
      name: view.view_id,
      icon: null,
      layout: ViewLayout.Grid,
      children: [],
      is_published: false,
      is_private: false,
      extra: {},
      ...view,
    } as View);
  }

  meta = (viewId: string): View => {
    const view = this.folder.get(viewId);

    if (!view) throw new Error(`View not found: ${viewId}`);
    const children = Array.from(this.folder.values()).filter((child) => child.parent_view_id === viewId);

    return { ...view, extra: view.extra ? { ...view.extra } : view.extra, children };
  };

  loadViewMeta = jest.fn(async (viewId: string) => this.meta(viewId));

  updatePage = jest.fn(async (viewId: string, payload: UpdatePagePayload) => {
    const view = this.folder.get(viewId);

    if (!view) throw new Error('not found');
    this.folder.set(viewId, {
      ...view,
      name: payload.name,
      ...(payload.extra !== undefined ? { extra: payload.extra as View['extra'] } : {}),
    });
  });

  deletePage = jest.fn(async (viewId: string) => {
    this.folder.delete(viewId);
  });

  createDatabaseView = jest.fn(async (_requestViewId: string, payload: CreateDatabaseViewPayload) => {
    const doc = this.docs.get(payload.database_id);

    if (!doc) throw new Error('database not found');
    const viewId = `v:new-${this.nextId++}`;
    const server = new Y.Doc();

    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc));
    const views = (server.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase).get(
      YjsDatabaseKey.views
    );
    const view = new Y.Map<unknown>();

    view.set(YjsDatabaseKey.id, viewId);
    view.set(YjsDatabaseKey.name, payload.name ?? '');
    view.set(YjsDatabaseKey.layout, VIEW_LAYOUT_TO_DATABASE_LAYOUT.get(payload.layout));
    view.set(YjsDatabaseKey.field_orders, Y.Array.from([{ id: 'f:name' }]));
    views.set(viewId, view as never);
    this.addFolderView({
      view_id: viewId,
      name: payload.name ?? '',
      layout: payload.layout,
      parent_view_id: payload.parent_view_id,
      extra: { database_id: payload.database_id, embedded: payload.embedded, server_managed: 'keep-me' },
    });
    return {
      view_id: viewId,
      database_id: payload.database_id,
      database_update: Array.from(Y.encodeStateAsUpdate(server, Y.encodeStateVector(doc))),
    };
  });

  flush = jest.fn(async () => true);

  loadView = jest.fn(async (_viewId: string, _sub?: boolean, _awareness?: boolean, options?: { databaseId?: string | null }) => {
    const doc = options?.databaseId ? this.docs.get(options.databaseId) : undefined;

    if (!doc) throw new Error('no doc');
    return doc;
  });

  bindViewSync = jest.fn((doc: YDoc) => ({ doc, flush: this.flush } as unknown as SyncContext));

  scheduleDeferredCleanup = jest.fn();

  deps(hostDoc: YDoc, overrides: Partial<DatabaseViewDocDeps> = {}): DatabaseViewDocDeps {
    this.docs.forEach((doc) => workspaces.set(doc, this));
    return {
      workspaceId: 'workspace',
      databaseDoc: hostDoc,
      databasePageId: CONTAINER,
      activeViewId: 'v:dash',
      readOnly: false,
      canWrite: true,
      createDatabaseView: this.createDatabaseView,
      deletePage: this.deletePage,
      loadViewMeta: this.loadViewMeta,
      updatePage: this.updatePage,
      loadView: this.loadView,
      bindViewSync: this.bindViewSync,
      scheduleDeferredCleanup: this.scheduleDeferredCleanup,
      ...overrides,
    };
  }
}

function setup() {
  const workspace = new FakeWorkspace();
  const hostDoc = createDatabaseDoc(HOST_DB, [
    { id: 'v:grid', name: 'Projects Grid', layout: DatabaseViewLayout.Grid },
    { id: 'v:board', name: 'Board', layout: DatabaseViewLayout.Board },
    { id: 'v:dash', name: 'Dashboard', layout: DatabaseViewLayout.Dashboard },
  ]);
  const foreignDoc = createDatabaseDoc(FOREIGN_DB, [{ id: 'v:tasks', name: 'Tasks Grid', layout: DatabaseViewLayout.Grid }]);

  workspace.docs.set(HOST_DB, hostDoc);
  workspace.docs.set(FOREIGN_DB, foreignDoc);
  workspace.addFolderView({ view_id: CONTAINER, name: 'Projects', extra: { is_database_container: true, database_id: HOST_DB } });
  workspace.addFolderView({ view_id: FOREIGN_CONTAINER, name: 'Tasks', extra: { is_database_container: true, database_id: FOREIGN_DB } });
  workspace.addFolderView({ view_id: 'v:grid', name: 'Projects Grid', parent_view_id: CONTAINER, extra: { database_id: HOST_DB } });
  workspace.addFolderView({ view_id: 'v:board', name: 'Board', parent_view_id: CONTAINER, layout: ViewLayout.Board, extra: { database_id: HOST_DB } });
  workspace.addFolderView({ view_id: 'v:dash', name: 'Dashboard', parent_view_id: CONTAINER, layout: ViewLayout.Dashboard, extra: { database_id: HOST_DB } });
  workspace.addFolderView({ view_id: 'v:tasks', name: 'Tasks Grid', parent_view_id: FOREIGN_CONTAINER, extra: { database_id: FOREIGN_DB } });
  return { workspace, hostDoc, foreignDoc };
}

function setDashboardRows(doc: YDoc, viewId: string, rows: unknown[], extra: Record<string, unknown> = {}) {
  const setting = new Y.Map<unknown>();

  setting.set(YjsDatabaseKey.dashboard_rows, rows);
  setting.set(YjsDatabaseKey.dashboard_global_filters, []);
  Object.entries(extra).forEach(([key, value]) => setting.set(key, value));
  getView(doc, viewId).get(YjsDatabaseKey.layout_settings).set(DASHBOARD_LAYOUT_KEY, setting as never);
}

function widget(id: string, viewId: string, databaseId: string, width = 6) {
  return { id, view_id: viewId, database_id: databaseId, width };
}

/** A creation the server answered with `cause`; nothing was created unless the record is committed. */
function creationError(cause: unknown, state: AtomicCreationRecord['state'] = 'pending') {
  return new AtomicCreationPendingError({
    id: 'record', serverUrl: 'https://test.appflowy.cloud', userId: 'user', workspaceId: 'workspace',
    kind: 'database-view', logicalTarget: 'target', requestId: 'request', requestJson: '{}', state, createdAt: 1,
  }, cause);
}

/** The database can be read but not changed: the server creates no view in it. */
function refuseNewViews(workspace: FakeWorkspace, databaseId: string) {
  const refusal = { code: ERROR_CODE.NOT_HAS_PERMISSION, message: 'No access' };
  const create = workspace.createDatabaseView.getMockImplementation()!;
  const createDefault = jest.mocked(createDefaultDatabaseView).getMockImplementation()!;

  workspace.createDatabaseView.mockImplementation(async (viewId, payload) => {
    if (payload.database_id === databaseId) throw refusal;
    return create(viewId, payload);
  });
  jest.mocked(createDefaultDatabaseView).mockImplementation(async (intent) => {
    if (intent.databaseId === databaseId) throw creationError(refusal);
    return createDefault(intent);
  });
}

/** A second dashboard of the same database, without widgets yet. */
function addDashboard(doc: YDoc, viewId: string) {
  const dashboard = getView(doc, 'v:dash').clone();

  dashboard.set(YjsDatabaseKey.id, viewId);
  getDatabase(doc).get(YjsDatabaseKey.views).set(viewId, dashboard);
}

function prepareRedo(doc: YDoc) {
  const manager = getOrCreateDatabaseHistoryManager(doc);

  runDatabaseAction(doc, { type: 'database.test-marker' }, () => {
    getDatabase(doc).set('history-marker' as never, true as never);
  });
  manager.undo();
  expect(manager.canRedo()).toBe(true);
  return manager;
}

const noSleep = () => Promise.resolve();

beforeEach(() => {
  jest.spyOn(Log, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('owned views require an online server', () => {
  it.each(['create', 'duplicate', 'convert', 'duplicate-dashboard', 'copy-owned-widgets', 'low-level-create'])(
    'refuses %s offline before metadata, remote creation, or collab writes',
    async (action) => {
      const { workspace, hostDoc, foreignDoc } = setup();
      const deps = workspace.deps(hostDoc);

      setDashboardRows(hostDoc, 'v:dash', [{ id: 'r1', height: 360, widgets: [widget('w1', 'v:board', HOST_DB)] }]);
      getView(hostDoc, 'v:board').set(YjsDatabaseKey.dashboard_owner, 'v:dash');
      const before = Y.encodeStateAsUpdate(hostDoc);
      const foreignBefore = Y.encodeStateAsUpdate(foreignDoc);
      const applyLayout = jest.fn();

      jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      const request = () => {
        switch (action) {
          case 'create':
            return createOwnedDatabaseView(deps, {
              databaseId: FOREIGN_DB, anchorViewId: 'v:tasks', layout: DatabaseViewLayout.Grid,
              baseName: 'Table', owner: 'v:dash',
            });
          case 'duplicate':
            return duplicateOwnedDatabaseView(deps, { sourceViewId: 'v:grid', owner: 'v:dash', name: 'Copy' });
          case 'convert':
            return convertViewToDashboard(deps, { viewId: 'v:grid', applyLayout });
          case 'duplicate-dashboard':
            return duplicateDatabaseViewWithOwnedWidgets(deps, 'v:dash');
          case 'copy-owned-widgets':
            return duplicateDashboardOwnedWidgets(deps, { sourceDashboardViewId: 'v:dash', targetDashboardViewId: 'v:dash' });
          default:
            return createDatabaseViewInDoc(deps, DatabaseViewLayout.Board, 'Board', { dashboardOwner: 'v:dash' });
        }
      };

      await expect(request()).rejects.toThrow('Connect to the internet to create dashboard widget views.');
      expect(workspace.createDatabaseView).not.toHaveBeenCalled();
      expect(workspace.loadViewMeta).not.toHaveBeenCalled();
      expect(workspace.loadView).not.toHaveBeenCalled();
      expect(workspace.updatePage).not.toHaveBeenCalled();
      expect(workspace.deletePage).not.toHaveBeenCalled();
      expect(applyLayout).not.toHaveBeenCalled();
      expect(Y.encodeStateAsUpdate(hostDoc)).toEqual(before);
      expect(Y.encodeStateAsUpdate(foreignDoc)).toEqual(foreignBefore);
    }
  );

  it('reopens an existing dashboard layout offline without creating an owned view', async () => {
    const { workspace, hostDoc } = setup();
    const applyLayout = jest.fn();

    setDashboardRows(hostDoc, 'v:grid', [{ id: 'r1', height: 360, widgets: [widget('w1', 'v:board', HOST_DB)] }]);
    jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await expect(convertViewToDashboard(workspace.deps(hostDoc), { viewId: 'v:grid', applyLayout })).resolves.toBe(true);
    expect(applyLayout).toHaveBeenCalledTimes(1);
    expect(workspace.createDatabaseView).not.toHaveBeenCalled();
    expect(workspace.loadViewMeta).not.toHaveBeenCalled();
  });

  it('does not gate a dashboard copy containing only shared references', async () => {
    const { workspace, hostDoc } = setup();

    setDashboardRows(hostDoc, 'v:dash', [{ id: 'r1', height: 360, widgets: [widget('w1', 'v:board', HOST_DB)] }]);
    jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const copiedId = await duplicateDatabaseViewWithOwnedWidgets(workspace.deps(hostDoc), 'v:dash');

    expect(workspace.createDatabaseView).toHaveBeenCalledTimes(1);
    expect(readDashboardLayoutSetting(getDatabase(hostDoc), copiedId).rows[0].widgets[0].viewId).toBe('v:board');
  });

  it('does not create locally or retry when the online create request loses its connection', async () => {
    const { workspace, hostDoc } = setup();
    const before = Y.encodeStateAsUpdate(hostDoc);

    workspace.createDatabaseView.mockRejectedValueOnce(new Error('Network unavailable'));
    await expect(createOwnedDatabaseView(workspace.deps(hostDoc), {
      databaseId: HOST_DB, anchorViewId: 'v:dash', layout: DatabaseViewLayout.Grid,
      baseName: 'Table', owner: 'v:dash',
    })).rejects.toThrow('Network unavailable');
    expect(workspace.createDatabaseView).toHaveBeenCalledTimes(1);
    expect(workspace.updatePage).not.toHaveBeenCalled();
    expect(Y.encodeStateAsUpdate(hostDoc)).toEqual(before);
  });
});

describe('markDashboardOwnedView', () => {
  it('writes the collab mirror first, then merges the owner into the fresh folder extra', async () => {
    const { workspace, hostDoc } = setup();
    const manager = prepareRedo(hostDoc);

    workspace.folder.set('v:board', {
      ...workspace.meta('v:board'),
      icon: { ty: 0, value: '📋' },
      extra: { database_id: HOST_DB, embedded: false, future_key: { a: 1 } },
    } as View);
    const mark = await markDashboardOwnedView(workspace.deps(hostDoc), 'v:board', 'v:dash');

    expect(mark.folderWritten).toBe(true);
    await expect(mark.settled).resolves.toBe(true);
    expect(getView(hostDoc, 'v:board').get(YjsDatabaseKey.dashboard_owner)).toBe('v:dash');
    expect(workspace.loadViewMeta).toHaveBeenCalledWith('v:board', undefined, { authoritative: true });
    expect(workspace.updatePage).toHaveBeenCalledWith('v:board', {
      name: 'Board',
      icon: { ty: 0, value: '📋' },
      extra: { database_id: HOST_DB, embedded: false, future_key: { a: 1 }, dashboard_owner: 'v:dash' },
    });
    // The mirror is not an undo step and keeps the redo stack.
    expect(manager.canUndo()).toBe(false);
    expect(manager.canRedo()).toBe(true);
  });

  it('returns after the first folder attempt and retries detached until a later attempt succeeds', async () => {
    const { workspace, hostDoc } = setup();
    const sleep = jest.fn(noSleep);

    workspace.updatePage.mockRejectedValueOnce(new Error('502')).mockRejectedValueOnce(new Error('502'));
    const mark = await markDashboardOwnedView(workspace.deps(hostDoc), 'v:board', 'v:dash', { sleep });

    // The caller is released after one attempt; the mirror already hides the view.
    expect(mark.folderWritten).toBe(false);
    expect(getView(hostDoc, 'v:board').get(YjsDatabaseKey.dashboard_owner)).toBe('v:dash');
    await expect(mark.settled).resolves.toBe(true);
    expect(workspace.updatePage).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual(DASHBOARD_OWNER_RETRY_DELAYS_MS.slice(0, 2));
    expect(workspace.folder.get('v:board')?.extra?.dashboard_owner).toBe('v:dash');
  });

  it('keeps the mirror and logs when every folder attempt fails', async () => {
    const { workspace, hostDoc } = setup();
    const sleep = jest.fn(noSleep);

    workspace.updatePage.mockRejectedValue(new Error('offline'));
    const mark = await markDashboardOwnedView(workspace.deps(hostDoc), 'v:board', 'v:dash', { sleep });

    expect(mark.folderWritten).toBe(false);
    await expect(mark.settled).resolves.toBe(false);
    expect(workspace.updatePage).toHaveBeenCalledTimes(DASHBOARD_OWNER_RETRY_DELAYS_MS.length + 1);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([250, 1000, 4000]);
    expect(getView(hostDoc, 'v:board').get(YjsDatabaseKey.dashboard_owner)).toBe('v:dash');
    expect(Log.warn).toHaveBeenCalledWith(
      '[Dashboard] failed to write the owner marker to the folder',
      expect.objectContaining({ viewId: 'v:board', owner: 'v:dash' })
    );
  });

  it('skips a folder write that is already in place', async () => {
    const { workspace, hostDoc } = setup();

    workspace.folder.set('v:board', { ...workspace.meta('v:board'), extra: { dashboard_owner: 'v:dash' } } as View);
    const mark = await markDashboardOwnedView(workspace.deps(hostDoc), 'v:board', 'v:dash');

    expect(mark.folderWritten).toBe(true);
    await expect(mark.settled).resolves.toBe(true);
    expect(workspace.updatePage).not.toHaveBeenCalled();
  });

  it('stops retrying, without a warning, once the view is gone from the collab', async () => {
    const { workspace, hostDoc } = setup();
    const sleep = jest.fn(async () => {
      // The copy is rolled back while the first retry waits.
      if (sleep.mock.calls.length === 1) {
        await deleteDatabaseViewInDoc({ databaseDoc: hostDoc, deletePage: workspace.deletePage }, 'v:board');
      }
    });

    workspace.updatePage.mockRejectedValue(new Error('offline'));
    const mark = await markDashboardOwnedView(workspace.deps(hostDoc), 'v:board', 'v:dash', { sleep });

    await expect(mark.settled).resolves.toBe(false);
    expect(workspace.updatePage).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(Log.warn).not.toHaveBeenCalledWith(
      '[Dashboard] failed to write the owner marker to the folder',
      expect.anything()
    );
  });

  it('writes only the mirror when the folder is not reachable from this context', async () => {
    const { workspace, hostDoc } = setup();
    const mark = await markDashboardOwnedView({ databaseDoc: hostDoc }, 'v:board', 'v:dash');

    expect(mark.folderWritten).toBe(false);
    await expect(mark.settled).resolves.toBe(false);
    expect(getView(hostDoc, 'v:board').get(YjsDatabaseKey.dashboard_owner)).toBe('v:dash');
    expect(workspace.loadViewMeta).not.toHaveBeenCalled();
  });
});

describe('repairDashboardOwnerMarkers', () => {
  /** The host's board view has its mirror only, the foreign tasks view its folder marker only, the grid is another dashboard's. */
  function seedHalfWrittenMarkers(workspace: FakeWorkspace, hostDoc: YDoc) {
    // Mirror only (the folder PATCH failed): the folder gets the marker.
    executeDatabaseOperations(hostDoc.getMap(YjsEditorKey.data_section) as YSharedRoot, [
      () => getView(hostDoc, 'v:board').set(YjsDatabaseKey.dashboard_owner, 'v:dash'),
    ], 'test');
    // Folder only (an older copy dropped the mirror): the mirror gets it.
    workspace.folder.set('v:tasks', { ...workspace.meta('v:tasks'), extra: { database_id: FOREIGN_DB, dashboard_owner: 'v:dash' } } as View);
    // Owned by another dashboard: untouched.
    workspace.folder.set('v:grid', { ...workspace.meta('v:grid'), extra: { dashboard_owner: 'v:other' } } as View);
    return [
      ...readDashboardLayoutSetting(undefined, 'none').rows,
      {
        id: 'r:1',
        height: 360,
        widgets: [
          { id: 'w:1', viewId: 'v:board', databaseId: HOST_DB, width: 4 },
          { id: 'w:2', viewId: 'v:tasks', databaseId: FOREIGN_DB, width: 4 },
          { id: 'w:3', viewId: 'v:grid', databaseId: HOST_DB, width: 4 },
        ],
      },
    ];
  }

  it('rewrites the missing copy of each marker of this dashboard, in the host and an open widget source', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();
    const rows = seedHalfWrittenMarkers(workspace, hostDoc);
    const repaired = await repairDashboardOwnerMarkers(workspace.deps(hostDoc), 'v:dash', rows, {
      sleep: noSleep,
      getOpenDoc: (databaseId) => (databaseId === FOREIGN_DB ? foreignDoc : undefined),
    });

    expect(repaired).toBe(2);
    expect(workspace.folder.get('v:board')?.extra?.dashboard_owner).toBe('v:dash');
    expect(getView(foreignDoc, 'v:tasks').get(YjsDatabaseKey.dashboard_owner)).toBe('v:dash');
    expect(getView(hostDoc, 'v:grid').get(YjsDatabaseKey.dashboard_owner)).toBeUndefined();
    // The open doc is written in place: no load, no extra sync owner (R7 leaves loads to the scheduler).
    expect(workspace.loadView).not.toHaveBeenCalled();
    expect(workspace.bindViewSync).not.toHaveBeenCalled();
    expect(workspace.scheduleDeferredCleanup).not.toHaveBeenCalled();
  });

  it('never loads a widget source whose doc is not open: that widget waits for a later open', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();
    const rows = seedHalfWrittenMarkers(workspace, hostDoc);
    const repaired = await repairDashboardOwnerMarkers(workspace.deps(hostDoc), 'v:dash', rows, { sleep: noSleep });

    expect(repaired).toBe(1);
    expect(workspace.folder.get('v:board')?.extra?.dashboard_owner).toBe('v:dash');
    expect(getView(foreignDoc, 'v:tasks').get(YjsDatabaseKey.dashboard_owner)).toBeUndefined();
    expect(workspace.loadView).not.toHaveBeenCalled();
    expect(workspace.loadViewMeta).not.toHaveBeenCalledWith('v:tasks');
  });

  it('reads the folder metas of every widget in one batch, not one round trip after another', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();
    const rows = seedHalfWrittenMarkers(workspace, hostDoc);
    const loadMeta = workspace.loadViewMeta.getMockImplementation()!;
    const reads: { viewId: string; release: () => void }[] = [];

    workspace.loadViewMeta.mockImplementation(async (viewId: string, ...rest: unknown[]) => {
      await new Promise<void>((release) => reads.push({ viewId, release }));
      return (loadMeta as (viewId: string, ...rest: unknown[]) => Promise<View>)(viewId, ...rest);
    });

    const repair = repairDashboardOwnerMarkers(workspace.deps(hostDoc), 'v:dash', rows, {
      sleep: noSleep,
      getOpenDoc: (databaseId) => (databaseId === FOREIGN_DB ? foreignDoc : undefined),
    });

    // Every read is in flight before any of them returns.
    for (let tick = 0; tick < 50 && reads.length < 3; tick += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    expect(reads.map(({ viewId }) => viewId)).toEqual(['v:board', 'v:tasks', 'v:grid']);
    expect(workspace.updatePage).not.toHaveBeenCalled();
    reads.splice(0).forEach(({ release }) => release());
    // The folder write of the board marker starts with its own (authoritative) read.
    for (let tick = 0; tick < 50 && reads.length < 1; tick += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    reads.splice(0).forEach(({ release }) => release());
    expect(await repair).toBe(2);
  });
});

describe('createOwnedDatabaseView', () => {
  it('creates a numbered, owned view next to its anchor in the host database', async () => {
    const { workspace, hostDoc } = setup();
    const viewId = await createOwnedDatabaseView(workspace.deps(hostDoc), {
      databaseId: HOST_DB,
      anchorViewId: 'v:grid',
      layout: DatabaseViewLayout.Board,
      baseName: 'Board',
      owner: 'v:dash',
    });

    expect(createDefaultDatabaseView).toHaveBeenCalledWith(expect.objectContaining({
      parentViewId: CONTAINER, layout: DatabaseViewLayout.Board, name: 'Board (1)', embedded: false,
      dashboardOwner: 'v:dash', sourceViewId: undefined,
    }));
    expect(getView(hostDoc, viewId).get(YjsDatabaseKey.dashboard_owner)).toBe('v:dash');
    expect(workspace.folder.get(viewId)?.extra).toEqual({
      database_id: HOST_DB,
      embedded: false,
      server_managed: 'keep-me',
      dashboard_owner: 'v:dash',
    });
  });

  it('opens a widget source database with a retained sync owner and releases it', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();
    const viewId = await createOwnedDatabaseView(workspace.deps(hostDoc), {
      databaseId: FOREIGN_DB,
      anchorViewId: 'v:tasks',
      layout: DatabaseViewLayout.Board,
      baseName: 'Board',
      owner: 'v:dash',
    });

    expect(workspace.loadView).toHaveBeenCalledWith('v:tasks', false, false, { databaseId: FOREIGN_DB });
    expect(createDefaultDatabaseView).toHaveBeenCalledWith(expect.objectContaining({
      parentViewId: FOREIGN_CONTAINER, databaseId: FOREIGN_DB, name: 'Board', dashboardOwner: 'v:dash',
    }));
    expect(getView(foreignDoc, viewId).get(YjsDatabaseKey.dashboard_owner)).toBe('v:dash');
    expect(getDatabase(hostDoc).get(YjsDatabaseKey.views).has(viewId)).toBe(false);
    expect(workspace.flush).toHaveBeenCalled();
    expect(workspace.scheduleDeferredCleanup).toHaveBeenCalledWith(foreignDoc.guid);
  });
});

describe('duplicateOwnedDatabaseView', () => {
  it('copies the whole configuration, never the source owner, and appends the copy', async () => {
    const { workspace, hostDoc } = setup();
    const source = getView(hostDoc, 'v:board');
    const filters = new Y.Array<Y.Map<unknown>>();
    const filter = new Y.Map<unknown>();
    const sorts = new Y.Array<Y.Map<unknown>>();
    const sort = new Y.Map<unknown>();
    const groups = new Y.Array<Y.Map<unknown>>();
    const group = new Y.Map<unknown>();
    const chart = new Y.Map<unknown>();

    hostDoc.transact(() => {
      filter.set(YjsDatabaseKey.id, 'filter-1');
      filter.set(YjsDatabaseKey.field_id, 'f:status');
      filters.push([filter]);
      sort.set(YjsDatabaseKey.id, 'sort-1');
      sorts.push([sort]);
      group.set(YjsDatabaseKey.field_id, 'f:status');
      groups.push([group]);
      chart.set('chart_type', 1);
      chart.set('zz_parity_probe', { from: 'newer-app' });
      source.set(YjsDatabaseKey.filters, filters);
      source.set(YjsDatabaseKey.sorts, sorts);
      source.set(YjsDatabaseKey.groups, groups);
      source.get(YjsDatabaseKey.layout_settings).set('3', chart as never);
      source.set(YjsDatabaseKey.dashboard_owner, 'v:old-owner');
    });

    const copyId = await duplicateOwnedDatabaseView(workspace.deps(hostDoc), {
      sourceViewId: 'v:board',
      owner: 'v:dash',
      name: 'Board',
    });
    const copy = getView(hostDoc, copyId);

    expect(createDefaultDatabaseView).toHaveBeenCalledWith(expect.objectContaining({
      parentViewId: CONTAINER, sourceViewId: 'v:board', name: 'Board', layout: DatabaseViewLayout.Board,
      dashboardOwner: 'v:dash',
    }));
    expect(toPlainValue(copy.get(YjsDatabaseKey.filters))).toEqual(toPlainValue(filters));
    expect(toPlainValue(copy.get(YjsDatabaseKey.sorts))).toEqual(toPlainValue(sorts));
    expect(toPlainValue(copy.get(YjsDatabaseKey.groups))).toEqual(toPlainValue(groups));
    expect(toPlainValue(copy.get(YjsDatabaseKey.layout_settings).get('3'))).toEqual({
      chart_type: 1,
      zz_parity_probe: { from: 'newer-app' },
    });
    expect(copy.get(YjsDatabaseKey.dashboard_owner)).toBe('v:dash');
    expect(source.get(YjsDatabaseKey.dashboard_owner)).toBe('v:old-owner');
  });
});

describe('selecting existing dashboard views', () => {
  it('gives two identical picks independent saved filters without adding any visible tab', async () => {
    const { workspace, hostDoc } = setup();
    const views = getDatabase(hostDoc).get(YjsDatabaseKey.views);
    const source = getView(hostDoc, 'v:grid');
    const filter = new Y.Map<unknown>();

    filter.set('content', 'original');
    source.set(YjsDatabaseKey.filters, Y.Array.from([filter]));
    const tabs = () => filterOwnedTabViewIds(Array.from(views.keys()), 'v:dash', (id) =>
      Boolean(views.get(id)?.get(YjsDatabaseKey.dashboard_owner))
    );
    const before = tabs();
    const pick = (widgetId: string) => duplicateOwnedDatabaseView(workspace.deps(hostDoc), {
      sourceViewId: 'v:grid', databaseId: HOST_DB, owner: 'v:dash', widgetId,
    });
    const first = await pick('w:1');
    const second = await pick('w:2');

    expect(new Set(['v:grid', first, second]).size).toBe(3);
    expect(tabs()).toEqual(before);
    const filters = (id: string) => getView(hostDoc, id).get(YjsDatabaseKey.filters).get(0) as Y.Map<unknown>;

    for (const id of [first, second]) {
      expect(getView(hostDoc, id).get(YjsDatabaseKey.name)).toBe('Projects Grid');
      expect(getView(hostDoc, id).get(YjsDatabaseKey.dashboard_owner)).toBe('v:dash');
      expect(filters(id).get('content')).toBe('original');
    }

    filters(first).set('content', 'one');
    filters(second).set('content', 'two');
    expect(filter.get('content')).toBe('original');
    filter.set('content', 'three');
    const reopened = new Y.Doc() as YDoc;

    Y.applyUpdate(reopened, Y.encodeStateAsUpdate(hostDoc));
    expect(['v:grid', first, second].map((id) => toPlainValue(getView(reopened, id).get(YjsDatabaseKey.filters))))
      .toEqual([[{ content: 'three' }], [{ content: 'one' }], [{ content: 'two' }]]);
  });

  it('links every occurrence of a legacy reference independently, including a foreign source', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();
    const source = getView(hostDoc, 'v:dash');
    const target = source.clone();

    target.set(YjsDatabaseKey.id, 'v:linked');
    getDatabase(hostDoc).get(YjsDatabaseKey.views).set('v:linked', target);
    setDashboardRows(hostDoc, 'v:dash', [{ id: 'r', height: 360, widgets: [
      widget('w:1', 'v:grid', HOST_DB, 4), widget('w:2', 'v:grid', HOST_DB, 4), widget('w:3', 'v:tasks', FOREIGN_DB, 4),
    ] }], { global_filters: [{ id: 'global', targets: { [HOST_DB]: 'f:name' } }] });
    const before = toPlainValue(source.get(YjsDatabaseKey.layout_settings));

    expect(await copyLinkedDashboardLayout(workspace.deps(hostDoc), 'v:dash', 'v:linked')).toBe(true);
    const stored = toPlainValue(target.get(YjsDatabaseKey.layout_settings));
    const widgets = readDashboardLayoutSetting(getDatabase(hostDoc), 'v:linked').rows[0].widgets;

    expect(new Set(widgets.map((item) => item.viewId)).size).toBe(3);
    expect(widgets.map((item) => item.databaseId)).toEqual([HOST_DB, HOST_DB, FOREIGN_DB]);
    for (const item of widgets) {
      const doc = item.databaseId === HOST_DB ? hostDoc : foreignDoc;

      expect(getView(doc, item.viewId).get(YjsDatabaseKey.dashboard_owner)).toBe('v:linked');
    }
    expect(stored).toMatchObject({ [DASHBOARD_LAYOUT_KEY]: { global_filters: [{ id: 'global', targets: { [HOST_DB]: 'f:name' } }] } });
    expect(toPlainValue(source.get(YjsDatabaseKey.layout_settings))).toEqual(before);
    expect(getView(foreignDoc, 'v:tasks').get(YjsDatabaseKey.dashboard_owner)).toBeUndefined();
  });

  it('rejects nested dashboards and mismatched database IDs before creation', async () => {
    const { workspace, hostDoc } = setup();
    const deps = workspace.deps(hostDoc);
    const pick = (sourceViewId: string, databaseId: string) => duplicateOwnedDatabaseView(deps, {
      widgetId: 'w:1', owner: 'v:dash', sourceViewId, databaseId,
    });

    await expect(pick('v:dash', HOST_DB)).rejects.toThrow();
    await expect(pick('v:tasks', HOST_DB)).rejects.toThrow();
    expect(workspace.createDatabaseView).not.toHaveBeenCalled();
  });
});

describe('widget views of an older database that has no container', () => {
  /** Older apps keep a database's first view as its page and the other views below that page. */
  function setupOlderTasks(boardExtra: View['extra'] = { database_id: FOREIGN_DB }) {
    const { workspace, hostDoc, foreignDoc } = setup();
    const board = getView(foreignDoc, 'v:tasks').clone();

    board.set(YjsDatabaseKey.id, 'v:tasks-board');
    board.set(YjsDatabaseKey.name, 'Tasks Board');
    board.set(YjsDatabaseKey.layout, DatabaseViewLayout.Board);
    getDatabase(foreignDoc).get(YjsDatabaseKey.views).set('v:tasks-board', board);
    workspace.folder.delete(FOREIGN_CONTAINER);
    workspace.addFolderView({ view_id: 'space', name: 'General', layout: ViewLayout.Document });
    workspace.addFolderView({ view_id: 'v:tasks', name: 'Tasks Grid', parent_view_id: 'space', extra: { database_id: FOREIGN_DB } });
    workspace.addFolderView({
      view_id: 'v:tasks-board', name: 'Tasks Board', parent_view_id: 'v:tasks', layout: ViewLayout.Board, extra: boardExtra,
    });
    return { workspace, hostDoc, foreignDoc };
  }

  const pickTasks = (workspace: FakeWorkspace, hostDoc: YDoc, sourceViewId: string) =>
    duplicateOwnedDatabaseView(workspace.deps(hostDoc), {
      sourceViewId, databaseId: FOREIGN_DB, owner: 'v:dash', widgetId: 'w:1',
    });

  it.each([
    ['Tasks Grid', 'v:tasks'],
    ['Tasks Board', 'v:tasks-board'],
  ])('puts a picked "%s" under the page of its database', async (name, sourceViewId) => {
    const { workspace, hostDoc, foreignDoc } = setupOlderTasks();
    const viewId = await pickTasks(workspace, hostDoc, sourceViewId);

    expect(workspace.folder.get(viewId)).toMatchObject({ name, parent_view_id: 'v:tasks', extra: { embedded: false } });
    expect(getView(foreignDoc, viewId).get(YjsDatabaseKey.dashboard_owner)).toBe('v:dash');
  });

  it('finds the page of its database when the pages do not name their database', async () => {
    const { workspace, hostDoc } = setupOlderTasks({});

    workspace.addFolderView({ view_id: 'v:tasks', name: 'Tasks Grid', parent_view_id: 'space', extra: {} });
    const viewId = await pickTasks(workspace, hostDoc, 'v:tasks-board');

    expect(workspace.folder.get(viewId)?.parent_view_id).toBe('v:tasks');
  });

  it('never puts a copy under the page of another database', async () => {
    const { workspace, hostDoc } = setupOlderTasks();

    workspace.addFolderView({ view_id: 'v:tasks', name: 'Tasks Grid', parent_view_id: 'v:grid', extra: { database_id: FOREIGN_DB } });
    const viewId = await pickTasks(workspace, hostDoc, 'v:tasks');

    expect(workspace.folder.get(viewId)?.parent_view_id).toBe('v:tasks');
  });

  it('needs no access to the page above the database', async () => {
    const { workspace, hostDoc } = setupOlderTasks();
    const loadMeta = workspace.loadViewMeta.getMockImplementation()!;

    workspace.loadViewMeta.mockImplementation(async (viewId) => {
      if (viewId === 'space') throw Object.assign(new Error('No access'), { code: 1012 });
      return loadMeta(viewId);
    });
    const viewId = await pickTasks(workspace, hostDoc, 'v:tasks');

    expect(workspace.folder.get(viewId)?.parent_view_id).toBe('v:tasks');
  });

  it('waits for a later try when the page above the database cannot be loaded', async () => {
    const { workspace, hostDoc } = setupOlderTasks();
    const loadMeta = workspace.loadViewMeta.getMockImplementation()!;

    workspace.loadViewMeta.mockImplementation(async (viewId) => {
      if (viewId === 'space') throw new Error('Network unavailable');
      return loadMeta(viewId);
    });

    await expect(pickTasks(workspace, hostDoc, 'v:tasks')).rejects.toThrow('Network unavailable');
    expect(workspace.createDatabaseView).not.toHaveBeenCalled();
  });

  it('adds a new view under the page of its database', async () => {
    const { workspace, hostDoc } = setupOlderTasks();
    const viewId = await createOwnedDatabaseView(workspace.deps(hostDoc), {
      databaseId: FOREIGN_DB, anchorViewId: 'v:tasks-board', layout: DatabaseViewLayout.Grid, baseName: 'Table', owner: 'v:dash',
    });

    expect(workspace.folder.get(viewId)).toMatchObject({ parent_view_id: 'v:tasks', extra: { embedded: false } });
  });

  it('links a dashboard that shows one of its views', async () => {
    const { workspace, hostDoc, foreignDoc } = setupOlderTasks();

    addDashboard(hostDoc, 'v:linked');
    setDashboardRows(hostDoc, 'v:dash', [
      { id: 'r', height: 360, widgets: [widget('w:1', 'v:board', HOST_DB), widget('w:2', 'v:tasks-board', FOREIGN_DB)] },
    ]);

    await expect(copyLinkedDashboardLayout(workspace.deps(hostDoc), 'v:dash', 'v:linked')).resolves.toBe(true);
    const [board, tasks] = readDashboardLayoutSetting(getDatabase(hostDoc), 'v:linked').rows[0].widgets;

    expect(workspace.folder.get(board.viewId)?.parent_view_id).toBe(CONTAINER);
    expect(workspace.folder.get(tasks.viewId)?.parent_view_id).toBe('v:tasks');
    expect(getView(foreignDoc, tasks.viewId).get(YjsDatabaseKey.dashboard_owner)).toBe('v:linked');
  });
});

describe('widget views of a database that can only be read', () => {
  it('keeps showing the view itself in a linked dashboard and copies the others', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();

    addDashboard(hostDoc, 'v:linked');
    setDashboardRows(hostDoc, 'v:dash', [{ id: 'r', height: 360, widgets: [
      widget('w:1', 'v:tasks', FOREIGN_DB, 4), widget('w:2', 'v:grid', HOST_DB, 4), widget('w:3', 'v:tasks', FOREIGN_DB, 4),
    ] }]);
    refuseNewViews(workspace, FOREIGN_DB);

    await expect(copyLinkedDashboardLayout(workspace.deps(hostDoc), 'v:dash', 'v:linked')).resolves.toBe(true);
    const [first, own, last] = readDashboardLayoutSetting(getDatabase(hostDoc), 'v:linked').rows[0].widgets;

    expect([first.viewId, last.viewId]).toEqual(['v:tasks', 'v:tasks']);
    expect(own.viewId).not.toBe('v:grid');
    expect(getView(hostDoc, own.viewId).get(YjsDatabaseKey.dashboard_owner)).toBe('v:linked');
    expect(getView(foreignDoc, 'v:tasks').get(YjsDatabaseKey.dashboard_owner)).toBeUndefined();
    expect(workspace.deletePage).not.toHaveBeenCalled();
  });

  it('is left alone when linking the dashboard fails at a later widget', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();

    addDashboard(hostDoc, 'v:linked');
    setDashboardRows(hostDoc, 'v:dash', [
      { id: 'r', height: 360, widgets: [widget('w:1', 'v:tasks', FOREIGN_DB), widget('w:2', 'v:gone', HOST_DB)] },
    ]);
    refuseNewViews(workspace, FOREIGN_DB);

    await expect(copyLinkedDashboardLayout(workspace.deps(hostDoc), 'v:dash', 'v:linked')).rejects.toThrow();
    expect(workspace.deletePage).not.toHaveBeenCalled();
    expect(getDatabase(foreignDoc).get(YjsDatabaseKey.views).has('v:tasks')).toBe(true);
  });

  it('keeps showing the view itself in a duplicated dashboard and copies the others', async () => {
    const { workspace, hostDoc } = setup();

    getView(hostDoc, 'v:board').set(YjsDatabaseKey.dashboard_owner, 'v:dash');
    workspace.addFolderView({
      view_id: 'v:tasks', name: 'Tasks Grid', parent_view_id: FOREIGN_CONTAINER,
      extra: { database_id: FOREIGN_DB, dashboard_owner: 'v:dash' },
    });
    setDashboardRows(hostDoc, 'v:dash', [
      { id: 'r', height: 360, widgets: [widget('w:1', 'v:tasks', FOREIGN_DB), widget('w:2', 'v:board', HOST_DB)] },
    ]);
    refuseNewViews(workspace, FOREIGN_DB);

    const copyId = await duplicateDatabaseViewWithOwnedWidgets(workspace.deps(hostDoc), 'v:dash');
    const [tasks, board] = readDashboardLayoutSetting(getDatabase(hostDoc), copyId).rows[0].widgets;

    expect(tasks.viewId).toBe('v:tasks');
    expect(board.viewId).not.toBe('v:board');
    expect(getView(hostDoc, board.viewId).get(YjsDatabaseKey.dashboard_owner)).toBe(copyId);
    expect(workspace.deletePage).not.toHaveBeenCalled();
  });
});

describe('a dashboard that cannot be linked', () => {
  const lost = new Error('Network response lost');

  it.each([
    ['the server refuses a copy', { code: ERROR_CODE.FILE_STORAGE_LIMIT_EXCEEDED }, { code: ERROR_CODE.FILE_STORAGE_LIMIT_EXCEEDED }],
    ['a copy is not valid', { code: ERROR_CODE.INVALID_REQUEST }, { code: ERROR_CODE.INVALID_REQUEST }],
    ['a reply is lost', lost, { cause: { cause: lost } }],
  ])('says for which widget and why when %s', async (_name, cause, expected) => {
    const { workspace, hostDoc } = setup();

    addDashboard(hostDoc, 'v:linked');
    setDashboardRows(hostDoc, 'v:dash', [{ id: 'r', height: 360, widgets: [widget('w:1', 'v:tasks', FOREIGN_DB, 12)] }]);
    jest.mocked(createDefaultDatabaseView).mockRejectedValueOnce(creationError(cause));

    await expect(copyLinkedDashboardLayout(workspace.deps(hostDoc), 'v:dash', 'v:linked')).rejects.toMatchObject({
      name: 'DashboardWidgetCopyError', widgetName: 'Tasks Grid', ...expected,
    });
  });
});

describe('duplicateOwnedDatabaseView of a widget (numbered)', () => {
  // WP05 §1.3: "Board" duplicates to the first free "Board (n)" among the database's views.
  it('names the copy with the first free number of its base name', async () => {
    const { workspace, hostDoc } = setup();

    const first = await duplicateOwnedDatabaseView(workspace.deps(hostDoc), {
      sourceViewId: 'v:board',
      owner: 'v:dash',
      name: 'Board',
      numbered: true,
    });

    expect(getView(hostDoc, first).get(YjsDatabaseKey.name)).toBe('Board (1)');
    const second = await duplicateOwnedDatabaseView(workspace.deps(hostDoc), {
      sourceViewId: first,
      owner: 'v:dash',
      name: 'Board (1)',
      numbered: true,
    });

    expect(getView(hostDoc, second).get(YjsDatabaseKey.name)).toBe('Board (2)');
  });

  it('numbers a copy in another database among that database\'s views', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();

    const copyId = await duplicateOwnedDatabaseView(workspace.deps(hostDoc), {
      sourceViewId: 'v:tasks',
      databaseId: FOREIGN_DB,
      owner: 'v:dash',
      name: 'Tasks Grid',
      numbered: true,
    });

    expect(getView(foreignDoc, copyId).get(YjsDatabaseKey.name)).toBe('Tasks Grid (1)');
    expect(getView(foreignDoc, copyId).get(YjsDatabaseKey.dashboard_owner)).toBe('v:dash');
  });
});

describe('deleteOwnedDatabaseView', () => {
  it('trashes the folder page and removes the view from its database, host or foreign', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();

    await deleteOwnedDatabaseView(workspace.deps(hostDoc), { viewId: 'v:board', databaseId: HOST_DB });
    await deleteOwnedDatabaseView(workspace.deps(hostDoc), { viewId: 'v:tasks', databaseId: FOREIGN_DB });

    expect(workspace.deletePage.mock.calls).toEqual([['v:board'], ['v:tasks']]);
    expect(getDatabase(hostDoc).get(YjsDatabaseKey.views).has('v:board')).toBe(false);
    expect(getDatabase(foreignDoc).get(YjsDatabaseKey.views).has('v:tasks')).toBe(false);
    // The foreign doc was opened for the write and released.
    expect(workspace.scheduleDeferredCleanup).toHaveBeenCalled();
  });

  it('still trashes the folder page of a view its database no longer holds', async () => {
    const { workspace, hostDoc } = setup();

    await deleteOwnedDatabaseView(workspace.deps(hostDoc), { viewId: 'v:gone', databaseId: HOST_DB });
    expect(workspace.deletePage.mock.calls).toEqual([['v:gone']]);
  });
});

describe('resolveDashboardViewOwner', () => {
  it('keeps a same-owner Form companion out of the orphan sweep until its Form is gone', async () => {
    const { workspace, hostDoc } = setup();
    const form = getView(hostDoc, 'v:board');
    const owner = 'v:dash';

    form.set(YjsDatabaseKey.layout, DatabaseViewLayout.Form);
    form.set(YjsDatabaseKey.dashboard_owner, owner);
    getView(hostDoc, 'v:grid').set(YjsDatabaseKey.dashboard_owner, owner);
    workspace.addFolderView({ view_id: 'v:board', parent_view_id: CONTAINER, layout: ViewLayout.Form,
      extra: { dashboard_owner: owner, form_responses_view_id: 'v:grid', database_id: HOST_DB } });
    const resolveGrid = () => resolveDashboardViewOwner(workspace.deps(hostDoc), 'v:grid');

    await expect(resolveGrid()).resolves.toBeNull();
    workspace.folder.delete('v:board');
    await expect(resolveGrid()).resolves.toBeNull();
    getDatabase(hostDoc).get(YjsDatabaseKey.views).delete('v:board');
    await expect(resolveGrid()).resolves.toBe(owner);
  });

  it('reads the folder marker first, else the collab mirror', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();

    workspace.addFolderView({ view_id: 'v:owned', parent_view_id: CONTAINER, extra: { dashboard_owner: 'v:dash' } });
    getView(foreignDoc, 'v:tasks').set(YjsDatabaseKey.dashboard_owner, 'v:other');

    await expect(resolveDashboardViewOwner(workspace.deps(hostDoc), 'v:owned')).resolves.toBe('v:dash');
    await expect(resolveDashboardViewOwner(workspace.deps(hostDoc), 'v:tasks', foreignDoc)).resolves.toBe('v:other');
    await expect(resolveDashboardViewOwner(workspace.deps(hostDoc), 'v:grid')).resolves.toBeNull();
  });
});

describe('duplicateOwnedDatabaseView with settings a native client wrote', () => {
  it('copies integers stored as bigints (Yjs refuses to author those directly)', async () => {
    const { workspace, hostDoc } = setup();
    const source = getView(hostDoc, 'v:board');
    const fieldSettings = new Y.Map<Y.Map<unknown>>();
    const setting = new Y.Map<unknown>();
    const groups = new Y.Array<Y.Map<unknown>>();
    const group = new Y.Map<unknown>();

    hostDoc.transact(() => {
      source.set(YjsDatabaseKey.field_settings, fieldSettings);
      fieldSettings.set('f:name', setting);
      setParityValue(setting, 'width', BigInt(150));
      setParityValue(setting, 'visibility', BigInt(1));
      source.set(YjsDatabaseKey.groups, groups);
      groups.push([group]);
      setParityValue(group, 'ty', BigInt(3));
      group.set(YjsDatabaseKey.field_id, 'f:status');
    });
    expect(typeof setting.get('width')).toBe('bigint');

    const copyId = await duplicateOwnedDatabaseView(workspace.deps(hostDoc), {
      sourceViewId: 'v:board',
      owner: 'v:dash',
      name: 'Board',
    });
    const copy = getView(hostDoc, copyId);

    expect(normalizeNumbers(toPlainValue(copy.get(YjsDatabaseKey.field_settings)))).toEqual({
      'f:name': { width: 150, visibility: 1 },
    });
    expect(normalizeNumbers(toPlainValue(copy.get(YjsDatabaseKey.groups)))).toEqual([{ ty: 3, field_id: 'f:status' }]);
  });
});

describe('renameDatabaseViewInDoc', () => {
  it('renames the folder view and the collab view, and ignores empty or unchanged names', async () => {
    const { workspace, hostDoc } = setup();
    const params = { doc: hostDoc, viewId: 'v:board', updatePage: workspace.updatePage };

    await expect(renameDatabaseViewInDoc({ ...params, name: '  Pipeline  ' })).resolves.toBe(true);
    expect(workspace.updatePage).toHaveBeenCalledWith('v:board', { name: 'Pipeline' });
    expect(getView(hostDoc, 'v:board').get(YjsDatabaseKey.name)).toBe('Pipeline');
    await expect(renameDatabaseViewInDoc({ ...params, name: '   ' })).resolves.toBe(false);
    await expect(renameDatabaseViewInDoc({ ...params, name: 'Pipeline' })).resolves.toBe(false);
    expect(workspace.updatePage).toHaveBeenCalledTimes(1);
  });
});

describe('convertViewToDashboard', () => {
  function applyDashboardLayout(doc: YDoc, viewId: string) {
    return jest.fn(() => {
      executeDatabaseOperations(doc.getMap(YjsEditorKey.data_section) as YSharedRoot, [
        () => getView(doc, viewId).set(YjsDatabaseKey.layout, DatabaseViewLayout.Dashboard),
      ], 'updateDatabaseLayout');
    });
  }

  it('creates the owned copy, seeds it as the first widget outside undo, then switches the layout', async () => {
    const { workspace, hostDoc } = setup();
    const manager = getOrCreateDatabaseHistoryManager(hostDoc);
    const applyLayout = applyDashboardLayout(hostDoc, 'v:board');

    await expect(convertViewToDashboard(workspace.deps(hostDoc), { viewId: 'v:board', applyLayout })).resolves.toBe(true);

    const copyId = workspace.createDatabaseView.mock.results[0] && (await workspace.createDatabaseView.mock.results[0].value).view_id;
    const setting = readDashboardLayoutSetting(getDatabase(hostDoc), 'v:board');

    expect(applyLayout).toHaveBeenCalledTimes(1);
    expect(getView(hostDoc, 'v:board').get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Dashboard);
    expect(setting.rows).toHaveLength(1);
    expect(setting.rows[0].height).toBe(360);
    expect(setting.rows[0].widgets).toEqual([
      expect.objectContaining({ viewId: copyId, databaseId: HOST_DB, width: 12 }),
    ]);
    expect(getView(hostDoc, copyId).get(YjsDatabaseKey.name)).toBe('Board');
    expect(getView(hostDoc, copyId).get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Board);
    expect(getView(hostDoc, copyId).get(YjsDatabaseKey.dashboard_owner)).toBe('v:board');
    expect(workspace.folder.get(copyId)?.extra?.dashboard_owner).toBe('v:board');

    // Only the layout change is an undo step: undo restores the Board and keeps the seed.
    manager.undo();
    expect(getView(hostDoc, 'v:board').get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Board);
    expect(readDashboardLayoutSetting(getDatabase(hostDoc), 'v:board').rows).toHaveLength(1);
  });

  it('only switches a view converted before, without a new copy', async () => {
    const { workspace, hostDoc } = setup();
    const applyLayout = applyDashboardLayout(hostDoc, 'v:board');

    setDashboardRows(hostDoc, 'v:board', [{ id: 'r:1', height: 360, widgets: [widget('w:1', 'v:grid', HOST_DB, 12)] }]);
    await expect(convertViewToDashboard(workspace.deps(hostDoc), { viewId: 'v:board', applyLayout })).resolves.toBe(true);
    expect(workspace.createDatabaseView).not.toHaveBeenCalled();
    expect(applyLayout).toHaveBeenCalledTimes(1);
    expect(readDashboardLayoutSetting(getDatabase(hostDoc), 'v:board').rows[0].widgets[0].viewId).toBe('v:grid');
  });

  it('deletes the copy and undoes the seed when the layout change fails', async () => {
    const { workspace, hostDoc } = setup();
    const applyLayout = jest.fn(() => {
      throw new Error('layout failed');
    });

    await expect(convertViewToDashboard(workspace.deps(hostDoc), { viewId: 'v:board', applyLayout })).rejects.toThrow(
      'layout failed'
    );
    const copyId = (await workspace.createDatabaseView.mock.results[0].value).view_id;

    expect(workspace.deletePage).toHaveBeenCalledWith(copyId);
    expect(getDatabase(hostDoc).get(YjsDatabaseKey.views).has(copyId)).toBe(false);
    expect(readDashboardLayoutSetting(getDatabase(hostDoc), 'v:board').rows).toEqual([]);
    expect(getView(hostDoc, 'v:board').get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Board);
  });

  it('changes nothing when creating the copy fails', async () => {
    const { workspace, hostDoc } = setup();
    const applyLayout = jest.fn();

    workspace.createDatabaseView.mockRejectedValueOnce(new Error('Upgrade to Pro'));
    await expect(convertViewToDashboard(workspace.deps(hostDoc), { viewId: 'v:board', applyLayout })).rejects.toThrow(
      'Upgrade to Pro'
    );
    expect(applyLayout).not.toHaveBeenCalled();
    expect(getView(hostDoc, 'v:board').get(YjsDatabaseKey.layout_settings).get(DASHBOARD_LAYOUT_KEY)).toBeUndefined();
  });

  it('removes the copy and keeps the layout when a later choice superseded the conversion', async () => {
    const { workspace, hostDoc } = setup();
    const applyLayout = jest.fn();

    await expect(
      convertViewToDashboard(workspace.deps(hostDoc), { viewId: 'v:board', applyLayout, isCurrent: () => false })
    ).resolves.toBe(false);
    const copyId = (await workspace.createDatabaseView.mock.results[0].value).view_id;

    expect(applyLayout).not.toHaveBeenCalled();
    expect(getDatabase(hostDoc).get(YjsDatabaseKey.views).has(copyId)).toBe(false);
    expect(workspace.deletePage).toHaveBeenCalledWith(copyId);
  });
});

describe('duplicateDashboardOwnedWidgets', () => {
  function seedOwnedDashboard(workspace: FakeWorkspace, hostDoc: YDoc, foreignDoc: YDoc) {
    // v:board (host) and v:tasks (foreign) belong to v:dash; v:grid is shared.
    hostDoc.transact(() => getView(hostDoc, 'v:board').set(YjsDatabaseKey.dashboard_owner, 'v:dash'));
    workspace.folder.set('v:tasks', {
      ...workspace.meta('v:tasks'),
      extra: { database_id: FOREIGN_DB, dashboard_owner: 'v:dash' },
    } as View);
    void foreignDoc;
    const rows = [
      { id: 'r:1', height: 360, zz_row: 1, widgets: [widget('w:1', 'v:grid', HOST_DB), widget('w:2', 'v:board', HOST_DB)] },
      { id: 'r:2', height: 360, widgets: [{ ...widget('w:3', 'v:tasks', FOREIGN_DB, 12), zz_widget: true }] },
    ];

    setDashboardRows(hostDoc, 'v:dash', rows, { show_widget_titles: false, zz_parity_probe: 'keep' });
    // The duplicate already holds a full copy of the source's layout setting.
    hostDoc.transact(() => {
      const copy = new Y.Map<unknown>();

      copy.set(YjsDatabaseKey.id, 'v:dash-copy');
      copy.set(YjsDatabaseKey.layout, DatabaseViewLayout.Dashboard);
      copy.set(YjsDatabaseKey.layout_settings, new Y.Map());
      getDatabase(hostDoc).get(YjsDatabaseKey.views).set('v:dash-copy', copy as never);
    });
    setDashboardRows(hostDoc, 'v:dash-copy', rows, { show_widget_titles: false, zz_parity_probe: 'keep' });
    workspace.addFolderView({ view_id: 'v:dash-copy', name: 'Dashboard (Copy)', parent_view_id: CONTAINER, layout: ViewLayout.Dashboard });
  }

  it('copies the owned views for the new dashboard, remaps its widgets and keeps shared views', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();

    seedOwnedDashboard(workspace, hostDoc, foreignDoc);
    const viewIdMap = await duplicateDashboardOwnedWidgets(workspace.deps(hostDoc), {
      sourceDashboardViewId: 'v:dash',
      targetDashboardViewId: 'v:dash-copy',
    });

    expect(Object.keys(viewIdMap).sort()).toEqual(['v:board', 'v:tasks']);
    const boardCopy = viewIdMap['v:board'];
    const tasksCopy = viewIdMap['v:tasks'];
    const stored = toPlainValue(getView(hostDoc, 'v:dash-copy').get(YjsDatabaseKey.layout_settings).get(DASHBOARD_LAYOUT_KEY)) as {
      rows: { widgets: { view_id: string; database_id: string }[] }[];
    };

    expect(stored).toEqual(
      expect.objectContaining({
        rows: [
          { id: 'r:1', height: 360, zz_row: 1, widgets: [widget('w:1', 'v:grid', HOST_DB), widget('w:2', boardCopy, HOST_DB)] },
          { id: 'r:2', height: 360, widgets: [{ ...widget('w:3', tasksCopy, FOREIGN_DB, 12), zz_widget: true }] },
        ],
        show_widget_titles: false,
        zz_parity_probe: 'keep',
      })
    );
    // The source dashboard is untouched.
    expect(readDashboardLayoutSetting(getDatabase(hostDoc), 'v:dash').rows[0].widgets[1].viewId).toBe('v:board');
    expect(getView(hostDoc, boardCopy).get(YjsDatabaseKey.name)).toBe('Board');
    expect(getView(hostDoc, boardCopy).get(YjsDatabaseKey.dashboard_owner)).toBe('v:dash-copy');
    expect(getView(foreignDoc, tasksCopy).get(YjsDatabaseKey.name)).toBe('Tasks Grid');
    expect(getView(foreignDoc, tasksCopy).get(YjsDatabaseKey.dashboard_owner)).toBe('v:dash-copy');
    expect(workspace.folder.get(tasksCopy)?.parent_view_id).toBe(FOREIGN_CONTAINER);
    expect(getView(hostDoc, 'v:grid').get(YjsDatabaseKey.dashboard_owner)).toBeUndefined();
    expect(workspace.createDatabaseView).toHaveBeenCalledTimes(2);
  });

  it('deletes every copy it made and rethrows when one copy fails', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();

    seedOwnedDashboard(workspace, hostDoc, foreignDoc);
    const create = workspace.createDatabaseView.getMockImplementation()!;

    workspace.createDatabaseView
      .mockImplementationOnce(create)
      .mockImplementationOnce(async () => {
        throw new Error('quota');
      });

    await expect(
      duplicateDashboardOwnedWidgets(workspace.deps(hostDoc), {
        sourceDashboardViewId: 'v:dash',
        targetDashboardViewId: 'v:dash-copy',
      })
    ).rejects.toThrow('quota');
    const firstCopy = (await workspace.createDatabaseView.mock.results[0].value).view_id;

    expect(getDatabase(hostDoc).get(YjsDatabaseKey.views).has(firstCopy)).toBe(false);
    expect(workspace.folder.has(firstCopy)).toBe(false);
    expect(readDashboardLayoutSetting(getDatabase(hostDoc), 'v:dash-copy').rows[0].widgets[1].viewId).toBe('v:board');
    expect(workspace.scheduleDeferredCleanup).toHaveBeenCalledWith(foreignDoc.guid);
  });

  it('says which widget could not be copied, and reads like the error that stopped it', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();

    seedOwnedDashboard(workspace, hostDoc, foreignDoc);
    const create = workspace.createDatabaseView.getMockImplementation()!;
    const refusal = {
      code: 1008,
      sourceDomain: 'appflowy.server',
      message: "This request isn't valid.",
      diagnosticMessage: 'A stable view_id or request_id is required for limited operations.',
      requestId: 'request-1',
    };

    workspace.createDatabaseView.mockImplementationOnce(create).mockRejectedValueOnce(refusal);
    const error = await duplicateDashboardOwnedWidgets(workspace.deps(hostDoc), {
      sourceDashboardViewId: 'v:dash',
      targetDashboardViewId: 'v:dash-copy',
    }).catch((reason) => reason);

    expect(error).toBeInstanceOf(DashboardWidgetCopyError);
    expect(error.widgetName).toBe('Tasks Grid');
    expect(error.message).toBe("This request isn't valid.");
    expect(readErrorIdentity(error)).toEqual(readErrorIdentity(refusal));
    expect(isAPIErrorCode(error, 1008)).toBe(true);
  });

  it('says which widget it was when its database cannot be opened', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();

    seedOwnedDashboard(workspace, hostDoc, foreignDoc);
    const deps = workspace.deps(hostDoc);

    await expect(
      duplicateDashboardOwnedWidgets(
        { ...deps, loadView: jest.fn().mockRejectedValue({ code: 1012, message: 'No access' }) },
        { sourceDashboardViewId: 'v:dash', targetDashboardViewId: 'v:dash-copy' }
      )
    ).rejects.toMatchObject({ widgetName: 'Tasks Grid', code: 1012 });
  });

  it('issues the folder markers of every copy together, not one copy after another', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();

    seedOwnedDashboard(workspace, hostDoc, foreignDoc);
    const loadMeta = workspace.loadViewMeta.getMockImplementation()!;
    const markerReads: { viewId: string; release: () => void }[] = [];

    // A marker write starts with an authoritative read; hold each one open.
    workspace.loadViewMeta.mockImplementation(async (viewId: string, _onChange?: unknown, options?: { authoritative?: boolean }) => {
      if (options?.authoritative) await new Promise<void>((release) => markerReads.push({ viewId, release }));
      return loadMeta(viewId);
    });

    const duplicate = duplicateDashboardOwnedWidgets(workspace.deps(hostDoc), {
      sourceDashboardViewId: 'v:dash',
      targetDashboardViewId: 'v:dash-copy',
    });

    // Both copies exist and both marker reads are in flight before either returns.
    for (let tick = 0; tick < 50 && markerReads.length < 2; tick += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    expect(markerReads).toHaveLength(2);
    expect(workspace.createDatabaseView).toHaveBeenCalledTimes(2);
    expect(workspace.updatePage).not.toHaveBeenCalled();
    // The collab mirror was written with each copy, so both are already hidden from the tab bars.
    markerReads.forEach(({ viewId }) => {
      const doc = getDatabase(hostDoc).get(YjsDatabaseKey.views).has(viewId) ? hostDoc : foreignDoc;

      expect(getView(doc, viewId).get(YjsDatabaseKey.dashboard_owner)).toBe('v:dash-copy');
    });

    markerReads.forEach(({ release }) => release());
    const viewIdMap = await duplicate;

    expect(markerReads.map(({ viewId }) => viewId).sort()).toEqual(Object.values(viewIdMap).sort());
    Object.values(viewIdMap).forEach((copyId) => {
      expect(workspace.folder.get(copyId)?.extra?.dashboard_owner).toBe('v:dash-copy');
    });
  });

  it('copies every owned view beyond the former widget limit', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();

    seedOwnedDashboard(workspace, hostDoc, foreignDoc);
    // 12 shared widgets fill the limit; the owned board and tasks views come after them.
    const shared = Array.from({ length: 12 }, (_, index) => widget(`w:s${index}`, 'v:grid', HOST_DB, 3));
    const rows = [
      { id: 'r:a', height: 360, widgets: shared.slice(0, 4) },
      { id: 'r:b', height: 360, widgets: shared.slice(4, 8) },
      { id: 'r:c', height: 360, widgets: shared.slice(8, 12) },
      { id: 'r:d', height: 360, widgets: [widget('w:13', 'v:board', HOST_DB), widget('w:14', 'v:tasks', FOREIGN_DB)] },
    ];

    setDashboardRows(hostDoc, 'v:dash-copy', rows);
    expect(readDashboardLayoutSetting(getDatabase(hostDoc), 'v:dash-copy').rows).toHaveLength(4);

    const viewIdMap = await duplicateDashboardOwnedWidgets(workspace.deps(hostDoc), {
      sourceDashboardViewId: 'v:dash',
      targetDashboardViewId: 'v:dash-copy',
    });
    const stored = toPlainValue(
      getView(hostDoc, 'v:dash-copy').get(YjsDatabaseKey.layout_settings).get(DASHBOARD_LAYOUT_KEY)
    ) as { rows: { id: string; widgets: { view_id: string }[] }[] };

    expect(Object.keys(viewIdMap).sort()).toEqual(['v:board', 'v:tasks']);
    expect(stored.rows).toHaveLength(4);
    expect(stored.rows[3].widgets.map((item) => item.view_id)).toEqual([viewIdMap['v:board'], viewIdMap['v:tasks']]);
  });

  it('copies nothing for a dashboard without owned views', async () => {
    const { workspace, hostDoc } = setup();

    setDashboardRows(hostDoc, 'v:dash', [{ id: 'r:1', height: 360, widgets: [widget('w:1', 'v:grid', HOST_DB, 12)] }]);
    await expect(
      duplicateDashboardOwnedWidgets(workspace.deps(hostDoc), { sourceDashboardViewId: 'v:other', targetDashboardViewId: 'v:dash' })
    ).resolves.toEqual({});
    expect(workspace.createDatabaseView).not.toHaveBeenCalled();
  });
});

describe('duplicateDatabaseViewWithOwnedWidgets (a tab duplicate)', () => {
  function seedOwnedBoard(workspace: FakeWorkspace, hostDoc: YDoc) {
    hostDoc.transact(() => getView(hostDoc, 'v:board').set(YjsDatabaseKey.dashboard_owner, 'v:dash'));
    workspace.folder.set('v:board', { ...workspace.meta('v:board'), extra: { database_id: HOST_DB, dashboard_owner: 'v:dash' } } as View);
    setDashboardRows(hostDoc, 'v:dash', [
      { id: 'r:1', height: 360, widgets: [widget('w:1', 'v:grid', HOST_DB), widget('w:2', 'v:board', HOST_DB)] },
    ]);
  }

  it('copies a dashboard tab with its own copies of the views its widgets own', async () => {
    const { workspace, hostDoc } = setup();

    seedOwnedBoard(workspace, hostDoc);
    const copyId = await duplicateDatabaseViewWithOwnedWidgets(workspace.deps(hostDoc), 'v:dash', 'Dashboard (Copy)');
    const rows = readDashboardLayoutSetting(getDatabase(hostDoc), copyId).rows;
    const boardCopy = rows[0].widgets[1].viewId;

    expect(getView(hostDoc, copyId).get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Dashboard);
    expect(rows[0].widgets[0].viewId).toBe('v:grid');
    expect(boardCopy).not.toBe('v:board');
    expect(getView(hostDoc, boardCopy).get(YjsDatabaseKey.dashboard_owner)).toBe(copyId);
    expect(workspace.folder.get(boardCopy)?.extra?.dashboard_owner).toBe(copyId);
    // The source keeps its own view.
    expect(readDashboardLayoutSetting(getDatabase(hostDoc), 'v:dash').rows[0].widgets[1].viewId).toBe('v:board');
  });

  it('removes the new tab too when copying an owned view fails', async () => {
    const { workspace, hostDoc } = setup();

    seedOwnedBoard(workspace, hostDoc);
    const create = workspace.createDatabaseView.getMockImplementation()!;

    workspace.createDatabaseView.mockImplementationOnce(create).mockRejectedValueOnce(new Error('quota'));
    await expect(
      duplicateDatabaseViewWithOwnedWidgets(workspace.deps(hostDoc), 'v:dash', 'Dashboard (Copy)')
    ).rejects.toThrow('quota');
    const tabCopy = (await workspace.createDatabaseView.mock.results[0].value).view_id;

    expect(getDatabase(hostDoc).get(YjsDatabaseKey.views).has(tabCopy)).toBe(false);
    expect(workspace.deletePage).toHaveBeenCalledWith(tabCopy);
  });

  it('copies a plain view without looking for widgets', async () => {
    const { workspace, hostDoc } = setup();
    const copyId = await duplicateDatabaseViewWithOwnedWidgets(workspace.deps(hostDoc), 'v:board');

    expect(getView(hostDoc, copyId).get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Board);
    expect(workspace.createDatabaseView).toHaveBeenCalledTimes(1);
    // Placed right before its source, as the tab menu does.
    expect(workspace.createDatabaseView).toHaveBeenCalledWith(
      'v:dash',
      expect.objectContaining({ name: 'Board (Copy)', prev_view_id: 'v:grid' })
    );
  });
});

describe('folder owner markers never hold up the user action', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('converts with ownership already committed even when later Folder patches are unavailable', async () => {
    const { workspace, hostDoc } = setup();
    const applyLayout = jest.fn();
    workspace.updatePage.mockRejectedValue(new Error('offline'));
    // No timer runs: ownership is part of the atomic view creation, not a later patch.
    await expect(convertViewToDashboard(workspace.deps(hostDoc), { viewId: 'v:board', applyLayout })).resolves.toBe(true);
    const copyId = (await workspace.createDatabaseView.mock.results[0].value).view_id;

    expect(applyLayout).toHaveBeenCalledTimes(1);
    expect(workspace.updatePage).not.toHaveBeenCalled();
    expect(getView(hostDoc, copyId).get(YjsDatabaseKey.dashboard_owner)).toBe('v:board');
    expect(workspace.folder.get(copyId)?.extra?.dashboard_owner).toBe('v:board');
    await jest.advanceTimersByTimeAsync(DASHBOARD_OWNER_RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0));
    expect(workspace.updatePage).not.toHaveBeenCalled();
  });

  it('stops the background retries of a conversion that was rolled back', async () => {
    const { workspace, hostDoc } = setup();
    const applyLayout = jest.fn(() => {
      throw new Error('layout failed');
    });

    workspace.updatePage.mockRejectedValue(new Error('offline'));
    await expect(convertViewToDashboard(workspace.deps(hostDoc), { viewId: 'v:board', applyLayout })).rejects.toThrow(
      'layout failed'
    );
    const copyId = (await workspace.createDatabaseView.mock.results[0].value).view_id;

    expect(getDatabase(hostDoc).get(YjsDatabaseKey.views).has(copyId)).toBe(false);
    expect(workspace.updatePage).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(DASHBOARD_OWNER_RETRY_DELAYS_MS.reduce((sum, ms) => sum + ms, 0));
    // The copy is gone: no further folder request, and no warning about it.
    expect(workspace.updatePage).not.toHaveBeenCalled();
    expect(Log.warn).not.toHaveBeenCalledWith(
      '[Dashboard] failed to write the owner marker to the folder',
      expect.anything()
    );
  });

  it('duplicates a dashboard after one failed folder attempt per copy', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();

    hostDoc.transact(() => getView(hostDoc, 'v:board').set(YjsDatabaseKey.dashboard_owner, 'v:dash'));
    workspace.folder.set('v:tasks', {
      ...workspace.meta('v:tasks'),
      extra: { database_id: FOREIGN_DB, dashboard_owner: 'v:dash' },
    } as View);
    setDashboardRows(hostDoc, 'v:dash', [
      { id: 'r:1', height: 360, widgets: [widget('w:1', 'v:board', HOST_DB), widget('w:2', 'v:tasks', FOREIGN_DB)] },
    ]);

    workspace.updatePage.mockRejectedValue(new Error('offline'));
    // No timer runs here either: twelve owned widgets used to wait 5.25 s each.
    const copyId = await duplicateDatabaseViewWithOwnedWidgets(workspace.deps(hostDoc), 'v:dash', 'Dashboard (Copy)');
    const widgets = readDashboardLayoutSetting(getDatabase(hostDoc), copyId).rows[0].widgets;

    expect(widgets.map((item) => item.viewId)).not.toContain('v:board');
    expect(getView(hostDoc, widgets[0].viewId).get(YjsDatabaseKey.dashboard_owner)).toBe(copyId);
    expect(getView(foreignDoc, widgets[1].viewId).get(YjsDatabaseKey.dashboard_owner)).toBe(copyId);
    // One attempt per owned copy so far.
    expect(workspace.updatePage).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(DASHBOARD_OWNER_RETRY_DELAYS_MS[0]);
    expect(workspace.updatePage).toHaveBeenCalledTimes(4);
  });
});
