import EventEmitter from 'events';

import { act, renderHook, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

import { invalidateDatabaseRowDocSeed } from '@/application/database-blob';
import { APP_EVENTS } from '@/application/constants';
import {
  openCollabDB,
  openCollabDBWithProvider,
  openRowCollabDBWithProvider,
  listCollabIndexedDBNames,
  collabIndexedDBExists,
} from '@/application/db';
import * as httpApi from '@/application/services/js-services/http/http_api';
import { getCachedRowDoc } from '@/application/services/js-services/cache';
import { handleMessage, type SyncContext } from '@/application/services/js-services/sync-protocol';
import { Types, User, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import { Log } from '@/utils/log';
import { useCurrentUserOptional } from '@/components/main/app.hooks';

import { BroadcastChannelType } from '../useBroadcastChannel';
import { AppflowyWebSocketType } from '../useAppflowyWebSocket';
import { useSync } from '../useSync';

jest.mock('@/application/database-blob', () => ({
  invalidateDatabaseRowDocSeed: jest.fn(),
}));

jest.mock('@/application/db', () => {
  return {
    ...jest.requireActual('@/application/db'),
    openCollabDB: jest.fn(),
    openCollabDBWithProvider: jest.fn(),
    openRowCollabDBWithProvider: jest.fn(),
    listCollabIndexedDBNames: jest.fn(),
    collabIndexedDBExists: jest.fn(),
  };
});

jest.mock('@/application/services/js-services/http/http_api', () => {
  const actual = jest.requireActual('@/application/services/js-services/http/http_api');

  return {
    ...actual,
    collabFullSyncBatch: jest.fn(),
    revertCollabVersion: jest.fn(),
  };
});

jest.mock('@/application/services/js-services/sync-protocol', () => {
  const actual = jest.requireActual('@/application/services/js-services/sync-protocol');

  return {
    ...actual,
    handleMessage: jest.fn(),
  };
});

// Mock the persistent outbox with a synchronous in-memory surrogate so tests
// can assert send behaviour without awaiting Dexie/IndexedDB in jsdom.
// Enqueues go straight to the drain config's send function when configured,
// matching the real module's contract (IDB → drain → WebSocket).
jest.mock('@/application/sync-outbox', () => {
  type DrainConfig = {
    workspaceId?: string;
    send: (message: unknown) => void;
    broadcast?: (message: unknown) => void;
    isReady: () => boolean;
  };
  const ctx: { config: DrainConfig | null; pending: Map<string, unknown[]> } = {
    config: null,
    pending: new Map(),
  };

  const drain = (objectId: string) => {
    if (!ctx.config || !ctx.config.isReady()) return;
    const queued = ctx.pending.get(objectId);

    if (!queued || queued.length === 0) return;
    for (const message of queued) {
      ctx.config.send(message);
    }

    ctx.pending.delete(objectId);
  };

  return {
    enqueueOutboxUpdate: jest.fn(
      (record: { objectId: string; collabType: number; version?: string | null; payload: Uint8Array }) => {
        const queued = ctx.pending.get(record.objectId) ?? [];

        queued.push({
          collabMessage: {
            objectId: record.objectId,
            collabType: record.collabType,
            update: {
              flags: 0,
              payload: record.payload,
              version: record.version ?? undefined,
            },
          },
        });
        ctx.pending.set(record.objectId, queued);
        drain(record.objectId);
        return Promise.resolve(true);
      }
    ),
    deleteOutboxByObjectId: jest.fn(async (objectId: string) => {
      ctx.pending.delete(objectId);
    }),
    waitForDrain: jest.fn(async (objectIds?: string[]) => {
      const ids = objectIds ?? Array.from(ctx.pending.keys());

      for (const id of ids) drain(id);
      return true;
    }),
    shouldRouteUpdateThroughOutbox: jest.fn(() => false),
    configureDrain: jest.fn((config: DrainConfig) => {
      ctx.config = config;
      for (const id of Array.from(ctx.pending.keys())) drain(id);
    }),
    clearDrainConfig: jest.fn(() => {
      ctx.config = null;
    }),
    startDrainAll: jest.fn(() => {
      for (const id of Array.from(ctx.pending.keys())) drain(id);
    }),
    setCurrentSession: jest.fn(),
    __reset: () => {
      ctx.config = null;
      ctx.pending.clear();
    },
  };
});

jest.mock('@/components/main/app.hooks', () => {
  const actual = jest.requireActual('@/components/main/app.hooks');

  return {
    ...actual,
    useCurrentUserOptional: jest.fn(() => undefined),
  };
});

const createWs = (): AppflowyWebSocketType =>
  ({
    sendMessage: jest.fn(),
    lastMessage: null,
  } as unknown as AppflowyWebSocketType);

const createBroadcastChannel = (): BroadcastChannelType =>
  ({
    postMessage: jest.fn(),
    lastBroadcastMessage: null,
  } as unknown as BroadcastChannelType);

const createDoc = (guid: string): Y.Doc => {
  const doc = new Y.Doc();

  doc.guid = guid;
  return doc;
};

const createDatabaseDocWithRows = (databaseId: string, rowIds: string[]): Y.Doc => {
  const doc = createDoc(databaseId);
  const sharedRoot = doc.getMap(YjsEditorKey.data_section);
  const database = new Y.Map();
  const views = new Y.Map();
  const view = new Y.Map();
  const rowOrders = new Y.Array<{ id: string; height: number }>();

  rowOrders.push(rowIds.map((id) => ({ id, height: 44 })));
  view.set(YjsDatabaseKey.row_orders, rowOrders);
  views.set('view-id', view);
  database.set(YjsDatabaseKey.id, databaseId);
  database.set(YjsDatabaseKey.views, views);
  sharedRoot.set(YjsEditorKey.database, database);

  return doc;
};

const createDatabaseRowDoc = (rowId: string, databaseId: string, cells: Record<string, unknown>): YDoc => {
  const doc = createDoc(rowId) as YDoc;
  const sharedRoot = doc.getMap(YjsEditorKey.data_section);
  const row = new Y.Map();
  const cellMap = new Y.Map();

  sharedRoot.set(YjsEditorKey.database_row, row);
  row.set(YjsDatabaseKey.id, rowId);
  row.set(YjsDatabaseKey.database_id, databaseId);
  row.set(YjsDatabaseKey.cells, cellMap);

  Object.entries(cells).forEach(([fieldId, data]) => {
    const cell = new Y.Map();

    cell.set(YjsDatabaseKey.data, data);
    cellMap.set(fieldId, cell);
  });

  return doc;
};

const getRowCellData = (doc: Y.Doc, fieldId: string) => {
  const row = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as Y.Map<unknown> | undefined;
  const cells = row?.get(YjsDatabaseKey.cells) as Y.Map<Y.Map<unknown>> | undefined;

  return cells?.get(fieldId)?.get(YjsDatabaseKey.data);
};

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

const createDeferred = <T>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
};

const flushPromises = async () => {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
};

const mockedOpenCollabDB = openCollabDB as jest.MockedFunction<typeof openCollabDB>;
const mockedOpenCollabDBWithProvider = openCollabDBWithProvider as jest.MockedFunction<typeof openCollabDBWithProvider>;
const mockedOpenRowCollabDBWithProvider = openRowCollabDBWithProvider as jest.MockedFunction<
  typeof openRowCollabDBWithProvider
>;
const mockedListCollabIndexedDBNames = listCollabIndexedDBNames as jest.MockedFunction<typeof listCollabIndexedDBNames>;
const mockedCollabIndexedDBExists = collabIndexedDBExists as jest.MockedFunction<typeof collabIndexedDBExists>;
const mockedHandleMessage = handleMessage as jest.MockedFunction<typeof handleMessage>;
const mockedCollabFullSyncBatch = httpApi.collabFullSyncBatch as jest.MockedFunction<typeof httpApi.collabFullSyncBatch>;
const acknowledgeHttpBatch = async (_workspace: string, items: Parameters<typeof httpApi.collabFullSyncBatch>[1]) =>
  items.map(({ objectId, collabType, stateVector }) => ({
    objectId, collabType, missingUpdate: new Uint8Array(), serverStateVector: stateVector,
  }));
const mockedRevertCollabVersion = httpApi.revertCollabVersion as jest.MockedFunction<typeof httpApi.revertCollabVersion>;
const mockedUseCurrentUserOptional = useCurrentUserOptional as jest.MockedFunction<typeof useCurrentUserOptional>;
const mockedInvalidateDatabaseRowDocSeed = invalidateDatabaseRowDocSeed as jest.MockedFunction<
  typeof invalidateDatabaseRowDocSeed
>;

const createUser = (workspaceId = 'workspace-from-user'): User => ({
  uid: 'user-1',
  uuid: '00000000-0000-4000-8000-000000000001',
  email: null,
  name: 'User One',
  avatar: null,
  latestWorkspaceId: workspaceId,
});

const defaultEventEmitter = new EventEmitter();
const defaultWorkspaceId = 'test-workspace';

const resetCommonMocks = () => {
  mockedUseCurrentUserOptional.mockReturnValue(undefined);
  mockedOpenCollabDB.mockReset();
  mockedOpenCollabDBWithProvider.mockReset();
  mockedOpenRowCollabDBWithProvider.mockReset();
  mockedListCollabIndexedDBNames.mockReset();
  mockedListCollabIndexedDBNames.mockResolvedValue(new Set());
  mockedCollabIndexedDBExists.mockReset();
  mockedCollabIndexedDBExists.mockResolvedValue(false);
  mockedHandleMessage.mockReset();
  mockedCollabFullSyncBatch.mockReset();
  mockedRevertCollabVersion.mockReset();
  mockedInvalidateDatabaseRowDocSeed.mockReset();
};

describe('useSync reconnect binding', () => {
  beforeEach(() => {
    jest.useRealTimers();
    resetCommonMocks();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it.each([false, true])('recovers a dropped first row upload on an open socket (permission notification: %s)', async (grant) => {
    jest.useFakeTimers();
    const protocol = jest.requireActual<typeof import('@/application/services/js-services/sync-protocol')>(
      '@/application/services/js-services/sync-protocol'
    );
    const ws = { ...createWs(), readyState: WebSocket.OPEN } as AppflowyWebSocketType;
    const row = createDatabaseRowDoc('41414141-4141-4141-8141-414141414141',
      '42424242-4242-4242-8242-424242424242', { title: 'retained first upload' });
    const server = createDoc(row.guid);
    const { result, unmount } = renderHook(() => useSync(ws, createBroadcastChannel(), defaultEventEmitter, defaultWorkspaceId));
    const send = ws.sendMessage as jest.Mock;
    const outbox = jest.requireMock('@/application/sync-outbox');

    outbox.__reset();
    outbox.configureDrain({ workspaceId: defaultWorkspaceId, send, isReady: () => true });
    let context!: SyncContext;
    const manifest = () => ({
      objectId: row.guid,
      collabType: Types.DatabaseRow,
      syncRequest: { stateVector: Y.encodeStateVector(server), lastMessageId: { timestamp: 0, counter: 0 } },
    });

    try {
      act(() => { context = result.current.registerSyncContext({ doc: row, collabType: Types.DatabaseRow }); });
      send.mockClear();
      // The server can read the reserved identity, but silently drops the first
      // upload while resolving write permission. No ACK, denial or reconnect.
      act(() => protocol.handleMessage(context, manifest()));
      const first = send.mock.calls.find(([message]) => message.collabMessage?.update)?.[0];

      expect(first.collabMessage.update.payload.byteLength).toBeGreaterThan(2);
      expect(getRowCellData(server, 'title')).toBeUndefined();
      send.mockClear();
      // Subsequent attempts use the actual Yjs protocol to restore the row.
      send.mockImplementation((message) => {
        if (message.collabMessage?.syncRequest) protocol.handleMessage(context, manifest());
        if (message.collabMessage?.update) Y.applyUpdate(server, message.collabMessage.update.payload);
      });
      if (grant) {
        act(() => protocol.handleMessage(context, {
          objectId: row.guid, collabType: Types.DatabaseRow,
          accessChanged: { canRead: true, canWrite: true, reason: 0 },
        }));
        expect(getRowCellData(server, 'title')).toBe('retained first upload');
      }

      await act(async () => { await jest.advanceTimersByTimeAsync(5 * 60_000); });
      expect(getRowCellData(server, 'title')).toBe('retained first upload');
      expect(Y.encodeStateAsUpdate(server)).toEqual(Y.encodeStateAsUpdate(row));
      expect(send.mock.calls.filter(([message]) => message.collabMessage?.update)).toHaveLength(1);
      expect(mockedCollabFullSyncBatch).not.toHaveBeenCalled();
      send.mockClear();
      await act(async () => { await jest.advanceTimersByTimeAsync(15 * 60_000); });
      expect(send).not.toHaveBeenCalled();
    } finally {
      unmount();
      outbox.clearDrainConfig();
      row.destroy();
      server.destroy();
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  });

  it('requires server coverage to stop recovery in a follower tab', async () => {
    jest.useFakeTimers();
    const protocol = jest.requireActual<typeof import('@/application/services/js-services/sync-protocol')>(
      '@/application/services/js-services/sync-protocol'
    );

    mockedHandleMessage.mockImplementation(protocol.handleMessage);
    const ws = { ...createWs(), readyState: WebSocket.OPEN } as AppflowyWebSocketType;
    const bc = createBroadcastChannel();
    let peer!: Parameters<NonNullable<BroadcastChannelType['subscribeCollabMessages']>>[0];
    let serverProof!: Parameters<NonNullable<BroadcastChannelType['subscribeServerManifests']>>[0];

    bc.subscribeCollabMessages = (listener) => { peer = listener; return jest.fn(); };
    bc.subscribeServerManifests = (listener) => { serverProof = listener; return jest.fn(); };
    const row = createDatabaseRowDoc('41414141-4141-4141-8141-414141414141',
      '42424242-4242-4242-8242-424242424242', { title: 'retained first upload' });
    const { result, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));
    const send = ws.sendMessage as jest.Mock;

    try {
      const context = result.current.registerSyncContext({ doc: row, collabType: Types.DatabaseRow });

      protocol.handleMessage(context, { objectId: row.guid, syncRequest: { stateVector: Uint8Array.of(0) } });
      send.mockClear();
      const covered = { objectId: row.guid, collabType: Types.DatabaseRow, syncRequest: { stateVector: Y.encodeStateVector(row) } };

      await act(async () => {
        peer({ collabMessage: covered } as Parameters<typeof peer>[0]);
        await flushPromises();
        await jest.advanceTimersByTimeAsync(60_000);
      });
      expect(send.mock.calls.filter(([message]) => message.collabMessage?.syncRequest)).toHaveLength(1);
      send.mockClear();
      await act(async () => {
        serverProof(covered);
        await flushPromises();
        await jest.advanceTimersByTimeAsync(15 * 60_000);
      });
      expect(send).not.toHaveBeenCalled();
    } finally {
      unmount();
      row.destroy();
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  });

  it.each(['unmount', 'replace', 'defer', 'workspace', 'user'] as const)(
    'does not retry a retired first upload after %s', async (action) => {
      jest.useFakeTimers();
      const protocol = jest.requireActual<typeof import('@/application/services/js-services/sync-protocol')>(
        '@/application/services/js-services/sync-protocol'
      );
      const ws = { ...createWs(), readyState: WebSocket.OPEN } as AppflowyWebSocketType;
      const bc = createBroadcastChannel();
      const row = createDatabaseRowDoc('41414141-4141-4141-8141-414141414141',
        '42424242-4242-4242-8242-424242424242', { title: 'retired upload' });
      const replacement = createDoc(row.guid);
      const { result, rerender, unmount } = renderHook(({ workspaceId }) => useSync(ws, bc, defaultEventEmitter, workspaceId), {
        initialProps: { workspaceId: defaultWorkspaceId },
      });
      const send = ws.sendMessage as jest.Mock;

      try {
        const context = result.current.registerSyncContext({ doc: row, collabType: Types.DatabaseRow });

        protocol.handleMessage(context, { objectId: row.guid, syncRequest: { stateVector: Uint8Array.of(0) } });
        act(() => {
          if (action === 'unmount') unmount();
          if (action === 'replace') result.current.registerSyncContext({ doc: replacement, collabType: Types.DatabaseRow });
          if (action === 'defer') result.current.scheduleDeferredCleanup(row.guid);
          if (action === 'workspace') rerender({ workspaceId: 'another-workspace' });
          if (action === 'user') {
            mockedUseCurrentUserOptional.mockReturnValue(createUser(defaultWorkspaceId));
            rerender({ workspaceId: defaultWorkspaceId });
          }
        });
        send.mockClear();
        await act(async () => { await jest.advanceTimersByTimeAsync(10 * 60_000); });
        expect(send).not.toHaveBeenCalled();
      } finally {
        unmount();
        row.destroy();
        replacement.destroy();
        jest.clearAllTimers();
        jest.useRealTimers();
      }
    }
  );

  it('does not bind registered documents twice when the websocket opens for the first time', () => {
    const ws = {
      ...createWs(),
      readyState: WebSocket.CONNECTING,
    } as AppflowyWebSocketType;
    const bc = createBroadcastChannel();
    const doc = createDoc('03030303-0303-4303-8303-030303030303');
    const { result, rerender, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));
    const sendMessage = ws.sendMessage as jest.Mock;
    const postMessage = bc.postMessage as jest.Mock;

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledTimes(1);

    act(() => {
      ws.readyState = WebSocket.OPEN;
      rerender();
    });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledTimes(1);

    unmount();
    doc.destroy();
  });

  it('starts a fresh manifest exchange for every registered document when the websocket reopens', () => {
    const ws = {
      ...createWs(),
      readyState: WebSocket.OPEN,
    } as AppflowyWebSocketType;
    const bc = createBroadcastChannel();
    const docA = createDoc('01010101-0101-4101-8101-010101010101');
    const docB = createDoc('02020202-0202-4202-8202-020202020202');

    docA.getMap('root').set('value', 'a');
    docB.getMap('root').set('value', 'b');

    const { result, rerender, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));
    let contextA: SyncContext | undefined;

    act(() => {
      contextA = result.current.registerSyncContext({ doc: docA, collabType: Types.Document });
      result.current.registerSyncContext({ doc: docB, collabType: Types.DatabaseRow });
    });

    contextA!.lastMessageId = { timestamp: 42, counter: 7 };
    const sendMessage = ws.sendMessage as jest.Mock;
    const postMessage = bc.postMessage as jest.Mock;

    sendMessage.mockClear();
    postMessage.mockClear();

    act(() => {
      ws.readyState = WebSocket.CLOSED;
      rerender();
    });

    expect(sendMessage).not.toHaveBeenCalled();

    act(() => {
      ws.readyState = WebSocket.OPEN;
      rerender();
    });

    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(postMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls.map(([message]) => message.collabMessage.objectId)).toEqual([docA.guid, docB.guid]);
    expect(sendMessage.mock.calls[0][0]).toEqual({
      collabMessage: {
        objectId: docA.guid,
        collabType: Types.Document,
        syncRequest: {
          stateVector: Y.encodeStateVector(docA),
          lastMessageId: { timestamp: 42, counter: 7 },
          version: docA.version,
          deleteSet: { digest: expect.any(Uint8Array) },
        },
      },
    });
    expect(sendMessage.mock.calls[1][0]).toEqual({
      collabMessage: {
        objectId: docB.guid,
        collabType: Types.DatabaseRow,
        syncRequest: {
          stateVector: Y.encodeStateVector(docB),
          lastMessageId: { timestamp: 0, counter: 0 },
          version: docB.version,
          deleteSet: { digest: expect.any(Uint8Array) },
        },
      },
    });

    rerender();
    expect(sendMessage).toHaveBeenCalledTimes(2);

    unmount();
    docA.destroy();
    docB.destroy();
  });
});

describe('useSync deferred cleanup', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resetCommonMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('keeps shared sync context alive when another owner is still mounted', () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const doc = createDoc('11111111-1111-4111-8111-111111111111');
    const { result, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    let firstRegistration;
    let secondRegistration;
    let thirdRegistration;

    act(() => {
      firstRegistration = result.current.registerSyncContext({ doc, collabType: Types.Document });
      secondRegistration = result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    expect(secondRegistration).toBe(firstRegistration);

    // One owner unmounts; context should remain because another owner still uses it.
    act(() => {
      result.current.scheduleDeferredCleanup(doc.guid, 100);
      jest.advanceTimersByTime(120);
    });

    act(() => {
      thirdRegistration = result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    expect(thirdRegistration).toBe(firstRegistration);

    unmount();
    doc.destroy();
  });

  it('tears down sync context only after the last owner schedules cleanup', () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const doc = createDoc('22222222-2222-4222-8222-222222222222');
    const { result, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    let firstRegistration;
    let afterCleanupRegistration;

    act(() => {
      firstRegistration = result.current.registerSyncContext({ doc, collabType: Types.Document });
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    // First release keeps context alive.
    act(() => {
      result.current.scheduleDeferredCleanup(doc.guid, 100);
      jest.advanceTimersByTime(120);
    });

    // Second release should schedule and remove context.
    act(() => {
      result.current.scheduleDeferredCleanup(doc.guid, 100);
      jest.advanceTimersByTime(120);
    });

    act(() => {
      afterCleanupRegistration = result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    expect(afterCleanupRegistration).not.toBe(firstRegistration);

    unmount();
    doc.destroy();
  });

  it('rebinds a row sync context without acquiring another owner', () => {
    const ws = {
      ...createWs(),
      readyState: WebSocket.OPEN,
    };
    const bc = createBroadcastChannel();
    const rowId = '23232323-2323-4232-8232-232323232323';
    const doc = createDoc(rowId);
    const { result, rerender, unmount } = renderHook(
      ({ transport }) => useSync(transport, bc, defaultEventEmitter, defaultWorkspaceId),
      { initialProps: { transport: ws } }
    );
    const sendMessage = ws.sendMessage as jest.Mock;

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.DatabaseRow });
    });
    sendMessage.mockClear();

    expect(result.current.rebindSyncContext('24242424-2424-4242-8242-242424242424')).toBeUndefined();
    expect(result.current.rebindSyncContext(rowId)).toBe(doc);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        collabMessage: expect.objectContaining({
          objectId: rowId,
          collabType: Types.DatabaseRow,
          syncRequest: expect.any(Object),
        }),
      })
    );

    const openRebindSyncContext = result.current.rebindSyncContext;

    rerender({
      transport: {
        ...ws,
        readyState: WebSocket.CLOSED,
      },
    });
    expect(result.current.rebindSyncContext).toBe(openRebindSyncContext);
    sendMessage.mockClear();

    expect(result.current.rebindSyncContext(rowId)).toBe(doc);
    expect(sendMessage).not.toHaveBeenCalled();

    act(() => {
      result.current.scheduleDeferredCleanup(rowId, 0);
      jest.runOnlyPendingTimers();
    });

    expect(result.current.rebindSyncContext(rowId)).toBeUndefined();

    unmount();
    doc.destroy();
  });

  it('enqueues local updates to the outbox and drains to sendMessage', () => {
    const outboxMock = jest.requireMock('@/application/sync-outbox');

    outboxMock.__reset();

    const ws = createWs();
    const bc = createBroadcastChannel();
    const doc = createDoc('33333333-3333-4333-8333-333333333333');
    const { result, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));
    const sendMessage = ws.sendMessage as jest.Mock;

    // Wire the mocked outbox drain to this test's ws, mirroring AppSyncLayer.
    outboxMock.configureDrain({
      send: (message: unknown) => sendMessage(message),
      isReady: () => true,
    });

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.DatabaseRow });
    });

    // Ignore the initial sync request from initSync.
    sendMessage.mockClear();

    act(() => {
      doc.getMap('root').set('k', 'v');
      doc.destroy();
    });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        collabMessage: expect.objectContaining({
          objectId: doc.guid,
          collabType: Types.DatabaseRow,
          update: expect.any(Object),
        }),
      })
    );

    outboxMock.clearDrainConfig();
    unmount();
  });
});

describe('useSync version-gated message handling', () => {
  beforeEach(() => {
    jest.useRealTimers();
    resetCommonMocks();
  });

  it('applies update when incoming version matches local version', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const objectId = '44444444-4444-4444-8444-444444444444';
    const version = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b010';
    const doc = createDoc(objectId) as Y.Doc & { version?: string };
    doc.version = version;

    const { result, rerender, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    const message = {
      objectId,
      collabType: Types.Document,
      update: {
        version,
      },
    };

    act(() => {
      ws.lastMessage = { collabMessage: message } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });

    await waitFor(() => {
      expect(mockedHandleMessage).toHaveBeenCalledTimes(1);
    });

    expect(mockedHandleMessage.mock.calls[0]?.[1]).toBe(message);
    expect(mockedOpenCollabDB).not.toHaveBeenCalled();

    unmount();
    doc.destroy();
  });

  it('carries the captured database restore generation into HTTP update frames', async () => {
    const objectId = '44444444-4444-4444-8444-444444444446';
    const doc = createDoc(objectId);
    const restoreId = '33333333-3333-4333-8333-333333333333';
    const ws = createWs();
    const bc = createBroadcastChannel();
    const { result, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Database });
    });
    mockedHandleMessage.mockClear();
    await act(async () => {
      await result.current.applyHttpFullSyncResult({
        objectId, collabType: Types.Database, missingUpdate: new Uint8Array([0, 0]),
        serverStateVector: new Uint8Array([0]), databaseRestoreId: restoreId,
      });
    });
    expect(mockedHandleMessage).toHaveBeenCalledWith(expect.objectContaining({ doc }), expect.objectContaining({
      update: expect.objectContaining({ databaseRestoreId: restoreId }),
    }));
    unmount();
    doc.destroy();
  });

  it('accepts a no-RID HTTP result when an authoritative version supersedes the local doc', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const objectId = '44444444-4444-4444-8444-444444444446';
    const localVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b510';
    const serverVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b511';
    const doc = createDoc(objectId) as Y.Doc & { version?: string };
    const nextDoc = createDoc(objectId) as Y.Doc & { version?: string };

    doc.version = localVersion;
    nextDoc.version = serverVersion;
    mockedOpenCollabDB.mockResolvedValueOnce(nextDoc as Y.Doc);
    const { result, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });
    mockedHandleMessage.mockClear();

    await act(async () => {
      await result.current.applyHttpFullSyncResult({
        objectId,
        collabType: Types.Document,
        missingUpdate: new Uint8Array(),
        serverStateVector: new Uint8Array([0]),
        collabVersion: serverVersion,
      });
    });

    expect(mockedOpenCollabDB).toHaveBeenCalledWith(objectId, {
      expectedVersion: serverVersion,
      currentUser: undefined,
    });
    expect(mockedHandleMessage).toHaveBeenCalledWith(
      expect.objectContaining({ doc: nextDoc }),
      expect.objectContaining({
        objectId,
        syncRequest: expect.objectContaining({
          version: serverVersion,
          stateVector: new Uint8Array([0]),
          lastMessageId: undefined,
        }),
      })
    );

    unmount();
    doc.destroy();
    nextDoc.destroy();
  });

  it('does not finalize a version-only HTTP result for an inactive collab', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const objectId = '44444444-4444-4444-8444-444444444447';
    const serverVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b512';
    const { result, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    await expect(
      act(async () => {
        await result.current.applyHttpFullSyncResult({
          objectId,
          collabType: Types.Document,
          missingUpdate: new Uint8Array(),
          serverStateVector: new Uint8Array([0]),
          collabVersion: serverVersion,
        });
      })
    ).rejects.toThrow(`HTTP full-sync result for ${objectId} was not applied to an active sync context`);

    expect(mockedHandleMessage).not.toHaveBeenCalled();
    expect(mockedOpenCollabDB).not.toHaveBeenCalled();

    unmount();
  });

  it('does not finalize a queued HTTP result when its context closes before apply', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const eventEmitter = new EventEmitter();
    const objectId = '44444444-4444-4444-8444-444444444448';
    const localVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b513';
    const serverVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b514';
    const doc = createDoc(objectId) as Y.Doc & { version?: string };
    const nextDoc = createDoc(objectId) as Y.Doc & { version?: string };
    const deferredOpen = createDeferred<Y.Doc>();

    doc.version = localVersion;
    nextDoc.version = serverVersion;
    mockedOpenCollabDB.mockImplementationOnce(() => deferredOpen.promise as Promise<Y.Doc>);
    eventEmitter.once(APP_EVENTS.COLLAB_DOC_RESET, (payload: { doc: Y.Doc }) => payload.doc.destroy());

    const { result, rerender, unmount } = renderHook(() => useSync(ws, bc, eventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    let httpApply!: Promise<void>;

    act(() => {
      ws.lastMessage = {
        collabMessage: {
          objectId,
          collabType: Types.Document,
          update: { version: serverVersion },
        },
      } as AppflowyWebSocketType['lastMessage'];
      rerender();

      // The active context exists when this response is enqueued, but the
      // preceding reset owns this object's queue and closes it before apply.
      httpApply = result.current.applyHttpFullSyncResult({
        objectId,
        collabType: Types.Document,
        missingUpdate: new Uint8Array(),
        serverStateVector: new Uint8Array([0]),
        collabVersion: serverVersion,
      });
    });

    await waitFor(() => expect(mockedOpenCollabDB).toHaveBeenCalledTimes(1));

    await act(async () => {
      deferredOpen.resolve(nextDoc);
      await expect(httpApply).rejects.toThrow(
        `HTTP full-sync result for ${objectId} was not applied to an active sync context`
      );
    });

    unmount();
  });

  it('cancels an HTTP result queued behind a version reset without waiting for that reset', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const objectId = '44444444-4444-4444-8444-444444444448';
    const localVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b513';
    const resetVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b514';
    const staleHttpVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b515';
    const doc = createDoc(objectId) as Y.Doc & { version?: string };
    const nextDoc = createDoc(objectId) as Y.Doc & { version?: string };
    const resetOpen = createDeferred<Y.Doc>();

    doc.version = localVersion;
    nextDoc.version = resetVersion;
    mockedOpenCollabDB.mockImplementationOnce(() => resetOpen.promise);
    const { result, rerender, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
      ws.lastMessage = {
        collabMessage: {
          objectId,
          collabType: Types.Document,
          update: { version: resetVersion },
        },
      } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });
    await waitFor(() => expect(mockedOpenCollabDB).toHaveBeenCalledTimes(1));

    const controller = new AbortController();
    const applyPromise = result.current.applyHttpFullSyncResult(
      {
        objectId,
        collabType: Types.Document,
        missingUpdate: new Uint8Array(),
        serverStateVector: new Uint8Array([0]),
        collabVersion: staleHttpVersion,
      },
      localVersion,
      controller.signal
    );
    const rejection = expect(applyPromise).rejects.toMatchObject({ name: 'AbortError' });

    controller.abort();
    await rejection;

    // Cancellation settles while the reset is still blocked. The stale HTTP
    // result therefore cannot participate in the replacement context later.
    expect(mockedHandleMessage).not.toHaveBeenCalled();

    await act(async () => {
      resetOpen.resolve(nextDoc);
      await resetOpen.promise;
    });
    await waitFor(() => expect(mockedHandleMessage).toHaveBeenCalledTimes(1));
    expect(mockedHandleMessage).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        update: expect.objectContaining({ version: staleHttpVersion }),
      })
    );

    unmount();
    doc.destroy();
    nextDoc.destroy();
  });

  it.each([
    ['WebSocket', 'Update'],
    ['WebSocket', 'Manifest'],
    ['sibling tab', 'Update'],
    ['sibling tab', 'Manifest'],
  ])('preserves the branch and unsent edits after a versionless %s %s', async (transport, kind) => {
    const protocol = jest.requireActual<typeof import('@/application/services/js-services/sync-protocol')>(
      '@/application/services/js-services/sync-protocol'
    );

    mockedHandleMessage.mockImplementation(protocol.handleMessage);
    const ws = { ...createWs(), readyState: WebSocket.OPEN } as AppflowyWebSocketType;
    const bc = createBroadcastChannel();
    const objectId = '44444444-4444-4444-8444-444444444445';
    const version = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b110';
    const doc = createDoc(objectId) as YDoc;
    const server = createDoc(objectId);
    const peer = createDoc(objectId);
    const destroyed = jest.fn();

    doc.on('destroy', destroyed);
    doc.version = version;
    doc.getText('body').insert(0, 'synced');
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc));
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
    server.getMap('remote').set('accepted', true);
    peer.getMap('remote').set('unaccepted-peer-edit', true);
    const incoming = transport === 'WebSocket' ? server : peer;
    const send = ws.sendMessage as jest.Mock;
    const outbox = jest.requireMock('@/application/sync-outbox');
    let canDrain = false;

    outbox.__reset();
    outbox.deleteOutboxByObjectId.mockClear();
    outbox.configureDrain({ send, isReady: () => canDrain });
    const { result, rerender, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    try {
      act(() => {
        result.current.registerSyncContext({ doc, collabType: Types.Document });
        doc.getText('body').insert(doc.getText('body').length, ' unsent before');
      });
      const message = {
        objectId,
        collabType: Types.Document,
        ...(kind === 'Update'
          ? { update: { flags: 0, payload: Y.encodeStateAsUpdate(incoming) } }
          : { syncRequest: { stateVector: Y.encodeStateVector(incoming) } }),
      };

      act(() => {
        if (transport === 'WebSocket') {
          ws.lastMessage = { collabMessage: message } as AppflowyWebSocketType['lastMessage'];
        } else {
          bc.lastBroadcastMessage = { collabMessage: message } as BroadcastChannelType['lastBroadcastMessage'];
        }

        rerender();
      });

      // A subsequent authoritative frame is a queue barrier: it must be handled after the
      // versionless frame, even if that frame came from an unaccepted sibling-tab branch.
      const authoritative = {
        objectId, collabType: Types.Document,
        update: { flags: 0, version, payload: Y.encodeStateAsUpdate(server) },
      };

      act(() => {
        ws.lastMessage = { collabMessage: authoritative } as AppflowyWebSocketType['lastMessage'];
        rerender();
      });
      await waitFor(() => expect(mockedHandleMessage).toHaveBeenCalledWith(expect.anything(), authoritative));

      expect(mockedOpenCollabDB).not.toHaveBeenCalled();
      expect(outbox.deleteOutboxByObjectId).not.toHaveBeenCalled();
      expect(destroyed).not.toHaveBeenCalled();
      expect(doc.version).toBe(version);
      expect(doc.getText('body').toString()).toBe('synced unsent before');
      expect(doc.getMap('remote').get('accepted')).toBe(true);
      expect(doc.getMap('remote').has('unaccepted-peer-edit')).toBe(false);
      if (transport === 'WebSocket') {
        expect(mockedHandleMessage).toHaveBeenCalledWith(expect.anything(), message);
      } else {
        expect(mockedHandleMessage).not.toHaveBeenCalledWith(expect.anything(), message, false);
      }

      send.mockClear();
      act(() => { doc.getText('body').insert(doc.getText('body').length, ' and after'); });
      canDrain = true;
      await act(async () => { await result.current.flushAllSync(); });
      const uploads = send.mock.calls.filter(([sent]) => sent.collabMessage?.update);

      expect(uploads.length).toBeGreaterThanOrEqual(2);
      for (const [sent] of uploads) {
        expect(sent.collabMessage.update.version).toBe(version);
        Y.applyUpdate(server, sent.collabMessage.update.payload);
      }

      expect(server.getText('body').toString()).toBe('synced unsent before and after');
      expect(server.store.pendingStructs).toBeNull();
    } finally {
      unmount();
      outbox.clearDrainConfig();
      doc.destroy();
      server.destroy();
      peer.destroy();
    }
  });

  it('resets unknown local version on sync request with known remote version', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const objectId = '55555555-5555-4555-8555-555555555555';
    const incomingVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b011';
    const doc = createDoc(objectId) as Y.Doc & { version?: string };
    const nextDoc = createDoc(objectId) as Y.Doc & { version?: string };
    nextDoc.version = incomingVersion;
    mockedOpenCollabDB.mockResolvedValueOnce(nextDoc as Y.Doc);
    const { result, rerender, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    const message = {
      objectId,
      collabType: Types.Document,
      syncRequest: {
        version: incomingVersion,
      },
    };

    act(() => {
      ws.lastMessage = { collabMessage: message } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });

    await waitFor(() => {
      expect(mockedOpenCollabDB).toHaveBeenCalledTimes(1);
    });

    expect(mockedOpenCollabDB).toHaveBeenCalledWith(objectId, {
      expectedVersion: incomingVersion,
      currentUser: undefined,
    });
    expect(doc.version).toBeUndefined();

    unmount();
    doc.destroy();
    nextDoc.destroy();
  });

  it('resets unknown local version on update with known remote version', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const objectId = '55555555-5555-4555-8555-555555555556';
    const incomingVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b012';
    const doc = createDoc(objectId) as Y.Doc & { version?: string };
    const nextDoc = createDoc(objectId) as Y.Doc & { version?: string };
    nextDoc.version = incomingVersion;
    mockedOpenCollabDB.mockResolvedValueOnce(nextDoc as Y.Doc);
    const { result, rerender, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    const message = {
      objectId,
      collabType: Types.Document,
      update: {
        version: incomingVersion,
      },
    };

    act(() => {
      ws.lastMessage = { collabMessage: message } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });

    await waitFor(() => {
      expect(mockedOpenCollabDB).toHaveBeenCalledTimes(1);
    });

    expect(mockedOpenCollabDB).toHaveBeenCalledWith(objectId, {
      expectedVersion: incomingVersion,
      currentUser: undefined,
    });
    expect(doc.version).toBeUndefined();

    unmount();
    doc.destroy();
    nextDoc.destroy();
  });

  it('reopens a DatabaseRow version reset through shared row storage', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const eventEmitter = new EventEmitter();
    const emitSpy = jest.spyOn(eventEmitter, 'emit');
    const objectId = '56565656-5656-4656-8656-565656565656';
    const incomingVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b013';
    const doc = createDoc(objectId) as Y.Doc & { version?: string };
    const nextDoc = createDoc(objectId) as Y.Doc & { version?: string };
    const provider = { destroy: jest.fn().mockResolvedValue(undefined) };

    nextDoc.version = incomingVersion;
    mockedOpenRowCollabDBWithProvider.mockResolvedValueOnce({ doc: nextDoc, provider } as never);

    const { result, rerender, unmount } = renderHook(() => useSync(ws, bc, eventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.DatabaseRow });
      result.current.registerSyncContext({ doc, collabType: Types.DatabaseRow });
    });

    act(() => {
      ws.lastMessage = {
        collabMessage: {
          objectId,
          collabType: Types.DatabaseRow,
          update: { version: incomingVersion },
        },
      } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });

    await waitFor(() => {
      expect(mockedOpenRowCollabDBWithProvider).toHaveBeenCalledWith(objectId, {
        expectedVersion: incomingVersion,
        currentUser: undefined,
      });
    });
    expect(mockedOpenCollabDB).not.toHaveBeenCalled();
    expect(mockedInvalidateDatabaseRowDocSeed).toHaveBeenCalledWith(objectId);
    expect(mockedInvalidateDatabaseRowDocSeed.mock.invocationCallOrder[0]).toBeLessThan(
      mockedOpenRowCollabDBWithProvider.mock.invocationCallOrder[0]
    );
    await waitFor(() => {
      expect(emitSpy).toHaveBeenCalledWith(
        APP_EVENTS.COLLAB_DOC_RESET,
        expect.objectContaining({ objectId, doc: nextDoc })
      );
    });
    expect(getCachedRowDoc(`database-id_rows_${objectId}`)).toBe(nextDoc);

    act(() => {
      result.current.scheduleDeferredCleanup(objectId, 0);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(result.current.rebindSyncContext(objectId)).toBe(nextDoc);

    unmount();
    doc.destroy();
    nextDoc.destroy();
  });

  it('processes versioned updates sequentially during reset handling', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const objectId = '66666666-6666-4666-8666-666666666666';
    const oldVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b001';
    const supersededVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b002';
    const latestVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b003';
    const doc = createDoc(objectId) as Y.Doc & { version?: string };
    doc.version = oldVersion;
    const nextDocForSuperseded = createDoc(objectId) as Y.Doc & { version?: string };
    nextDocForSuperseded.version = supersededVersion;
    const nextDocForLatest = createDoc(objectId) as Y.Doc & { version?: string };
    nextDocForLatest.version = latestVersion;
    const firstResetOpen = createDeferred<Y.Doc>();
    const secondResetOpen = createDeferred<Y.Doc>();

    mockedOpenCollabDB
      .mockImplementationOnce(() => firstResetOpen.promise as Promise<Y.Doc>)
      .mockImplementationOnce(() => secondResetOpen.promise as Promise<Y.Doc>);

    const { result, rerender, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    const supersededMessage = {
      objectId,
      collabType: Types.Document,
      update: {
        version: supersededVersion,
      },
    };
    const latestMessage = {
      objectId,
      collabType: Types.Document,
      update: {
        version: latestVersion,
      },
    };

    act(() => {
      ws.lastMessage = { collabMessage: supersededMessage } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });
    act(() => {
      ws.lastMessage = { collabMessage: latestMessage } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });

    await act(async () => {
      firstResetOpen.resolve(nextDocForSuperseded);
      await Promise.resolve();
    });
    await act(async () => {
      secondResetOpen.resolve(nextDocForLatest);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockedHandleMessage).toHaveBeenCalledTimes(2);
    });

    expect(mockedHandleMessage.mock.calls[0]?.[1]).toBe(supersededMessage);
    expect(mockedHandleMessage.mock.calls[1]?.[1]).toBe(latestMessage);

    unmount();
    doc.destroy();
    nextDocForSuperseded.destroy();
    nextDocForLatest.destroy();
  });

  it('does not block other object updates when one object reset is pending', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const objectIdA = '77777777-7777-4777-8777-777777777777';
    const objectIdB = '88888888-8888-4888-8888-888888888888';
    const oldVersionA = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b101';
    const nextVersionA = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b102';
    const versionB = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b103';
    const docA = createDoc(objectIdA) as Y.Doc & { version?: string };
    const docB = createDoc(objectIdB) as Y.Doc & { version?: string };
    const nextDocA = createDoc(objectIdA) as Y.Doc & { version?: string };
    const deferredOpen = createDeferred<Y.Doc>();
    docA.version = oldVersionA;
    docB.version = versionB;
    nextDocA.version = nextVersionA;

    mockedOpenCollabDB.mockImplementationOnce(() => deferredOpen.promise as Promise<Y.Doc>);

    const { result, rerender, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc: docA, collabType: Types.Document });
      result.current.registerSyncContext({ doc: docB, collabType: Types.Document });
    });

    const resetMessageForA = {
      objectId: objectIdA,
      collabType: Types.Document,
      update: {
        version: nextVersionA,
      },
    };
    const messageForB = {
      objectId: objectIdB,
      collabType: Types.Document,
      update: {
        version: versionB,
      },
    };

    act(() => {
      ws.lastMessage = { collabMessage: resetMessageForA } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });
    act(() => {
      ws.lastMessage = { collabMessage: messageForB } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });

    await waitFor(() => {
      expect(mockedHandleMessage).toHaveBeenCalledTimes(1);
    });

    expect(mockedHandleMessage.mock.calls[0]?.[1]).toBe(messageForB);

    await act(async () => {
      deferredOpen.resolve(nextDocA);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockedHandleMessage).toHaveBeenCalledTimes(2);
    });

    expect(mockedHandleMessage.mock.calls[1]?.[1]).toBe(resetMessageForA);

    unmount();
    docA.destroy();
    docB.destroy();
    nextDocA.destroy();
  });
});

describe('useSync notifications', () => {
  beforeEach(() => {
    jest.useRealTimers();
    resetCommonMocks();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('forwards websocket workspace notifications to app events', () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const eventEmitter = new EventEmitter();
    const emitSpy = jest.spyOn(eventEmitter, 'emit');
    const notification = {
      profileChange: { uid: '1' },
      permissionChanged: { objectId: 'obj-1' },
      sectionChanged: { changed: true },
      shareViewsChanged: { viewId: 'view-1' },
      mentionablePersonListChanged: { count: 1 },
      serverLimit: { limit: 'x' },
      workspaceMemberProfileChanged: { uid: '2' },
      folderChanged: { id: 'folder' },
      folderViewChanged: { id: 'view' },
      inboxNotification: { id: 'notif-1', type: 'mention', metadataJson: '{}', createdAt: 1 },
      meetingHistoryChanged: { workspaceId: defaultWorkspaceId },
      upcomingEventsChanged: { workspaceId: defaultWorkspaceId, connectionId: 'account', calendarId: 'work', eventsJson: '[]' },
      commentChanged: { workspaceId: defaultWorkspaceId, viewId: 'view-1' },
    };
    const { rerender } = renderHook(() => useSync(ws, bc, eventEmitter, defaultWorkspaceId));

    act(() => {
      ws.lastMessage = { notification } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });

    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.USER_PROFILE_CHANGED, notification.profileChange);
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.PERMISSION_CHANGED, notification.permissionChanged);
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.SECTION_CHANGED, notification.sectionChanged);
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.SHARE_VIEWS_CHANGED, notification.shareViewsChanged);
    expect(emitSpy).toHaveBeenCalledWith(
      APP_EVENTS.MENTIONABLE_PERSON_LIST_CHANGED,
      notification.mentionablePersonListChanged
    );
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.SERVER_LIMIT_CHANGED, notification.serverLimit);
    expect(emitSpy).toHaveBeenCalledWith(
      APP_EVENTS.WORKSPACE_MEMBER_PROFILE_CHANGED,
      notification.workspaceMemberProfileChanged
    );
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.FOLDER_OUTLINE_CHANGED, notification.folderChanged);
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.FOLDER_VIEW_CHANGED, notification.folderViewChanged);
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.INBOX_NOTIFICATION, notification.inboxNotification);
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.INLINE_COMMENT_CHANGED, notification.commentChanged);
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.MEETING_HISTORY_CHANGED, defaultWorkspaceId);
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.UPCOMING_EVENTS_CHANGED, {
      workspaceId: defaultWorkspaceId, connectionId: 'account', calendarId: 'work', eventsJson: '[]',
    });
  });

  it('forwards broadcast workspace notifications to app events', () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const eventEmitter = new EventEmitter();
    const emitSpy = jest.spyOn(eventEmitter, 'emit');
    const notification = {
      profileChange: { uid: '1' },
      folderChanged: { id: 'folder' },
      folderViewChanged: { id: 'view' },
      inboxNotification: { id: 'notif-2', type: 'page_shared', metadataJson: '{}', createdAt: 2 },
      meetingHistoryChanged: { workspaceId: defaultWorkspaceId },
      upcomingEventsChanged: { workspaceId: defaultWorkspaceId, connectionId: 'account', calendarId: 'work', eventsJson: '[]' },
      commentChanged: { workspaceId: defaultWorkspaceId, viewId: 'view-2' },
    };
    const { rerender } = renderHook(() => useSync(ws, bc, eventEmitter, defaultWorkspaceId));

    act(() => {
      bc.lastBroadcastMessage = { notification } as BroadcastChannelType['lastBroadcastMessage'];
      rerender();
    });

    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.USER_PROFILE_CHANGED, notification.profileChange);
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.FOLDER_OUTLINE_CHANGED, notification.folderChanged);
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.FOLDER_VIEW_CHANGED, notification.folderViewChanged);
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.INBOX_NOTIFICATION, notification.inboxNotification);
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.INLINE_COMMENT_CHANGED, notification.commentChanged);
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.MEETING_HISTORY_CHANGED, defaultWorkspaceId);
    expect(emitSpy).toHaveBeenCalledWith(APP_EVENTS.UPCOMING_EVENTS_CHANGED, {
      workspaceId: defaultWorkspaceId, connectionId: 'account', calendarId: 'work', eventsJson: '[]',
    });
  });
});

describe('useSync public API', () => {
  beforeEach(() => {
    jest.useRealTimers();
    resetCommonMocks();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('throws when registering a doc with invalid guid', () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const doc = createDoc('not-a-uuid');
    const { result } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    expect(() => {
      act(() => {
        result.current.registerSyncContext({ doc, collabType: Types.Document });
      });
    }).toThrow('Invalid Y.Doc guid');
  });

  it('registers a hash-derived REST ID only for database rows', () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const doc = createDoc('18b77f7b-59ce-e85c-55bf-dd57f32db171');
    const { result } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    expect(() => result.current.registerSyncContext({ doc, collabType: Types.Document })).toThrow('Invalid Y.Doc guid');
    expect(result.current.registerSyncContext({ doc, collabType: Types.DatabaseRow }).doc).toBe(doc);
  });

  it('replaces stale sync context when same guid is re-registered with different doc instance', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const guid = '99999999-9999-4999-8999-999999999999';
    const docA = createDoc(guid) as Y.Doc & { version?: string };
    const docB = createDoc(guid) as Y.Doc & { version?: string };
    docA.version = undefined;
    docB.version = undefined;
    const { result, rerender } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc: docA, collabType: Types.Document });
      result.current.registerSyncContext({ doc: docB, collabType: Types.Document });
    });

    const message = {
      objectId: guid,
      collabType: Types.Document,
      update: {},
    };

    act(() => {
      ws.lastMessage = { collabMessage: message } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });

    await waitFor(() => {
      expect(mockedHandleMessage).toHaveBeenCalledTimes(1);
    });

    expect(mockedHandleMessage.mock.calls[0]?.[0]?.doc).toBe(docB);
  });

  it('flushAllSync drains pending outbox updates for all registered contexts', async () => {
    const outboxMock = jest.requireMock('@/application/sync-outbox');

    outboxMock.__reset();

    const ws = createWs();
    const bc = createBroadcastChannel();
    const docA = createDoc('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    const docB = createDoc('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    const sendMessage = ws.sendMessage as jest.Mock;
    const { result } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    outboxMock.configureDrain({
      send: (message: unknown) => sendMessage(message),
      isReady: () => true,
    });

    act(() => {
      result.current.registerSyncContext({ doc: docA, collabType: Types.Document });
      result.current.registerSyncContext({ doc: docB, collabType: Types.Document });
    });
    sendMessage.mockClear();

    act(() => {
      docA.getMap('root').set('a', 1);
      docB.getMap('root').set('b', 2);
    });

    await act(async () => {
      await result.current.flushAllSync();
    });

    const updateCalls = sendMessage.mock.calls.filter((call) => call[0]?.collabMessage?.update);

    expect(updateCalls).toHaveLength(2);
    expect(updateCalls.map((call) => call[0].collabMessage.objectId).sort()).toEqual([docA.guid, docB.guid].sort());

    outboxMock.clearDrainConfig();
  });

  it('background syncs dirty registered docs over HTTP while websocket is reconnecting', async () => {
    jest.useFakeTimers();
    mockedCollabFullSyncBatch.mockImplementation(acknowledgeHttpBatch);

    try {
      const ws = {
        ...createWs(),
        readyState: 0,
      } as AppflowyWebSocketType;
      const bc = createBroadcastChannel();
      const docA = createDoc('abababab-aaaa-4aaa-8aaa-abababababab');
      const docB = createDoc('bcbcbcbc-bbbb-4bbb-8bbb-bcbcbcbcbcbc');
      const { result, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

      act(() => {
        result.current.registerSyncContext({ doc: docA, collabType: Types.Document });
        result.current.registerSyncContext({ doc: docB, collabType: Types.Document });
      });

      act(() => {
        docA.getMap('root').set('dirty', true);
      });

      expect(mockedCollabFullSyncBatch).not.toHaveBeenCalled();

      await act(async () => {
        jest.advanceTimersByTime(5_000);
        await flushPromises();
      });

      expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(1);
      const [workspaceId, items] = mockedCollabFullSyncBatch.mock.calls[0]!;

      expect(workspaceId).toBe(defaultWorkspaceId);
      expect(items).toHaveLength(1);
      expect(items[0]).toEqual(
        expect.objectContaining({
          objectId: docA.guid,
          collabType: Types.Document,
          stateVector: expect.any(Uint8Array),
          docState: expect.any(Uint8Array),
        })
      );

      unmount();
      docA.destroy();
      docB.destroy();
    } finally {
      jest.runOnlyPendingTimers();
      jest.useRealTimers();
    }
  });

  it('retains a released database through a delayed HTTP fallback and retires it after the latest edit uploads', async () => {
    jest.useFakeTimers();
    const database = createDoc('abababab-aaaa-4aaa-8aaa-abababababab');
    const other = createDoc('bcbcbcbc-bbbb-4bbb-8bbb-bcbcbcbcbcbc');
    const server = new Y.Doc();
    const socket = createWs();
    const bc = createBroadcastChannel();
    const { result, rerender, unmount } = renderHook(({ readyState }) =>
      useSync({ ...socket, readyState }, bc, defaultEventEmitter, defaultWorkspaceId), { initialProps: { readyState: 0 } });
    let finishUpload!: () => void;

    mockedCollabFullSyncBatch.mockImplementation(async (_workspace, items) => {
      const item = items.find((it) => it.objectId === database.guid)!;

      Y.applyUpdate(server, item.docState);
      return acknowledgeHttpBatch(_workspace, items);
    });
    mockedCollabFullSyncBatch.mockImplementationOnce(async (_workspace, items) => {
      const item = items.find((it) => it.objectId === database.guid)!;

      Y.applyUpdate(server, item.docState);
      await new Promise<void>((resolve) => { finishUpload = resolve; });
      return acknowledgeHttpBatch(_workspace, items);
    });
    try {
      act(() => {
        result.current.registerSyncContext({ doc: database, collabType: Types.Database });
        result.current.registerSyncContext({ doc: other, collabType: Types.Document });
        database.getMap('rows').set('restored', true);
        result.current.scheduleDeferredCleanup(database.guid);
        jest.advanceTimersByTime(4_000);
        other.getText('body').insert(0, 'a');
        jest.advanceTimersByTime(4_000);
        other.getText('body').insert(0, 'b');
      });
      // The socket briefly reopens as the cleanup grace period expires, without a manifest.
      rerender({ readyState: 1 });
      act(() => { jest.advanceTimersByTime(3_000); });
      rerender({ readyState: 0 });
      expect(result.current.rebindSyncContext(database.guid)).toBe(database);
      expect(mockedCollabFullSyncBatch).not.toHaveBeenCalled();
      await act(async () => { await jest.advanceTimersByTimeAsync(5_000); });
      expect(server.getMap('rows').get('restored')).toBe(true);

      // A later local mutation must survive the first upload's eventual success.
      act(() => { database.getMap('rows').set('second', true); });
      await act(async () => { finishUpload(); await flushPromises(); });
      await act(async () => { await jest.advanceTimersByTimeAsync(4_000); });
      expect(result.current.rebindSyncContext(database.guid)).toBe(database);
      await act(async () => { await jest.advanceTimersByTimeAsync(1_000); });
      expect(server.getMap('rows').get('second')).toBe(true);
      await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
      expect(result.current.rebindSyncContext(database.guid)).toBeUndefined();
      expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(2);
    } finally {
      unmount();
      database.destroy();
      other.destroy();
      server.destroy();
      jest.useRealTimers();
    }
  });

  it('pauses background HTTP sync for 10 minutes after the server stays rate-limited', async () => {
    jest.useFakeTimers();
    // Pin jitter to 0 so withRetry waits exactly the server's Retry-After (1s).
    const randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0);
    const rateLimited = Object.assign(new Error('Batch sync rate-limited (429)'), {
      code: 429,
      retryAfterSecs: 1,
    });

    mockedCollabFullSyncBatch.mockRejectedValue(rateLimited);

    try {
      const ws = {
        ...createWs(),
        readyState: 0,
      } as AppflowyWebSocketType;
      const bc = createBroadcastChannel();
      const doc = createDoc('dededede-2222-4222-8222-dededededede');
      const { result, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

      act(() => {
        result.current.registerSyncContext({ doc, collabType: Types.Document });
        doc.getMap('root').set('dirty', true);
      });

      // First cycle fires after the 5s debounce.
      await act(async () => {
        jest.advanceTimersByTime(5_000);
        await flushPromises();
      });
      expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(1);

      // withRetry honours Retry-After for its 3 in-cycle retries.
      for (let i = 0; i < 3; i++) {
        await act(async () => {
          jest.advanceTimersByTime(1_000);
          await flushPromises();
        });
      }

      expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(4);

      // The loop is now paused: the regular 5s cadence must stay quiet.
      await act(async () => {
        jest.advanceTimersByTime(60_000);
        await flushPromises();
      });
      expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(4);

      // Editing during the pause marks the doc dirty but must NOT bypass it.
      act(() => {
        doc.getMap('root').set('dirty-again', true);
      });
      await act(async () => {
        jest.advanceTimersByTime(60_000);
        await flushPromises();
      });
      expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(4);

      // After the 10-minute busy pause the loop resumes for the still-dirty doc.
      await act(async () => {
        jest.advanceTimersByTime(10 * 60 * 1000);
        await flushPromises();
      });
      expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(5);

      unmount();
      doc.destroy();
    } finally {
      randomSpy.mockRestore();
      jest.runOnlyPendingTimers();
      jest.useRealTimers();
    }
  });

  it('keeps failed dirty docs after a rate-limit pause without another local edit', async () => {
    jest.useFakeTimers();
    // Pin jitter to 0 so withRetry waits exactly the server's Retry-After (1s).
    const randomSpy = jest.spyOn(Math, 'random').mockReturnValue(0);
    const rateLimited = Object.assign(new Error('Batch sync rate-limited (429)'), {
      code: 429,
      retryAfterSecs: 1,
    });

    mockedCollabFullSyncBatch.mockRejectedValue(rateLimited);

    try {
      const ws = {
        ...createWs(),
        readyState: 0,
      } as AppflowyWebSocketType;
      const bc = createBroadcastChannel();
      const doc = createDoc('efefefef-3333-4333-8333-efefefefefef');
      const { result, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

      act(() => {
        result.current.registerSyncContext({ doc, collabType: Types.Document });
        doc.getMap('root').set('dirty', true);
      });

      await act(async () => {
        jest.advanceTimersByTime(5_000);
        await flushPromises();
      });
      expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(1);

      for (let i = 0; i < 3; i++) {
        await act(async () => {
          jest.advanceTimersByTime(1_000);
          await flushPromises();
        });
      }

      expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(4);

      await act(async () => {
        jest.advanceTimersByTime(10 * 60 * 1000);
        await flushPromises();
      });

      expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(5);
      expect(mockedCollabFullSyncBatch.mock.calls[4]?.[1]).toEqual([
        expect.objectContaining({
          objectId: doc.guid,
          collabType: Types.Document,
        }),
      ]);

      unmount();
      doc.destroy();
    } finally {
      randomSpy.mockRestore();
      jest.runOnlyPendingTimers();
      jest.useRealTimers();
    }
  });

  it('keeps dirty docs for HTTP fallback when websocket opens before outbox drains and closes again', async () => {
    jest.useFakeTimers();
    mockedCollabFullSyncBatch.mockImplementation(acknowledgeHttpBatch);
    const outboxMock = jest.requireMock('@/application/sync-outbox');

    outboxMock.waitForDrain.mockResolvedValueOnce(false);

    try {
      const ws = {
        ...createWs(),
        readyState: 0,
      } as AppflowyWebSocketType;
      const bc = createBroadcastChannel();
      const doc = createDoc('cdcdcdcd-1111-4111-8111-cdcdcdcdcdcd');
      const { result, rerender, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

      act(() => {
        result.current.registerSyncContext({ doc, collabType: Types.Document });
        doc.getMap('root').set('dirty', true);
      });

      act(() => {
        ws.readyState = 1;
        rerender();
      });

      await act(async () => {
        await flushPromises();
      });

      act(() => {
        ws.readyState = 0;
        rerender();
      });

      await act(async () => {
        jest.advanceTimersByTime(5_000);
        await flushPromises();
      });

      expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(1);
      expect(mockedCollabFullSyncBatch.mock.calls[0]?.[1]).toEqual([
        expect.objectContaining({
          objectId: doc.guid,
          collabType: Types.Document,
        }),
      ]);

      unmount();
      doc.destroy();
    } finally {
      jest.runOnlyPendingTimers();
      jest.useRealTimers();
    }
  });

  it('background syncs recent open-window edits after websocket disconnects', async () => {
    jest.useFakeTimers();
    mockedCollabFullSyncBatch.mockImplementation(acknowledgeHttpBatch);

    try {
      const ws = {
        ...createWs(),
        readyState: 1,
      } as AppflowyWebSocketType;
      const bc = createBroadcastChannel();
      const doc = createDoc('cececece-2222-4222-8222-cececececece');
      const { result, rerender, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

      act(() => {
        result.current.registerSyncContext({ doc, collabType: Types.Document });
        doc.getMap('root').set('open-window-edit', true);
      });

      await act(async () => {
        jest.advanceTimersByTime(5_000);
        await flushPromises();
      });

      expect(mockedCollabFullSyncBatch).not.toHaveBeenCalled();

      act(() => {
        ws.readyState = 0;
        rerender();
      });

      await act(async () => {
        jest.advanceTimersByTime(5_000);
        await flushPromises();
      });

      expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(1);
      expect(mockedCollabFullSyncBatch.mock.calls[0]?.[1]).toEqual([
        expect.objectContaining({
          objectId: doc.guid,
          collabType: Types.Document,
        }),
      ]);

      unmount();
      doc.destroy();
    } finally {
      jest.runOnlyPendingTimers();
      jest.useRealTimers();
    }
  });

  it('clears recent dirty edits after websocket manifest sync', async () => {
    jest.useFakeTimers();
    mockedCollabFullSyncBatch.mockImplementation(acknowledgeHttpBatch);

    try {
      const ws = {
        ...createWs(),
        readyState: 1,
      } as AppflowyWebSocketType;
      const bc = createBroadcastChannel();
      const doc = createDoc('cfcfcfcf-3333-4333-8333-cfcfcfcfcfcf');
      const { result, rerender, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));
      let syncContext: { onManifestSync?: (objectId: string) => void } | undefined;

      act(() => {
        syncContext = result.current.registerSyncContext({ doc, collabType: Types.Document });
        doc.getMap('root').set('open-window-edit', true);
      });

      act(() => {
        syncContext?.onManifestSync?.(doc.guid);
        ws.readyState = 0;
        rerender();
      });

      await act(async () => {
        jest.advanceTimersByTime(5_000);
        await flushPromises();
      });

      expect(mockedCollabFullSyncBatch).not.toHaveBeenCalled();

      unmount();
      doc.destroy();
    } finally {
      jest.runOnlyPendingTimers();
      jest.useRealTimers();
    }
  });

  it.each([true, false])('retains HTTP fallback after manifest enqueue resolves %s without server coverage', async (persisted) => {
    jest.useFakeTimers();
    mockedCollabFullSyncBatch.mockImplementation(acknowledgeHttpBatch);
    const protocol = jest.requireActual<typeof import('@/application/services/js-services/sync-protocol')>(
      '@/application/services/js-services/sync-protocol'
    );
    const outbox = jest.requireMock('@/application/sync-outbox');
    const ws = { ...createWs(), readyState: WebSocket.OPEN } as AppflowyWebSocketType;
    const doc = createDoc('cfcfcfcf-4444-4444-8444-cfcfcfcfcfcf');
    const { result, rerender, unmount } = renderHook(() => useSync(ws, createBroadcastChannel(), defaultEventEmitter, defaultWorkspaceId));

    try {
      let context!: SyncContext;

      act(() => { context = result.current.registerSyncContext({ doc, collabType: Types.Document }); });
      doc.getMap('root').set('retained-edit', true);
      outbox.shouldRouteUpdateThroughOutbox.mockReturnValueOnce(true);
      outbox.enqueueOutboxUpdate.mockResolvedValueOnce(persisted);
      await act(async () => {
        protocol.handleMessage(context, { objectId: doc.guid, syncRequest: { stateVector: Uint8Array.of(0) } });
        await flushPromises();
      });
      act(() => { ws.readyState = WebSocket.CONNECTING; rerender(); });
      await act(async () => { await jest.advanceTimersByTimeAsync(5_000); });
      expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(1);
      expect(mockedCollabFullSyncBatch.mock.calls[0][1]).toEqual([
        expect.objectContaining({ objectId: doc.guid, docState: Y.encodeStateAsUpdate(doc) }),
      ]);
    } finally {
      unmount();
      doc.destroy();
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  });

  it('syncAllToServer sends one batch for all registered contexts', async () => {
    mockedCollabFullSyncBatch.mockImplementationOnce(acknowledgeHttpBatch);
    const ws = createWs();
    const bc = createBroadcastChannel();
    const docA = createDoc('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
    const docB = createDoc('dddddddd-dddd-4ddd-8ddd-dddddddddddd');
    const { result } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc: docA, collabType: Types.Document });
      result.current.registerSyncContext({ doc: docB, collabType: Types.DatabaseRow });
    });

    await act(async () => {
      await result.current.syncAllToServer(defaultWorkspaceId);
    });

    expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(1);
    const [workspaceId, items] = mockedCollabFullSyncBatch.mock.calls[0]!;

    expect(workspaceId).toBe(defaultWorkspaceId);
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.objectId).sort()).toEqual([docA.guid, docB.guid].sort());
    expect(items.every((item) => item.stateVector instanceof Uint8Array)).toBe(true);
    expect(items.every((item) => item.docState instanceof Uint8Array)).toBe(true);
  });

  it('syncAllToServer applies missing updates returned by HTTP full-sync', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const localDoc = createDoc('efefefef-1111-4111-8111-efefefefefef');
    const serverDoc = createDoc(localDoc.guid);
    const { result } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    serverDoc.getMap('root').set('server', 'value');
    const missingUpdate = Y.encodeStateAsUpdate(serverDoc, Y.encodeStateVector(localDoc));

    mockedCollabFullSyncBatch.mockResolvedValueOnce([
      {
        objectId: localDoc.guid,
        collabType: Types.Document,
        missingUpdate,
        serverStateVector: Y.encodeStateVector(serverDoc),
      },
    ]);

    act(() => {
      result.current.registerSyncContext({ doc: localDoc, collabType: Types.Document });
    });

    await act(async () => {
      await result.current.syncAllToServer(defaultWorkspaceId);
    });

    expect(localDoc.getMap('root').get('server')).toBe('value');
  });

  it('applies a slow HTTP result through the normal message path with the active version and RID', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const localDoc = createDoc('efefefef-2222-4222-8222-efefefefefef') as Y.Doc & { version?: string };
    const serverDoc = createDoc(localDoc.guid);
    const version = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b500';
    const messageId = { timestamp: 42, counter: 3 };
    const { result } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    localDoc.version = version;
    serverDoc.getMap('root').set('server', 'value');
    const missingUpdate = Y.encodeStateAsUpdate(serverDoc, Y.encodeStateVector(localDoc));

    act(() => {
      result.current.registerSyncContext({ doc: localDoc, collabType: Types.Document });
    });
    mockedHandleMessage.mockClear();

    await act(async () => {
      await result.current.applyHttpFullSyncResult({
        objectId: localDoc.guid,
        collabType: Types.Document,
        missingUpdate,
        serverStateVector: Y.encodeStateVector(serverDoc),
        messageId,
      });
    });

    expect(mockedHandleMessage).toHaveBeenCalledTimes(1);
    expect(mockedHandleMessage.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({
        objectId: localDoc.guid,
        collabType: Types.Document,
        update: expect.objectContaining({
          payload: missingUpdate,
          version,
          messageId,
        }),
      })
    );
  });

  it('syncAllToServer sends sync request when HTTP missing update has dependencies', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const sendMessage = ws.sendMessage as jest.Mock;
    const localDoc = createDoc('fafafafa-1111-4111-8111-fafafafafafa');
    const serverDoc = createDoc(localDoc.guid);
    const { result } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    serverDoc.getMap('root').set('first', 'server-first');
    const stateAfterFirstChange = Y.encodeStateVector(serverDoc);

    serverDoc.getMap('root').set('second', 'server-second');
    const dependentMissingUpdate = Y.encodeStateAsUpdate(serverDoc, stateAfterFirstChange);

    mockedCollabFullSyncBatch.mockResolvedValueOnce([
      {
        objectId: localDoc.guid,
        collabType: Types.Document,
        missingUpdate: dependentMissingUpdate,
        serverStateVector: Y.encodeStateVector(serverDoc),
      },
    ]);

    act(() => {
      result.current.registerSyncContext({ doc: localDoc, collabType: Types.Document });
    });
    sendMessage.mockClear();

    await act(async () => {
      await result.current.syncAllToServer(defaultWorkspaceId);
    });

    const syncRequestCalls = sendMessage.mock.calls.filter((call) => call[0]?.collabMessage?.syncRequest);

    expect(syncRequestCalls).toHaveLength(1);
    expect(syncRequestCalls[0]?.[0]).toEqual(
      expect.objectContaining({
        collabMessage: expect.objectContaining({
          objectId: localDoc.guid,
          collabType: Types.Document,
          syncRequest: expect.objectContaining({
            stateVector: expect.any(Uint8Array),
            lastMessageId: { timestamp: 0, counter: 0 },
          }),
        }),
      })
    );
  });

  it('syncAllToServer keeps newer dirty edits when HTTP missing update has dependencies', async () => {
    jest.useFakeTimers();
    const firstFullSync = createDeferred<Awaited<ReturnType<typeof httpApi.collabFullSyncBatch>>>();

    mockedCollabFullSyncBatch.mockImplementationOnce(() => firstFullSync.promise);
    mockedCollabFullSyncBatch.mockImplementation(acknowledgeHttpBatch);

    try {
      const ws = {
        ...createWs(),
        readyState: 1,
      } as AppflowyWebSocketType;
      const bc = createBroadcastChannel();
      const localDoc = createDoc('fbfbfbfb-1111-4111-8111-fbfbfbfbfbfb');
      const serverDoc = createDoc(localDoc.guid);
      const { result, rerender, unmount } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

      serverDoc.getMap('root').set('first', 'server-first');
      const stateAfterFirstChange = Y.encodeStateVector(serverDoc);

      serverDoc.getMap('root').set('second', 'server-second');
      const dependentMissingUpdate = Y.encodeStateAsUpdate(serverDoc, stateAfterFirstChange);

      act(() => {
        result.current.registerSyncContext({ doc: localDoc, collabType: Types.Document });
        localDoc.getMap('root').set('before-http', true);
      });

      let syncPromise!: Promise<void>;

      await act(async () => {
        syncPromise = result.current.syncAllToServer(defaultWorkspaceId);
        await flushPromises();
      });

      expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(1);

      act(() => {
        localDoc.getMap('root').set('during-http', true);
      });

      await act(async () => {
        firstFullSync.resolve([
          {
            objectId: localDoc.guid,
            collabType: Types.Document,
            missingUpdate: dependentMissingUpdate,
            serverStateVector: Y.encodeStateVector(serverDoc),
          },
        ]);
        await syncPromise;
      });

      act(() => {
        ws.readyState = 0;
        rerender();
      });

      await act(async () => {
        jest.advanceTimersByTime(5_000);
        await flushPromises();
      });

      expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(2);
      expect(mockedCollabFullSyncBatch.mock.calls[1]?.[1]).toEqual([
        expect.objectContaining({
          objectId: localDoc.guid,
          collabType: Types.Document,
        }),
      ]);

      unmount();
      localDoc.destroy();
    } finally {
      jest.runOnlyPendingTimers();
      jest.useRealTimers();
    }
  });

  it('syncAllToServer merges legacy row updates before encoding unregistered shared rows', async () => {
    mockedCollabFullSyncBatch.mockImplementationOnce(acknowledgeHttpBatch);
    const ws = createWs();
    const bc = createBroadcastChannel();
    const databaseId = 'abcabcab-1111-4111-8111-abcabcabcabc';
    const rowId = 'defdefde-2222-4222-8222-defdefdefdef';
    const rowKey = `${databaseId}_rows_${rowId}`;
    const databaseDoc = createDatabaseDocWithRows(databaseId, [rowId]);
    const sharedRowDoc = createDatabaseRowDoc(rowId, databaseId, { 'server-field': 'server-value' });
    const legacyRowDoc = createDatabaseRowDoc(rowId, databaseId, { 'legacy-field': 'legacy-value' });
    const sharedProvider = { destroy: jest.fn().mockResolvedValue(undefined) };
    const legacyProvider = { destroy: jest.fn().mockResolvedValue(undefined) };
    const { result } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    mockedListCollabIndexedDBNames.mockResolvedValueOnce(new Set([rowKey]));
    mockedOpenRowCollabDBWithProvider.mockResolvedValueOnce({
      doc: sharedRowDoc,
      provider: sharedProvider,
    } as never);
    mockedOpenCollabDBWithProvider.mockResolvedValueOnce({
      doc: legacyRowDoc,
      provider: legacyProvider,
    } as never);

    act(() => {
      result.current.registerSyncContext({ doc: databaseDoc, collabType: Types.Database });
    });

    await act(async () => {
      await result.current.syncAllToServer(defaultWorkspaceId);
    });

    const [, items] = mockedCollabFullSyncBatch.mock.calls[0]!;
    const rowItem = items.find((item) => item.objectId === rowId);
    const encodedRowDoc = createDoc(rowId);

    expect(rowItem).toBeDefined();
    Y.applyUpdate(encodedRowDoc, rowItem!.docState);
    expect(getRowCellData(encodedRowDoc, 'server-field')).toBe('server-value');
    expect(getRowCellData(encodedRowDoc, 'legacy-field')).toBe('legacy-value');
    expect(sharedProvider.destroy).toHaveBeenCalledTimes(1);
    expect(legacyProvider.destroy).toHaveBeenCalledTimes(1);
    expect(sharedProvider.destroy.mock.invocationCallOrder[0]!).toBeGreaterThan(
      legacyProvider.destroy.mock.invocationCallOrder[0]!
    );
    expect(mockedCollabIndexedDBExists).not.toHaveBeenCalled();
  });

  it('syncAllToServer probes legacy row cache when IndexedDB enumeration is empty', async () => {
    mockedCollabFullSyncBatch.mockImplementationOnce(acknowledgeHttpBatch);
    mockedCollabIndexedDBExists.mockResolvedValueOnce(true);
    const ws = createWs();
    const bc = createBroadcastChannel();
    const databaseId = 'abcabcab-3333-4333-8333-abcabcabcabc';
    const rowId = 'defdefde-4444-4444-8444-defdefdefdef';
    const rowKey = `${databaseId}_rows_${rowId}`;
    const databaseDoc = createDatabaseDocWithRows(databaseId, [rowId]);
    const sharedRowDoc = createDatabaseRowDoc(rowId, databaseId, { 'server-field': 'server-value' });
    const legacyRowDoc = createDatabaseRowDoc(rowId, databaseId, { 'legacy-field': 'legacy-value' });
    const sharedProvider = { destroy: jest.fn().mockResolvedValue(undefined) };
    const legacyProvider = { destroy: jest.fn().mockResolvedValue(undefined) };
    const { result } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    mockedListCollabIndexedDBNames.mockResolvedValueOnce(new Set());
    mockedOpenRowCollabDBWithProvider.mockResolvedValueOnce({
      doc: sharedRowDoc,
      provider: sharedProvider,
    } as never);
    mockedOpenCollabDBWithProvider.mockResolvedValueOnce({
      doc: legacyRowDoc,
      provider: legacyProvider,
    } as never);

    act(() => {
      result.current.registerSyncContext({ doc: databaseDoc, collabType: Types.Database });
    });

    await act(async () => {
      await result.current.syncAllToServer(defaultWorkspaceId);
    });

    const [, items] = mockedCollabFullSyncBatch.mock.calls[0]!;
    const rowItem = items.find((item) => item.objectId === rowId);
    const encodedRowDoc = createDoc(rowId);

    expect(mockedCollabIndexedDBExists).toHaveBeenCalledWith(rowKey);
    expect(rowItem).toBeDefined();
    Y.applyUpdate(encodedRowDoc, rowItem!.docState);
    expect(getRowCellData(encodedRowDoc, 'server-field')).toBe('server-value');
    expect(getRowCellData(encodedRowDoc, 'legacy-field')).toBe('legacy-value');
    expect(sharedProvider.destroy.mock.invocationCallOrder[0]!).toBeGreaterThan(
      legacyProvider.destroy.mock.invocationCallOrder[0]!
    );
  });

  it('syncAllToServer tolerates batch API errors', async () => {
    mockedCollabFullSyncBatch.mockRejectedValueOnce({ code: 400, message: 'bad request' });
    const ws = createWs();
    const bc = createBroadcastChannel();
    const doc = createDoc('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
    const { result } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    await expect(result.current.syncAllToServer(defaultWorkspaceId)).resolves.toBeUndefined();
    expect(mockedCollabFullSyncBatch).toHaveBeenCalledTimes(1);
  });

  it('syncAllToServer never uploads this session\'s documents under another workspace', async () => {
    const warnSpy = jest.spyOn(Log, 'warn').mockImplementation(() => undefined);
    const ws = createWs();
    const bc = createBroadcastChannel();
    const doc = createDoc('ffffffff-ffff-4fff-8fff-ffffffffffff');
    const { result } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    await expect(result.current.syncAllToServer('other-workspace')).resolves.toBeUndefined();
    expect(mockedCollabFullSyncBatch).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('skipped full upload'), expect.objectContaining({
      workspaceId: 'other-workspace', sessionWorkspaceId: defaultWorkspaceId,
    }));
    warnSpy.mockRestore();
  });
});

describe('useSync queue guards and dedupe', () => {
  beforeEach(() => {
    jest.useRealTimers();
    resetCommonMocks();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('deduplicates websocket message processing by reference', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const doc = createDoc('f1111111-1111-4111-8111-111111111111') as Y.Doc & { version?: string };
    const version = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b301';
    doc.version = version;
    const message = {
      objectId: doc.guid,
      collabType: Types.Document,
      update: { version },
    };
    const { result, rerender } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
      ws.lastMessage = { collabMessage: message } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });
    await waitFor(() => expect(mockedHandleMessage).toHaveBeenCalledTimes(1));

    act(() => {
      ws.lastMessage = { collabMessage: message } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });

    await waitFor(() => expect(mockedHandleMessage).toHaveBeenCalledTimes(1));
  });

  it('deduplicates broadcast message processing by reference', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const doc = createDoc('f2222222-2222-4222-8222-222222222222') as Y.Doc & { version?: string };
    const version = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b302';
    doc.version = version;
    const message = {
      objectId: doc.guid,
      collabType: Types.Document,
      update: { version },
    };
    const { result, rerender } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
      bc.lastBroadcastMessage = { collabMessage: message } as BroadcastChannelType['lastBroadcastMessage'];
      rerender();
    });
    await waitFor(() => expect(mockedHandleMessage).toHaveBeenCalledTimes(1));

    act(() => {
      bc.lastBroadcastMessage = { collabMessage: message } as BroadcastChannelType['lastBroadcastMessage'];
      rerender();
    });

    await waitFor(() => expect(mockedHandleMessage).toHaveBeenCalledTimes(1));
  });

  it('applies every sibling-tab collab message of a burst in arrival order', async () => {
    type BroadcastMessage = NonNullable<BroadcastChannelType['lastBroadcastMessage']>;
    let deliver: ((message: BroadcastMessage) => void) | undefined;
    const ws = createWs();
    const bc = {
      ...createBroadcastChannel(),
      subscribeCollabMessages: jest.fn((listener: (message: BroadcastMessage) => void) => {
        deliver = listener;
        return () => {
          deliver = undefined;
        };
      }),
    } as unknown as BroadcastChannelType;
    const doc = createDoc('f3333333-3333-4333-8333-333333333333') as Y.Doc & { version?: string };
    const version = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b303';

    doc.version = version;
    const { result } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });
    const keystrokes = [1, 2, 3].map((clock) => ({
      objectId: doc.guid,
      collabType: Types.Document,
      update: { version, payload: new Uint8Array([clock]) },
    }));

    // Several frames can arrive before React renders. Losing one would leave Yjs
    // holding every later update from that tab as pending.
    act(() => {
      keystrokes.forEach((collabMessage) => deliver!({ collabMessage } as BroadcastMessage));
    });

    await waitFor(() => expect(mockedHandleMessage).toHaveBeenCalledTimes(3));
    expect(mockedHandleMessage.mock.calls.map((call) => call[1])).toEqual(keystrokes);
  });

  it('skips queueing messages that do not have objectId', async () => {
    const warnSpy = jest.spyOn(Log, 'warn').mockImplementation(() => undefined);
    const ws = createWs();
    const bc = createBroadcastChannel();
    const { rerender } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      ws.lastMessage = {
        collabMessage: {
          collabType: Types.Document,
          update: {},
        },
      } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });

    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalledWith(
        'Received collab message without objectId; skipped queueing',
        expect.objectContaining({ collabType: Types.Document })
      );
    });
    expect(mockedHandleMessage).not.toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it('continues processing queued messages after one apply throws', async () => {
    const errorSpy = jest.spyOn(Log, 'error').mockImplementation(() => undefined);
    const ws = createWs();
    const bc = createBroadcastChannel();
    const doc = createDoc('f3333333-3333-4333-8333-333333333333') as Y.Doc & { version?: string };
    const version = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b303';
    doc.version = version;
    mockedHandleMessage
      .mockImplementationOnce(() => {
        throw new Error('first apply failed');
      })
      .mockImplementation(() => undefined);
    const { result, rerender } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    const message1 = {
      objectId: doc.guid,
      collabType: Types.Document,
      update: { version },
    };
    const message2 = {
      objectId: doc.guid,
      collabType: Types.Document,
      update: { version, messageId: { timestamp: Date.now(), counter: 1 } },
    };

    act(() => {
      ws.lastMessage = { collabMessage: message1 } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });
    act(() => {
      ws.lastMessage = { collabMessage: message2 } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });

    await waitFor(() => {
      expect(mockedHandleMessage).toHaveBeenCalledTimes(2);
    });
    expect(errorSpy).toHaveBeenCalled();

    errorSpy.mockRestore();
  });
});

describe('useSync revertCollabVersion', () => {
  beforeEach(() => {
    jest.useRealTimers();
    resetCommonMocks();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('throws when sync context or active workspace is unavailable', async () => {
    const ws = createWs();
    const bc = createBroadcastChannel();
    const { result } = renderHook(() => useSync(ws, bc, defaultEventEmitter, defaultWorkspaceId));

    await expect(result.current.revertCollabVersion('missing', '018f2f9e-3f04-7c8d-8a2e-8df6dff4b401')).rejects.toThrow(
      'Unable to restore version: sync context is unavailable'
    );
  });

  it('reverts successfully with explicit workspace id and emits reset event', async () => {
    const user = createUser('workspace-from-user');
    mockedUseCurrentUserOptional.mockReturnValue(user);
    const ws = createWs();
    const bc = createBroadcastChannel();
    const eventEmitter = new EventEmitter();
    const emitSpy = jest.spyOn(eventEmitter, 'emit');
    const doc = createDoc('f5555555-5555-4555-8555-555555555555') as Y.Doc & {
      version?: string;
      object_id?: string;
      view_id?: string;
      _collabType?: Types;
      _syncBound?: boolean;
    };
    const nextDoc = createDoc(doc.guid) as typeof doc;
    const targetVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b402';
    const serverVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b403';
    const snapshotDoc = createDoc('f5555555-5555-4555-8555-555555555556');

    doc.version = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b400';
    doc.object_id = doc.guid;
    doc.view_id = doc.guid;
    doc._collabType = Types.Document;
    doc._syncBound = true;
    snapshotDoc.getMap('root').set('k', 'v');

    mockedRevertCollabVersion.mockResolvedValueOnce({
      stateVector: new Uint8Array(),
      docState: Y.encodeStateAsUpdate(snapshotDoc),
      version: serverVersion,
    });
    mockedOpenCollabDB.mockResolvedValueOnce(nextDoc as Y.Doc);

    const { result } = renderHook(() => useSync(ws, bc, eventEmitter, 'workspace-from-prop'));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    await act(async () => {
      await result.current.revertCollabVersion(doc.guid, targetVersion);
    });

    expect(mockedRevertCollabVersion).toHaveBeenCalledWith(
      'workspace-from-prop',
      doc.guid,
      Types.Document,
      targetVersion
    );
    expect(mockedOpenCollabDB).toHaveBeenCalledWith(doc.guid, {
      expectedVersion: serverVersion,
      currentUser: user.uid,
    });
    expect(nextDoc.object_id).toBe(doc.object_id);
    expect(nextDoc.view_id).toBe(doc.view_id);
    expect(nextDoc._collabType).toBe(doc._collabType);
    expect(nextDoc._syncBound).toBe(true);
    expect(emitSpy).toHaveBeenCalledWith(
      APP_EVENTS.COLLAB_DOC_RESET,
      expect.objectContaining({
        objectId: doc.guid,
        viewId: doc.view_id,
        doc: nextDoc,
      })
    );
  });

  it('uses requested version as expectedVersion when server version is missing', async () => {
    const user = createUser('workspace-from-user');
    mockedUseCurrentUserOptional.mockReturnValue(user);
    const ws = createWs();
    const bc = createBroadcastChannel();
    const doc = createDoc('f6666666-6666-4666-8666-666666666666') as Y.Doc & { version?: string };
    const nextDoc = createDoc(doc.guid) as Y.Doc & { version?: string };
    const targetVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b404';
    const workspaceId = 'workspace-from-user';

    doc.version = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b405';
    mockedRevertCollabVersion.mockResolvedValueOnce({
      stateVector: new Uint8Array(),
      docState: Y.encodeStateAsUpdate(createDoc('f6666666-6666-4666-8666-666666666667')),
      version: null,
    });
    mockedOpenCollabDB.mockResolvedValueOnce(nextDoc as Y.Doc);
    const { result } = renderHook(() => useSync(ws, bc, defaultEventEmitter, workspaceId));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    await act(async () => {
      await result.current.revertCollabVersion(doc.guid, targetVersion);
    });

    expect(mockedRevertCollabVersion).toHaveBeenCalledWith(workspaceId, doc.guid, Types.Document, targetVersion);
    expect(mockedOpenCollabDB).toHaveBeenCalledWith(doc.guid, {
      expectedVersion: targetVersion,
      currentUser: user.uid,
    });
  });

  it('restores previous sync context when openCollabDB fails during revert', async () => {
    const user = createUser('workspace-from-user');
    mockedUseCurrentUserOptional.mockReturnValue(user);
    const ws = createWs();
    const bc = createBroadcastChannel();
    const doc = createDoc('f7777777-7777-4777-8777-777777777777') as Y.Doc & { version?: string };
    const version = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b406';
    const targetVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b407';
    const openError = new Error('open failed');
    const { result, rerender } = renderHook(() => useSync(ws, bc, defaultEventEmitter, 'workspace-from-prop'));

    doc.version = version;
    mockedRevertCollabVersion.mockResolvedValueOnce({
      stateVector: new Uint8Array(),
      docState: Y.encodeStateAsUpdate(createDoc('f7777777-7777-4777-8777-777777777778')),
      version: targetVersion,
    });
    mockedOpenCollabDB.mockRejectedValueOnce(openError);

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    await expect(result.current.revertCollabVersion(doc.guid, targetVersion)).rejects.toBe(openError);

    const postFailureMessage = {
      objectId: doc.guid,
      collabType: Types.Document,
      update: { version },
    };

    act(() => {
      ws.lastMessage = { collabMessage: postFailureMessage } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });

    await waitFor(() => {
      expect(mockedHandleMessage).toHaveBeenCalledTimes(1);
    });
    expect(mockedHandleMessage.mock.calls[0]?.[0]?.doc).toBe(doc);
  });

  it('replays incoming messages queued during revert after replacement context is ready', async () => {
    const user = createUser('workspace-from-user');
    mockedUseCurrentUserOptional.mockReturnValue(user);
    const ws = createWs();
    const bc = createBroadcastChannel();
    const doc = createDoc('f8888888-8888-4888-8888-888888888888') as Y.Doc & { version?: string };
    const nextDoc = createDoc(doc.guid) as Y.Doc & { version?: string };
    const targetVersion = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b408';
    const revertDeferred = createDeferred<Awaited<ReturnType<typeof httpApi.revertCollabVersion>>>();
    const queuedMessage = {
      objectId: doc.guid,
      collabType: Types.Document,
      update: {
        version: targetVersion,
      },
    };
    let revertPromise!: Promise<void>;

    doc.version = '018f2f9e-3f04-7c8d-8a2e-8df6dff4b409';
    nextDoc.version = targetVersion;
    mockedRevertCollabVersion.mockImplementationOnce(() => revertDeferred.promise);
    mockedOpenCollabDB.mockResolvedValueOnce(nextDoc as Y.Doc);

    const { result, rerender } = renderHook(() => useSync(ws, bc, defaultEventEmitter, 'workspace-from-prop'));

    act(() => {
      result.current.registerSyncContext({ doc, collabType: Types.Document });
    });

    act(() => {
      revertPromise = result.current.revertCollabVersion(doc.guid, targetVersion);
    });

    act(() => {
      ws.lastMessage = { collabMessage: queuedMessage } as AppflowyWebSocketType['lastMessage'];
      rerender();
    });

    await act(async () => {
      revertDeferred.resolve({
        stateVector: new Uint8Array(),
        docState: Y.encodeStateAsUpdate(createDoc('f8888888-8888-4888-8888-888888888889')),
        version: targetVersion,
      });
      await revertPromise;
    });

    await waitFor(() => {
      expect(mockedHandleMessage).toHaveBeenCalled();
    });
    expect(mockedHandleMessage.mock.calls.some(([, message]) => message === queuedMessage)).toBe(true);
  });
});
