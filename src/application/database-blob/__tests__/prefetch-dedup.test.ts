import { ROW_DOC_SEED_CACHE_RELEASE_GRACE_MS, MAX_RELEASED_ROW_DOC_SEED_CACHES } from '@/application/database-blob';
import {
  prefetchDatabaseBlobDiff,
  clearDatabaseRowDocSeedCache,
  holdsDatabaseSourceRows,
  invalidateDatabaseRowDocSeed,
  invalidateDatabaseBlobAfterRestore,
  isDatabaseSourceResident,
  peekDatabaseRowDocSeed,
  subscribeToDatabaseSourceResidency,
  takeDatabaseRowDocSeed,
  retainDatabaseRowDocSeedCache,
  releaseDatabaseRowDocSeedCache,
} from '@/application/database-blob';
import * as pageStageModule from '@/application/database-blob/page-stage';
import type { DatabaseBlobDiffPageStage } from '@/application/database-blob/page-stage';
import { isDatabaseRowDocSeedCurrent } from '@/application/database-blob/row-seed-fence';
import { dashboardLoadStats } from '@/application/database-yjs/dashboard-load-stats';
import { publishDatabaseCacheEpoch } from '@/application/db/database-storage-fence';
import { deleteCollabDB, hasSharedCollabData, openRowCollabDBWithProvider } from '@/application/db';
import { deleteRow } from '@/application/services/js-services/cache';
import { databaseBlobDiff } from '@/application/services/js-services/http/http_api';
import { deleteOutboxByObjectId, getCurrentOutboxSession } from '@/application/sync-outbox';
import { applyYDoc } from '@/application/ydoc/apply';
import { database_blob } from '@/proto/database_blob';

jest.mock('@/application/db', () => ({
  captureDatabaseStorageFence: jest.fn(async (databaseId: string) => ({
    databaseId,
    epoch: localStorage.getItem(`af_database_blob_epoch:${databaseId}`),
    cacheEpoch: localStorage.getItem(`af_database_blob_epoch:${databaseId}`),
  })),
  rotateDatabaseStorageFence: jest.fn(async (databaseId: string, restoreId: string) =>
    localStorage.setItem(`af_database_blob_epoch:${databaseId}`, restoreId)
  ),
  publishWithDatabaseStorageFence: jest.fn(
    async (fence: { databaseId: string; epoch: string | null }, publish: () => void) => {
      if (localStorage.getItem(`af_database_blob_epoch:${fence.databaseId}`) !== fence.epoch) return false;
      publish();
      return true;
    }
  ),
  deleteCollabDB: jest.fn(),
  getCachedProviderDoc: jest.fn(),
  getCachedRowProvider: jest.fn(),
  // The rows a cached RID vouches for are stored, unless a test says otherwise.
  hasSharedCollabData: jest.fn(async () => true),
  openCollabDBWithProvider: jest.fn(),
  openRowCollabDBWithProvider: jest.fn(),
}));

jest.mock('@/application/services/js-services/cache', () => ({
  deleteRow: jest.fn(),
  getCachedRowDoc: jest.fn(),
}));

jest.mock('@/application/services/js-services/http/http_api', () => ({
  databaseBlobDiff: jest.fn(),
}));

jest.mock('@/application/sync-outbox', () => ({
  deleteOutboxByObjectId: jest.fn(),
  getCurrentOutboxSession: jest.fn((workspaceId: string) => ({ userId: 'user-1', workspaceId })),
}));

// Persist assertions only care about control flow, not Yjs decoding, so the
// tests can hand IndexedDB a stub doc.
jest.mock('@/application/ydoc/apply', () => ({
  applyYDoc: jest.fn(),
}));

jest.mock('@/utils/log', () => ({
  Log: {
    debug: jest.fn(),
    warn: jest.fn(),
  },
}));

const mockedDatabaseBlobDiff = databaseBlobDiff as jest.MockedFunction<typeof databaseBlobDiff>;
const mockedDeleteCollabDB = deleteCollabDB as jest.MockedFunction<typeof deleteCollabDB>;
const mockedOpenRowCollabDB = openRowCollabDBWithProvider as jest.MockedFunction<typeof openRowCollabDBWithProvider>;
const mockedHasSharedCollabData = hasSharedCollabData as jest.MockedFunction<typeof hasSharedCollabData>;
const mockedDeleteRow = deleteRow as jest.MockedFunction<typeof deleteRow>;
const mockedDeleteOutbox = deleteOutboxByObjectId as jest.MockedFunction<typeof deleteOutboxByObjectId>;
const mockedGetCurrentOutboxSession = getCurrentOutboxSession as jest.MockedFunction<typeof getCurrentOutboxSession>;
const mockedApplyYDoc = applyYDoc as jest.MockedFunction<typeof applyYDoc>;
const databaseIds = new Set<string>();

/** Drains the promise chain the page walk runs on, without advancing timers. */
function flushPendingWork() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((promiseResolve) => {
    resolve = promiseResolve;
  });

  return { promise, resolve };
}

function setLoginSession(userId: string, lifetime = 1) {
  localStorage.setItem(
    'token',
    JSON.stringify({
      user: { id: userId },
      access_token: `test-access-${lifetime}`,
      refresh_token: `test-refresh-${lifetime}`,
      expires_at: 2_000_000_000,
    })
  );
}

function createMockPageStage(options?: { failAppend?: boolean }) {
  const pages: Uint8Array[] = [];
  const append = jest.fn(async (bytes: Uint8Array) => {
    if (options?.failAppend) throw new Error('page stage unavailable');
    pages.push(bytes);
  });
  const read = jest.fn(async (pageIndex: number) => {
    const page = pages[pageIndex];

    if (!page) throw new Error(`missing test page ${pageIndex}`);
    return page;
  });
  const clear = jest.fn(async () => {
    pages.length = 0;
  });
  const stage: DatabaseBlobDiffPageStage = {
    get pageCount() {
      return pages.length;
    },
    get byteLength() {
      return pages.reduce((total, page) => total + page.byteLength, 0);
    },
    append,
    read,
    clear,
  };

  return { stage, append, read, clear };
}

function readyDiff() {
  return database_blob.DatabaseBlobDiffResponse.create({
    status: database_blob.DiffStatus.READY,
    creates: [],
    updates: [],
    deletes: [],
    page: {
      hasMore: false,
      nextCursor: new Uint8Array(),
      restartRequired: false,
    },
  });
}

function pageDiff(options: {
  status?: database_blob.DiffStatus;
  hasMore?: boolean;
  nextCursor?: Uint8Array;
  restartRequired?: boolean;
  retryAfterSecs?: number;
  rid?: { timestamp: number; seqNo: number };
}) {
  return database_blob.DatabaseBlobDiffResponse.create({
    status: options.status ?? database_blob.DiffStatus.READY,
    retryAfterSecs: options.retryAfterSecs,
    creates: options.rid
      ? [
          {
            // An invalid row ID keeps persistence side-effect free while still
            // exercising watermark selection across pages.
            rowId: new Uint8Array(),
            rid: options.rid,
          },
        ]
      : [],
    updates: [],
    deletes: [],
    page: {
      hasMore: options.hasMore ?? false,
      nextCursor: options.nextCursor ?? new Uint8Array(),
      restartRequired: options.restartRequired ?? false,
    },
  });
}

// Version 4 / variant 10xx bytes, so decodeRowId can stringify them.
const VALID_ROW_ID_BYTES = Uint8Array.from([
  0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x47, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff, 0x00,
]);
const VALID_ROW_ID = '11223344-5566-4788-99aa-bbccddeeff00';
const SECOND_VALID_ROW_ID_BYTES = Uint8Array.from([
  0x21, 0x22, 0x33, 0x44, 0x55, 0x66, 0x47, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff, 0x01,
]);
const SECOND_VALID_ROW_ID = '21223344-5566-4788-99aa-bbccddeeff01';

/**
 * A page whose row is well-formed enough to reach IndexedDB, so that failing the
 * collab open below makes the page's persist fail rather than skip.
 */
function persistablePage(
  rid: { timestamp: number; seqNo: number },
  page: {
    hasMore?: boolean;
    nextCursor?: Uint8Array;
  } = {}
) {
  return database_blob.DatabaseBlobDiffResponse.create({
    status: database_blob.DiffStatus.READY,
    creates: [
      {
        rowId: VALID_ROW_ID_BYTES,
        rid,
        docState: { docState: new Uint8Array([1, 2, 3]), encoderVersion: 1 },
      },
    ],
    updates: [],
    deletes: [],
    page: {
      hasMore: page.hasMore ?? false,
      nextCursor: page.nextCursor ?? new Uint8Array(),
      restartRequired: false,
    },
  });
}

function deletePage(
  rid: { timestamp: number; seqNo: number },
  options: {
    rowId?: Uint8Array;
    hasMore?: boolean;
    nextCursor?: Uint8Array;
  } = {}
) {
  return database_blob.DatabaseBlobDiffResponse.create({
    status: database_blob.DiffStatus.READY,
    creates: [],
    updates: [],
    deletes: [
      {
        rowId: options.rowId ?? VALID_ROW_ID_BYTES,
        rid,
      },
    ],
    page: {
      hasMore: options.hasMore ?? false,
      nextCursor: options.nextCursor ?? new Uint8Array(),
      restartRequired: false,
    },
  });
}

describe('database blob prefetch deduplication', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    mockedDeleteCollabDB.mockResolvedValue(true);
    mockedDeleteOutbox.mockResolvedValue(undefined);
    mockedGetCurrentOutboxSession.mockImplementation((workspaceId) => ({
      userId: 'user-1',
      workspaceId: workspaceId ?? 'workspace-1',
    }));
    mockedOpenRowCollabDB.mockResolvedValue({
      doc: { destroy: jest.fn() },
      provider: { destroy: jest.fn().mockResolvedValue(undefined), whenPersisted: jest.fn().mockResolvedValue(undefined) },
    } as unknown as Awaited<ReturnType<typeof openRowCollabDBWithProvider>>);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    databaseIds.forEach(clearDatabaseRowDocSeedCache);
    databaseIds.clear();
  });

  it('revalidates a retained complete snapshot with one shared delta after navigation', async () => {
    const databaseId = 'navigation-delta';
    const workspaceId = 'workspace';
    databaseIds.add(databaseId);
    retainDatabaseRowDocSeedCache(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 100, seqNo: 1 }));
    await prefetchDatabaseBlobDiff(workspaceId, databaseId, { forceFullSync: true });
    releaseDatabaseRowDocSeedCache(databaseId);
    retainDatabaseRowDocSeedCache(databaseId);
    const deferred = createDeferred<database_blob.DatabaseBlobDiffResponse>();
    mockedDatabaseBlobDiff.mockReturnValueOnce(deferred.promise);
    const ready = jest.fn();
    const first = prefetchDatabaseBlobDiff(workspaceId, databaseId, { forceFullSync: true, onSeedsReady: ready });
    const second = prefetchDatabaseBlobDiff(workspaceId, databaseId, { forceFullSync: true });
    await flushPendingWork();
    expect(ready).not.toHaveBeenCalled();
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
    expect(mockedDatabaseBlobDiff.mock.calls[1][2].maxKnownRid).toMatchObject({ timestamp: 100, seqNo: 1 });
    deferred.resolve(deletePage({ timestamp: 101, seqNo: 1 }));
    await Promise.all([first, second]);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(peekDatabaseRowDocSeed(`${databaseId}_rows_${VALID_ROW_ID}`)).toBeNull();
    releaseDatabaseRowDocSeedCache(databaseId);
  });

  it('reuses one snapshot across full, plain, and full views with a shared delta on each return', async () => {
    const databaseId = 'navigation-full-plain-full';

    databaseIds.add(databaseId);
    retainDatabaseRowDocSeedCache(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 100, seqNo: 1 }));
    await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBeNull();
    releaseDatabaseRowDocSeedCache(databaseId);
    retainDatabaseRowDocSeedCache(databaseId);
    const delta = createDeferred<database_blob.DatabaseBlobDiffResponse>();

    mockedDatabaseBlobDiff.mockReturnValueOnce(delta.promise);
    const firstPlain = prefetchDatabaseBlobDiff('workspace', databaseId);
    const secondPlain = prefetchDatabaseBlobDiff('workspace', databaseId);

    await flushPendingWork();
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
    expect(mockedDatabaseBlobDiff.mock.calls[1][2].maxKnownRid).toMatchObject({ timestamp: 100, seqNo: 1 });
    delta.resolve(readyDiff());
    await Promise.all([firstPlain, secondPlain]);
    releaseDatabaseRowDocSeedCache(databaseId);
    retainDatabaseRowDocSeedCache(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(readyDiff());
    await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(3);
    expect(mockedDatabaseBlobDiff.mock.calls[2][2].maxKnownRid).toMatchObject({ timestamp: 100, seqNo: 1 });
    expect(peekDatabaseRowDocSeed(`${databaseId}_rows_${VALID_ROW_ID}`)).not.toBeNull();
    releaseDatabaseRowDocSeedCache(databaseId);
  });

  it.each(['network failure', 'non-ready walk'])(
    'discards retained seeds before row-sync fallback when revalidation has a %s',
    async (failure) => {
      const databaseId = `navigation-revalidation-${failure}`;
      const rowKey = `${databaseId}_rows_${VALID_ROW_ID}`;

      databaseIds.add(databaseId);
      retainDatabaseRowDocSeedCache(databaseId);
      mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 100, seqNo: 1 }));
      await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
      const capturedSeed = peekDatabaseRowDocSeed(rowKey)!;

      releaseDatabaseRowDocSeedCache(databaseId);
      retainDatabaseRowDocSeedCache(databaseId);
      const ready = jest.fn(() => expect(peekDatabaseRowDocSeed(rowKey)).toBeNull());

      if (failure === 'network failure') {
        mockedDatabaseBlobDiff.mockRejectedValueOnce(new Error('Network unavailable'));
      } else {
        const failedStage = createMockPageStage({ failAppend: true });

        jest.spyOn(pageStageModule, 'createDatabaseBlobDiffPageStage').mockReturnValueOnce(failedStage.stage);
        mockedDatabaseBlobDiff.mockResolvedValueOnce(readyDiff());
      }

      const revalidation = prefetchDatabaseBlobDiff('workspace', databaseId, {
        forceFullSync: true,
        onSeedsReady: ready,
      });

      if (failure === 'network failure') {
        await expect(revalidation).rejects.toThrow('Network unavailable');
        expect(ready).not.toHaveBeenCalled();
      } else {
        await revalidation;
        expect(ready).toHaveBeenCalledTimes(1);
      }

      expect(peekDatabaseRowDocSeed(rowKey)).toBeNull();
      expect(isDatabaseRowDocSeedCurrent(capturedSeed)).toBe(false);
      mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 101, seqNo: 1 }));
      await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
      expect(mockedDatabaseBlobDiff.mock.calls[2][2].maxKnownRid).toBeNull();
      releaseDatabaseRowDocSeedCache(databaseId);
    }
  );

  it.each(['missing seed', 'row reset', 'restore'])(
    'downloads a full snapshot when the retained cache is unsafe: %s', async (reason) => {
      const databaseId = `navigation-${reason}`;
      databaseIds.add(databaseId);
      retainDatabaseRowDocSeedCache(databaseId);
      mockedDatabaseBlobDiff.mockResolvedValue(persistablePage({ timestamp: 100, seqNo: 1 }));
      await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
      releaseDatabaseRowDocSeedCache(databaseId);
      if (reason === 'missing seed') takeDatabaseRowDocSeed(`${databaseId}_rows_${VALID_ROW_ID}`);
      if (reason === 'row reset') invalidateDatabaseRowDocSeed(VALID_ROW_ID);
      if (reason === 'restore') publishDatabaseCacheEpoch(databaseId, 'restored');
      retainDatabaseRowDocSeedCache(databaseId);
      await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
      expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
      expect(mockedDatabaseBlobDiff.mock.calls[1][2].maxKnownRid).toBeNull();
      releaseDatabaseRowDocSeedCache(databaseId);
    }
  );

  it('expires the inactive snapshot after the dashboard cache grace period while preserving actively retained views', async () => {
    const databaseId = 'navigation-expiry';
    const rowKey = `${databaseId}_rows_${VALID_ROW_ID}`;

    databaseIds.add(databaseId);
    retainDatabaseRowDocSeedCache(databaseId);
    retainDatabaseRowDocSeedCache(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValue(persistablePage({ timestamp: 100, seqNo: 1 }));
    await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
    jest.useFakeTimers();
    releaseDatabaseRowDocSeedCache(databaseId);
    jest.advanceTimersByTime(ROW_DOC_SEED_CACHE_RELEASE_GRACE_MS + 1);
    expect(peekDatabaseRowDocSeed(rowKey)).not.toBeNull();

    releaseDatabaseRowDocSeedCache(databaseId);
    jest.advanceTimersByTime(ROW_DOC_SEED_CACHE_RELEASE_GRACE_MS - 1);
    expect(peekDatabaseRowDocSeed(rowKey)).not.toBeNull();
    jest.advanceTimersByTime(1);
    expect(peekDatabaseRowDocSeed(rowKey)).toBeNull();
    retainDatabaseRowDocSeedCache(databaseId);
    await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
    expect(mockedDatabaseBlobDiff.mock.calls[1][2].maxKnownRid).toBeNull();
    releaseDatabaseRowDocSeedCache(databaseId);
  });

  it('joins a pending delta when navigation releases a separate completed full snapshot', async () => {
    const databaseId = 'navigation-pending-delta';

    databaseIds.add(databaseId);
    retainDatabaseRowDocSeedCache(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 100, seqNo: 1 }));
    await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
    localStorage.setItem(`af_database_blob_rid:${databaseId}`, JSON.stringify({ timestamp: 100, seqNo: 1 }));
    const deferred = createDeferred<database_blob.DatabaseBlobDiffResponse>();

    mockedDatabaseBlobDiff.mockReturnValue(deferred.promise);
    const first = prefetchDatabaseBlobDiff('workspace', databaseId);

    await flushPendingWork();
    releaseDatabaseRowDocSeedCache(databaseId);
    retainDatabaseRowDocSeedCache(databaseId);
    const second = prefetchDatabaseBlobDiff('workspace', databaseId);

    await flushPendingWork();
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
    deferred.resolve(readyDiff());
    await Promise.all([first, second]);
    releaseDatabaseRowDocSeedCache(databaseId);
  });

  it.each([true, false])(
    'retains a revalidation finishing between views only when persistence succeeds: %s',
    async (persisted) => {
      const databaseId = `navigation-pending-persistence-${persisted}`;
      const rowKey = `${databaseId}_rows_${VALID_ROW_ID}`;

      databaseIds.add(databaseId);
      retainDatabaseRowDocSeedCache(databaseId);
      mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 100, seqNo: 1 }));
      await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
      releaseDatabaseRowDocSeedCache(databaseId);
      retainDatabaseRowDocSeedCache(databaseId);
      const persistence = createDeferred<void>();

      mockedOpenRowCollabDB.mockImplementationOnce(async () => {
        await persistence.promise;
        if (!persisted) throw new Error('IndexedDB unavailable');
        return {
          doc: { destroy: jest.fn() },
          provider: { destroy: jest.fn(), whenPersisted: jest.fn() },
        } as unknown as Awaited<ReturnType<typeof openRowCollabDBWithProvider>>;
      });
      mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 101, seqNo: 1 }));
      const revalidation = prefetchDatabaseBlobDiff('workspace', databaseId);

      await flushPendingWork();
      releaseDatabaseRowDocSeedCache(databaseId);
      persistence.resolve();
      await revalidation;
      await flushPendingWork();
      expect(Boolean(peekDatabaseRowDocSeed(rowKey))).toBe(persisted);

      retainDatabaseRowDocSeedCache(databaseId);
      mockedDatabaseBlobDiff.mockResolvedValueOnce(readyDiff());
      await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
      expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(3);
      expect(mockedDatabaseBlobDiff.mock.calls[2][2].maxKnownRid).toEqual(
        persisted ? { timestamp: 101, seqNo: 1 } : null
      );
      releaseDatabaseRowDocSeedCache(databaseId);
    }
  );

  it('does not restart the inactive deadline when a required persistence snapshot finishes', async () => {
    const databaseId = 'navigation-pending-expiry';
    const rowKey = `${databaseId}_rows_${VALID_ROW_ID}`;
    const response = createDeferred<database_blob.DatabaseBlobDiffResponse>();

    databaseIds.add(databaseId);
    retainDatabaseRowDocSeedCache(databaseId);
    mockedDatabaseBlobDiff.mockReturnValueOnce(response.promise);
    const prefetch = prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true, requirePersistence: true });

    await flushPendingWork();
    jest.useFakeTimers();
    releaseDatabaseRowDocSeedCache(databaseId);
    jest.advanceTimersByTime(ROW_DOC_SEED_CACHE_RELEASE_GRACE_MS - 1);
    response.resolve(persistablePage({ timestamp: 100, seqNo: 1 }));
    await prefetch;
    expect(peekDatabaseRowDocSeed(rowKey)).not.toBeNull();
    jest.advanceTimersByTime(1);
    expect(peekDatabaseRowDocSeed(rowKey)).toBeNull();
  });

  it('does not resurrect a required persistence snapshot whose request finishes after idle expiry', async () => {
    const databaseId = 'navigation-pending-expired';
    const rowKey = `${databaseId}_rows_${VALID_ROW_ID}`;
    const response = createDeferred<database_blob.DatabaseBlobDiffResponse>();

    databaseIds.add(databaseId);
    retainDatabaseRowDocSeedCache(databaseId);
    mockedDatabaseBlobDiff.mockReturnValueOnce(response.promise);
    const prefetch = prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true, requirePersistence: true });

    await flushPendingWork();
    jest.useFakeTimers();
    releaseDatabaseRowDocSeedCache(databaseId);
    jest.advanceTimersByTime(ROW_DOC_SEED_CACHE_RELEASE_GRACE_MS);
    response.resolve(persistablePage({ timestamp: 100, seqNo: 1 }));
    await prefetch;
    expect(peekDatabaseRowDocSeed(rowKey)).toBeNull();
  });

  it('does not retain an incomplete server snapshot that reports missing rows', async () => {
    const databaseId = 'navigation-missing-rows';
    const partial = persistablePage({ timestamp: 100, seqNo: 1 });

    partial.missingRowIds = [SECOND_VALID_ROW_ID_BYTES];
    databaseIds.add(databaseId);
    retainDatabaseRowDocSeedCache(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(partial).mockResolvedValueOnce(readyDiff());
    await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
    releaseDatabaseRowDocSeedCache(databaseId);
    retainDatabaseRowDocSeedCache(databaseId);
    await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
    expect(mockedDatabaseBlobDiff.mock.calls[1][2].maxKnownRid).toBeNull();
    releaseDatabaseRowDocSeedCache(databaseId);
  });

  it.each(['user-1', 'user-2'])('retires retained and captured seeds after logging in as %s', async (nextUserId) => {
    const databaseId = `navigation-session-${nextUserId}`;
    const rowKey = `${databaseId}_rows_${VALID_ROW_ID}`;

    databaseIds.add(databaseId);
    setLoginSession('user-1');
    retainDatabaseRowDocSeedCache(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 100, seqNo: 1 }));
    await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
    const capturedSeed = peekDatabaseRowDocSeed(rowKey)!;

    expect(capturedSeed).not.toBeNull();
    releaseDatabaseRowDocSeedCache(databaseId);
    setLoginSession(nextUserId, 2);
    expect(isDatabaseRowDocSeedCurrent(capturedSeed)).toBe(false);
    expect(peekDatabaseRowDocSeed(rowKey)).toBeNull();
    retainDatabaseRowDocSeedCache(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(readyDiff());
    await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
    expect(mockedDatabaseBlobDiff.mock.calls[1][2].maxKnownRid).toBeNull();
    releaseDatabaseRowDocSeedCache(databaseId);
  });

  it('preserves the new view retain when an old session view releases after it mounts', async () => {
    const databaseId = 'navigation-session-retain-order';
    const rowKey = `${databaseId}_rows_${VALID_ROW_ID}`;

    databaseIds.add(databaseId);
    setLoginSession('user-1');
    retainDatabaseRowDocSeedCache(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValue(persistablePage({ timestamp: 100, seqNo: 1 }));
    await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
    setLoginSession('user-2');
    retainDatabaseRowDocSeedCache(databaseId);
    await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
    jest.useFakeTimers();
    // Old view cleanup must not decrement a reset counter owned by the new view.
    releaseDatabaseRowDocSeedCache(databaseId);
    jest.advanceTimersByTime(ROW_DOC_SEED_CACHE_RELEASE_GRACE_MS + 1);
    expect(peekDatabaseRowDocSeed(rowKey)).not.toBeNull();
    releaseDatabaseRowDocSeedCache(databaseId);
    jest.advanceTimersByTime(ROW_DOC_SEED_CACHE_RELEASE_GRACE_MS);
    expect(peekDatabaseRowDocSeed(rowKey)).toBeNull();
  });

  it('rejects a delayed response from a previous login before seeding or persisting rows', async () => {
    const databaseId = 'navigation-delayed-session';
    const deferred = createDeferred<database_blob.DatabaseBlobDiffResponse>();
    const ready = jest.fn();

    databaseIds.add(databaseId);
    setLoginSession('user-1');
    mockedDatabaseBlobDiff.mockReturnValueOnce(deferred.promise);
    const prefetch = prefetchDatabaseBlobDiff('workspace', databaseId, { onSeedsReady: ready });

    await flushPendingWork();
    setLoginSession('user-2');
    deferred.resolve(persistablePage({ timestamp: 100, seqNo: 1 }));
    await expect(prefetch).rejects.toThrow('session change');
    expect(ready).not.toHaveBeenCalled();
    expect(mockedOpenRowCollabDB).not.toHaveBeenCalled();
    expect(peekDatabaseRowDocSeed(`${databaseId}_rows_${VALID_ROW_ID}`)).toBeNull();
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBeNull();
  });

  it('fences a pending storage open and previously captured seed after a login change', async () => {
    const databaseId = 'navigation-delayed-session-storage';
    const deferredOpen = createDeferred<Awaited<ReturnType<typeof openRowCollabDBWithProvider>>>();
    const doc = { destroy: jest.fn() };
    const provider = {
      destroy: jest.fn().mockResolvedValue(undefined),
      whenPersisted: jest.fn().mockResolvedValue(undefined),
    };

    databaseIds.add(databaseId);
    setLoginSession('user-1');
    mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 100, seqNo: 1 }));
    mockedOpenRowCollabDB.mockReturnValueOnce(deferredOpen.promise);
    const prefetch = prefetchDatabaseBlobDiff('workspace', databaseId);

    await flushPendingWork();
    const capturedSeed = peekDatabaseRowDocSeed(`${databaseId}_rows_${VALID_ROW_ID}`)!;

    expect(capturedSeed).not.toBeNull();
    setLoginSession('user-2');
    deferredOpen.resolve({ doc, provider } as unknown as Awaited<ReturnType<typeof openRowCollabDBWithProvider>>);
    await expect(prefetch).rejects.toThrow('session change');
    expect(isDatabaseRowDocSeedCurrent(capturedSeed)).toBe(false);
    expect(mockedApplyYDoc).not.toHaveBeenCalled();
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBeNull();
  });

  it('evicts the oldest inactive database after the dashboard cache reaches capacity', async () => {
    for (let index = 0; index <= MAX_RELEASED_ROW_DOC_SEED_CACHES; index += 1) {
      const databaseId = `navigation-cache-${index}`;
      databaseIds.add(databaseId);
      retainDatabaseRowDocSeedCache(databaseId);
      mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 100, seqNo: 1 }));
      await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
      releaseDatabaseRowDocSeedCache(databaseId);
    }
    expect(peekDatabaseRowDocSeed(`navigation-cache-0_rows_${VALID_ROW_ID}`)).toBeNull();
    expect(peekDatabaseRowDocSeed(`navigation-cache-${MAX_RELEASED_ROW_DOC_SEED_CACHES}_rows_${VALID_ROW_ID}`)).not.toBeNull();
  });

  it('rejects a delayed response after another tab restores, including a row unknown to that tab', async () => {
    const databaseId = 'database-cross-tab-delayed';
    const deferred = createDeferred<database_blob.DatabaseBlobDiffResponse>();
    const onSeedsReady = jest.fn();

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockReturnValueOnce(deferred.promise);
    const prefetch = prefetchDatabaseBlobDiff('workspace', databaseId, { onSeedsReady });

    await flushPendingWork();
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(1);
    // Only shared browser storage changes: do not invoke this tab's invalidation function.
    publishDatabaseCacheEpoch(databaseId, 'restored-in-other-tab');
    deferred.resolve(persistablePage({ timestamp: 90, seqNo: 1 }));
    await expect(prefetch).rejects.toThrow('superseded');
    expect(mockedOpenRowCollabDB).not.toHaveBeenCalled();
    expect(onSeedsReady).not.toHaveBeenCalled();
    expect(peekDatabaseRowDocSeed(`${databaseId}_rows_${VALID_ROW_ID}`)).toBeNull();
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBeNull();
  });

  it('retires the residency of a database a restore replaced, and keeps it for the restore it already holds', async () => {
    const restoredDatabaseId = 'database-resident-restored';
    const reconciledDatabaseId = 'database-resident-reconciled';

    databaseIds.add(restoredDatabaseId);
    databaseIds.add(reconciledDatabaseId);
    publishDatabaseCacheEpoch(reconciledDatabaseId, 'R');
    mockedDatabaseBlobDiff
      .mockResolvedValueOnce(persistablePage({ timestamp: 100, seqNo: 1 }))
      .mockResolvedValueOnce(persistablePage({ timestamp: 100, seqNo: 1 }));
    await prefetchDatabaseBlobDiff('workspace', restoredDatabaseId);
    await prefetchDatabaseBlobDiff('workspace', reconciledDatabaseId);
    expect(isDatabaseSourceResident(restoredDatabaseId)).toBe(true);
    expect(isDatabaseSourceResident(reconciledDatabaseId)).toBe(true);

    await invalidateDatabaseBlobAfterRestore(restoredDatabaseId, 'R', null);
    await invalidateDatabaseBlobAfterRestore(reconciledDatabaseId, 'R', null);

    expect(isDatabaseSourceResident(restoredDatabaseId)).toBe(false);
    expect(isDatabaseSourceResident(reconciledDatabaseId)).toBe(true);
  });

  describe('rows the tab holds before the walk settles', () => {
    /** Holds the row writes of the walk, so it stays between its commit and its end. */
    function holdRowWrites() {
      const write = createDeferred<void>();

      mockedOpenRowCollabDB.mockImplementation(async () => {
        await write.promise;
        return {
          doc: { destroy: jest.fn() },
          provider: {
            destroy: jest.fn().mockResolvedValue(undefined),
            whenPersisted: jest.fn().mockResolvedValue(undefined),
          },
        } as unknown as Awaited<ReturnType<typeof openRowCollabDBWithProvider>>;
      });
      return write;
    }

    it('holds the rows of a complete walk from its commit, while it writes them, and is resident once it settles', async () => {
      const databaseId = 'database-held-while-persisting';
      const write = holdRowWrites();
      const onSeedsReady = jest.fn();

      databaseIds.add(databaseId);
      mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 110, seqNo: 1 }));
      const walk = prefetchDatabaseBlobDiff('workspace', databaseId, { onSeedsReady });

      await flushPendingWork();
      expect(onSeedsReady).toHaveBeenCalledTimes(1);
      expect(isDatabaseSourceResident(databaseId)).toBe(false);
      expect(holdsDatabaseSourceRows(databaseId)).toBe(true);

      write.resolve();
      await walk;
      expect(isDatabaseSourceResident(databaseId)).toBe(true);
      expect(holdsDatabaseSourceRows(databaseId)).toBe(true);
    });

    it('does not hold the rows of a walk of only the changes since a RID', async () => {
      const databaseId = 'database-held-delta';
      const write = holdRowWrites();

      databaseIds.add(databaseId);
      localStorage.setItem(`af_database_blob_rid:${databaseId}`, JSON.stringify({ timestamp: 50, seqNo: 1 }));
      mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 120, seqNo: 1 }));
      const walk = prefetchDatabaseBlobDiff('workspace', databaseId);

      await flushPendingWork();
      expect(holdsDatabaseSourceRows(databaseId)).toBe(false);
      write.resolve();
      await walk;
      expect(holdsDatabaseSourceRows(databaseId)).toBe(false);
    });

    it('tells the residency listeners when a restore retires a walk that held the rows', async () => {
      const databaseId = 'database-held-restored';
      const write = holdRowWrites();
      const onResidencyChange = jest.fn();
      const unsubscribe = subscribeToDatabaseSourceResidency(onResidencyChange);

      databaseIds.add(databaseId);
      mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 130, seqNo: 1 }));
      const walk = prefetchDatabaseBlobDiff('workspace', databaseId).catch((error: Error) => error);

      await flushPendingWork();
      expect(holdsDatabaseSourceRows(databaseId)).toBe(true);
      const restore = invalidateDatabaseBlobAfterRestore(databaseId, 'R', null);

      await flushPendingWork();
      write.resolve();
      await restore;
      expect(await walk).toBeInstanceOf(Error);
      expect(onResidencyChange).toHaveBeenCalled();
      expect(holdsDatabaseSourceRows(databaseId)).toBe(false);
      expect(isDatabaseSourceResident(databaseId)).toBe(false);
      unsubscribe();
    });
  });

  it('keeps current seeds and RID when another tab reconciles the same committed restore', async () => {
    const databaseId = 'database-same-restore';
    databaseIds.add(databaseId);
    publishDatabaseCacheEpoch(databaseId, 'R');
    mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 100, seqNo: 1 }));
    await prefetchDatabaseBlobDiff('workspace', databaseId);
    const seed = peekDatabaseRowDocSeed(`${databaseId}_rows_${VALID_ROW_ID}`);
    const rid = localStorage.getItem(`af_database_blob_rid:${databaseId}`);

    expect(seed).not.toBeNull();
    await invalidateDatabaseBlobAfterRestore(databaseId, 'R', null);
    expect(peekDatabaseRowDocSeed(`${databaseId}_rows_${VALID_ROW_ID}`)).toBe(seed);
    expect(isDatabaseRowDocSeedCurrent(seed!)).toBe(true);
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBe(rid);
  });

  it('invalidates captured seed references and blocks RID publication while a newly opened provider is pending', async () => {
    const databaseId = 'database-cross-tab-new-provider';
    const deferredOpen = createDeferred<Awaited<ReturnType<typeof openRowCollabDBWithProvider>>>();
    const doc = { destroy: jest.fn() };
    const provider = { destroy: jest.fn().mockResolvedValue(undefined), whenPersisted: jest.fn().mockResolvedValue(undefined) };

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 91, seqNo: 1 }));
    mockedOpenRowCollabDB.mockReturnValueOnce(deferredOpen.promise);
    const prefetch = prefetchDatabaseBlobDiff('workspace', databaseId);

    await flushPendingWork();
    const capturedSeed = peekDatabaseRowDocSeed(`${databaseId}_rows_${VALID_ROW_ID}`);

    expect(capturedSeed).not.toBeNull();
    publishDatabaseCacheEpoch(databaseId, 'restored-in-other-tab');
    deferredOpen.resolve({ doc, provider } as unknown as Awaited<ReturnType<typeof openRowCollabDBWithProvider>>);
    await expect(prefetch).rejects.toThrow('superseded');
    expect(isDatabaseRowDocSeedCurrent(capturedSeed!)).toBe(false);
    expect(takeDatabaseRowDocSeed(`${databaseId}_rows_${VALID_ROW_ID}`)).toBeNull();
    expect(mockedApplyYDoc).not.toHaveBeenCalled();
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBeNull();
  });

  it('reuses an in-flight cold delta request for a concurrent full prefetch', async () => {
    const workspaceId = 'workspace-cold';
    const databaseId = 'database-cold';
    const deferred = createDeferred<database_blob.DatabaseBlobDiffResponse>();
    const deltaSeedsReady = jest.fn();
    const fullSeedsReady = jest.fn();

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockReturnValueOnce(deferred.promise);

    const deltaPrefetch = prefetchDatabaseBlobDiff(workspaceId, databaseId, {
      onSeedsReady: deltaSeedsReady,
    });
    const fullPrefetch = prefetchDatabaseBlobDiff(workspaceId, databaseId, {
      forceFullSync: true,
      onSeedsReady: fullSeedsReady,
    });

    deferred.resolve(readyDiff());
    await Promise.all([deltaPrefetch, fullPrefetch]);

    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(1);
    expect(mockedDatabaseBlobDiff.mock.calls[0][2].maxKnownRid).toBeNull();
    expect(deltaSeedsReady).toHaveBeenCalledTimes(1);
    expect(fullSeedsReady).toHaveBeenCalledTimes(1);
  });

  it('keeps an incremental delta separate from a full prefetch', async () => {
    const workspaceId = 'workspace-incremental';
    const databaseId = 'database-incremental';
    const deltaDeferred = createDeferred<database_blob.DatabaseBlobDiffResponse>();
    const fullDeferred = createDeferred<database_blob.DatabaseBlobDiffResponse>();

    databaseIds.add(databaseId);
    localStorage.setItem(`af_database_blob_rid:${databaseId}`, JSON.stringify({ timestamp: 1_721_800_000, seqNo: 7 }));
    mockedDatabaseBlobDiff.mockReturnValueOnce(deltaDeferred.promise).mockReturnValueOnce(fullDeferred.promise);

    const deltaPrefetch = prefetchDatabaseBlobDiff(workspaceId, databaseId);
    const fullPrefetch = prefetchDatabaseBlobDiff(workspaceId, databaseId, {
      forceFullSync: true,
    });

    deltaDeferred.resolve(readyDiff());
    fullDeferred.resolve(readyDiff());
    await Promise.all([deltaPrefetch, fullPrefetch]);

    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
    expect(mockedDatabaseBlobDiff.mock.calls[0][2].maxKnownRid).toMatchObject({
      timestamp: 1_721_800_000,
      seqNo: 7,
    });
    expect(mockedDatabaseBlobDiff.mock.calls[1][2].maxKnownRid).toBeNull();
  });

  describe('a cached RID whose rows are gone', () => {
    const ridKey = (databaseId: string) => `af_database_blob_rid:${databaseId}`;
    const readRid = (databaseId: string) => JSON.parse(localStorage.getItem(ridKey(databaseId)) ?? 'null');
    const priorityRowIds = ['row-1', 'row-2', 'row-3', 'row-4'];

    it('drops the RID and walks every row when none of the first rows is stored', async () => {
      const workspaceId = 'workspace-rid-without-rows';
      const databaseId = 'database-rid-without-rows';
      const rowPasses = jest.spyOn(dashboardLoadStats, 'recordRowLoadPass');

      databaseIds.add(databaseId);
      // IndexedDB was cleared; localStorage kept the RID.
      localStorage.setItem(ridKey(databaseId), JSON.stringify({ timestamp: 300, seqNo: 1 }));
      mockedHasSharedCollabData.mockResolvedValueOnce(false);
      mockedDatabaseBlobDiff.mockImplementationOnce(async () => {
        // Dropped before the request: a reload during the walk does not trust it again.
        expect(localStorage.getItem(ridKey(databaseId))).toBeNull();
        return persistablePage({ timestamp: 900, seqNo: 5 });
      });

      await prefetchDatabaseBlobDiff(workspaceId, databaseId, { priorityRowIds });

      expect(mockedHasSharedCollabData).toHaveBeenCalledTimes(1);
      expect(mockedHasSharedCollabData).toHaveBeenCalledWith(['row-1', 'row-2', 'row-3']);
      expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(1);
      expect(mockedDatabaseBlobDiff.mock.calls[0][2].maxKnownRid).toBeNull();
      // One full pass, counted as such, and the RID of the rows it stored.
      expect(rowPasses).toHaveBeenCalledWith(databaseId);
      expect(readRid(databaseId)).toEqual({ timestamp: 900, seqNo: 5 });
    });

    it('keeps the RID and asks for the changes since it when the rows are stored', async () => {
      const workspaceId = 'workspace-rid-with-rows';
      const databaseId = 'database-rid-with-rows';
      const rowPasses = jest.spyOn(dashboardLoadStats, 'recordRowLoadPass');

      databaseIds.add(databaseId);
      localStorage.setItem(ridKey(databaseId), JSON.stringify({ timestamp: 300, seqNo: 1 }));
      mockedHasSharedCollabData.mockResolvedValueOnce(true);
      mockedDatabaseBlobDiff.mockResolvedValueOnce(readyDiff());

      await prefetchDatabaseBlobDiff(workspaceId, databaseId, { priorityRowIds });

      expect(mockedDatabaseBlobDiff.mock.calls[0][2].maxKnownRid).toMatchObject({ timestamp: 300, seqNo: 1 });
      expect(rowPasses).not.toHaveBeenCalled();
      expect(readRid(databaseId)).toEqual({ timestamp: 300, seqNo: 1 });
    });

    it('keeps the RID when the view lists no row to check', async () => {
      const workspaceId = 'workspace-rid-no-rows-listed';
      const databaseId = 'database-rid-no-rows-listed';

      databaseIds.add(databaseId);
      localStorage.setItem(ridKey(databaseId), JSON.stringify({ timestamp: 300, seqNo: 1 }));
      mockedDatabaseBlobDiff.mockResolvedValueOnce(readyDiff());

      await prefetchDatabaseBlobDiff(workspaceId, databaseId);

      expect(mockedHasSharedCollabData).not.toHaveBeenCalled();
      expect(mockedDatabaseBlobDiff.mock.calls[0][2].maxKnownRid).toMatchObject({ timestamp: 300, seqNo: 1 });
    });

    it('checks no row for a full walk, which uses no RID', async () => {
      const workspaceId = 'workspace-rid-full-walk';
      const databaseId = 'database-rid-full-walk';

      databaseIds.add(databaseId);
      localStorage.setItem(ridKey(databaseId), JSON.stringify({ timestamp: 300, seqNo: 1 }));
      mockedDatabaseBlobDiff.mockResolvedValueOnce(readyDiff());

      await prefetchDatabaseBlobDiff(workspaceId, databaseId, { forceFullSync: true, priorityRowIds });

      expect(mockedHasSharedCollabData).not.toHaveBeenCalled();
      expect(mockedDatabaseBlobDiff.mock.calls[0][2].maxKnownRid).toBeNull();
    });

    it('leaves a newer RID another tab published while the rows were checked', async () => {
      const workspaceId = 'workspace-rid-newer';
      const databaseId = 'database-rid-newer';

      databaseIds.add(databaseId);
      localStorage.setItem(ridKey(databaseId), JSON.stringify({ timestamp: 300, seqNo: 1 }));
      mockedHasSharedCollabData.mockImplementationOnce(async () => {
        // Another tab finished a full walk of the database meanwhile.
        localStorage.setItem(ridKey(databaseId), JSON.stringify({ timestamp: 800, seqNo: 3 }));
        return false;
      });
      mockedDatabaseBlobDiff.mockResolvedValueOnce(readyDiff());

      await prefetchDatabaseBlobDiff(workspaceId, databaseId, { priorityRowIds });

      // This walk read every row; the newer RID stays for the next one.
      expect(mockedDatabaseBlobDiff.mock.calls[0][2].maxKnownRid).toBeNull();
      expect(readRid(databaseId)).toEqual({ timestamp: 800, seqNo: 3 });
    });
  });

  describe('one walk per database', () => {
    const ridKey = (databaseId: string) => `af_database_blob_rid:${databaseId}`;
    const readRid = (databaseId: string) => JSON.parse(localStorage.getItem(ridKey(databaseId)) ?? 'null');
    /** Every write of the database's RID since the spy was installed. */
    const spyOnRidWrites = (databaseId: string) => {
      const setItem = jest.spyOn(Storage.prototype, 'setItem');

      return () => setItem.mock.calls.filter(([key]) => key === ridKey(databaseId));
    };

    it('lets a cold delta request join a full walk in flight and writes the RID once', async () => {
      const workspaceId = 'workspace-full-then-delta';
      const databaseId = 'database-full-then-delta';
      const deferred = createDeferred<database_blob.DatabaseBlobDiffResponse>();
      const fullSeedsReady = jest.fn();
      const deltaSeedsReady = jest.fn();
      const ridWrites = spyOnRidWrites(databaseId);

      databaseIds.add(databaseId);
      mockedDatabaseBlobDiff.mockReturnValueOnce(deferred.promise);

      // The first widget of the database is filtered, a later one is not.
      const fullPrefetch = prefetchDatabaseBlobDiff(workspaceId, databaseId, {
        forceFullSync: true,
        onSeedsReady: fullSeedsReady,
      });
      const deltaPrefetch = prefetchDatabaseBlobDiff(workspaceId, databaseId, { onSeedsReady: deltaSeedsReady });

      deferred.resolve(persistablePage({ timestamp: 700, seqNo: 2 }));
      await Promise.all([fullPrefetch, deltaPrefetch]);

      expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(1);
      expect(mockedDatabaseBlobDiff.mock.calls[0][2].maxKnownRid).toBeNull();
      expect(fullSeedsReady).toHaveBeenCalledTimes(1);
      expect(deltaSeedsReady).toHaveBeenCalledTimes(1);
      // One IndexedDB write for the row, not one per request.
      expect(mockedOpenRowCollabDB).toHaveBeenCalledTimes(1);
      expect(readRid(databaseId)).toEqual({ timestamp: 700, seqNo: 2 });
      expect(ridWrites()).toHaveLength(1);
    });

    it('shares a cold delta walk with a full request and writes the RID once', async () => {
      const workspaceId = 'workspace-delta-then-full';
      const databaseId = 'database-delta-then-full';
      const deferred = createDeferred<database_blob.DatabaseBlobDiffResponse>();
      const ridWrites = spyOnRidWrites(databaseId);

      databaseIds.add(databaseId);
      mockedDatabaseBlobDiff.mockReturnValueOnce(deferred.promise);

      const deltaPrefetch = prefetchDatabaseBlobDiff(workspaceId, databaseId);
      const fullPrefetch = prefetchDatabaseBlobDiff(workspaceId, databaseId, { forceFullSync: true });

      deferred.resolve(persistablePage({ timestamp: 701, seqNo: 1 }));
      await Promise.all([deltaPrefetch, fullPrefetch]);

      expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(1);
      expect(mockedOpenRowCollabDB).toHaveBeenCalledTimes(1);
      expect(readRid(databaseId)).toEqual({ timestamp: 701, seqNo: 1 });
      expect(ridWrites()).toHaveLength(1);
    });

    it('serves a cold delta request from a settled full walk and writes its RID once', async () => {
      const workspaceId = 'workspace-settled-full';
      const databaseId = 'database-settled-full';
      const deltaSeedsReady = jest.fn();
      const ridWrites = spyOnRidWrites(databaseId);

      databaseIds.add(databaseId);
      mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 800, seqNo: 1 }));

      await prefetchDatabaseBlobDiff(workspaceId, databaseId, { forceFullSync: true });
      // A full walk alone publishes no RID.
      expect(readRid(databaseId)).toBeNull();

      await prefetchDatabaseBlobDiff(workspaceId, databaseId, { onSeedsReady: deltaSeedsReady });

      expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(1);
      expect(deltaSeedsReady).toHaveBeenCalledTimes(1);
      expect(readRid(databaseId)).toEqual({ timestamp: 800, seqNo: 1 });

      // With the RID a later delta request is incremental, and a later full
      // request still reuses the settled walk.
      mockedDatabaseBlobDiff.mockResolvedValueOnce(readyDiff());
      await prefetchDatabaseBlobDiff(workspaceId, databaseId);
      await prefetchDatabaseBlobDiff(workspaceId, databaseId, { forceFullSync: true });

      expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
      expect(mockedDatabaseBlobDiff.mock.calls[1][2].maxKnownRid).toMatchObject({ timestamp: 800, seqNo: 1 });
      expect(ridWrites()).toHaveLength(1);
    });

    it('keeps a settled covering delta walk for later full requests', async () => {
      const workspaceId = 'workspace-covering';
      const databaseId = 'database-covering';
      const fullSeedsReady = jest.fn();

      databaseIds.add(databaseId);
      mockedDatabaseBlobDiff
        .mockResolvedValueOnce(persistablePage({ timestamp: 900, seqNo: 1 }))
        .mockResolvedValueOnce(readyDiff());

      // A plain grid walks the cold delta, which is the complete snapshot.
      await prefetchDatabaseBlobDiff(workspaceId, databaseId);
      // The grid remounts: its delta request now starts from the RID.
      await prefetchDatabaseBlobDiff(workspaceId, databaseId);
      // A filter is added afterwards: every seed is still in memory.
      await prefetchDatabaseBlobDiff(workspaceId, databaseId, { forceFullSync: true, onSeedsReady: fullSeedsReady });

      expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
      expect(mockedDatabaseBlobDiff.mock.calls[1][2].maxKnownRid).toMatchObject({ timestamp: 900, seqNo: 1 });
      expect(fullSeedsReady).toHaveBeenCalledTimes(1);
      expect(peekDatabaseRowDocSeed(`${databaseId}_rows_${VALID_ROW_ID}`)).not.toBeNull();
    });

    it('walks again for a cold delta request when the settled full walk failed to persist', async () => {
      const workspaceId = 'workspace-unpersisted-full';
      const databaseId = 'database-unpersisted-full';

      databaseIds.add(databaseId);
      mockedDatabaseBlobDiff
        .mockResolvedValueOnce(persistablePage({ timestamp: 950, seqNo: 1 }))
        .mockResolvedValueOnce(persistablePage({ timestamp: 950, seqNo: 1 }));
      mockedOpenRowCollabDB.mockRejectedValueOnce(new Error('indexeddb unavailable'));

      await prefetchDatabaseBlobDiff(workspaceId, databaseId, { forceFullSync: true });
      // The delta request owns the RID, so it must get the rows into storage itself.
      await prefetchDatabaseBlobDiff(workspaceId, databaseId);

      expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
      expect(readRid(databaseId)).toEqual({ timestamp: 950, seqNo: 1 });
    });

    it('counts one full row pass for the walk every request shared', async () => {
      const workspaceId = 'workspace-pass-count';
      const databaseId = 'database-pass-count';
      const deferred = createDeferred<database_blob.DatabaseBlobDiffResponse>();

      databaseIds.add(databaseId);
      dashboardLoadStats.reset();
      mockedDatabaseBlobDiff.mockReturnValueOnce(deferred.promise).mockResolvedValueOnce(readyDiff());

      const prefetches = [
        prefetchDatabaseBlobDiff(workspaceId, databaseId, { forceFullSync: true }),
        prefetchDatabaseBlobDiff(workspaceId, databaseId),
        prefetchDatabaseBlobDiff(workspaceId, databaseId, { forceFullSync: true }),
      ];

      deferred.resolve(persistablePage({ timestamp: 960, seqNo: 1 }));
      await Promise.all(prefetches);
      // An incremental request reads only what changed: not a pass over the rows.
      await prefetchDatabaseBlobDiff(workspaceId, databaseId);

      expect(dashboardLoadStats.snapshot().rowLoadPasses).toEqual({ [databaseId]: 1 });
    });

    it('counts every row of each page fetched as read once, and nothing for a request served from memory', async () => {
      const workspaceId = 'workspace-rows-read';
      const databaseId = 'database-rows-read';
      const firstPage = createDeferred<database_blob.DatabaseBlobDiffResponse>();

      databaseIds.add(databaseId);
      dashboardLoadStats.reset();
      mockedDatabaseBlobDiff
        .mockReturnValueOnce(firstPage.promise)
        .mockResolvedValueOnce(persistablePage({ timestamp: 970, seqNo: 2 }))
        .mockResolvedValueOnce(readyDiff());

      // A plain grid and a chart of the same database share one two-page walk.
      const prefetches = [
        prefetchDatabaseBlobDiff(workspaceId, databaseId),
        prefetchDatabaseBlobDiff(workspaceId, databaseId, { forceFullSync: true }),
      ];

      firstPage.resolve(
        persistablePage({ timestamp: 970, seqNo: 1 }, { hasMore: true, nextCursor: new Uint8Array([1]) })
      );
      await Promise.all(prefetches);
      expect(dashboardLoadStats.snapshot().rowsRead).toEqual({ [databaseId]: 2 });

      // A later chart reuses the settled seeds; the grid's refresh brings no changed row.
      await prefetchDatabaseBlobDiff(workspaceId, databaseId, { forceFullSync: true });
      await prefetchDatabaseBlobDiff(workspaceId, databaseId);

      expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(3);
      expect(dashboardLoadStats.snapshot().rowsRead).toEqual({ [databaseId]: 2 });
    });
  });

  it('shares one multi-page walk among three concurrent consumers', async () => {
    const workspaceId = 'workspace-three-consumers';
    const databaseId = 'database-three-consumers';
    const firstPage = createDeferred<database_blob.DatabaseBlobDiffResponse>();
    const callbacks = [jest.fn(), jest.fn(), jest.fn()];

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockReturnValueOnce(firstPage.promise).mockResolvedValueOnce(readyDiff());

    const prefetches = callbacks.map((onSeedsReady) =>
      prefetchDatabaseBlobDiff(workspaceId, databaseId, { onSeedsReady })
    );

    firstPage.resolve(
      pageDiff({
        hasMore: true,
        nextCursor: new Uint8Array([1]),
      })
    );
    await Promise.all(prefetches);

    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
    callbacks.forEach((callback) => {
      expect(callback).toHaveBeenCalledTimes(1);
    });
  });

  it('walks every page with fixed limits and the original RID', async () => {
    const workspaceId = 'workspace-paged';
    const databaseId = 'database-paged';
    const nextCursor = new Uint8Array([1, 2, 3]);
    const originalRid = { timestamp: 1_721_800_000, seqNo: 7 };
    const firstPage = pageDiff({
      hasMore: true,
      nextCursor,
      rid: { timestamp: 1_721_800_001, seqNo: 1 },
    });
    const finalPage = pageDiff({
      rid: { timestamp: 1_721_800_002, seqNo: 2 },
    });

    databaseIds.add(databaseId);
    localStorage.setItem(`af_database_blob_rid:${databaseId}`, JSON.stringify(originalRid));
    mockedDatabaseBlobDiff.mockResolvedValueOnce(firstPage).mockResolvedValueOnce(finalPage);

    const result = await prefetchDatabaseBlobDiff(workspaceId, databaseId);

    expect(result).toBe(finalPage);
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);

    const firstRequest = mockedDatabaseBlobDiff.mock.calls[0][2];
    const finalRequest = mockedDatabaseBlobDiff.mock.calls[1][2];

    expect(firstRequest).toMatchObject({
      version: 3,
      maxKnownRid: originalRid,
      page: {
        maxItems: 256,
        maxBytes: 16 * 1024 * 1024,
      },
    });
    expect(Array.from(firstRequest.page?.cursor ?? [])).toEqual([]);
    expect(finalRequest.maxKnownRid).toMatchObject(originalRid);
    expect(Array.from(finalRequest.page?.cursor ?? [])).toEqual(Array.from(nextCursor));
    expect(JSON.parse(localStorage.getItem(`af_database_blob_rid:${databaseId}`) ?? 'null')).toEqual({
      timestamp: 1_721_800_002,
      seqNo: 2,
    });
  });

  it.each([
    ['HTTP', { response: { status: 429, headers: { 'retry-after': '30' } } }],
    ['normalized', { code: 1079, retryAfterSecs: 30 }],
    ['HTTP date', { response: { status: 429, headers: { 'Retry-After': 'Thu, 01 Jan 2026 00:00:30 GMT' } } }],
  ])('waits the full server delay for a busy %s response', async (kind, error) => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const databaseId = 'capacity-' + kind;

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockRejectedValueOnce(error).mockResolvedValueOnce(readyDiff());
    const prefetch = prefetchDatabaseBlobDiff('workspace', databaseId);

    await jest.advanceTimersByTimeAsync(29_999);
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await prefetch;
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
  });

  it('defers a retry that exceeds the browser timer range', async () => {
    const databaseId = 'capacity-overflow';
    const failure = { response: { status: 429, headers: { 'retry-after': '2147484' } } };

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockRejectedValueOnce(failure);
    await expect(prefetchDatabaseBlobDiff('workspace', databaseId)).rejects.toBe(failure);
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(1);
  });

  it('retries a busy continuation without skipping rows or consuming the Pending retry', async () => {
    jest.useFakeTimers();
    const databaseId = 'busy-meeting-source';
    const nextCursor = new Uint8Array([9, 8, 7]);

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff
      .mockResolvedValueOnce(pageDiff({ hasMore: true, nextCursor }))
      .mockRejectedValueOnce({ code: 1079, httpStatus: 200, retryAfterSecs: 2 })
      .mockResolvedValueOnce(pageDiff({ status: database_blob.DiffStatus.PENDING, retryAfterSecs: 1 }))
      .mockResolvedValueOnce(readyDiff());

    const prefetch = prefetchDatabaseBlobDiff('workspace', databaseId);

    await jest.advanceTimersByTimeAsync(1999);
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBeNull();
    await jest.advanceTimersByTimeAsync(1001);
    await prefetch;
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(4);
    for (const call of mockedDatabaseBlobDiff.mock.calls.slice(1)) {
      expect(call[2].page?.cursor).toEqual(nextCursor);
    }
  });

  it.each([[1079, 4], [1012, 1]])('bounds capacity retries and fails closed on denial (code %i)', async (code, calls) => {
    jest.useFakeTimers();
    const databaseId = `unavailable-meeting-source-${code}`;
    const failure = { code, httpStatus: 200 };

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockRejectedValue(failure);
    const rejected = expect(prefetchDatabaseBlobDiff('workspace', databaseId)).rejects.toBe(failure);

    await jest.advanceTimersByTimeAsync(8000);
    await rejected;
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(calls);
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBeNull();
  });

  it('retries a Pending page with the same cursor', async () => {
    jest.useFakeTimers();

    const workspaceId = 'workspace-pending';
    const databaseId = 'database-pending';
    const nextCursor = new Uint8Array([9, 8, 7]);

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff
      .mockResolvedValueOnce(pageDiff({ hasMore: true, nextCursor }))
      .mockResolvedValueOnce(
        pageDiff({
          status: database_blob.DiffStatus.PENDING,
          hasMore: true,
          nextCursor,
          retryAfterSecs: 1,
        })
      )
      .mockResolvedValueOnce(readyDiff());

    const prefetch = prefetchDatabaseBlobDiff(workspaceId, databaseId);

    await jest.advanceTimersByTimeAsync(1000);
    await prefetch;

    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(3);
    expect(Array.from(mockedDatabaseBlobDiff.mock.calls[1][2].page?.cursor ?? [])).toEqual(Array.from(nextCursor));
    expect(Array.from(mockedDatabaseBlobDiff.mock.calls[2][2].page?.cursor ?? [])).toEqual(Array.from(nextCursor));
  });

  it('does not advance the RID when a continuation remains Pending', async () => {
    jest.useFakeTimers();

    const workspaceId = 'workspace-still-pending';
    const databaseId = 'database-still-pending';
    const nextCursor = new Uint8Array([3, 2, 1]);
    const onSeedsReady = jest.fn();
    const pendingPage = pageDiff({
      status: database_blob.DiffStatus.PENDING,
      hasMore: true,
      nextCursor,
      retryAfterSecs: 1,
    });

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff
      .mockResolvedValueOnce(
        persistablePage(
          { timestamp: 20, seqNo: 1 },
          {
            hasMore: true,
            nextCursor,
          }
        )
      )
      .mockResolvedValueOnce(pendingPage)
      .mockResolvedValueOnce(pendingPage);

    const prefetch = prefetchDatabaseBlobDiff(workspaceId, databaseId, {
      onSeedsReady,
    });

    await jest.advanceTimersByTimeAsync(1000);
    const result = await prefetch;

    expect(result).toBe(pendingPage);
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBeNull();
    expect(onSeedsReady).toHaveBeenCalledTimes(1);
    expect(mockedOpenRowCollabDB).not.toHaveBeenCalled();

    mockedDatabaseBlobDiff.mockResolvedValueOnce(readyDiff());
    await prefetchDatabaseBlobDiff(workspaceId, databaseId, {
      forceFullSync: true,
    });

    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(4);
  });

  it('discards collected pages and restarts from the original RID', async () => {
    const workspaceId = 'workspace-restart';
    const databaseId = 'database-restart';
    const nextCursor = new Uint8Array([4, 5, 6]);
    const abandonedPage = persistablePage(
      { timestamp: 99, seqNo: 0 },
      {
        hasMore: true,
        nextCursor,
      }
    );
    const restartResponse = pageDiff({
      restartRequired: true,
    });
    const replacementPage = pageDiff({
      rid: { timestamp: 7, seqNo: 3 },
    });

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff
      .mockResolvedValueOnce(abandonedPage)
      .mockResolvedValueOnce(restartResponse)
      .mockResolvedValueOnce(replacementPage);

    await prefetchDatabaseBlobDiff(workspaceId, databaseId);

    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(3);
    expect(Array.from(mockedDatabaseBlobDiff.mock.calls[0][2].page?.cursor ?? [])).toEqual([]);
    expect(Array.from(mockedDatabaseBlobDiff.mock.calls[1][2].page?.cursor ?? [])).toEqual(Array.from(nextCursor));
    expect(Array.from(mockedDatabaseBlobDiff.mock.calls[2][2].page?.cursor ?? [])).toEqual([]);
    expect(mockedDatabaseBlobDiff.mock.calls.map(([, , request]) => request.maxKnownRid)).toEqual([null, null, null]);
    expect(JSON.parse(localStorage.getItem(`af_database_blob_rid:${databaseId}`) ?? 'null')).toEqual({
      timestamp: 7,
      seqNo: 3,
    });
    expect(mockedOpenRowCollabDB).not.toHaveBeenCalled();
  });

  it('withholds delta seeds and persistence until the terminal page', async () => {
    const workspaceId = 'workspace-stream-delta';
    const databaseId = 'database-stream-delta';
    const onSeedsReady = jest.fn();
    const finalPage = createDeferred<database_blob.DatabaseBlobDiffResponse>();

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff
      .mockResolvedValueOnce(
        persistablePage(
          { timestamp: 400, seqNo: 1 },
          {
            hasMore: true,
            nextCursor: new Uint8Array([1]),
          }
        )
      )
      .mockReturnValueOnce(finalPage.promise);

    const prefetch = prefetchDatabaseBlobDiff(workspaceId, databaseId, { onSeedsReady });

    await flushPendingWork();

    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
    expect(onSeedsReady).not.toHaveBeenCalled();
    expect(mockedOpenRowCollabDB).not.toHaveBeenCalled();

    finalPage.resolve(readyDiff());
    await prefetch;

    expect(onSeedsReady).toHaveBeenCalledTimes(1);
    expect(mockedOpenRowCollabDB).toHaveBeenCalledTimes(1);
  });

  it('withholds full-sync seeds until the terminal page', async () => {
    const workspaceId = 'workspace-stream-full';
    const databaseId = 'database-stream-full';
    const onSeedsReady = jest.fn();
    const finalPage = createDeferred<database_blob.DatabaseBlobDiffResponse>();

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff
      .mockResolvedValueOnce(pageDiff({ hasMore: true, nextCursor: new Uint8Array([1]) }))
      .mockReturnValueOnce(finalPage.promise);

    const prefetch = prefetchDatabaseBlobDiff(workspaceId, databaseId, {
      forceFullSync: true,
      onSeedsReady,
    });

    await flushPendingWork();

    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
    expect(onSeedsReady).not.toHaveBeenCalled();

    finalPage.resolve(readyDiff());
    await prefetch;

    expect(onSeedsReady).toHaveBeenCalledTimes(1);
  });

  it('stages ready pages and reads them one at a time after the terminal page', async () => {
    const databaseId = 'database-staged-pages';
    const firstPage = pageDiff({
      hasMore: true,
      nextCursor: new Uint8Array([1]),
      rid: { timestamp: 10, seqNo: 1 },
    });
    const finalPage = pageDiff({ rid: { timestamp: 10, seqNo: 2 } });
    const { stage, append, read, clear } = createMockPageStage();
    const stageSpy = jest.spyOn(pageStageModule, 'createDatabaseBlobDiffPageStage').mockReturnValueOnce(stage);

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(firstPage).mockResolvedValueOnce(finalPage);

    await prefetchDatabaseBlobDiff('workspace-staged-pages', databaseId);

    expect(append).toHaveBeenCalledTimes(2);
    expect(read.mock.calls.map(([pageIndex]) => pageIndex)).toEqual([0, 1, 0, 1]);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBe(JSON.stringify({ timestamp: 10, seqNo: 2 }));

    stageSpy.mockRestore();
  });

  it('copies cached row seed bytes out of the decoded page buffer', async () => {
    const databaseId = 'database-owned-seed';

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 15, seqNo: 1 }));

    await prefetchDatabaseBlobDiff('workspace-owned-seed', databaseId);

    const seed = takeDatabaseRowDocSeed(`${databaseId}_rows_${VALID_ROW_ID}`);

    expect(Array.from(seed?.bytes ?? [])).toEqual([1, 2, 3]);
    expect(seed?.bytes.byteLength).toBe(3);
    expect(seed?.bytes.buffer.byteLength).toBe(3);
  });

  it('fences a reset row out of a blob request that is still in flight', async () => {
    const databaseId = 'database-reset-fence';
    const deferred = createDeferred<database_blob.DatabaseBlobDiffResponse>();

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockReturnValueOnce(deferred.promise);

    const prefetch = prefetchDatabaseBlobDiff('workspace-reset-fence', databaseId);

    invalidateDatabaseRowDocSeed(VALID_ROW_ID);
    deferred.resolve(persistablePage({ timestamp: 16, seqNo: 1 }));
    await prefetch;

    expect(takeDatabaseRowDocSeed(`${databaseId}_rows_${VALID_ROW_ID}`)).toBeNull();
    expect(mockedOpenRowCollabDB).not.toHaveBeenCalled();
  });

  it('invalidates a seed reference that a row loader already captured', async () => {
    const databaseId = 'database-captured-reset-seed';

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 16, seqNo: 2 }));

    await prefetchDatabaseBlobDiff('workspace-captured-reset-seed', databaseId);

    const capturedSeed = takeDatabaseRowDocSeed(`${databaseId}_rows_${VALID_ROW_ID}`);

    if (!capturedSeed) throw new Error('expected the row loader to capture a seed');
    expect(isDatabaseRowDocSeedCurrent(capturedSeed)).toBe(true);

    invalidateDatabaseRowDocSeed(VALID_ROW_ID);

    expect(isDatabaseRowDocSeedCurrent(capturedSeed)).toBe(false);
  });

  it('rechecks the reset fence after an asynchronous row storage open', async () => {
    const databaseId = 'database-reset-open-fence';
    const deferredOpen = createDeferred<Awaited<ReturnType<typeof openRowCollabDBWithProvider>>>();
    const doc = { destroy: jest.fn() };
    const provider = { destroy: jest.fn().mockResolvedValue(undefined), whenPersisted: jest.fn().mockResolvedValue(undefined) };

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 17, seqNo: 1 }));
    mockedOpenRowCollabDB.mockReturnValueOnce(deferredOpen.promise);

    const prefetch = prefetchDatabaseBlobDiff('workspace-reset-open-fence', databaseId);

    for (let attempt = 0; attempt < 5 && mockedOpenRowCollabDB.mock.calls.length === 0; attempt += 1) {
      await flushPendingWork();
    }

    expect(mockedOpenRowCollabDB).toHaveBeenCalledTimes(1);
    invalidateDatabaseRowDocSeed(VALID_ROW_ID);
    deferredOpen.resolve({ doc, provider } as unknown as Awaited<ReturnType<typeof openRowCollabDBWithProvider>>);
    await prefetch;

    expect(mockedApplyYDoc).not.toHaveBeenCalled();
    expect(provider.destroy).toHaveBeenCalledTimes(1);
    expect(doc.destroy).toHaveBeenCalledTimes(1);
    expect(takeDatabaseRowDocSeed(`${databaseId}_rows_${VALID_ROW_ID}`)).toBeNull();
  });

  it('falls back to row sync when provisional page staging fails', async () => {
    const databaseId = 'database-stage-failure';
    const diff = pageDiff({
      hasMore: true,
      nextCursor: new Uint8Array([1]),
      rid: { timestamp: 20, seqNo: 1 },
    });
    const onSeedsReady = jest.fn();
    const { stage, append, read, clear } = createMockPageStage({ failAppend: true });
    const stageSpy = jest.spyOn(pageStageModule, 'createDatabaseBlobDiffPageStage').mockReturnValueOnce(stage);

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(diff);

    await expect(prefetchDatabaseBlobDiff('workspace-stage-failure', databaseId, { onSeedsReady })).resolves.toBe(diff);

    expect(append).toHaveBeenCalledTimes(1);
    expect(read).not.toHaveBeenCalled();
    expect(clear).toHaveBeenCalledTimes(1);
    expect(onSeedsReady).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBeNull();

    stageSpy.mockRestore();
  });

  it('rejects a final page that carries a continuation cursor', async () => {
    const databaseId = 'database-final-cursor';
    const { stage, clear } = createMockPageStage();
    const stageSpy = jest.spyOn(pageStageModule, 'createDatabaseBlobDiffPageStage').mockReturnValueOnce(stage);

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(pageDiff({ hasMore: false, nextCursor: new Uint8Array([1]) }));

    await expect(prefetchDatabaseBlobDiff('workspace-final-cursor', databaseId)).rejects.toThrow(
      'final page contained a continuation cursor'
    );
    expect(clear).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBeNull();

    stageSpy.mockRestore();
  });

  it('rejects a non-final page that omits its continuation cursor', async () => {
    const databaseId = 'database-missing-cursor';

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(pageDiff({ hasMore: true, nextCursor: new Uint8Array() }));

    await expect(prefetchDatabaseBlobDiff('workspace-missing-cursor', databaseId)).rejects.toThrow(
      'non-final page omitted its continuation cursor'
    );
  });

  it('rejects a repeated continuation cursor', async () => {
    const databaseId = 'database-repeated-cursor';
    const repeatedCursor = new Uint8Array([5]);

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff
      .mockResolvedValueOnce(pageDiff({ hasMore: true, nextCursor: repeatedCursor }))
      .mockResolvedValueOnce(pageDiff({ hasMore: true, nextCursor: repeatedCursor }));

    await expect(prefetchDatabaseBlobDiff('workspace-repeated-cursor', databaseId)).rejects.toThrow(
      'server repeated a continuation cursor'
    );
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
  });

  it('falls back to row sync once restarts are exhausted', async () => {
    const workspaceId = 'workspace-restart-loop';
    const databaseId = 'database-restart-loop';
    const onSeedsReady = jest.fn();
    const restartResponse = pageDiff({ restartRequired: true });

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff
      .mockResolvedValueOnce(restartResponse)
      .mockResolvedValueOnce(restartResponse)
      .mockResolvedValueOnce(restartResponse);

    const result = await prefetchDatabaseBlobDiff(workspaceId, databaseId, { onSeedsReady });

    expect(result).toBe(restartResponse);
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(3);
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBeNull();
    expect(onSeedsReady).toHaveBeenCalledTimes(1);

    // An exhausted walk holds no complete seed set, so it must not be reused.
    mockedDatabaseBlobDiff.mockResolvedValueOnce(readyDiff());
    await prefetchDatabaseBlobDiff(workspaceId, databaseId, { forceFullSync: true });

    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(4);
  });

  it('leaves the RID unadvanced when a page fails to persist', async () => {
    const workspaceId = 'workspace-persist-failure';
    const databaseId = 'database-persist-failure';

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 500, seqNo: 4 }));
    mockedOpenRowCollabDB.mockRejectedValueOnce(new Error('indexeddb unavailable'));

    await prefetchDatabaseBlobDiff(workspaceId, databaseId);

    expect(mockedOpenRowCollabDB).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBeNull();
  });

  it.each([false, true])('rejects strict restore reuse after ordinary persistence fails (settled: %s)', async (settled) => {
    const databaseId = `database-strict-persistence-${settled}`;
    const deferred = createDeferred<database_blob.DatabaseBlobDiffResponse>();

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockReturnValueOnce(deferred.promise);
    mockedOpenRowCollabDB.mockRejectedValueOnce(new Error('indexeddb unavailable'));
    const ordinary = prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });

    if (settled) {
      deferred.resolve(persistablePage({ timestamp: 501, seqNo: 1 }));
      await ordinary;
    }

    const strict = prefetchDatabaseBlobDiff('workspace', databaseId, {
      forceFullSync: true, requirePersistence: true,
    });
    const rejected = expect(strict).rejects.toThrow('could not be saved locally');

    if (!settled) deferred.resolve(persistablePage({ timestamp: 501, seqNo: 1 }));
    await ordinary;
    await rejected;
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(1);

    // A later restore retry must repair persistence instead of reusing the failed result.
    mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 501, seqNo: 1 }));
    await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true, requirePersistence: true });
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(2);
  });

  it('reuses successful ordinary persistence for a strict restore reader', async () => {
    const databaseId = 'database-strict-persistence-success';

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 502, seqNo: 1 }));
    await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true });
    await prefetchDatabaseBlobDiff('workspace', databaseId, { forceFullSync: true, requirePersistence: true });
    expect(mockedDatabaseBlobDiff).toHaveBeenCalledTimes(1);
  });

  it('advances the RID when the same page persists cleanly', async () => {
    const workspaceId = 'workspace-persist-success';
    const databaseId = 'database-persist-success';

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(persistablePage({ timestamp: 500, seqNo: 4 }));
    mockedOpenRowCollabDB.mockResolvedValueOnce({
      doc: { destroy: jest.fn() },
      provider: { destroy: jest.fn().mockResolvedValue(undefined), whenPersisted: jest.fn().mockResolvedValue(undefined) },
    } as unknown as Awaited<ReturnType<typeof openRowCollabDBWithProvider>>);

    await prefetchDatabaseBlobDiff(workspaceId, databaseId);

    expect(JSON.parse(localStorage.getItem(`af_database_blob_rid:${databaseId}`) ?? 'null')).toEqual({
      timestamp: 500,
      seqNo: 4,
    });
  });

  it('applies an authoritative row tombstone before advancing the RID', async () => {
    const databaseId = 'database-delete-success';

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(deletePage({ timestamp: 600, seqNo: 2 }));

    await prefetchDatabaseBlobDiff('workspace-delete-success', databaseId);

    expect(mockedDeleteOutbox).toHaveBeenCalledWith(VALID_ROW_ID, {
      session: { userId: 'user-1', workspaceId: 'workspace-delete-success' },
      skipActiveDrain: true,
      storageFence: { databaseId, epoch: null, cacheEpoch: null },
    });
    expect(mockedDeleteCollabDB).toHaveBeenCalledWith(VALID_ROW_ID, {
      destroyDoc: false,
      storageFence: { databaseId, epoch: null, cacheEpoch: null },
    });
    expect(mockedDeleteCollabDB).toHaveBeenCalledWith(`${databaseId}_rows_${VALID_ROW_ID}`, {
      storageFence: { databaseId, epoch: null, cacheEpoch: null },
    });
    expect(mockedDeleteRow).toHaveBeenCalledWith(`${databaseId}_rows_${VALID_ROW_ID}`);
    expect(JSON.parse(localStorage.getItem(`af_database_blob_rid:${databaseId}`) ?? 'null')).toEqual({
      timestamp: 600,
      seqNo: 2,
    });
  });

  it('does not apply a non-terminal row tombstone', async () => {
    const databaseId = 'database-delete-terminal-gate';
    const terminalPage = createDeferred<database_blob.DatabaseBlobDiffResponse>();

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff
      .mockResolvedValueOnce(
        deletePage(
          { timestamp: 700, seqNo: 1 },
          {
            hasMore: true,
            nextCursor: new Uint8Array([4]),
          }
        )
      )
      .mockReturnValueOnce(terminalPage.promise);

    const prefetch = prefetchDatabaseBlobDiff('workspace-delete-terminal-gate', databaseId);

    await flushPendingWork();

    expect(mockedDeleteOutbox).not.toHaveBeenCalled();
    expect(mockedDeleteCollabDB).not.toHaveBeenCalled();
    expect(mockedDeleteRow).not.toHaveBeenCalled();

    terminalPage.resolve(readyDiff());
    await prefetch;

    expect(mockedDeleteCollabDB).toHaveBeenCalledTimes(2);
    expect(mockedDeleteRow).toHaveBeenCalledTimes(1);
  });

  it('uses the session captured before a paged tombstone finishes', async () => {
    const workspaceId = 'workspace-origin';
    const databaseId = 'database-delete-session-scope';
    const originSession = { userId: 'user-1', workspaceId };
    const terminalPage = createDeferred<database_blob.DatabaseBlobDiffResponse>();

    databaseIds.add(databaseId);
    mockedGetCurrentOutboxSession.mockReturnValueOnce(originSession);
    mockedDatabaseBlobDiff
      .mockResolvedValueOnce(
        deletePage(
          { timestamp: 750, seqNo: 1 },
          {
            hasMore: true,
            nextCursor: new Uint8Array([5]),
          }
        )
      )
      .mockReturnValueOnce(terminalPage.promise);

    const prefetch = prefetchDatabaseBlobDiff(workspaceId, databaseId);

    await flushPendingWork();
    mockedGetCurrentOutboxSession.mockReturnValue({ userId: 'user-1', workspaceId: 'workspace-replacement' });
    terminalPage.resolve(readyDiff());
    await prefetch;

    expect(mockedGetCurrentOutboxSession).toHaveBeenCalledTimes(1);
    expect(mockedDeleteOutbox).toHaveBeenCalledWith(VALID_ROW_ID, {
      session: originSession,
      skipActiveDrain: true,
      storageFence: { databaseId, epoch: null, cacheEpoch: null },
    });
  });

  it('leaves the RID unchanged when a row tombstone cannot be persisted', async () => {
    const databaseId = 'database-delete-failure';
    const cachedRid = { timestamp: 10, seqNo: 3 };

    databaseIds.add(databaseId);
    localStorage.setItem(`af_database_blob_rid:${databaseId}`, JSON.stringify(cachedRid));
    mockedDatabaseBlobDiff.mockResolvedValueOnce(deletePage({ timestamp: 800, seqNo: 5 }));
    mockedDeleteCollabDB.mockResolvedValueOnce(false);

    await prefetchDatabaseBlobDiff('workspace-delete-failure', databaseId);

    expect(mockedDeleteRow).toHaveBeenCalledWith(`${databaseId}_rows_${VALID_ROW_ID}`);
    expect(JSON.parse(localStorage.getItem(`af_database_blob_rid:${databaseId}`) ?? 'null')).toEqual(cachedRid);
  });

  it('leaves the RID unchanged when legacy row storage cannot be deleted', async () => {
    const databaseId = 'database-legacy-delete-failure';

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(deletePage({ timestamp: 850, seqNo: 1 }));
    mockedDeleteCollabDB.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await prefetchDatabaseBlobDiff('workspace-legacy-delete-failure', databaseId);

    expect(mockedDeleteCollabDB).toHaveBeenNthCalledWith(1, VALID_ROW_ID, {
      destroyDoc: false,
      storageFence: { databaseId, epoch: null, cacheEpoch: null },
    });
    expect(mockedDeleteCollabDB).toHaveBeenNthCalledWith(2, `${databaseId}_rows_${VALID_ROW_ID}`, {
      storageFence: { databaseId, epoch: null, cacheEpoch: null },
    });
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBeNull();
  });

  it('waits for every tombstone in a failed delete batch to settle', async () => {
    const databaseId = 'database-delete-batch-failure';
    const delayedDelete = createDeferred<boolean>();
    let settled = false;

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(
      database_blob.DatabaseBlobDiffResponse.create({
        status: database_blob.DiffStatus.READY,
        creates: [],
        updates: [],
        deletes: [
          {
            rowId: VALID_ROW_ID_BYTES,
            rid: { timestamp: 875, seqNo: 1 },
          },
          {
            rowId: SECOND_VALID_ROW_ID_BYTES,
            rid: { timestamp: 875, seqNo: 2 },
          },
        ],
        page: {
          hasMore: false,
          nextCursor: new Uint8Array(),
          restartRequired: false,
        },
      })
    );
    mockedDeleteCollabDB.mockImplementation((name) => {
      if (name === VALID_ROW_ID) return Promise.reject(new Error('current row delete failed'));
      if (name === SECOND_VALID_ROW_ID) return delayedDelete.promise;
      return Promise.resolve(true);
    });

    const prefetch = prefetchDatabaseBlobDiff('workspace-delete-batch-failure', databaseId).finally(() => {
      settled = true;
    });

    await flushPendingWork();

    expect(settled).toBe(false);
    expect(mockedDeleteCollabDB).toHaveBeenCalledWith(SECOND_VALID_ROW_ID, {
      destroyDoc: false,
      storageFence: { databaseId, epoch: null, cacheEpoch: null },
    });

    delayedDelete.resolve(true);
    await prefetch;

    expect(settled).toBe(true);
    expect(mockedDeleteRow).toHaveBeenCalledWith(`${databaseId}_rows_${VALID_ROW_ID}`);
    expect(mockedDeleteRow).toHaveBeenCalledWith(`${databaseId}_rows_${SECOND_VALID_ROW_ID}`);
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBeNull();
  });

  it('does not advance the RID for a malformed row tombstone', async () => {
    const databaseId = 'database-delete-invalid';

    databaseIds.add(databaseId);
    mockedDatabaseBlobDiff.mockResolvedValueOnce(
      deletePage(
        { timestamp: 900, seqNo: 1 },
        {
          rowId: new Uint8Array([1, 2, 3]),
        }
      )
    );

    await prefetchDatabaseBlobDiff('workspace-delete-invalid', databaseId);

    expect(mockedDeleteCollabDB).not.toHaveBeenCalled();
    expect(localStorage.getItem(`af_database_blob_rid:${databaseId}`)).toBeNull();
  });
});
