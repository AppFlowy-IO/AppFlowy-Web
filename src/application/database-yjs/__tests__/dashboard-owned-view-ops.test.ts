import 'fake-indexeddb/auto';
import { deserialize, serialize } from 'v8';

import { expect } from '@jest/globals';
import { renderHook, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

import { AtomicCreationPendingError, type AtomicCreationRecord } from '@/application/atomic-creation';
import { ERROR_CODE } from '@/application/constants';
import {
  convertViewToDashboard,
  copyLinkedDashboardLayout,
  createOwnedDatabaseView,
  deleteDashboardOwnedViews,
  deleteOwnedDatabaseView,
  duplicateDashboardOwnedWidgets,
  duplicateDatabaseViewWithOwnedWidgets,
  duplicateOwnedDatabaseView,
  renameDatabaseViewInDoc,
  repairDashboardOwnerMarkers,
  resolveDashboardViewOwner,
} from '@/application/database-yjs/dashboard-owned-view-ops';
import { createDefaultDatabaseView } from '@/application/database-yjs/creation/create-default-view';
import { ORIGINAL_DATABASE_RESTORE_ID } from '@/application/database-yjs/creation/source-readiness';
import { filterOwnedTabViewIds } from '@/application/database-yjs/dashboard-owned-views';
import { DashboardWidgetCopyError } from '@/application/database-yjs/dashboard-copy-error';
import { readDashboardLayoutSetting, updateDashboardLayoutSetting } from '@/application/database-yjs/dashboard-layout';
import { DASHBOARD_LAYOUT_KEY, DashboardWidget } from '@/application/database-yjs/dashboard.type';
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
import { db } from '@/application/db';
import { publishDatabaseCacheEpoch } from '@/application/db/database-storage-fence';
import { readErrorIdentity } from '@/application/errors/error-message';
import { patchFormShare } from '@/application/services/js-services/http/form-share-api';
import { SyncContext } from '@/application/services/js-services/sync-protocol';
import {
  CreateDatabaseViewPayload,
  DatabaseViewLayout,
  Types,
  UpdatePagePayload,
  View,
  ViewLayout,
  YDatabase,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
  YSharedRoot,
} from '@/application/types';
import { useSyncRefs } from '@/components/ws/sync/syncRefs';
import { useSyncContextLifecycle } from '@/components/ws/sync/useSyncContextLifecycle';
import { isAPIErrorCode } from '@/utils/errors';
import { Log } from '@/utils/log';

import { normalizeNumbers, setParityValue } from './dashboard-parity-helpers';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));
jest.mock('@/application/database-yjs/creation/create-default-view', () => ({ createDefaultDatabaseView: jest.fn() }));
jest.mock('@/application/services/js-services/http/form-share-api', () => ({ patchFormShare: jest.fn() }));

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
    if (intent.layout === DatabaseViewLayout.Form) {
      const responses = await workspace.createDatabaseView(created.view_id, {
        parent_view_id: intent.parentViewId, database_id: intent.databaseId, layout: ViewLayout.Grid, name: 'Responses',
      });

      Y.applyUpdate(intent.databaseDoc, Uint8Array.from(responses.database_update));
      connectResponses(workspace, intent.databaseDoc, created.view_id, responses.view_id, intent.dashboardOwner!);
    }

    return created.view_id;
  });
});

/** The grid shows the answers of this Form, and belongs to the same dashboard. */
function connectResponses(workspace: FakeWorkspace, doc: YDoc, formId: string, gridId: string, owner: string) {
  const mark = (viewId: string, extra: Record<string, unknown>) => {
    const folder = workspace.folder.get(viewId)!;

    getView(doc, viewId).set(YjsDatabaseKey.dashboard_owner, owner);
    workspace.folder.set(viewId, { ...folder, extra: { ...folder.extra, dashboard_owner: owner, ...extra } as View['extra'] });
  };

  mark(formId, { form_responses_view_id: gridId });
  mark(gridId, {});
}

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

function creationRecord(state: AtomicCreationRecord['state'], view: Record<string, unknown> = {}): AtomicCreationRecord {
  return {
    id: 'record', serverUrl: 'https://test.appflowy.cloud', userId: 'user', workspaceId: 'workspace',
    kind: 'database-view', logicalTarget: 'target', requestId: 'request',
    requestJson: JSON.stringify({ request_id: 'request', database_restore_id: ORIGINAL_DATABASE_RESTORE_ID, view }),
    state, createdAt: 1,
  };
}

/** A creation the server answered with `cause`; nothing was created unless the record is committed. */
function creationError(cause: unknown, state: AtomicCreationRecord['state'] = 'pending') {
  return new AtomicCreationPendingError(creationRecord(state), cause);
}

/** The server creates no view in this database: it can be read but not changed, unless there is another reason. */
function refuseNewViews(workspace: FakeWorkspace, databaseId: string, code: number = ERROR_CODE.NOT_HAS_PERMISSION) {
  const refusal = { code, message: 'Refused' };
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
function addDashboard(doc: YDoc, viewId: string, likeViewId = 'v:dash') {
  const dashboard = getView(doc, likeViewId).clone();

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

  describe('when a document shows a dashboard of that database', () => {
    function setupLinkedDashboard(mark: View['extra'] = { embedded: true }) {
      const { workspace, hostDoc } = setup();
      const extra = { database_id: HOST_DB };

      workspace.folder.delete(CONTAINER);
      workspace.addFolderView({ view_id: 'space', name: 'General', layout: ViewLayout.Document });
      workspace.addFolderView({ view_id: 'doc', name: 'Notes', layout: ViewLayout.Document, parent_view_id: 'space' });
      workspace.addFolderView({ view_id: 'v:grid', name: 'Projects Grid', parent_view_id: 'space', extra });
      workspace.addFolderView({ view_id: 'v:board', name: 'Board', layout: ViewLayout.Board, parent_view_id: 'v:grid', extra });
      workspace.addFolderView({
        view_id: 'v:dash', name: 'Dashboard', layout: ViewLayout.Dashboard, parent_view_id: 'doc', extra: { ...extra, ...mark },
      });
      return { workspace, deps: workspace.deps(hostDoc, { isDocumentBlock: true }) };
    }

    it.each([
      ['Projects Grid', 'v:grid'],
      ['Board', 'v:board'],
    ])('puts a picked "%s" under the page of the database and not into the space', async (name, sourceViewId) => {
      const { workspace, deps } = setupLinkedDashboard();
      const viewId = await duplicateOwnedDatabaseView(deps, {
        sourceViewId, databaseId: HOST_DB, owner: 'v:dash', widgetId: 'w:1',
      });

      expect(workspace.folder.get(viewId)).toMatchObject({ name, parent_view_id: 'v:grid', extra: { embedded: false } });
    });

    it('puts a picked view of the document next to it', async () => {
      const { workspace, deps } = setupLinkedDashboard();

      workspace.addFolderView({
        view_id: 'v:board', name: 'Board', layout: ViewLayout.Board, parent_view_id: 'doc', extra: { database_id: HOST_DB, embedded: true },
      });
      const viewId = await duplicateOwnedDatabaseView(deps, {
        sourceViewId: 'v:board', databaseId: HOST_DB, owner: 'v:dash', widgetId: 'w:1',
      });

      expect(workspace.folder.get(viewId)).toMatchObject({ parent_view_id: 'doc', extra: { embedded: true } });
    });

    it.each<[string, View['extra']]>([
      ['', { embedded: true }],
      [' that an earlier app linked', {}],
    ])('puts a new view next to a dashboard%s into the document', async (_, mark) => {
      const { workspace, deps } = setupLinkedDashboard(mark);
      const viewId = await createOwnedDatabaseView(deps, {
        databaseId: HOST_DB, anchorViewId: 'v:dash', layout: DatabaseViewLayout.Grid, baseName: 'Table', owner: 'v:dash',
      });

      expect(workspace.folder.get(viewId)).toMatchObject({ parent_view_id: 'doc', extra: { embedded: true } });
    });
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
      { id: 'r', height: 360, widgets: [widget('w:1', 'v:tasks', FOREIGN_DB), widget('w:2', 'v:grid', HOST_DB)] },
    ]);
    refuseNewViews(workspace, FOREIGN_DB);
    refuseNewViews(workspace, HOST_DB, ERROR_CODE.FILE_STORAGE_LIMIT_EXCEEDED);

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

describe('a dashboard with a widget whose view is gone or out of reach', () => {
  const noAccess = { code: ERROR_CODE.NOT_HAS_PERMISSION, message: 'No access' };
  const notFound = { code: ERROR_CODE.RECORD_NOT_FOUND, message: 'Not found' };

  /** The outline still lists the view, and the server no longer returns it. */
  const loseFolderView = (workspace: FakeWorkspace, viewId: string, error: unknown) => {
    const loadMeta = workspace.loadViewMeta.getMockImplementation()!;

    workspace.loadViewMeta.mockImplementation(async (id: string, _onChange?: unknown, options?: { authoritative?: boolean }) => {
      if (id === viewId && options?.authoritative) throw error;
      return loadMeta(id);
    });
  };

  const ways: [string, (workspace: FakeWorkspace, foreignDoc: YDoc) => void][] = [
    ['was deleted', (_workspace, foreignDoc) => getDatabase(foreignDoc).get(YjsDatabaseKey.views).delete('v:tasks')],
    ['is in Trash', (workspace) => loseFolderView(workspace, 'v:tasks', notFound)],
    ['was moved to Trash a moment ago', (workspace) => refuseNewViews(workspace, FOREIGN_DB, ERROR_CODE.RECORD_DELETED)],
    ['belongs to a database in Trash', (workspace) => loseFolderView(workspace, 'v:tasks', noAccess)],
    ['belongs to a database that was deleted', (workspace) => workspace.loadView.mockRejectedValue(notFound)],
    ['belongs to a database that is not shared with this person', (workspace) => workspace.loadView.mockRejectedValue(noAccess)],
  ];

  /** A dashboard with its own views of two databases, and what is wrong with the one of the other database. */
  function setupBroken(breakView: (typeof ways)[number][1]) {
    const { workspace, hostDoc, foreignDoc } = setup();
    const own = (viewId: string) => workspace.addFolderView({
      ...workspace.folder.get(viewId)!, extra: { ...workspace.folder.get(viewId)!.extra, dashboard_owner: 'v:dash' } as View['extra'],
    });

    own('v:board');
    own('v:grid');
    own('v:tasks');
    addDashboard(hostDoc, 'v:linked');
    setDashboardRows(hostDoc, 'v:dash', [
      { id: 'r:1', height: 360, widgets: [widget('w:1', 'v:board', HOST_DB), { ...widget('w:2', 'v:tasks', FOREIGN_DB), zz: 1 }] },
      { id: 'r:2', height: 360, widgets: [widget('w:3', 'v:grid', HOST_DB, 12)] },
    ]);
    breakView(workspace, foreignDoc);
    return { workspace, hostDoc };
  }

  const storedWidgets = (doc: YDoc, viewId: string) => (toPlainValue(
    getView(doc, viewId).get(YjsDatabaseKey.layout_settings).get(DASHBOARD_LAYOUT_KEY)
  ) as { rows: { widgets: Record<string, unknown>[] }[] }).rows.flatMap((row) => row.widgets);

  it.each(ways)('is linked with the other widgets when the view %s', async (_name, breakView) => {
    const { workspace, hostDoc } = setupBroken(breakView);

    await expect(copyLinkedDashboardLayout(workspace.deps(hostDoc), 'v:dash', 'v:linked')).resolves.toBe(true);
    const [board, tasks, grid] = storedWidgets(hostDoc, 'v:linked');

    // The same placeholder as in the original.
    expect(tasks).toEqual({ ...widget('w:2', 'v:tasks', FOREIGN_DB), zz: 1 });
    [board, grid].forEach(({ view_id: viewId }) => {
      expect(['v:board', 'v:grid']).not.toContain(viewId);
      expect(getView(hostDoc, viewId as string).get(YjsDatabaseKey.dashboard_owner)).toBe('v:linked');
    });
    expect(workspace.deletePage).not.toHaveBeenCalled();
  });

  it.each(ways)('is duplicated with the other widgets when the view %s', async (_name, breakView) => {
    const { workspace, hostDoc } = setupBroken(breakView);
    const copyId = await duplicateDatabaseViewWithOwnedWidgets(workspace.deps(hostDoc), 'v:dash');
    const [board, tasks, grid] = storedWidgets(hostDoc, copyId);

    expect(tasks).toEqual({ ...widget('w:2', 'v:tasks', FOREIGN_DB), zz: 1 });
    [board, grid].forEach(({ view_id: viewId }) => {
      expect(['v:board', 'v:grid']).not.toContain(viewId);
      expect(getView(hostDoc, viewId as string).get(YjsDatabaseKey.dashboard_owner)).toBe(copyId);
    });
    expect(workspace.deletePage).not.toHaveBeenCalled();
  });

  it('is linked when the view was deleted from the dashboard\'s own database', async () => {
    const { workspace, hostDoc } = setup();

    addDashboard(hostDoc, 'v:linked');
    setDashboardRows(hostDoc, 'v:dash', [
      { id: 'r', height: 360, widgets: [widget('w:1', 'v:gone', HOST_DB), widget('w:2', 'v:grid', HOST_DB)] },
    ]);

    await expect(copyLinkedDashboardLayout(workspace.deps(hostDoc), 'v:dash', 'v:linked')).resolves.toBe(true);
    const [gone, grid] = storedWidgets(hostDoc, 'v:linked');

    expect(gone.view_id).toBe('v:gone');
    expect(getView(hostDoc, grid.view_id as string).get(YjsDatabaseKey.dashboard_owner)).toBe('v:linked');
  });

  /** The first widget's view was deleted, and the second one shows another view of the same database. */
  function setupDeletedTasks() {
    const { workspace, hostDoc, foreignDoc } = setup();
    const views = getDatabase(foreignDoc).get(YjsDatabaseKey.views);
    const list = views.get('v:tasks').clone();
    const openDatabase = workspace.loadView.getMockImplementation()!;

    list.set(YjsDatabaseKey.id, 'v:tasks-list');
    list.set(YjsDatabaseKey.name, 'Tasks List');
    views.set('v:tasks-list', list);
    views.delete('v:tasks');
    workspace.addFolderView({
      view_id: 'v:tasks-list', name: 'Tasks List', parent_view_id: FOREIGN_CONTAINER,
      extra: { database_id: FOREIGN_DB, dashboard_owner: 'v:dash' } as View['extra'],
    });
    workspace.folder.delete('v:tasks');
    workspace.loadView.mockImplementation(async (viewId, ...rest) => {
      if (viewId === 'v:tasks') throw notFound;
      return openDatabase(viewId, ...rest);
    });
    addDashboard(hostDoc, 'v:linked');
    setDashboardRows(hostDoc, 'v:dash', [
      { id: 'r', height: 360, widgets: [widget('w:1', 'v:tasks', FOREIGN_DB), widget('w:2', 'v:tasks-list', FOREIGN_DB)] },
    ]);
    return { workspace, hostDoc, foreignDoc };
  }

  it.each(['linked', 'duplicated'])('gets its own copy of another view of that database when it is %s', async (how) => {
    const { workspace, hostDoc, foreignDoc } = setupDeletedTasks();
    let copyId = 'v:linked';

    if (how === 'linked') await copyLinkedDashboardLayout(workspace.deps(hostDoc), 'v:dash', copyId);
    else copyId = await duplicateDatabaseViewWithOwnedWidgets(workspace.deps(hostDoc), 'v:dash');
    const [deleted, list] = storedWidgets(hostDoc, copyId);

    expect(deleted.view_id).toBe('v:tasks');
    expect(list.view_id).not.toBe('v:tasks-list');
    expect(getView(foreignDoc, list.view_id as string).get(YjsDatabaseKey.dashboard_owner)).toBe(copyId);
  });

  it.each(['linked', 'duplicated'])('keeps a view with a layout that only a newer app knows when it is %s', async (how) => {
    const { workspace, hostDoc } = setupBroken((_workspace, foreignDoc) => getView(foreignDoc, 'v:tasks').set(YjsDatabaseKey.layout, 99));
    let copyId = 'v:linked';

    if (how === 'linked') await copyLinkedDashboardLayout(workspace.deps(hostDoc), 'v:dash', copyId);
    else copyId = await duplicateDatabaseViewWithOwnedWidgets(workspace.deps(hostDoc), 'v:dash');
    const [board, tasks] = storedWidgets(hostDoc, copyId);

    expect(tasks.view_id).toBe('v:tasks');
    expect(getView(hostDoc, board.view_id as string).get(YjsDatabaseKey.dashboard_owner)).toBe(copyId);
  });

  it('is linked when the view was made a dashboard, which no widget shows', async () => {
    const { workspace, hostDoc } = setup();

    addDashboard(hostDoc, 'v:linked');
    getView(hostDoc, 'v:board').set(YjsDatabaseKey.layout, DatabaseViewLayout.Dashboard);
    setDashboardRows(hostDoc, 'v:dash', [
      { id: 'r', height: 360, widgets: [widget('w:1', 'v:board', HOST_DB), widget('w:2', 'v:grid', HOST_DB)] },
    ]);

    await expect(copyLinkedDashboardLayout(workspace.deps(hostDoc), 'v:dash', 'v:linked')).resolves.toBe(true);
    const [nested, grid] = storedWidgets(hostDoc, 'v:linked');

    expect(nested.view_id).toBe('v:board');
    expect(getView(hostDoc, grid.view_id as string).get(YjsDatabaseKey.dashboard_owner)).toBe('v:linked');
  });

  it('is not duplicated when the connection is lost before it is known whose views the widgets show', async () => {
    const lost = { code: -1, message: 'Network Error', sourceDomain: 'transport', transportFailure: 'network' };
    const { workspace, hostDoc } = setupBroken((broken) => {
      const loadMeta = broken.loadViewMeta.getMockImplementation()!;

      broken.loadView.mockRejectedValue(lost);
      broken.loadViewMeta.mockImplementation(async (id: string) => {
        if (id === 'v:tasks') throw lost;
        return loadMeta(id);
      });
    });

    // Otherwise both dashboards would show, change and delete the same view.
    await expect(duplicateDatabaseViewWithOwnedWidgets(workspace.deps(hostDoc), 'v:dash'))
      .rejects.toMatchObject({ name: 'DashboardWidgetCopyError', sourceDomain: 'transport' });
    expect(Array.from(getDatabase(hostDoc).get(YjsDatabaseKey.views).keys())).toEqual(['v:grid', 'v:board', 'v:dash', 'v:linked']);
  });

  describe.each([
    ['the connection is lost', { code: -1, message: 'Network Error', sourceDomain: 'transport', transportFailure: 'network' }],
    ['the server takes too long', { code: ERROR_CODE.REQUEST_TIMEOUT, message: 'Timeout' }],
  ])('when %s while a widget is copied', (_name, error) => {
    it('is not linked, and names the widget', async () => {
      const { workspace, hostDoc } = setupBroken((broken) => broken.loadView.mockRejectedValue(error));

      await expect(copyLinkedDashboardLayout(workspace.deps(hostDoc), 'v:dash', 'v:linked'))
        .rejects.toMatchObject({ name: 'DashboardWidgetCopyError', widgetName: 'Tasks Grid' });
      const board = (await workspace.createDatabaseView.mock.results[0].value).view_id;

      expect(workspace.deletePage.mock.calls).toEqual([[board]]);
      expect(getDatabase(hostDoc).get(YjsDatabaseKey.views).has(board)).toBe(false);
      expect(getView(hostDoc, 'v:linked').get(YjsDatabaseKey.layout_settings).has(DASHBOARD_LAYOUT_KEY)).toBe(false);
    });

    it('is not duplicated, and names the widget', async () => {
      const { workspace, hostDoc } = setupBroken((broken) => broken.loadView.mockRejectedValue(error));

      await expect(duplicateDatabaseViewWithOwnedWidgets(workspace.deps(hostDoc), 'v:dash'))
        .rejects.toMatchObject({ name: 'DashboardWidgetCopyError', widgetName: 'Tasks Grid' });
      expect(Array.from(getDatabase(hostDoc).get(YjsDatabaseKey.views).keys())).toEqual(['v:grid', 'v:board', 'v:dash', 'v:linked']);
    });
  });
});

describe('a dashboard with a Form', () => {
  /** The Form and the grid with its answers belong to the dashboard, like the view of the second widget. */
  function setupForm() {
    const { workspace, hostDoc, foreignDoc } = setup();
    const views = getDatabase(hostDoc).get(YjsDatabaseKey.views);
    const add = (viewId: string, name: string, layout: DatabaseViewLayout) => {
      const view = getView(hostDoc, 'v:grid').clone();

      view.set(YjsDatabaseKey.id, viewId);
      view.set(YjsDatabaseKey.name, name);
      view.set(YjsDatabaseKey.layout, layout);
      views.set(viewId, view);
      workspace.addFolderView({
        view_id: viewId, name, parent_view_id: CONTAINER, layout: DATABASE_VIEW_LAYOUT_TO_VIEW_LAYOUT[layout],
        extra: { database_id: HOST_DB },
      });
    };

    add('v:form', 'Sign up', DatabaseViewLayout.Form);
    add('v:answers', 'Responses', DatabaseViewLayout.Grid);
    connectResponses(workspace, hostDoc, 'v:form', 'v:answers', 'v:dash');
    workspace.addFolderView({
      view_id: 'v:tasks', name: 'Tasks Grid', parent_view_id: FOREIGN_CONTAINER,
      extra: { database_id: FOREIGN_DB, dashboard_owner: 'v:dash' } as View['extra'],
    });
    setDashboardRows(hostDoc, 'v:dash', [
      { id: 'r', height: 360, widgets: [widget('w:1', 'v:form', HOST_DB), widget('w:2', 'v:tasks', FOREIGN_DB)] },
    ]);
    addDashboard(hostDoc, 'v:linked');
    const copy = async (how: string) => {
      if (how === 'duplicated') return duplicateDatabaseViewWithOwnedWidgets(workspace.deps(hostDoc), 'v:dash');
      await copyLinkedDashboardLayout(workspace.deps(hostDoc), 'v:dash', 'v:linked');
      return 'v:linked';
    };

    return { workspace, hostDoc, foreignDoc, views, copy };
  }

  it.each(['linked', 'duplicated'])('collects the answers in its own grid when it is %s', async (how) => {
    const { workspace, hostDoc, copy } = setupForm();
    const dashboardId = await copy(how);
    const form = readDashboardLayoutSetting(getDatabase(hostDoc), dashboardId).rows[0].widgets[0].viewId;
    const answers = workspace.folder.get(form)?.extra?.form_responses_view_id as string;

    expect(['v:form', 'v:answers']).not.toContain(form);
    expect(getView(hostDoc, form).get(YjsDatabaseKey.name)).toBe('Sign up');
    expect(answers).toEqual(expect.any(String));
    expect(answers).not.toBe('v:answers');
    expect(getView(hostDoc, answers).get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Grid);
    // Neither of them is a tab.
    [form, answers].forEach((viewId) => {
      expect(getView(hostDoc, viewId).get(YjsDatabaseKey.dashboard_owner)).toBe(dashboardId);
      expect(workspace.folder.get(viewId)?.extra?.dashboard_owner).toBe(dashboardId);
    });
    // The original keeps its own.
    expect(workspace.folder.get('v:form')?.extra).toMatchObject({ dashboard_owner: 'v:dash', form_responses_view_id: 'v:answers' });
    expect(workspace.folder.get('v:answers')?.extra?.dashboard_owner).toBe('v:dash');
  });

  it.each(['linked', 'duplicated'])('leaves no Form and no grid behind when it cannot be %s', async (how) => {
    const { workspace, foreignDoc, views, copy } = setupForm();
    const state = () => [Array.from(views.keys()), Array.from(workspace.folder.keys()),
      Array.from(getDatabase(foreignDoc).get(YjsDatabaseKey.views).keys())];
    const before = state();

    refuseNewViews(workspace, FOREIGN_DB, ERROR_CODE.FILE_STORAGE_LIMIT_EXCEEDED);
    // The reason that the server gave, and not that a creation is pending.
    await expect(copy(how)).rejects.toMatchObject({
      name: 'DashboardWidgetCopyError', widgetName: 'Tasks Grid', message: 'Refused', code: ERROR_CODE.FILE_STORAGE_LIMIT_EXCEEDED,
    });
    expect(workspace.createDatabaseView.mock.calls.map(([, payload]) => payload.name)).toEqual(expect.arrayContaining(['Sign up', 'Responses']));
    expect(state()).toEqual(before);
  });

  describe('that the server copies while the app gives up', () => {
    beforeAll(() => {
      Object.assign(globalThis, { structuredClone: (value: unknown) => deserialize(serialize(value)) });
    });

    beforeEach(async () => {
      await db.atomic_creation.clear();
    });

    afterEach(() => {
      jest.useRealTimers();
      localStorage.clear();
    });

    /** The pages and the database with the new views reach the app before it gives up, or with `arrive`. */
    function giveUpOn(
      layout: DatabaseViewLayout,
      { workspace, doc, record, early, meanwhile }: {
        workspace: FakeWorkspace; doc: YDoc; record: AtomicCreationRecord['state']; early: readonly string[];
        meanwhile?: () => void;
      }
    ) {
      const create = jest.mocked(createDefaultDatabaseView).getMockImplementation()!;
      const server = new Y.Doc() as YDoc;
      const pages: View[] = [];
      const arrivals: Record<string, () => void> = {
        pages: () => pages.forEach((page) => workspace.folder.set(page.view_id, page)),
        database: () => Y.applyUpdate(doc, Y.encodeStateAsUpdate(server)),
      };

      workspaces.set(server, workspace);
      workspace.deletePage.mockImplementation(async (viewId) => {
        if (!workspace.folder.delete(viewId)) throw new Error('not found');
      });
      jest.mocked(createDefaultDatabaseView).mockImplementation(async (intent) => {
        if (intent.layout !== layout) return create(intent);
        Y.applyUpdate(server, Y.encodeStateAsUpdate(doc));
        const copyId = await create({ ...intent, databaseDoc: server });
        const gridId = workspace.folder.get(copyId)?.extra?.form_responses_view_id;

        // The app is the one that marks the grid, and both views in the database, when it opens them.
        [copyId, gridId].forEach((viewId) => {
          if (!viewId) return;
          const page = workspace.meta(viewId);

          getView(server, viewId).delete(YjsDatabaseKey.dashboard_owner);
          if (viewId === gridId) delete page.extra?.dashboard_owner;
          pages.push(page);
          workspace.folder.delete(viewId);
        });
        early.forEach((what) => arrivals[what]());
        const pending = creationRecord(record, {
          view_id: copyId, responses_view_id: gridId ?? null, database_id: intent.databaseId,
        });

        await db.atomic_creation.put(pending);
        meanwhile?.();
        throw new AtomicCreationPendingError(pending, new Error('Network Error'));
      });
      return { arrive: () => Object.values(arrivals).forEach((bring) => bring()) };
    }

    it.each(['linked', 'duplicated'].flatMap((how) => [
      { how, why: 'it cannot be opened', record: 'committed', early: ['pages', 'database'] },
      { how, why: 'the reply is lost', record: 'pending', early: ['pages'] },
      { how, why: 'the server is still at it', record: 'pending', early: [] },
    ] as const))('leaves no Form and no grid behind when it is not $how, because $why', async ({ how, record, early }) => {
      const { workspace, hostDoc, views, copy } = setupForm();
      const left = () => [Array.from(views.keys()), Array.from(workspace.folder.keys())];
      const before = left();
      const { arrive } = giveUpOn(DatabaseViewLayout.Form, { workspace, doc: hostDoc, record, early });
      const isSynced = () => workspace.bindViewSync.mock.calls.length > workspace.scheduleDeferredCleanup.mock.calls.length;

      // The journal needs the real one.
      jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
      await expect(copy(how)).rejects.toMatchObject({ name: 'DashboardWidgetCopyError', widgetName: 'Sign up' });
      // Sync has to bring the views, and to tell the others that they are gone, also when this page is closed.
      expect(isSynced()).toBe(true);
      if (early.length < 2) arrive();
      await jest.advanceTimersByTimeAsync(60_000);

      expect(left()).toEqual(before);
      expect(isSynced()).toBe(false);
      expect(await db.atomic_creation.count()).toBe(0);
    });

    it.each(['linked', 'duplicated'])('leaves no view behind in another database either when it is not %s', async (how) => {
      const { workspace, foreignDoc, copy } = setupForm();
      const left = () => Array.from(getDatabase(foreignDoc).get(YjsDatabaseKey.views).keys());
      const before = left();
      const { arrive } = giveUpOn(DatabaseViewLayout.Grid, { workspace, doc: foreignDoc, record: 'pending', early: [] });

      jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
      await expect(copy(how)).rejects.toMatchObject({ name: 'DashboardWidgetCopyError', widgetName: 'Tasks Grid' });
      arrive();
      await jest.advanceTimersByTimeAsync(60_000);

      expect(left()).toEqual(before);
      expect(workspace.folder.has('v:tasks')).toBe(true);
      // That database is opened with a view that is there, and it does not stay open.
      expect(new Set(workspace.loadView.mock.calls.map(([viewId]) => viewId))).toEqual(new Set(['v:tasks']));
      expect(workspace.scheduleDeferredCleanup).toHaveBeenCalledTimes(workspace.bindViewSync.mock.calls.length);
    });

    /** The page of a database, which the app keeps in sync. A restore gives it a new document. */
    function openPage(workspace: FakeWorkspace, databaseId: string) {
      const { result } = renderHook(() => {
        const refs = useSyncRefs();

        return { refs, ...useSyncContextLifecycle(refs, jest.fn(), jest.fn()) };
      });
      const { refs, registerSyncContext, unregisterSyncContext, scheduleDeferredCleanup } = result.current;
      const sync = (doc: YDoc) => registerSyncContext({ doc, collabType: Types.Database });
      const oldDoc = workspace.docs.get(databaseId)!;
      const { guid } = oldDoc;
      let owners = 0;

      workspace.bindViewSync.mockImplementation(sync);
      workspace.scheduleDeferredCleanup.mockImplementation(scheduleDeferredCleanup);
      sync(oldDoc);
      return {
        startRestore: () => {
          publishDatabaseCacheEpoch(databaseId, 'restore');
          owners = refs.contextRefCounts.current.get(guid)!;
          unregisterSyncContext(guid);
          // Whoever opens the database now gets a document that does not stay.
          workspace.docs.set(databaseId, new Y.Doc({ guid }) as YDoc);
        },
        finishRestore: () => {
          const newDoc = new Y.Doc({ guid }) as YDoc;

          oldDoc.destroy();
          workspace.docs.set(databaseId, newDoc);
          for (let owner = 0; owner < owners; owner += 1) sync(newDoc);
        },
        isInSync: () => refs.registeredContexts.current.get(guid)?.doc === workspace.docs.get(databaseId),
      };
    }

    it.each(['linked', 'duplicated'].flatMap((how) => [
      { whose: 'its own', databaseId: HOST_DB, layout: DatabaseViewLayout.Form },
      { whose: 'another', databaseId: FOREIGN_DB, layout: DatabaseViewLayout.Grid },
    ].flatMap((restored) => ['before', 'while', 'after'].map((done) => ({ how, ...restored, done }))))
    )('leaves no page behind, and $whose database in sync, when that is restored while it is $how (done $done the copy is deleted)', async ({ how, databaseId, layout, done }) => {
      const { workspace, copy } = setupForm();
      const pages = () => Array.from(workspace.folder.keys());
      const before = pages();
      const { startRestore, finishRestore, isInSync } = openPage(workspace, databaseId);

      giveUpOn(layout, {
        workspace, doc: workspace.docs.get(databaseId)!, record: 'committed', early: ['pages'],
        meanwhile: () => {
          startRestore();
          if (done === 'before') finishRestore();
        },
      });
      const deletePage = workspace.deletePage.getMockImplementation()!;

      workspace.deletePage.mockImplementationOnce(async (viewId) => {
        if (done === 'while') finishRestore();
        return deletePage(viewId);
      });
      jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
      await expect(copy(how)).rejects.toMatchObject({ name: 'DashboardWidgetCopyError' });
      if (done === 'after') finishRestore();
      expect(isInSync()).toBe(true);
      await jest.advanceTimersByTimeAsync(60_000);

      expect(isInSync()).toBe(true);
      expect(pages()).toEqual(before);
    });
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

  it('leaves no copy behind in any database', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();
    const create = jest.mocked(createDefaultDatabaseView).getMockImplementation()!;
    const viewsLeft = () => [hostDoc, foreignDoc].map((doc) => Array.from(getDatabase(doc).get(YjsDatabaseKey.views).keys()));
    let copyId = '';

    addDashboard(hostDoc, 'v:linked');
    setDashboardRows(hostDoc, 'v:dash', [
      { id: 'r', height: 360, widgets: [widget('w:1', 'v:tasks', FOREIGN_DB), widget('w:2', 'v:board', HOST_DB)] },
    ]);
    const before = viewsLeft();

    jest.mocked(createDefaultDatabaseView)
      .mockImplementationOnce(async (intent) => {
        const created = await create(intent);

        copyId = viewsLeft()[1].find((viewId) => !before[1].includes(viewId)) ?? '';
        return created;
      })
      .mockRejectedValueOnce(creationError({ code: ERROR_CODE.FILE_STORAGE_LIMIT_EXCEEDED }));

    await expect(copyLinkedDashboardLayout(workspace.deps(hostDoc), 'v:dash', 'v:linked')).rejects.toMatchObject({
      name: 'DashboardWidgetCopyError', widgetName: 'Board',
    });
    expect(copyId).not.toBe('');
    expect(viewsLeft()).toEqual(before);
    expect(workspace.deletePage).toHaveBeenCalledWith(copyId);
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

  it.each([
    ['of this database', (_foreignDoc: YDoc, hostDoc: YDoc) => hostDoc],
    ['of its own database', (foreignDoc: YDoc) => foreignDoc],
  ])('keeps a view while a dashboard %s shows it', async (_name, databaseOf) => {
    const { workspace, hostDoc, foreignDoc } = setup();
    const doc = databaseOf(foreignDoc, hostDoc);

    addDashboard(doc, 'v:other-dash', doc === hostDoc ? 'v:dash' : 'v:tasks');
    setDashboardRows(doc, 'v:other-dash', [{ id: 'r', height: 360, widgets: [widget('w:1', 'v:tasks', FOREIGN_DB)] }]);
    await deleteOwnedDatabaseView(workspace.deps(hostDoc), { viewId: 'v:tasks', databaseId: FOREIGN_DB });

    expect(workspace.deletePage).not.toHaveBeenCalled();
    expect(getDatabase(foreignDoc).get(YjsDatabaseKey.views).has('v:tasks')).toBe(true);
  });

  it('deletes a view once when the open dashboard and the deletion of its tab ask for it together', async () => {
    const { workspace, hostDoc } = setup();
    const remove = () => deleteOwnedDatabaseView(workspace.deps(hostDoc), { viewId: 'v:board', databaseId: HOST_DB });

    await Promise.all([remove(), remove()]);
    expect(workspace.deletePage.mock.calls).toEqual([['v:board']]);
    expect(getDatabase(hostDoc).get(YjsDatabaseKey.views).has('v:board')).toBe(false);
  });
});

describe('deleting the Form of a widget', () => {
  /** `v:form` and the grid `v:answers` were made for the dashboard `v:dash`. Its widget is gone already. */
  function setupForm(databaseId = HOST_DB) {
    const { workspace, hostDoc, foreignDoc } = setup();
    const doc = databaseId === HOST_DB ? hostDoc : foreignDoc;

    addDashboard(doc, 'v:form', databaseId === HOST_DB ? 'v:grid' : 'v:tasks');
    addDashboard(doc, 'v:answers', databaseId === HOST_DB ? 'v:grid' : 'v:tasks');
    getView(doc, 'v:form').set(YjsDatabaseKey.layout, DatabaseViewLayout.Form);
    workspace.addFolderView({ view_id: 'v:form', layout: ViewLayout.Form, extra: { database_id: databaseId } });
    workspace.addFolderView({ view_id: 'v:answers', extra: { database_id: databaseId } });
    connectResponses(workspace, doc, 'v:form', 'v:answers', 'v:dash');
    const views = getDatabase(doc).get(YjsDatabaseKey.views);

    return {
      workspace, hostDoc, doc,
      remove: () => deleteOwnedDatabaseView(workspace.deps(hostDoc), { viewId: 'v:form', databaseId }),
      left: () => ['v:form', 'v:answers'].filter((viewId) => views.has(viewId)),
    };
  }

  it.each([['its own', HOST_DB], ['another', FOREIGN_DB]])(
    'takes the grid with the answers along, in %s database',
    async (_, databaseId) => {
      const { workspace, remove, left } = setupForm(databaseId);

      await remove();
      expect(workspace.deletePage.mock.calls).toEqual([['v:form'], ['v:answers']]);
      expect(left()).toEqual([]);
    }
  );

  it.each([['belongs to another dashboard', 'v:other'], ['is a tab', undefined]])(
    'leaves the grid alone if it %s',
    async (_, owner) => {
      const { workspace, doc, remove, left } = setupForm();
      const extra = { database_id: HOST_DB, dashboard_owner: owner } as View['extra'];

      workspace.addFolderView({ view_id: 'v:answers', extra });
      if (owner) getView(doc, 'v:answers').set(YjsDatabaseKey.dashboard_owner, owner);
      else getView(doc, 'v:answers').delete(YjsDatabaseKey.dashboard_owner);
      await remove();
      expect(workspace.deletePage.mock.calls).toEqual([['v:form']]);
      expect(left()).toEqual(['v:answers']);
    }
  );

  it.each([['v:form', ['v:form', 'v:answers']], ['v:answers', ['v:answers']]])(
    'keeps %s while a widget shows it',
    async (viewId, kept) => {
      const { hostDoc, remove, left } = setupForm();

      setDashboardRows(hostDoc, 'v:dash', [{ id: 'r', height: 360, widgets: [widget('w', viewId, HOST_DB)] }]);
      await remove();
      expect(left()).toEqual(kept);
    }
  );

  it('deletes the grid once when the whole dashboard goes, also if the folder still lists it', async () => {
    const { workspace, hostDoc, left } = setupForm();

    getDatabase(hostDoc).get(YjsDatabaseKey.views).delete('v:dash');
    workspace.deletePage.mockImplementation(async () => undefined);
    await deleteDashboardOwnedViews(workspace.deps(hostDoc), 'v:dash', []);
    expect(workspace.deletePage.mock.calls).toEqual([['v:form'], ['v:answers']]);
    expect(left()).toEqual([]);
  });
});

describe('deleteDashboardOwnedViews', () => {
  const shown = (viewId: string, databaseId = HOST_DB): DashboardWidget => ({ id: viewId, viewId, databaseId, width: 6 });

  /** The dashboard is deleted already; `v:board` and `v:tasks` were its own. */
  function setupDeleted() {
    const { workspace, hostDoc, foreignDoc } = setup();

    getDatabase(hostDoc).get(YjsDatabaseKey.views).delete('v:dash');
    getView(hostDoc, 'v:board').set(YjsDatabaseKey.dashboard_owner, 'v:dash');
    getView(foreignDoc, 'v:tasks').set(YjsDatabaseKey.dashboard_owner, 'v:dash');
    return { workspace, hostDoc, foreignDoc };
  }

  it('believes the folder when it names another dashboard than the database does', async () => {
    const { workspace, hostDoc } = setupDeleted();

    workspace.addFolderView({ view_id: 'v:board', parent_view_id: CONTAINER, extra: { dashboard_owner: 'v:other', database_id: HOST_DB } });
    await deleteDashboardOwnedViews(workspace.deps(hostDoc), 'v:dash', [shown('v:board'), shown('v:grid')]);

    expect(workspace.deletePage).not.toHaveBeenCalled();
  });

  it('deletes a view that only the folder still knows as its own', async () => {
    const { workspace, hostDoc } = setupDeleted();

    getView(hostDoc, 'v:board').delete(YjsDatabaseKey.dashboard_owner);
    workspace.addFolderView({ view_id: 'v:board', parent_view_id: CONTAINER, extra: { dashboard_owner: 'v:dash', database_id: HOST_DB } });
    await deleteDashboardOwnedViews(workspace.deps(hostDoc), 'v:dash', [shown('v:board'), shown('v:grid')]);

    expect(workspace.deletePage.mock.calls).toEqual([['v:board']]);
  });

  it('goes on with the other views when one cannot be deleted', async () => {
    const { workspace, hostDoc } = setupDeleted();

    // Only its page is left, and the server refuses to delete it.
    workspace.addFolderView({ view_id: 'v:gone', parent_view_id: CONTAINER, extra: { dashboard_owner: 'v:dash', database_id: HOST_DB } });
    workspace.deletePage.mockRejectedValueOnce({ code: ERROR_CODE.NOT_HAS_PERMISSION, message: 'Refused' });
    await deleteDashboardOwnedViews(workspace.deps(hostDoc), 'v:dash', [shown('v:gone'), shown('v:board')]);

    expect(workspace.deletePage.mock.calls).toEqual([['v:gone'], ['v:board']]);
    expect(getDatabase(hostDoc).get(YjsDatabaseKey.views).has('v:board')).toBe(false);
  });

  // The dashboard of a copied page may show the very same views, and nothing here tells whether one does.
  it('does not touch or even open another database', async () => {
    const { workspace, hostDoc, foreignDoc } = setupDeleted();

    await deleteDashboardOwnedViews(workspace.deps(hostDoc), 'v:dash', [shown('v:board'), shown('v:tasks', FOREIGN_DB)]);

    expect(workspace.deletePage.mock.calls).toEqual([['v:board']]);
    expect(getView(foreignDoc, 'v:tasks').get(YjsDatabaseKey.dashboard_owner)).toBe('v:dash');
    expect(workspace.loadView).not.toHaveBeenCalled();
    expect(workspace.updatePage).not.toHaveBeenCalled();
  });

  describe('and a Form that it leaves in another database', () => {
    const link = jest.mocked(patchFormShare);

    /** `v:tasks` is a Form that the deleted dashboard showed. */
    function setupForm({ layout = ViewLayout.Form, owner = 'v:dash' } = {}) {
      const { workspace, hostDoc } = setupDeleted();

      workspace.addFolderView({ view_id: 'v:tasks', parent_view_id: FOREIGN_CONTAINER, layout, extra: { dashboard_owner: owner, database_id: FOREIGN_DB } });
      return { workspace, hostDoc, deps: workspace.deps(hostDoc) };
    }

    beforeEach(() => {
      link.mockReset().mockResolvedValue(null);
    });

    it('closes its link', async () => {
      const { workspace, deps } = setupForm();

      await deleteDashboardOwnedViews(deps, 'v:dash', [shown('v:board'), shown('v:tasks', FOREIGN_DB)]);

      expect(link.mock.calls).toEqual([[deps.workspaceId, FOREIGN_DB, 'v:tasks', { tier: 'closed' }]]);
      expect(workspace.deletePage.mock.calls).toEqual([['v:board']]);
    });

    it('closes the links of several Forms, although the server takes only one change of a person at a time', async () => {
      const { workspace, deps } = setupForm();
      const parent = { parent_view_id: FOREIGN_CONTAINER, layout: ViewLayout.Form };
      const closed: string[] = [];
      let isBusy = false;

      workspace.addFolderView({ view_id: 'v:second-form', ...parent, extra: { dashboard_owner: 'v:dash', database_id: FOREIGN_DB } });
      link.mockImplementation(async (_workspaceId, _databaseId, viewId) => {
        if (isBusy) throw { code: ERROR_CODE.TOO_MANY_REQUESTS, httpStatus: 429, message: 'Busy' };
        isBusy = true;
        await new Promise((resolve) => { setTimeout(resolve, 1); });
        isBusy = false;
        closed.push(viewId);
        return null;
      });
      await deleteDashboardOwnedViews(deps, 'v:dash', [shown('v:tasks', FOREIGN_DB), shown('v:second-form', FOREIGN_DB)]);

      expect(closed).toEqual(['v:tasks', 'v:second-form']);
      expect(link).toHaveBeenCalledTimes(2);
    });

    it('tries again when the server is busy with another change', async () => {
      const { deps } = setupForm();

      jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
      try {
        link.mockRejectedValueOnce({ code: ERROR_CODE.TOO_MANY_REQUESTS, httpStatus: 429, message: 'Busy' });
        const done = deleteDashboardOwnedViews(deps, 'v:dash', [shown('v:tasks', FOREIGN_DB)]);

        await jest.advanceTimersByTimeAsync(5_000);
        await done;
        expect(link).toHaveBeenCalledTimes(2);
      } finally {
        jest.useRealTimers();
      }
    });

    it('deletes the views of its own database while the server is slow with a link', async () => {
      const { workspace, deps } = setupForm();
      let answer: (info: null) => void = () => undefined;

      link.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
      const done = deleteDashboardOwnedViews(deps, 'v:dash', [shown('v:tasks', FOREIGN_DB), shown('v:board')]);

      await waitFor(() => expect(workspace.deletePage.mock.calls).toEqual([['v:board']]));
      answer(null);
      await done;
    });

    it('goes on when the link cannot be closed', async () => {
      const { workspace, deps } = setupForm();

      link.mockRejectedValue({ code: ERROR_CODE.NOT_HAS_PERMISSION, message: 'Refused' });
      await deleteDashboardOwnedViews(deps, 'v:dash', [shown('v:tasks', FOREIGN_DB), shown('v:board')]);

      expect(link).toHaveBeenCalledTimes(1);
      expect(workspace.deletePage.mock.calls).toEqual([['v:board']]);
    });

    it.each([
      ['is no Form', { layout: ViewLayout.Grid }],
      ['belongs to another dashboard', { owner: 'v:other' }],
    ])('asks for nothing when the view %s', async (_, page) => {
      const { deps } = setupForm(page);

      await deleteDashboardOwnedViews(deps, 'v:dash', [shown('v:tasks', FOREIGN_DB)]);
      expect(link).not.toHaveBeenCalled();
    });

    it('keeps the link open while another dashboard here shows the Form', async () => {
      const { hostDoc, deps } = setupForm();

      addDashboard(hostDoc, 'v:second', 'v:grid');
      setDashboardRows(hostDoc, 'v:second', [{ id: 'r', height: 360, widgets: [widget('w:1', 'v:tasks', FOREIGN_DB)] }]);
      await deleteDashboardOwnedViews(deps, 'v:dash', [shown('v:tasks', FOREIGN_DB)]);

      expect(link).not.toHaveBeenCalled();
    });

    it('deletes the Form of a dashboard that could not be copied, instead of closing its link', async () => {
      const { workspace, deps } = setupForm();

      await deleteDashboardOwnedViews(deps, 'v:dash', [shown('v:tasks', FOREIGN_DB)], { inEveryDatabase: true });

      expect(link).not.toHaveBeenCalled();
      expect(workspace.deletePage.mock.calls).toEqual([['v:board'], ['v:tasks']]);
    });
  });

  /** The deleted dashboard showed `v:nested`, a dashboard with a view of each database. */
  function setupNested() {
    const { workspace, hostDoc, foreignDoc } = setupDeleted();

    addDashboard(hostDoc, 'v:nested', 'v:grid');
    getView(hostDoc, 'v:nested').set(YjsDatabaseKey.layout, DatabaseViewLayout.Dashboard);
    getView(hostDoc, 'v:nested').set(YjsDatabaseKey.dashboard_owner, 'v:dash');
    setDashboardRows(hostDoc, 'v:nested', [
      { id: 'r', height: 360, widgets: [widget('w:1', 'v:inner', HOST_DB), widget('w:2', 'v:tasks', FOREIGN_DB)] },
    ]);
    addDashboard(hostDoc, 'v:inner', 'v:grid');
    getView(hostDoc, 'v:inner').set(YjsDatabaseKey.dashboard_owner, 'v:nested');
    getView(foreignDoc, 'v:tasks').set(YjsDatabaseKey.dashboard_owner, 'v:nested');
    // No widget shows it, like the answers of a Form.
    addDashboard(foreignDoc, 'v:answers', 'v:tasks');
    getView(foreignDoc, 'v:answers').set(YjsDatabaseKey.dashboard_owner, 'v:nested');
    return {
      workspace,
      hostDoc,
      viewsLeft: () => [hostDoc, foreignDoc].map((doc) => Array.from(getDatabase(doc).get(YjsDatabaseKey.views).keys())),
    };
  }

  it('also deletes the views of a dashboard that it owned, but none in another database', async () => {
    const { workspace, hostDoc, viewsLeft } = setupNested();

    await deleteDashboardOwnedViews(workspace.deps(hostDoc), 'v:dash', [shown('v:nested')]);
    expect(viewsLeft()).toEqual([['v:grid'], ['v:tasks', 'v:answers']]);
  });

  describe('of a dashboard that could not be copied', () => {
    const inEveryDatabase = true;

    it('deletes them in every database, also those of a dashboard that it owned', async () => {
      const { workspace, hostDoc, viewsLeft } = setupNested();

      await deleteDashboardOwnedViews(workspace.deps(hostDoc), 'v:dash', [shown('v:nested')], { inEveryDatabase });
      expect(viewsLeft()).toEqual([['v:grid'], []]);
    });

    it('deletes the page of a view whose database cannot be opened', async () => {
      const { workspace, hostDoc } = setupDeleted();

      workspace.addFolderView({ view_id: 'v:tasks', parent_view_id: FOREIGN_CONTAINER, extra: { dashboard_owner: 'v:dash', database_id: FOREIGN_DB } });
      workspace.loadView.mockRejectedValue({ code: ERROR_CODE.NOT_HAS_PERMISSION, message: 'No access' });
      await deleteDashboardOwnedViews(workspace.deps(hostDoc), 'v:dash', [shown('v:tasks', FOREIGN_DB)], { inEveryDatabase });

      expect(workspace.deletePage.mock.calls).toEqual([['v:board'], ['v:tasks']]);
    });

    it('lets go of every database it opened', async () => {
      const { workspace, hostDoc } = setupDeleted();

      await deleteDashboardOwnedViews(workspace.deps(hostDoc), 'v:dash', [shown('v:tasks', FOREIGN_DB)], { inEveryDatabase });
      expect(workspace.bindViewSync).toHaveBeenCalled();
      expect(workspace.scheduleDeferredCleanup).toHaveBeenCalledTimes(workspace.bindViewSync.mock.calls.length);
    });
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

  describe('when a widget is removed in another window that shows the new dashboard already', () => {
    async function removeMeanwhile(viewId: string, atTheEnd: (workspace: FakeWorkspace) => void) {
      const { workspace, hostDoc, foreignDoc } = setup();

      seedOwnedDashboard(workspace, hostDoc, foreignDoc);
      const create = workspace.createDatabaseView.getMockImplementation()!;

      workspace.createDatabaseView.mockImplementationOnce(create).mockImplementationOnce(async (...request) => {
        const { rows } = readDashboardLayoutSetting(getDatabase(hostDoc), 'v:dash-copy');

        updateDashboardLayoutSetting(getView(hostDoc, 'v:dash-copy'), {
          rows: rows.map((row) => ({ ...row, widgets: row.widgets.filter((shown) => shown.viewId !== viewId) })),
        });
        atTheEnd(workspace);
        return create(...request);
      });
      const viewIdMap = await duplicateDashboardOwnedWidgets(workspace.deps(hostDoc), {
        sourceDashboardViewId: 'v:dash',
        targetDashboardViewId: 'v:dash-copy',
      });
      const { rows } = readDashboardLayoutSetting(getDatabase(hostDoc), 'v:dash-copy');

      return { workspace, viewIdMap, shown: rows.flatMap((row) => row.widgets.map((widget) => widget.viewId)) };
    }

    it('deletes its copy, and opens no database for the other ones', async () => {
      const { workspace, viewIdMap, shown } = await removeMeanwhile('v:board', ({ loadView }) => loadView.mockClear());

      expect(shown).toEqual(['v:grid', viewIdMap['v:tasks']]);
      expect(workspace.deletePage.mock.calls).toEqual([[viewIdMap['v:board']]]);
      expect(workspace.loadView).not.toHaveBeenCalled();
    });

    it('keeps the new dashboard when the copy cannot be deleted', async () => {
      const { workspace, viewIdMap, shown } = await removeMeanwhile('v:tasks', ({ loadView, deletePage }) => {
        loadView.mockRejectedValue(new Error('Offline'));
        deletePage.mockRejectedValue(new Error('Offline'));
      });

      expect(shown).toEqual(['v:grid', viewIdMap['v:board']]);
      expect(workspace.deletePage.mock.calls).toEqual([[viewIdMap['v:tasks']]]);
    });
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
        { ...deps, loadView: jest.fn().mockRejectedValue({ code: ERROR_CODE.SERVICE_TEMPORARY_UNAVAILABLE, message: 'Busy' }) },
        { sourceDashboardViewId: 'v:dash', targetDashboardViewId: 'v:dash-copy' }
      )
    ).rejects.toMatchObject({ widgetName: 'Tasks Grid', code: ERROR_CODE.SERVICE_TEMPORARY_UNAVAILABLE });
  });

  it('makes every copy with its owner, so that no folder marker has to be written afterwards', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();

    seedOwnedDashboard(workspace, hostDoc, foreignDoc);
    const viewIdMap = await duplicateDashboardOwnedWidgets(workspace.deps(hostDoc), {
      sourceDashboardViewId: 'v:dash',
      targetDashboardViewId: 'v:dash-copy',
    });

    expect(Object.values(viewIdMap)).toHaveLength(2);
    Object.values(viewIdMap).forEach((copyId) => {
      expect(workspace.folder.get(copyId)?.extra?.dashboard_owner).toBe('v:dash-copy');
    });
    expect(workspace.updatePage).not.toHaveBeenCalled();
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

  it.each([
    ['first', 1],
    ['last', 2],
  ])('stops and leaves no view behind when the new tab is deleted while the %s widget is copied', async (_name, nth) => {
    const { workspace, hostDoc, foreignDoc } = setup();
    const deps = workspace.deps(hostDoc);
    const create = jest.mocked(createDefaultDatabaseView).getMockImplementation()!;
    const state = () => [hostDoc, foreignDoc].map((doc) => Array.from(getDatabase(doc).get(YjsDatabaseKey.views).keys()));
    const before = state();
    const pagesBefore = Array.from(workspace.folder.keys());
    let copies = 0;

    [hostDoc, foreignDoc].forEach((doc, index) =>
      getView(doc, ['v:board', 'v:tasks'][index]).set(YjsDatabaseKey.dashboard_owner, 'v:dash')
    );
    setDashboardRows(hostDoc, 'v:dash', [
      { id: 'r:1', height: 360, widgets: [widget('w:1', 'v:board', HOST_DB), widget('w:2', 'v:tasks', FOREIGN_DB)] },
    ]);
    jest.mocked(createDefaultDatabaseView).mockImplementation(async (intent) => {
      copies += 1;
      if (copies === nth) {
        // Another window shows the new tab already, and deletes it there.
        const newTab = intent.dashboardOwner!;
        const { widgets } = readDashboardLayoutSetting(getDatabase(hostDoc), newTab).rows[0];

        await deleteDatabaseViewInDoc(deps, newTab);
        await deleteDashboardOwnedViews(deps, newTab, widgets);
      }

      return create(intent);
    });

    await expect(duplicateDatabaseViewWithOwnedWidgets(deps, 'v:dash')).rejects.toThrow('The new dashboard was removed');
    expect(copies).toBe(nth);
    expect(state()).toEqual(before);
    expect(Array.from(workspace.folder.keys())).toEqual(pagesBefore);
  });

  it('leaves no view behind either when the finished copies cannot be saved', async () => {
    const { workspace, hostDoc, foreignDoc } = setup();
    const deps = workspace.deps(hostDoc);
    const state = () => [hostDoc, foreignDoc].map((doc) => Array.from(getDatabase(doc).get(YjsDatabaseKey.views).keys()));
    const before = state();
    const pagesBefore = Array.from(workspace.folder.keys());

    [hostDoc, foreignDoc].forEach((doc, index) =>
      getView(doc, ['v:board', 'v:tasks'][index]).set(YjsDatabaseKey.dashboard_owner, 'v:dash')
    );
    setDashboardRows(hostDoc, 'v:dash', [
      { id: 'r:1', height: 360, widgets: [widget('w:1', 'v:board', HOST_DB), widget('w:2', 'v:tasks', FOREIGN_DB)] },
    ]);
    workspace.flush.mockRejectedValue(new Error('The browser closed its storage'));

    await expect(duplicateDatabaseViewWithOwnedWidgets(deps, 'v:dash')).rejects.toThrow('The browser closed its storage');
    expect(state()).toEqual(before);
    expect(Array.from(workspace.folder.keys())).toEqual(pagesBefore);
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

  it('duplicates a dashboard with ownership already committed even when later Folder patches are unavailable', async () => {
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
    widgets.forEach((item) => expect(workspace.folder.get(item.viewId)?.extra?.dashboard_owner).toBe(copyId));
    await jest.advanceTimersByTimeAsync(DASHBOARD_OWNER_RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0));
    expect(workspace.updatePage).not.toHaveBeenCalled();
  });
});
