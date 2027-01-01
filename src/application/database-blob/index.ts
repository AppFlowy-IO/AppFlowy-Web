
import { stringify as uuidStringify } from 'uuid';
import * as Y from 'yjs';

import { ERROR_CODE } from '@/application/constants';
import { hasRowConditionData, invalidateRowConditionCache } from '@/application/database-yjs/condition-value-cache';
import { dashboardLoadStats } from '@/application/database-yjs/dashboard-load-stats';
import { DASHBOARD_LOADING } from '@/application/database-yjs/dashboard-loading';
import { rowIdFromBytes } from '@/application/database-yjs/row-id';
import { getRowKey } from '@/application/database-yjs/row_meta';
import {
  captureDatabaseStorageFence,
  rotateDatabaseStorageFence,
  publishWithDatabaseStorageFence,
  deleteCollabDB,
  getCachedProviderDoc,
  getCachedRowProvider,
  hasSharedCollabData,
  openCollabDBWithProvider,
  openRowCollabDBWithProvider,
} from '@/application/db';
import {
  DatabaseStorageGenerationChangedError,
  type DatabaseStorageFence,
  isDatabaseStorageFenceCurrent,
  withDatabaseStorageFence,
} from '@/application/db/database-storage-fence';
import { readErrorIdentity } from '@/application/errors/error-message';
import { deleteRow as deleteCachedRow, getCachedRowDoc } from '@/application/services/js-services/cache';
import { databaseBlobDiff } from '@/application/services/js-services/http/http_api';
import { EventType, on } from '@/application/session/event';
import { captureTokenSession, isTokenSessionCurrent, type TokenSessionWitness } from '@/application/session/token';
import { deleteOutboxByObjectId, getCurrentOutboxSession, type SyncOutboxSession } from '@/application/sync-outbox';
import { YDoc, YjsEditorKey } from '@/application/types';
import { abortableDelay, throwIfAborted } from '@/application/utils/shared-request';
import { applyYDoc } from '@/application/ydoc/apply';
import { database_blob } from '@/proto/database_blob';
import { Log } from '@/utils/log';

import { createDatabaseBlobDiffPageStage, type DatabaseBlobDiffPageStage } from './page-stage';
import { releaseDatabaseRowDocs, retainDatabaseRowDocs } from './row-doc-retention';
import {
  createDatabaseRowDocSeed,
  invalidateDatabaseRowDocSeedGeneration,
  type DatabaseRowDocSeed,
  isDatabaseRowDocSeedCurrent,
} from './row-seed-fence';

type DatabaseBlobRowRid = {
  timestamp: number;
  seqNo: number;
  storageEpoch?: string | null;
};

type PrefetchOptions = {
  /** Restore completion requires every page to reach canonical row storage. */
  requirePersistence?: boolean;
  priorityRowIds?: string[];
  /**
   * Fetch a complete row seed set even when a cached RID exists. Filtered and
   * sorted views need row data for the full view, not only recent changes.
   */
  forceFullSync?: boolean;
  /** Allow the next caller to reuse this entry after it settles. */
  reuseSettled?: boolean;
  /** Called after a terminal page makes the cached seeds committable. */
  onSeedsReady?: () => void;
  /**
   * Called when a non-terminal page, or a restart or failure that dropped
   * provisional seeds, changed what filter and sort can read before
   * `onSeedsReady`. See `getDatabaseRowDocFromSeed`.
   */
  onSeedsProgress?: () => void;
};

class InvalidatedRows extends Set<string> {
  all = false;
  storageFence?: DatabaseStorageFence;
  session?: TokenSessionWitness;

  has(rowId: string): boolean {
    return (
      this.all ||
      Boolean(this.session && !isTokenSessionCurrent(this.session)) ||
      Boolean(this.storageFence && !isDatabaseStorageFenceCurrent(this.storageFence)) ||
      super.has(rowId)
    );
  }
}

type SharedPrefetchEntry = {
  abortController: AbortController;
  downloading: boolean;
  invalidated?: boolean;
  session: TokenSessionWitness;
  /** A released snapshot must catch up before another view consumes it. */
  needsRevalidation?: boolean;
  snapshotRid?: DatabaseBlobRowRid | null;
  seedRowIds: Set<string>;
  storageFence?: DatabaseStorageFence;
  priorityRowIds: Set<string>;
  /** Rows reset after this prefetch started must not consume its stale snapshot. */
  invalidatedRowIds: InvalidatedRows;
  onSeedsReadyCallbacks: Set<() => void>;
  onSeedsProgressCallbacks: Set<() => void>;
  /** Row keys this walk published provisional seeds for before its terminal page. */
  provisionalRowKeys: Set<string>;
  seedsReady: boolean;
  hasCompleteSeedSet: boolean;
  /** True only after all pages reached durable canonical storage. */
  persisted?: boolean;
  coversFullSnapshot: boolean;
  /**
   * The walk publishes its RID once every page is persisted. True for a delta
   * request; a full walk turns it on when a delta request joins it.
   */
  writesRid: boolean;
  /** The RID was published, by the walk or for a delta request that joined it later. */
  ridWritten?: boolean;
  /** The newest RID the walk read, known once its terminal page arrived. */
  maxRid?: DatabaseBlobRowRid | null;
  /** Every page reached row storage, so `maxRid` may be published. */
  rowsPersisted?: boolean;
  /**
   * A caller needs the walk to finish although no view retains the database:
   * a restore, or a caller outside a mounted view. Other unfinished downloads
   * abort once the last retainer leaves.
   */
  mustFinish: boolean;
  /** The walk was cancelled because the last retainer left. */
  stopped?: boolean;
  reuseSettled?: boolean;
  settled?: boolean;
  clearWhenSettled?: boolean;
  promise?: Promise<database_blob.DatabaseBlobDiffResponse>;
};

type FetchDiffResult = {
  diff: database_blob.DatabaseBlobDiffResponse;
  ready: boolean;
  /**
   * Provisional pages are encoded and staged outside the JS heap. They remain
   * invisible until a terminal Ready page validates the complete walk.
   */
  stagedPages: DatabaseBlobDiffPageStage | null;
};

const RID_CACHE_PREFIX = 'af_database_blob_rid:';
const APPLY_CONCURRENCY = 6;
const MAX_ROW_DOC_SEEDS = 2000;
const MAX_ROW_DOC_SEEDS_LOOKUP = 10000;
const BLOB_DIFF_PENDING_RETRIES = 1;
const BLOB_DIFF_CAPACITY_RETRIES = 3;
const BLOB_DIFF_DEFAULT_RETRY_MS = 1000;
const BLOB_DIFF_MAX_RETRY_MS = 5000;
const BLOB_DIFF_PAGE_MAX_ITEMS = 256;
const BLOB_DIFF_PAGE_MAX_BYTES = 16 * 1024 * 1024;
const BLOB_DIFF_MAX_RESTARTS = 2;

/**
 * How long a database keeps its seeds and row docs after the last view that
 * retained it unmounts (`tokens.json` `loading.sourceIdleReleaseMs`). A view
 * mounted in that window, such as a dashboard widget opened right after its
 * source grid, joins the settled seed set instead of walking every page again.
 */
export const ROW_DOC_SEED_CACHE_RELEASE_GRACE_MS = DASHBOARD_LOADING.sourceIdleReleaseMs;
/**
 * Released databases whose seeds are kept at once; the oldest is released
 * first. This bounds idle cache retention independently of dashboard size;
 * active sources are retained for as long as their widgets need them.
 */
export const MAX_RELEASED_ROW_DOC_SEED_CACHES = 13;
/** Set from a sign-out until the next sign-in: released seeds are cleared at once. */
let releaseRowDocSeedsWithoutGrace = false;

const readyStatus = database_blob.DiffStatus.READY;
const pendingStatus = database_blob.DiffStatus.PENDING;
const sharedPrefetchEntries = new Map<string, SharedPrefetchEntry>();

function hasReusableSnapshot(entry: SharedPrefetchEntry, databaseId: string) {
  return Boolean(
    entry.settled &&
    entry.persisted &&
    entry.coversFullSnapshot &&
    entry.hasCompleteSeedSet &&
    entry.snapshotRid &&
    !entry.invalidated &&
    entry.invalidatedRowIds.size === 0 &&
    !entry.invalidatedRowIds.all &&
    isTokenSessionCurrent(entry.session) &&
    (!entry.storageFence || isDatabaseStorageFenceCurrent(entry.storageFence)) &&
    entry.seedRowIds.size <= MAX_ROW_DOC_SEEDS_LOOKUP &&
    Array.from(entry.seedRowIds).every((rowId) => {
      const key = getRowKey(databaseId, rowId);

      return (
        peekDatabaseRowDocSeed(key) ||
        hasCurrentSeedDocument(readSeedDoc(rowDocSeedDocCache.get(key))) ||
        hasCurrentSeedDocument(getCachedRowDoc(key))
      );
    })
  );
}

function ridCacheKey(databaseId: string) {
  return `${RID_CACHE_PREFIX}${databaseId}`;
}

function sharedPrefetchKey(workspaceId: string, databaseId: string) {
  return `${workspaceId}:${databaseId}:delta`;
}

function fullSharedPrefetchKey(workspaceId: string, databaseId: string) {
  return `${workspaceId}:${databaseId}:full`;
}

function sharedPrefetchKeyForOptions(workspaceId: string, databaseId: string, options?: PrefetchOptions) {
  return options?.forceFullSync
    ? fullSharedPrefetchKey(workspaceId, databaseId)
    : sharedPrefetchKey(workspaceId, databaseId);
}

function isSharedPrefetchEntryCurrent(entry: SharedPrefetchEntry) {
  return !entry.invalidated && (!entry.storageFence || isDatabaseStorageFenceCurrent(entry.storageFence));
}

/** A settled walk whose seeds are the complete snapshot, so a full request reuses it. */
function isSettledCoveringEntry(entry: SharedPrefetchEntry) {
  return Boolean(
    entry.settled && entry.coversFullSnapshot && entry.hasCompleteSeedSet && isSharedPrefetchEntryCurrent(entry)
  );
}

/**
 * Whether a full walk already does the work of a delta request that has no
 * RID. A walk in flight does; a settled one only if it persisted every row,
 * since the delta request publishes its RID.
 */
function fullWalkServesColdDelta(entry: SharedPrefetchEntry) {
  if (!entry.promise || !isSharedPrefetchEntryCurrent(entry)) return false;
  return entry.settled ? entry.hasCompleteSeedSet && entry.rowsPersisted === true : true;
}

function findSharedPrefetchEntry(
  workspaceId: string,
  databaseId: string,
  options?: PrefetchOptions
): { sharedKey: string; entry?: SharedPrefetchEntry; joinsFullWalk?: boolean } {
  const requestedKey = sharedPrefetchKeyForOptions(workspaceId, databaseId, options);
  const requestedEntry = sharedPrefetchEntries.get(requestedKey);

  if (options?.forceFullSync) {
    if (requestedEntry) return { sharedKey: requestedKey, entry: requestedEntry };

    // A cold delta request has no RID and therefore already asks the server for
    // the complete snapshot. A later filtered/sorted view can reuse that work.
    const deltaKey = sharedPrefetchKey(workspaceId, databaseId);
    const deltaEntry = sharedPrefetchEntries.get(deltaKey);

    return deltaEntry?.coversFullSnapshot ? { sharedKey: deltaKey, entry: deltaEntry } : { sharedKey: requestedKey };
  }

  if (!requestedEntry || requestedEntry.settled) {
    const fullKey = fullSharedPrefetchKey(workspaceId, databaseId);
    const fullEntry = sharedPrefetchEntries.get(fullKey);

    if (fullEntry && !fullEntry.invalidated &&
        ((!fullEntry.settled && fullEntry.coversFullSnapshot) ||
          (fullEntry.needsRevalidation && hasReusableSnapshot(fullEntry, databaseId)))) {
      return { sharedKey: fullKey, entry: fullEntry, joinsFullWalk: true };
    }
  }

  const joinsRequestedEntry =
    requestedEntry?.promise &&
    isSharedPrefetchEntryCurrent(requestedEntry) &&
    (!requestedEntry.settled || (requestedEntry.reuseSettled && requestedEntry.hasCompleteSeedSet));

  // The mirror case: without a RID this delta request would walk the complete
  // snapshot as well, so it joins the full walk of a filtered/sorted view.
  if (!joinsRequestedEntry && readCachedRid(databaseId) === null) {
    const fullKey = fullSharedPrefetchKey(workspaceId, databaseId);
    const fullEntry = sharedPrefetchEntries.get(fullKey);

    if (fullEntry && fullWalkServesColdDelta(fullEntry)) {
      return { sharedKey: fullKey, entry: fullEntry, joinsFullWalk: true };
    }
  }

  return { sharedKey: requestedKey, entry: requestedEntry };
}

function sharedPrefetchEntryMatchesDatabase(sharedKey: string, databaseId: string) {
  return sharedKey.includes(`:${databaseId}:`) || sharedKey.endsWith(`:${databaseId}`);
}

/** Entries are found by identity: a settled covering entry moves from the delta key to the full key. */
function forgetSharedPrefetchEntry(entry: SharedPrefetchEntry) {
  for (const [key, registered] of sharedPrefetchEntries) {
    if (registered === entry) sharedPrefetchEntries.delete(key);
  }
}

/**
 * The databases whose rows the tab holds in memory, each with the storage
 * fence of the walk that brought them: that walk settled with the complete
 * snapshot, and its seeds were not released since.
 */
const residentDatabases = new Map<string, DatabaseStorageFence | undefined>();
const sourceResidencyListeners = new Set<() => void>();

/**
 * Whether the tab holds the rows of the database in memory already, so a
 * dashboard widget of it loads nothing cold and starts without a load slot
 * (`loading-schedule.json` `format.residency`): a settled walk of it with its
 * complete seed set, not invalidated by a restore, whose seeds were not
 * released (a mounted view retains the database, or the last one left it less
 * than `sourceIdleReleaseMs` ago). The seed set is the complete snapshot: a
 * delta walk brings only the rows changed since its RID, and a view that
 * needs every row would still download them all. A walk in flight is not
 * resident; the seeds of an earlier walk stay resident while it refreshes them.
 */
export function isDatabaseSourceResident(databaseId: string) {
  if (!residentDatabases.has(databaseId)) return false;
  const fence = residentDatabases.get(databaseId);

  return !fence || isDatabaseStorageFenceCurrent(fence);
}

/**
 * Whether the tab holds every row of the database in memory: it is resident
 * (`isDatabaseSourceResident`), or the walk that will make it resident has
 * committed its complete seed set and is still writing its pages to storage.
 * Residency listeners also hear when a walk ends that held the rows without
 * making the database resident.
 */
export function holdsDatabaseSourceRows(databaseId: string) {
  if (isDatabaseSourceResident(databaseId)) return true;

  for (const [key, entry] of sharedPrefetchEntries) {
    if (
      sharedPrefetchEntryMatchesDatabase(key, databaseId) &&
      !entry.settled &&
      entry.seedsReady &&
      entry.hasCompleteSeedSet &&
      entry.coversFullSnapshot &&
      isSharedPrefetchEntryCurrent(entry)
    ) {
      return true;
    }
  }

  return false;
}

function notifySourceResidency() {
  sourceResidencyListeners.forEach((listener) => listener());
}

function markSourceResident(databaseId: string, fence: DatabaseStorageFence | undefined) {
  const wasResident = residentDatabases.has(databaseId);

  residentDatabases.set(databaseId, fence);
  if (!wasResident) notifySourceResidency();
}

/** Its seeds are released or retired by a restore: its next widget loads cold. */
function forgetSourceResidency(databaseId: string) {
  if (residentDatabases.delete(databaseId)) notifySourceResidency();
}

/** Notified when a database becomes resident (`isDatabaseSourceResident`) or stops being resident. */
export function subscribeToDatabaseSourceResidency(listener: () => void) {
  sourceResidencyListeners.add(listener);
  return () => {
    sourceResidencyListeners.delete(listener);
  };
}

function isSharedPrefetchEntryRegistered(entry: SharedPrefetchEntry) {
  for (const registered of sharedPrefetchEntries.values()) {
    if (registered === entry) return true;
  }

  return false;
}

function clearPrefetchCallbacks(entry: SharedPrefetchEntry) {
  entry.onSeedsReadyCallbacks.clear();
  entry.onSeedsProgressCallbacks.clear();
}

function retryDelayMs(retryAfterSecs?: number | null): number {
  if (!retryAfterSecs || retryAfterSecs <= 0) return BLOB_DIFF_DEFAULT_RETRY_MS;
  return Math.min(retryAfterSecs * 1000, BLOB_DIFF_MAX_RETRY_MS);
}

// Capacity responses can be normalized API errors or raw HTTP 429s. Unlike
// Pending polling, Retry-After sets the earliest time we may request this page.
function capacityRetryDelayMs(error: unknown, attempt: number): number {
  const { retryAfterSecs, response } = error as {
    retryAfterSecs?: number;
    response?: { headers?: Record<string, unknown> & { get?: (name: string) => unknown } };
  };
  const headers = response?.headers;
  const raw = headers?.get?.('retry-after') ?? headers?.['retry-after'] ?? headers?.['Retry-After'];
  const value = String(raw ?? '').trim();
  const headerMs = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  const delay = Math.max(
    BLOB_DIFF_DEFAULT_RETRY_MS * 2 ** attempt,
    Number(retryAfterSecs) * 1000 || 0,
    headerMs || 0
  );

  // An overflowing browser timer fires immediately. Defer to a future fetch instead.
  if (delay > 2_147_483_647) throw error;
  return delay;
}

function applyPrefetchOptions(databaseId: string, entry: SharedPrefetchEntry, options?: PrefetchOptions) {
  if (options?.reuseSettled) {
    entry.reuseSettled = true;
  }

  // A restore, and a caller outside a mounted view, wait for the whole walk
  // whoever else leaves; a walk that only mounted views wait for may stop.
  if (options?.requirePersistence || !isDatabaseRowDocSeedCacheRetained(databaseId)) {
    entry.mustFinish = true;
  }

  options?.priorityRowIds?.forEach((rowId) => entry.priorityRowIds.add(rowId));

  const onSeedsProgress = options?.onSeedsProgress;

  if (onSeedsProgress && !entry.seedsReady) {
    entry.onSeedsProgressCallbacks.add(onSeedsProgress);

    // A caller joining a walk in flight reads the pages it already staged.
    if (entry.provisionalRowKeys.size > 0) {
      void Promise.resolve().then(() => {
        if (entry.onSeedsProgressCallbacks.has(onSeedsProgress)) onSeedsProgress();
      });
    }
  }

  if (!options?.onSeedsReady) return;

  if (entry.seedsReady) {
    void Promise.resolve().then(() => {
      if (
        !entry.invalidated &&
        isTokenSessionCurrent(entry.session) &&
        (!entry.storageFence || isDatabaseStorageFenceCurrent(entry.storageFence))
      ) {
        options.onSeedsReady?.();
      }
    });
    return;
  }

  entry.onSeedsReadyCallbacks.add(options.onSeedsReady);
}

function notifySeedsReady(entry: SharedPrefetchEntry) {
  assertPrefetchCurrent(entry);
  entry.seedsReady = true;
  const callbacks = Array.from(entry.onSeedsReadyCallbacks);

  clearPrefetchCallbacks(entry);
  callbacks.forEach((callback) => callback());
}

function assertPrefetchCurrent(entry: SharedPrefetchEntry) {
  throwIfAborted(entry.abortController.signal);
  if (!isTokenSessionCurrent(entry.session)) throw new Error('Database prefetch superseded by session change');
  if (entry.invalidated || (entry.storageFence && !isDatabaseStorageFenceCurrent(entry.storageFence)))
    throw new Error('Database prefetch superseded by restore');
}

function notifySeedsProgress(entry: SharedPrefetchEntry) {
  Array.from(entry.onSeedsProgressCallbacks).forEach((callback) => callback());
}

function clearSharedPrefetchEntryAfterSettle(databaseId: string, entry: SharedPrefetchEntry) {
  if (entry.clearWhenSettled) return;
  entry.clearWhenSettled = true;

  entry.promise
    ?.finally(() => {
      entry.clearWhenSettled = false;

      // A walk that stopped has unregistered itself; one that was replaced leaves the seeds to its successor.
      if (
        !isDatabaseRowDocSeedCacheRetained(databaseId) &&
        (entry.stopped || isSharedPrefetchEntryRegistered(entry))
      ) {
        clearDatabaseRowDocSeedCache(databaseId);
      }
    })
    .catch(() => undefined);
}

function parseRid(rid?: database_blob.IDatabaseBlobRowRid | null): DatabaseBlobRowRid | null {
  if (!rid) return null;

  const timestamp = typeof rid.timestamp === 'number' ? rid.timestamp : Number(rid.timestamp);

  if (!Number.isFinite(timestamp)) return null;

  return {
    timestamp,
    seqNo: rid.seqNo ?? 0,
  };
}

function readCachedRid(databaseId: string, fence?: DatabaseStorageFence): DatabaseBlobRowRid | null {
  try {
    const raw = localStorage.getItem(ridCacheKey(databaseId));

    if (!raw) return null;
    const parsed = JSON.parse(raw) as DatabaseBlobRowRid;

    if (typeof parsed?.timestamp !== 'number' || typeof parsed?.seqNo !== 'number') return null;
    if (fence && (parsed.storageEpoch ?? null) !== fence.epoch) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCachedRid(databaseId: string, rid: DatabaseBlobRowRid, fence: DatabaseStorageFence) {
  try {
    localStorage.setItem(
      ridCacheKey(databaseId),
      JSON.stringify(fence.epoch === null ? rid : { ...rid, storageEpoch: fence.epoch })
    );
  } catch {
    // Ignore storage failures (private mode/quota).
  }
}

/** Rows of the view whose local data a walk checks before it trusts the cached RID. */
const CACHED_RID_ROW_SAMPLE_SIZE = 3;

/**
 * The first rows of the view, whose local data tells whether the rows a cached
 * RID vouches for are stored. The RID lives in localStorage and the rows in
 * IndexedDB, so clearing one storage keeps the other. A RID that outlived its
 * rows asks the server only for later changes: the walk brings nothing, the
 * view opens rows without data, and the missing-row repair walks every row a
 * second time, outside the dashboard's load slots. When none of these rows is
 * stored, the rows are gone. With no row to check, nothing is missing.
 */
function cachedRidRowSample(rowIds: Iterable<string>) {
  return Array.from(rowIds).slice(0, CACHED_RID_ROW_SAMPLE_SIZE);
}

/** Removes the cached RID unless it changed since it was read (another tab published a newer one). */
function dropCachedRid(databaseId: string, rid: DatabaseBlobRowRid) {
  const current = readCachedRid(databaseId);

  if (!current || compareRid(current, rid) !== 0) return;
  try {
    localStorage.removeItem(ridCacheKey(databaseId));
  } catch {
    // Ignore storage failures (private mode/quota).
  }
}

function compareRid(a: DatabaseBlobRowRid, b: DatabaseBlobRowRid) {
  if (a.timestamp === b.timestamp) {
    return a.seqNo - b.seqNo;
  }

  return a.timestamp > b.timestamp ? 1 : -1;
}

function latestRid(current: DatabaseBlobRowRid | null, candidate: DatabaseBlobRowRid | null) {
  if (!candidate || (current && compareRid(current, candidate) >= 0)) return current;
  return candidate;
}

function cursorKey(cursor: Uint8Array) {
  return cursor.join(',');
}

const rowDocSeedCache = new Map<string, DatabaseRowDocSeed>();
const rowDocSeedLookup = new Map<string, DatabaseRowDocSeed>();

/**
 * Seed-only readers keep a stable decoded document for the residency window.
 * Once a canonical row supersedes it, only its borrowers keep that retired
 * graph alive. A weak reference still lets source invalidation reach them.
 */
type SeedDocReference = YDoc | WeakRef<YDoc>;
const rowDocSeedDocCache = new Map<string, SeedDocReference>();

function readSeedDoc(reference: SeedDocReference | undefined): YDoc | undefined {
  return reference instanceof Y.Doc ? reference : reference?.deref();
}

const seedDocumentFences = new WeakMap<YDoc, DatabaseStorageFence>();
const seedDocumentOwners = new WeakMap<YDoc, () => boolean>();
const rowDocSeedCacheRetainCounts = new Map<string, number>();
const pendingRowDocSeedCacheReleases = new Map<string, ReturnType<typeof setTimeout>>();
/**
 * Seeds from pages of a walk that has not reached its terminal page, with the
 * walk that staged them. They are only read to build detached docs for filter
 * and sort: never persisted, never applied to a live row doc, and never used
 * for rendering.
 */
const provisionalRowDocSeeds = new Map<string, { seed: DatabaseRowDocSeed; owner: SharedPrefetchEntry }>();
/** Shared seed docs built from provisional bytes that no terminal page confirmed yet, with their walk. */
const provisionalSeedDocOwners = new Map<string, { doc: YDoc; owner: SharedPrefetchEntry; seed: DatabaseRowDocSeed }>();
const ROW_KEY_SEPARATOR = '_rows_';
let rowSeedCacheSession: TokenSessionWitness | undefined;

// The seed working set is session-owned. Retiring its requests synchronously
// also prevents their delayed responses from repopulating it after logout.
function synchronizeRowSeedCacheSession() {
  const session = captureTokenSession();

  if (
    rowSeedCacheSession &&
    (rowSeedCacheSession.generation !== session.generation || rowSeedCacheSession.userId !== session.userId)
  ) {
    clearReleasedDatabaseRowDocSeedCaches();
    sharedPrefetchEntries.forEach((entry) => {
      entry.invalidated = true;
      entry.invalidatedRowIds.all = true;
      clearPrefetchCallbacks(entry);
      releaseProvisionalSeeds(entry);
    });
    sharedPrefetchEntries.clear();
    rowDocSeedCache.clear();
    rowDocSeedLookup.clear();
    rowDocSeedDocCache.forEach((reference) => readSeedDoc(reference)?.destroy());
    rowDocSeedDocCache.clear();
    provisionalRowDocSeeds.clear();
    provisionalSeedDocOwners.clear();
  }

  rowSeedCacheSession = session;
}

function hasCurrentSeedDocument(doc: YDoc | null | undefined): boolean {
  if (!hasRowConditionData(doc)) return false;
  const owner = seedDocumentOwners.get(doc);
  const fence = seedDocumentFences.get(doc);

  return (!owner || owner()) && (!fence || isDatabaseStorageFenceCurrent(fence));
}

/** Destroys a shared seed doc that only provisional bytes built. */
function dropProvisionalSeedDoc(rowKey: string) {
  const provisional = provisionalSeedDocOwners.get(rowKey);

  if (!provisional) return;
  provisionalSeedDocOwners.delete(rowKey);
  if (readSeedDoc(rowDocSeedDocCache.get(rowKey)) !== provisional.doc) return;
  rowDocSeedDocCache.delete(rowKey);
  provisional.doc.destroy();
}

function clearRowDocSeeds(databaseId: string, rowId: string) {
  const rowKey = getRowKey(databaseId, rowId);
  const seedDoc = readSeedDoc(rowDocSeedDocCache.get(rowKey));

  rowDocSeedCache.delete(rowKey);
  rowDocSeedLookup.delete(rowKey);
  provisionalRowDocSeeds.delete(rowKey);
  provisionalSeedDocOwners.delete(rowKey);

  seedDoc?.destroy();
  rowDocSeedDocCache.delete(rowKey);
}

/**
 * Publishes the rows of a validated, non-terminal page for filter and sort.
 * The terminal page commits the walk's seeds in the usual atomic pass and
 * confirms these; a restart or failure drops them.
 */
function stageProvisionalSeeds(
  databaseId: string,
  entry: SharedPrefetchEntry,
  diff: database_blob.DatabaseBlobDiffResponse
) {
  if (entry.invalidated || (entry.storageFence && !isDatabaseStorageFenceCurrent(entry.storageFence))) return 0;
  let staged = 0;

  [...diff.creates, ...diff.updates].forEach((update) => {
    const rowId = rowIdFromBytes(update.rowId);

    // Bounded like the committed lookup: the page stage keeps large walks off the heap.
    if (!rowId || entry.invalidatedRowIds.has(rowId) || provisionalRowDocSeeds.size >= MAX_ROW_DOC_SEEDS_LOOKUP) return;
    const state = getDocState(update.docState);

    if (!state) return;
    const rowKey = getRowKey(databaseId, rowId);

    provisionalRowDocSeeds.set(rowKey, {
      seed: createDatabaseRowDocSeed(rowId, { ...state, storageFence: entry.storageFence }),
      owner: entry,
    });
    entry.provisionalRowKeys.add(rowKey);
    staged += 1;
  });

  diff.deletes.forEach((deletion) => {
    const rowId = rowIdFromBytes(deletion.rowId);

    if (!rowId) return;
    const rowKey = getRowKey(databaseId, rowId);

    provisionalRowDocSeeds.delete(rowKey);
    dropProvisionalSeedDoc(rowKey);
  });

  return staged;
}

/**
 * Forgets a walk's provisional seeds. After a terminal page, `commit` keeps the
 * docs built from them: the committed seeds were applied to those same docs.
 */
function releaseProvisionalSeeds(entry: SharedPrefetchEntry, options?: { commit?: boolean }) {
  if (entry.provisionalRowKeys.size === 0) return false;

  entry.provisionalRowKeys.forEach((rowKey) => {
    if (provisionalRowDocSeeds.get(rowKey)?.owner === entry) provisionalRowDocSeeds.delete(rowKey);
    if (provisionalSeedDocOwners.get(rowKey)?.owner !== entry) return;
    if (options?.commit) {
      provisionalSeedDocOwners.delete(rowKey);
    } else {
      dropProvisionalSeedDoc(rowKey);
    }
  });
  entry.provisionalRowKeys.clear();
  return true;
}

/**
 * Remove every cached seed for a row and fence it out of blob requests that
 * started before a version reset. Row object IDs are globally unique, while
 * the database ID is not available to the row sync reset handler.
 */
export function invalidateDatabaseRowDocSeed(rowId: string) {
  if (!rowId) return;

  invalidateDatabaseRowDocSeedGeneration(rowId);
  const rowKeySuffix = `${ROW_KEY_SEPARATOR}${rowId}`;

  for (const key of rowDocSeedCache.keys()) {
    if (key.endsWith(rowKeySuffix)) {
      rowDocSeedCache.delete(key);
    }
  }

  for (const key of rowDocSeedLookup.keys()) {
    if (key.endsWith(rowKeySuffix)) {
      rowDocSeedLookup.delete(key);
    }
  }

  for (const key of provisionalRowDocSeeds.keys()) {
    if (key.endsWith(rowKeySuffix)) {
      provisionalRowDocSeeds.delete(key);
    }
  }

  for (const [key, reference] of rowDocSeedDocCache.entries()) {
    if (key.endsWith(rowKeySuffix)) {
      readSeedDoc(reference)?.destroy();
      rowDocSeedDocCache.delete(key);
      provisionalSeedDocOwners.delete(key);
    }
  }

  sharedPrefetchEntries.forEach((entry) => {
    entry.invalidatedRowIds.add(rowId);
  });
}

function sameSeedBytes(left: DatabaseRowDocSeed, right: DatabaseRowDocSeed) {
  if (left.encoderVersion !== right.encoderVersion || left.bytes.length !== right.bytes.length) return false;

  for (let index = 0; index < left.bytes.length; index += 1) {
    if (left.bytes[index] !== right.bytes[index]) return false;
  }

  return true;
}

function applySeedToSharedRowDoc(rowKey: string, seed: DatabaseRowDocSeed) {
  const doc = readSeedDoc(rowDocSeedDocCache.get(rowKey));

  if (!doc) return;

  const provisional = provisionalSeedDocOwners.get(rowKey);

  // The terminal page confirms the bytes a provisional page already built
  // this doc from: decoding them again would change nothing.
  if (provisional?.doc === doc && isDatabaseRowDocSeedCurrent(seed) && sameSeedBytes(provisional.seed, seed)) return;

  try {
    if (!isDatabaseRowDocSeedCurrent(seed)) return;
    withDatabaseStorageFence(doc, seed.storageFence, () => applyYDoc(doc, seed.bytes, seed.encoderVersion));
    if (seed.storageFence) seedDocumentFences.set(doc, seed.storageFence);
    if (seed.isOwnerCurrent) seedDocumentOwners.set(doc, seed.isOwnerCurrent);
    invalidateRowConditionCache(doc);
  } catch {
    doc.destroy();
    rowDocSeedDocCache.delete(rowKey);
  }
}

function trimRowDocSeedLookup() {
  while (rowDocSeedLookup.size > MAX_ROW_DOC_SEEDS_LOOKUP) {
    const oldestKey = rowDocSeedLookup.keys().next().value;

    if (!oldestKey) break;
    rowDocSeedLookup.delete(oldestKey);
  }
}

function cacheRowDocSeed(
  rowKey: string,
  rowId: string,
  docState?: database_blob.ICollabDocState | null,
  storageFence?: DatabaseStorageFence
) {
  const cachedDoc = getCachedRowDoc(rowKey);

  if (hasRowConditionData(cachedDoc)) return;

  const state = getDocState(docState);

  if (!state) return;

  const seed = createDatabaseRowDocSeed(rowId, { ...state, storageFence });

  applySeedToSharedRowDoc(rowKey, seed);
  rowDocSeedCache.set(rowKey, seed);

  while (rowDocSeedCache.size > MAX_ROW_DOC_SEEDS) {
    const oldestKey = rowDocSeedCache.keys().next().value;

    if (!oldestKey) break;
    rowDocSeedCache.delete(oldestKey);
  }
}

export function takeDatabaseRowDocSeed(rowKey: string): DatabaseRowDocSeed | null {
  const source = rowDocSeedCache.has(rowKey) ? 'cache' : 'lookup';
  const cachedSeed = peekDatabaseRowDocSeed(rowKey);

  if (cachedSeed) {
    rowDocSeedCache.delete(rowKey);
    rowDocSeedLookup.delete(rowKey);
    Log.debug('[Database] row seed hit', {
      rowKey,
      source,
      cacheSize: rowDocSeedCache.size,
      lookupSize: rowDocSeedLookup.size,
    });
    return cachedSeed;
  }

  Log.debug('[Database] row seed miss', {
    rowKey,
    cacheSize: rowDocSeedCache.size,
    lookupSize: rowDocSeedLookup.size,
  });
  return null;
}

/**
 * Non-destructive read of a row doc seed. Multiple database views may need
 * the same row seed at the same time: one to build an in-memory doc for
 * filter/sort, another to open the IndexedDB-backed row doc for rendering.
 */
export function peekDatabaseRowDocSeed(rowKey: string): DatabaseRowDocSeed | null {
  synchronizeRowSeedCacheSession();
  const seed = rowDocSeedCache.get(rowKey) ?? rowDocSeedLookup.get(rowKey) ?? null;

  if (seed && !isDatabaseRowDocSeedCurrent(seed)) {
    rowDocSeedCache.delete(rowKey);
    rowDocSeedLookup.delete(rowKey);
    rowDocSeedDocCache.delete(rowKey);
    return null;
  }

  return seed;
}

function peekProvisionalRowDocSeed(rowKey: string) {
  const provisional = provisionalRowDocSeeds.get(rowKey);

  if (!provisional) return undefined;
  if (provisional.owner.invalidated || !isDatabaseRowDocSeedCurrent(provisional.seed)) {
    provisionalRowDocSeeds.delete(rowKey);
    return undefined;
  }

  return provisional;
}

/**
 * Shared read-only row doc for filter/sort. Reuses an existing live row doc
 * when one is already cached; otherwise builds one shared in-memory doc from
 * seed bytes so multiple views of the same database can reuse cell values.
 *
 * Before a walk reaches its terminal page, the doc may come from a page it
 * already validated. The terminal page applies the committed seed to that same
 * doc; a restart or failure destroys it.
 */
export function getDatabaseRowDocFromSeed(rowKey: string): YDoc | null {
  synchronizeRowSeedCacheSession();
  const liveDoc = getCachedRowDoc(rowKey);
  const liveFence = liveDoc && seedDocumentFences.get(liveDoc);
  const liveOwner = liveDoc && seedDocumentOwners.get(liveDoc);

  if (liveOwner && !liveOwner()) return null;
  if (liveFence && !isDatabaseStorageFenceCurrent(liveFence)) return null;
  if (hasRowConditionData(liveDoc)) {
    const previous = rowDocSeedDocCache.get(rowKey);

    if (previous instanceof Y.Doc && previous !== liveDoc) {
      rowDocSeedDocCache.set(rowKey, new WeakRef(previous));
    }

    return liveDoc;
  }

  const cachedDoc = readSeedDoc(rowDocSeedDocCache.get(rowKey));

  if (cachedDoc) {
    const fence = seedDocumentFences.get(cachedDoc);
    const owner = seedDocumentOwners.get(cachedDoc);

    if ((owner && !owner()) || (fence && !isDatabaseStorageFenceCurrent(fence))) {
      rowDocSeedDocCache.delete(rowKey);
      provisionalSeedDocOwners.delete(rowKey);
      return null;
    }

    if (hasRowConditionData(cachedDoc)) {
      // If the canonical cache is no longer available, this becomes the
      // active seed-only document again and keeps the normal warm lifetime.
      rowDocSeedDocCache.set(rowKey, cachedDoc);
      return cachedDoc;
    }

    cachedDoc.destroy();
    rowDocSeedDocCache.delete(rowKey);
    provisionalSeedDocOwners.delete(rowKey);
  }

  const committedSeed = peekDatabaseRowDocSeed(rowKey);
  const provisional = committedSeed ? undefined : peekProvisionalRowDocSeed(rowKey);
  const seed = committedSeed ?? provisional?.seed;

  if (!seed) return null;

  const doc = new Y.Doc({ guid: rowKey }) as YDoc;

  try {
    applyYDoc(doc, seed.bytes, seed.encoderVersion);
  } catch {
    doc.destroy();
    return null;
  }

  const dataSection = doc.getMap(YjsEditorKey.data_section);

  if (!dataSection.has(YjsEditorKey.database_row)) {
    doc.destroy();
    return null;
  }

  rowDocSeedDocCache.set(rowKey, doc);
  if (provisional) {
    provisionalSeedDocOwners.set(rowKey, { doc, owner: provisional.owner, seed: provisional.seed });
  } else {
    provisionalSeedDocOwners.delete(rowKey);
  }

  if (seed.storageFence) seedDocumentFences.set(doc, seed.storageFence);
  if (seed.isOwnerCurrent) seedDocumentOwners.set(doc, seed.isOwnerCurrent);
  return doc;
}

export function clearDatabaseRowDocSeedCache(databaseId: string) {
  let hasUnsettledPrefetch = false;

  // Released now, or once the walk in flight settles: either way no longer resident.
  forgetSourceResidency(databaseId);

  cancelPendingRowDocSeedCacheRelease(databaseId);

  for (const [key, entry] of sharedPrefetchEntries.entries()) {
    if (sharedPrefetchEntryMatchesDatabase(key, databaseId)) {
      clearPrefetchCallbacks(entry);

      if (entry.promise && !entry.settled) {
        clearSharedPrefetchEntryAfterSettle(databaseId, entry);
        hasUnsettledPrefetch = true;
      }
    }
  }

  if (hasUnsettledPrefetch) return;
  clearDatabaseRowSeeds(databaseId);

  for (const [key, entry] of sharedPrefetchEntries.entries()) {
    if (sharedPrefetchEntryMatchesDatabase(key, databaseId)) {
      clearPrefetchCallbacks(entry);
      entry.provisionalRowKeys.clear();
      sharedPrefetchEntries.delete(key);
    }
  }
}

function clearDatabaseRowSeeds(databaseId: string) {
  const prefix = `${databaseId}_rows_`;

  for (const key of rowDocSeedCache.keys()) {
    if (key.startsWith(prefix)) {
      rowDocSeedCache.delete(key);
    }
  }

  for (const key of rowDocSeedLookup.keys()) {
    if (key.startsWith(prefix)) {
      rowDocSeedLookup.delete(key);
    }
  }

  for (const key of provisionalRowDocSeeds.keys()) {
    if (key.startsWith(prefix)) {
      provisionalRowDocSeeds.delete(key);
    }
  }

  for (const [key, reference] of rowDocSeedDocCache.entries()) {
    if (key.startsWith(prefix)) {
      readSeedDoc(reference)?.destroy();
      rowDocSeedDocCache.delete(key);
      provisionalSeedDocOwners.delete(key);
    }
  }
}

/** Retires an aggregate generation before deleting its canonical row storage. */
export async function invalidateDatabaseBlobAfterRestore(
  databaseId: string,
  databaseRestoreId: string,
  expectedStorageEpoch: string | null
): Promise<void> {
  await rotateDatabaseStorageFence(databaseId, databaseRestoreId, expectedStorageEpoch);
  const storageFence: DatabaseStorageFence = { databaseId, epoch: databaseRestoreId, cacheEpoch: databaseRestoreId };

  if (!isDatabaseStorageFenceCurrent(storageFence)) throw new DatabaseStorageGenerationChangedError();
  const retiring: Promise<unknown>[] = [];

  for (const [key, entry] of sharedPrefetchEntries) {
    if (!sharedPrefetchEntryMatchesDatabase(key, databaseId) || entry.storageFence?.epoch === databaseRestoreId)
      continue;
    entry.invalidated = true;
    clearPrefetchCallbacks(entry);
    entry.invalidatedRowIds.all = true;
    releaseProvisionalSeeds(entry);
    if (entry.promise) retiring.push(entry.promise);
  }

  for (const key of new Set([...rowDocSeedCache.keys(), ...rowDocSeedLookup.keys(), ...rowDocSeedDocCache.keys()])) {
    if (!key.startsWith(`${databaseId}_rows_`)) continue;
    const doc = readSeedDoc(rowDocSeedDocCache.get(key));
    const fence =
      (rowDocSeedCache.get(key) ?? rowDocSeedLookup.get(key))?.storageFence ?? (doc && seedDocumentFences.get(doc));

    if (fence?.epoch === databaseRestoreId) continue;
    invalidateDatabaseRowDocSeedGeneration(key.slice(`${databaseId}_rows_`.length));
    rowDocSeedCache.delete(key);
    rowDocSeedLookup.delete(key);
    rowDocSeedDocCache.delete(key);
    provisionalSeedDocOwners.delete(key);
    doc?.destroy();
  }

  if (residentDatabases.has(databaseId) && residentDatabases.get(databaseId)?.epoch !== databaseRestoreId) {
    forgetSourceResidency(databaseId);
  }

  await Promise.allSettled(retiring);
  for (const [key, entry] of sharedPrefetchEntries) {
    if (sharedPrefetchEntryMatchesDatabase(key, databaseId) && entry.invalidated) sharedPrefetchEntries.delete(key);
  }

  // Do not remove the checkpoint that a faster tab already published for R.
  const current = await publishWithDatabaseStorageFence(storageFence, () => {
    const rid = readCachedRid(databaseId);

    if (rid && rid.storageEpoch !== databaseRestoreId) localStorage.removeItem(ridCacheKey(databaseId));
  });

  if (!current) throw new DatabaseStorageGenerationChangedError();
}

function cancelPendingRowDocSeedCacheRelease(databaseId: string) {
  const timer = pendingRowDocSeedCacheReleases.get(databaseId);

  if (timer === undefined) return;
  clearTimeout(timer);
  pendingRowDocSeedCacheReleases.delete(databaseId);
}

/** Whether a mounted view holds the database's seeds and row docs. */
function isDatabaseRowDocSeedCacheRetained(databaseId: string) {
  return (rowDocSeedCacheRetainCounts.get(databaseId) ?? 0) > 0;
}

/** Why a source nobody retains gave up its rows; reported in the dashboard load counters. */
type DatabaseSourceReleaseReason = 'idle' | 'limit' | 'sign-out';

/**
 * Drops what a database nobody retains keeps in memory: its seeds now (or when
 * a walk in flight settles) and every row doc that no sync context references.
 * The database document stays open.
 */
function releaseDatabaseSource(databaseId: string, reason: DatabaseSourceReleaseReason) {
  clearDatabaseRowDocSeedCache(databaseId);
  if (!databaseId) return;
  releaseDatabaseRowDocs(databaseId);
  dashboardLoadStats.recordSourceReleased(databaseId, reason);
}

export function retainDatabaseRowDocSeedCache(databaseId: string) {
  synchronizeRowSeedCacheSession();
  cancelPendingRowDocSeedCacheRelease(databaseId);
  rowDocSeedCacheRetainCounts.set(databaseId, (rowDocSeedCacheRetainCounts.get(databaseId) ?? 0) + 1);
  retainDatabaseRowDocs(databaseId);
}

/**
 * Releases one view's hold on a database. After the last release the database
 * keeps its seeds and row docs for `ROW_DOC_SEED_CACHE_RELEASE_GRACE_MS`, so the
 * next view of it reuses the settled walk; an unfinished download is cancelled.
 * Only the most recently released databases are kept.
 */
export function releaseDatabaseRowDocSeedCache(databaseId: string) {
  synchronizeRowSeedCacheSession();
  const count = rowDocSeedCacheRetainCounts.get(databaseId) ?? 0;

  if (count > 1) {
    rowDocSeedCacheRetainCounts.set(databaseId, count - 1);
    return;
  }

  rowDocSeedCacheRetainCounts.delete(databaseId);
  const revalidateAfterRelease = () => {
    if (isDatabaseRowDocSeedCacheRetained(databaseId)) return;
    const entries = Array.from(sharedPrefetchEntries).filter(([key]) => sharedPrefetchEntryMatchesDatabase(key, databaseId));

    if (entries.some(([, entry]) => !entry.settled)) return;
    if (!entries.some(([, entry]) => hasReusableSnapshot(entry, databaseId))) {
      clearDatabaseRowDocSeedCache(databaseId);
      return;
    }

    for (const [, entry] of entries) entry.needsRevalidation = true;
  };

  revalidateAfterRelease();
  const pending = Array.from(sharedPrefetchEntries).filter(([key, entry]) =>
    sharedPrefetchEntryMatchesDatabase(key, databaseId) && !entry.settled
  );

  // React releases the old view before retaining its replacement during a
  // tab switch or StrictMode replay. Let those synchronous transfers finish.
  queueMicrotask(() => {
    if (isDatabaseRowDocSeedCacheRetained(databaseId)) return;
    for (const [, entry] of pending) {
      if (entry.mustFinish || !entry.downloading || entry.settled) continue;
      entry.stopped = true;
      // Detach before aborting: a subsequent return must start a new walk.
      forgetSharedPrefetchEntry(entry);
      entry.abortController.abort();
    }
  });

  if (pending.length) void Promise.allSettled(pending.map(([, entry]) => entry.promise)).then(revalidateAfterRelease);
  if (releaseRowDocSeedsWithoutGrace) {
    releaseDatabaseSource(databaseId, 'sign-out');
    return;
  }

  cancelPendingRowDocSeedCacheRelease(databaseId);
  pendingRowDocSeedCacheReleases.set(
    databaseId,
    setTimeout(() => {
      pendingRowDocSeedCacheReleases.delete(databaseId);
      if (!isDatabaseRowDocSeedCacheRetained(databaseId)) releaseDatabaseSource(databaseId, 'idle');
    }, ROW_DOC_SEED_CACHE_RELEASE_GRACE_MS)
  );

  while (pendingRowDocSeedCacheReleases.size > MAX_RELEASED_ROW_DOC_SEED_CACHES) {
    const oldestDatabaseId = pendingRowDocSeedCacheReleases.keys().next().value;

    if (oldestDatabaseId === undefined) break;
    releaseDatabaseSource(oldestDatabaseId, 'limit');
  }
}

/**
 * Releases every released database now instead of after its grace period, so
 * the next account to sign in never joins a walk another account's session
 * downloaded.
 */
function clearReleasedDatabaseRowDocSeedCaches() {
  Array.from(pendingRowDocSeedCacheReleases.keys()).forEach((databaseId) =>
    releaseDatabaseSource(databaseId, 'sign-out')
  );
}

// Signing out unmounts the views after this event, so their releases skip the
// grace period until the next sign-in.
on(EventType.SESSION_INVALID, () => {
  releaseRowDocSeedsWithoutGrace = true;
  clearReleasedDatabaseRowDocSeedCaches();
});
on(EventType.SESSION_VALID, () => {
  releaseRowDocSeedsWithoutGrace = false;
});

function maxRidFromDiff(diff: database_blob.DatabaseBlobDiffResponse): DatabaseBlobRowRid | null {
  let maxRid: DatabaseBlobRowRid | null = null;

  const updates = [...diff.creates, ...diff.updates];

  updates.forEach((update) => {
    const rid = parseRid(update.rid);

    if (!rid) return;
    if (!maxRid || compareRid(rid, maxRid) > 0) {
      maxRid = rid;
    }
  });

  diff.deletes.forEach((del) => {
    const rid = parseRid(del.rid);

    if (!rid) return;
    if (!maxRid || compareRid(rid, maxRid) > 0) {
      maxRid = rid;
    }
  });

  return maxRid;
}

function summarizeDiff(diff: database_blob.DatabaseBlobDiffResponse) {
  const updates = diff.updates.length;
  const creates = diff.creates.length;
  const deletes = diff.deletes.length;
  let rowDocStates = 0;
  let documentDocStates = 0;

  [...diff.creates, ...diff.updates].forEach((update) => {
    if (update.docState?.docState && update.docState.docState.length > 0) {
      rowDocStates += 1;
    }

    if (update.document?.docState?.docState && update.document.docState.docState.length > 0) {
      documentDocStates += 1;
    }
  });

  return {
    creates,
    updates,
    deletes,
    rowDocStates,
    documentDocStates,
    missingRowIds: diff.missingRowIds.length,
  };
}

function getDocState(state?: database_blob.ICollabDocState | null) {
  if (!state?.docState || state.docState.length === 0) return null;
  return {
    // protobuf.js decodes bytes as a view into the complete response buffer.
    // Cache an owned copy so one small row seed cannot pin an entire staged
    // page in the browser heap after that page has been processed.
    bytes: new Uint8Array(state.docState),
    encoderVersion: typeof state.encoderVersion === 'number' ? state.encoderVersion : 1,
  };
}

function applySeedToCachedDoc(rowKey: string, seed: DatabaseRowDocSeed) {
  const cachedDoc = getCachedRowDoc(rowKey);

  if (!cachedDoc) return false;

  if (!isDatabaseRowDocSeedCurrent(seed)) return false;
  withDatabaseStorageFence(cachedDoc, seed.storageFence, () => applyYDoc(cachedDoc, seed.bytes, seed.encoderVersion));
  if (seed.storageFence) seedDocumentFences.set(cachedDoc, seed.storageFence);
  if (seed.isOwnerCurrent) seedDocumentOwners.set(cachedDoc, seed.isOwnerCurrent);
  invalidateRowConditionCache(cachedDoc);
  return true;
}

function seedRowDocCacheFromDiff(
  databaseId: string,
  diff: database_blob.DatabaseBlobDiffResponse,
  options?: Pick<PrefetchOptions, 'priorityRowIds'> & {
    invalidatedRowIds?: ReadonlySet<string>;
    storageFence?: DatabaseStorageFence;
    isOwnerCurrent?: () => boolean;
  }
) {
  const updates = [...diff.creates, ...diff.updates];

  const priorityRowIds = options?.priorityRowIds ?? [];
  const prioritySet = new Set(priorityRowIds);
  const updatesByRowId = priorityRowIds.length > 0 ? new Map<string, database_blob.IDatabaseBlobRowUpdate>() : null;
  let seeded = 0;
  let prioritized = 0;
  let appliedToCached = 0;
  let deleted = 0;
  let invalidated = 0;

  updates.forEach((update) => {
    const rowId = rowIdFromBytes(update.rowId);

    if (!rowId) return;
    if (options?.invalidatedRowIds?.has(rowId)) {
      invalidated += 1;
      return;
    }

    const rowKey = getRowKey(databaseId, rowId);

    const state = getDocState(update.docState);

    if (!state) return;

    const seed = createDatabaseRowDocSeed(rowId, {
      ...state,
      storageFence: options?.storageFence,
      isOwnerCurrent: options?.isOwnerCurrent,
    });

    applySeedToSharedRowDoc(rowKey, seed);
    rowDocSeedLookup.set(rowKey, seed);
    if (rowDocSeedLookup.size > MAX_ROW_DOC_SEEDS_LOOKUP) {
      trimRowDocSeedLookup();
    }

    if (applySeedToCachedDoc(rowKey, seed)) {
      appliedToCached += 1;
      return;
    }

    if (prioritySet.has(rowId)) {
      if (updatesByRowId) {
        updatesByRowId.set(rowId, update);
      }

      return;
    }

    rowDocSeedCache.set(rowKey, seed);
    seeded += 1;

    while (rowDocSeedCache.size > MAX_ROW_DOC_SEEDS) {
      const oldestKey = rowDocSeedCache.keys().next().value;

      if (!oldestKey) break;
      rowDocSeedCache.delete(oldestKey);
    }
  });

  priorityRowIds.forEach((rowId) => {
    const update = updatesByRowId?.get(rowId);

    if (!update) return;

    const rowKey = getRowKey(databaseId, rowId);

    const state = getDocState(update.docState);

    if (!state) return;

    const seed = createDatabaseRowDocSeed(rowId, {
      ...state,
      storageFence: options?.storageFence,
      isOwnerCurrent: options?.isOwnerCurrent,
    });

    applySeedToSharedRowDoc(rowKey, seed);
    rowDocSeedLookup.set(rowKey, seed);
    if (rowDocSeedLookup.size > MAX_ROW_DOC_SEEDS_LOOKUP) {
      trimRowDocSeedLookup();
    }

    if (applySeedToCachedDoc(rowKey, seed)) {
      appliedToCached += 1;
      return;
    }

    rowDocSeedCache.set(rowKey, seed);
    seeded += 1;
    prioritized += 1;

    while (rowDocSeedCache.size > MAX_ROW_DOC_SEEDS) {
      const oldestKey = rowDocSeedCache.keys().next().value;

      if (!oldestKey) break;
      rowDocSeedCache.delete(oldestKey);
    }
  });

  diff.deletes.forEach((del) => {
    const rowId = rowIdFromBytes(del.rowId);

    if (!rowId) return;
    if (options?.invalidatedRowIds?.has(rowId)) {
      invalidated += 1;
      return;
    }

    clearRowDocSeeds(databaseId, rowId);
    deleted += 1;
  });

  return {
    seeded,
    prioritized,
    priorityRequested: priorityRowIds.length,
    appliedToCached,
    deleted,
    invalidated,
  };
}

function inspectDocRowData(
  doc: YDoc,
  objectId: string
): {
  hasDataSection: boolean;
  hasDatabaseRow: boolean;
  rowKeys: string[];
} {
  try {
    const sharedRoot = doc.getMap(YjsEditorKey.data_section);
    const hasDataSection = Boolean(sharedRoot);

    if (!sharedRoot) {
      return { hasDataSection: false, hasDatabaseRow: false, rowKeys: [] };
    }

    const row = sharedRoot.get(YjsEditorKey.database_row);
    const hasDatabaseRow = Boolean(row);
    let rowKeys: string[] = [];

    if (row && typeof row.keys === 'function') {
      try {
        rowKeys = Array.from(row.keys() as Iterable<string>);
      } catch {
        rowKeys = [];
      }
    }

    return { hasDataSection, hasDatabaseRow, rowKeys };
  } catch (e) {
    Log.debug('[Database] inspectDocRowData error', { objectId, error: e });
    return { hasDataSection: false, hasDatabaseRow: false, rowKeys: [] };
  }
}

async function applyCollabUpdate(
  objectId: string,
  docState: database_blob.ICollabDocState,
  options?: { useSharedRowStorage?: boolean; shouldApply?: () => boolean; storageFence?: DatabaseStorageFence }
) {
  const state = getDocState(docState);

  if (!state) {
    Log.debug('[Database] applyCollabUpdate skipped - no doc state', { objectId });
    return;
  }

  if (options?.shouldApply?.() === false) return;

  const cachedDoc = getCachedRowDoc(objectId) || getCachedProviderDoc(objectId);

  if (cachedDoc) {
    const beforeState = inspectDocRowData(cachedDoc, objectId);

    Log.debug('[Database] applyCollabUpdate to in-memory cached doc (before)', {
      objectId,
      bytes: state.bytes.length,
      encoderVersion: state.encoderVersion,
      ...beforeState,
    });
    withDatabaseStorageFence(cachedDoc, options?.storageFence, () =>
      applyYDoc(cachedDoc, state.bytes, state.encoderVersion)
    );
    invalidateRowConditionCache(cachedDoc);

    const afterState = inspectDocRowData(cachedDoc, objectId);

    Log.debug('[Database] applyCollabUpdate to in-memory cached doc (after)', {
      objectId,
      bytes: state.bytes.length,
      ...afterState,
    });
    if (!options?.useSharedRowStorage) return;
    const provider = getCachedRowProvider(objectId);

    if (provider?.doc === cachedDoc) {
      await provider.whenPersisted();
      return;
    }

    // A seed-only document has no provider to confirm its write. Persist the
    // server bytes through shared storage before advancing the checkpoint.
  }

  Log.debug('[Database] applyCollabUpdate opening IndexedDB for write (NO CACHED DOC)', {
    objectId,
    bytes: state.bytes.length,
    encoderVersion: state.encoderVersion,
  });

  const openStartedAt = Date.now();
  const { doc, provider } = options?.useSharedRowStorage
    ? await openRowCollabDBWithProvider(objectId, { skipCache: true })
    : await openCollabDBWithProvider(objectId, { skipCache: true });

  Log.debug('[Database] applyCollabUpdate IndexedDB opened', {
    objectId,
    openDurationMs: Date.now() - openStartedAt,
  });

  try {
    // The storage open above yields. A row version reset may have invalidated
    // this prefetch while it was pending, so check the fence again before
    // merging any structs into the newly opened canonical document.
    if (options?.shouldApply?.() === false) return;

    const beforeState = inspectDocRowData(doc, objectId);
    const applyStartedAt = Date.now();

    withDatabaseStorageFence(doc, options?.storageFence, () => applyYDoc(doc, state.bytes, state.encoderVersion));
    if ('whenPersisted' in provider) await provider.whenPersisted();

    const afterState = inspectDocRowData(doc, objectId);

    Log.debug('[Database] applyCollabUpdate written to IndexedDB', {
      objectId,
      bytes: state.bytes.length,
      applyDurationMs: Date.now() - applyStartedAt,
      beforeApply: beforeState,
      afterApply: afterState,
    });
  } finally {
    const destroyStartedAt = Date.now();

    await provider.destroy();
    doc.destroy();
    Log.debug('[Database] applyCollabUpdate provider destroyed', {
      objectId,
      destroyDurationMs: Date.now() - destroyStartedAt,
    });
  }
}

async function applyRowUpdate(
  databaseId: string,
  update: database_blob.IDatabaseBlobRowUpdate,
  options?: { seedCache?: boolean; invalidatedRowIds?: ReadonlySet<string>; storageFence?: DatabaseStorageFence }
) {
  const rowId = rowIdFromBytes(update.rowId);

  if (!rowId) {
    Log.debug('[Database] applyRowUpdate skipped - invalid rowId bytes');
    return;
  }

  const isInvalidated = () => options?.invalidatedRowIds?.has(rowId) ?? false;

  if (isInvalidated()) return;

  const rowDocState = update.docState;
  const hasRowDocState = Boolean(rowDocState?.docState?.length);
  const hasDocument = Boolean(update.document?.docState?.docState?.length);

  Log.debug('[Database] applyRowUpdate start', {
    databaseId,
    rowId,
    hasRowDocState,
    hasDocument,
    documentDeleted: update.document?.deleted ?? false,
    seedCache: options?.seedCache !== false,
  });

  const startedAt = Date.now();

  if (rowDocState) {
    const rowKey = getRowKey(databaseId, rowId);

    if (options?.seedCache !== false) {
      cacheRowDocSeed(rowKey, rowId, rowDocState, options?.storageFence);
    }

    await applyCollabUpdate(rowId, rowDocState, {
      useSharedRowStorage: true,
      storageFence: options?.storageFence,
      shouldApply: () => !isInvalidated(),
    });

    if (isInvalidated()) return;
  }

  const doc = update.document;

  if (!doc || doc.deleted) {
    Log.debug('[Database] applyRowUpdate completed (no document)', {
      databaseId,
      rowId,
      durationMs: Date.now() - startedAt,
    });
    return;
  }

  if (!doc.docState) {
    Log.debug('[Database] applyRowUpdate completed (no document docState)', {
      databaseId,
      rowId,
      durationMs: Date.now() - startedAt,
    });
    return;
  }

  const docIdBytes = doc.documentId;

  if (!docIdBytes || docIdBytes.length !== 16) {
    Log.debug('[Database] applyRowUpdate completed (invalid documentId)', {
      databaseId,
      rowId,
      durationMs: Date.now() - startedAt,
    });
    return;
  }

  const docId = uuidStringify(docIdBytes);

  Log.debug('[Database] applyRowUpdate applying document', {
    databaseId,
    rowId,
    docId,
    docBytes: doc.docState.docState?.length ?? 0,
  });

  await applyCollabUpdate(docId, doc.docState, { shouldApply: () => !isInvalidated() });

  Log.debug('[Database] applyRowUpdate completed', {
    databaseId,
    rowId,
    docId,
    durationMs: Date.now() - startedAt,
  });
}

async function applyRowDelete(
  databaseId: string,
  deletion: database_blob.IDatabaseBlobRowDelete,
  outboxSession: SyncOutboxSession | null,
  invalidatedRowIds?: ReadonlySet<string>,
  storageFence?: DatabaseStorageFence
) {
  const rowId = rowIdFromBytes(deletion.rowId);

  if (!rowId) {
    throw new Error('database blob diff contained a delete with an invalid row ID');
  }

  const isInvalidated = () => invalidatedRowIds?.has(rowId) ?? false;

  if (isInvalidated()) return;

  const rowKey = getRowKey(databaseId, rowId);

  clearRowDocSeeds(databaseId, rowId);

  try {
    if (!outboxSession) {
      throw new Error(`cannot persist database row tombstone ${rowId} without its originating outbox session`);
    }

    // A drain can be waiting on restore reconciliation, which in turn retires
    // this prefetch. Object generations fence its captured bytes without
    // waiting on that same drain and forming a cycle.
    await deleteOutboxByObjectId(rowId, { session: outboxSession, storageFence, skipActiveDrain: true });

    if (isInvalidated()) return;

    const storageDeletes = await Promise.allSettled([
      deleteCollabDB(rowId, { destroyDoc: false, storageFence }),
      // Older Web clients persisted rows under the composite row key. Leaving
      // that database behind lets legacy backfill resurrect a tombstoned row.
      deleteCollabDB(rowKey, storageFence ? { storageFence } : undefined),
    ]);
    const rejectedDelete = storageDeletes.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    );

    if (rejectedDelete) {
      throw rejectedDelete.reason;
    }

    if (storageDeletes.some((result) => result.status === 'fulfilled' && !result.value)) {
      throw new Error(`failed to delete local database row ${rowId}`);
    }
  } finally {
    // deleteCollabDB must dispose its provider before deleteCachedRow evicts
    // that provider entry. The cached Y.Doc is removed even when storage
    // deletion fails, and the unchanged RID makes the next diff retry it.
    if (!isInvalidated()) {
      deleteCachedRow(rowKey);
    }
  }
}

async function awaitBatch(operations: Promise<void>[]) {
  const results = await Promise.allSettled(operations);
  const rejected = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');

  if (rejected) {
    throw rejected.reason;
  }
}

async function applyDiff(
  databaseId: string,
  diff: database_blob.DatabaseBlobDiffResponse,
  options?: {
    seedCache?: boolean;
    outboxSession?: SyncOutboxSession | null;
    invalidatedRowIds?: ReadonlySet<string>;
    storageFence?: DatabaseStorageFence;
  }
) {
  const updates = [...diff.creates, ...diff.updates];
  const totalUpdates = updates.length;
  const deletes = diff.deletes;
  const totalBatches = Math.ceil(totalUpdates / APPLY_CONCURRENCY) + Math.ceil(deletes.length / APPLY_CONCURRENCY);

  Log.debug('[Database] applyDiff start', {
    databaseId,
    totalUpdates,
    totalBatches,
    concurrency: APPLY_CONCURRENCY,
    creates: diff.creates.length,
    updates: diff.updates.length,
    deletes: deletes.length,
    seedCache: options?.seedCache !== false,
  });

  const startedAt = Date.now();

  for (let i = 0; i < updates.length; i += APPLY_CONCURRENCY) {
    const batchIndex = Math.floor(i / APPLY_CONCURRENCY);
    const batch = updates.slice(i, i + APPLY_CONCURRENCY);
    const batchStartedAt = Date.now();

    Log.debug('[Database] applyDiff batch start', {
      databaseId,
      batchIndex,
      batchSize: batch.length,
      progress: `${i}/${totalUpdates}`,
    });

    await awaitBatch(batch.map((update) => applyRowUpdate(databaseId, update, options)));

    Log.debug('[Database] applyDiff batch completed', {
      databaseId,
      batchIndex,
      batchSize: batch.length,
      batchDurationMs: Date.now() - batchStartedAt,
      progress: `${Math.min(i + APPLY_CONCURRENCY, totalUpdates)}/${totalUpdates}`,
    });
  }

  for (let i = 0; i < deletes.length; i += APPLY_CONCURRENCY) {
    const batch = deletes.slice(i, i + APPLY_CONCURRENCY);

    await awaitBatch(
      batch.map((deletion) =>
        applyRowDelete(
          databaseId,
          deletion,
          options?.outboxSession ?? null,
          options?.invalidatedRowIds,
          options?.storageFence
        )
      )
    );
  }

  Log.debug('[Database] applyDiff completed', {
    databaseId,
    totalUpdates,
    totalDeletes: deletes.length,
    totalBatches,
    totalDurationMs: Date.now() - startedAt,
  });
}

async function persistDiffToIndexedDB(
  databaseId: string,
  diff: database_blob.DatabaseBlobDiffResponse,
  source: string,
  outboxSession: SyncOutboxSession | null,
  invalidatedRowIds?: ReadonlySet<string>,
  storageFence?: DatabaseStorageFence
): Promise<boolean> {
  const applyStartedAt = Date.now();

  try {
    await applyDiff(databaseId, diff, { seedCache: false, outboxSession, invalidatedRowIds, storageFence });
    Log.debug('[Database] blob diff persisted to IndexedDB', {
      databaseId,
      source,
      durationMs: Date.now() - applyStartedAt,
      ...summarizeDiff(diff),
    });
    return true;
  } catch (error) {
    Log.warn('[Database] blob diff persist failed', {
      databaseId,
      source,
      error,
    });
    return false;
  }
}

async function fetchReadyDiff(
  workspaceId: string,
  databaseId: string,
  options: {
    signal: AbortSignal;
    cachedRid: DatabaseBlobRowRid | null;
    forceFullSync?: boolean;
    /** A non-terminal Ready page passed validation and was staged. */
    onProvisionalPage?: (diff: database_blob.DatabaseBlobDiffResponse) => void;
    /** Pages staged so far were discarded: the walk restarts, stops or gives up. */
    onDiscardPages?: () => void;
    /** Asked after each non-terminal page: nobody waits for the rest of the walk. */
    shouldStop?: () => boolean;
    assertCurrent?: () => void;
  }
): Promise<FetchDiffResult> {
  const cachedRid = options.cachedRid;
  const maxKnownRid = cachedRid ? { timestamp: cachedRid.timestamp, seqNo: cachedRid.seqNo } : undefined;
  let cursor = new Uint8Array();
  const stagedPages = createDatabaseBlobDiffPageStage();
  let seenCursors = new Set([cursorKey(cursor)]);
  let restartCount = 0;
  // The one way staged pages are dropped, whether the walk restarts or ends without a terminal page.
  const discardStagedPages = async () => {
    options.onDiscardPages?.();
    await stagedPages.clear();
  };

  Log.debug('[Database] blob diff request', {
    workspaceId,
    databaseId,
    forceFullSync: options?.forceFullSync ?? false,
    maxKnownRid: cachedRid ?? null,
    version: 3,
    pageMaxItems: BLOB_DIFF_PAGE_MAX_ITEMS,
    pageMaxBytes: BLOB_DIFF_PAGE_MAX_BYTES,
  });

  const walkStartedAt = Date.now();
  const maxAttempts = BLOB_DIFF_PENDING_RETRIES + 1;

  try {
    for (;;) {
      const request = database_blob.DatabaseBlobDiffRequest.create({
        maxKnownRid,
        version: 3,
        // The existing RID cache is document-aware. Keep this field absent so
        // its RID domain remains compatible with legacy requests.
        page: {
          maxItems: BLOB_DIFF_PAGE_MAX_ITEMS,
          maxBytes: BLOB_DIFF_PAGE_MAX_BYTES,
          cursor,
        },
      });

      // When concurrent sources compete for capacity, retry the same page
      // without using up the separate retry for a Pending response.
      let busyRetries = 0;

      for (let attempt = 1; attempt <= maxAttempts;) {
        options.assertCurrent?.();
        const attemptStartedAt = Date.now();
        let diff: database_blob.DatabaseBlobDiffResponse;

        try {
          diff = await databaseBlobDiff(workspaceId, databaseId, request, options.signal);
        } catch (error) {
          const { code, httpStatus } = readErrorIdentity(error);
          const busy = code === ERROR_CODE.TOO_MANY_REQUESTS || code === ERROR_CODE.RETRY_LATER || httpStatus === 429;

          if (!busy || busyRetries >= BLOB_DIFF_CAPACITY_RETRIES) throw error;
          const delay = capacityRetryDelayMs(error, busyRetries);

          busyRetries += 1;
          await abortableDelay(delay, options.signal);
          continue;
        }

        options.assertCurrent?.();

        Log.debug('[Database] blob diff page response', {
          databaseId,
          status: diff.status,
          retryAfterSecs: diff.retryAfterSecs ?? null,
          pageNumber: stagedPages.pageCount + 1,
          attempt,
          durationMs: Date.now() - attemptStartedAt,
          totalDurationMs: Date.now() - walkStartedAt,
          ...summarizeDiff(diff),
        });

        const page = diff.page;

        if (!page) {
          throw new Error('database blob diff paging protocol error: version 3 response omitted page metadata');
        }

        if (page.restartRequired) {
          if (
            page.hasMore ||
            (page.nextCursor?.length ?? 0) > 0 ||
            diff.creates.length > 0 ||
            diff.updates.length > 0 ||
            diff.deletes.length > 0 ||
            diff.missingRowIds.length > 0
          ) {
            throw new Error(
              'database blob diff paging protocol error: restart response contained payload or a continuation cursor'
            );
          }

          if (restartCount >= BLOB_DIFF_MAX_RESTARTS) {
            Log.warn('[Database] blob diff page walk kept restarting; falling back to row sync', {
              databaseId,
              restartCount,
              totalDurationMs: Date.now() - walkStartedAt,
            });
            await discardStagedPages();
            return { diff, ready: false, stagedPages: null };
          }

          restartCount += 1;
          cursor = new Uint8Array();
          await discardStagedPages();
          seenCursors = new Set([cursorKey(cursor)]);
          Log.warn('[Database] blob diff page walk restarted', {
            databaseId,
            restartCount,
            totalDurationMs: Date.now() - walkStartedAt,
          });
          break;
        }

        if (diff.status === readyStatus) {
          // Every row of the page came over the network, whatever becomes of the page.
          dashboardLoadStats.recordRowsRead(databaseId, diff.creates.length + diff.updates.length);
          const nextCursor = page.nextCursor ?? new Uint8Array();

          // Validate the continuation contract before handing the page over, so a
          // misbehaving server cannot get its payload seeded or persisted.
          if (!page.hasMore && nextCursor.length > 0) {
            throw new Error('database blob diff paging protocol error: final page contained a continuation cursor');
          }

          if (page.hasMore && nextCursor.length === 0) {
            throw new Error('database blob diff paging protocol error: non-final page omitted its continuation cursor');
          }

          const nextCursorKey = cursorKey(nextCursor);

          if (page.hasMore && seenCursors.has(nextCursorKey)) {
            throw new Error('database blob diff paging protocol error: server repeated a continuation cursor');
          }

          try {
            await stagedPages.append(database_blob.DatabaseBlobDiffResponse.encode(diff).finish());
          } catch (error) {
            Log.warn('[Database] blob diff page staging failed; falling back to row sync', {
              databaseId,
              pageNumber: stagedPages.pageCount + 1,
              stagedPages: stagedPages.pageCount,
              stagedBytes: stagedPages.byteLength,
              error,
            });
            await discardStagedPages();
            return { diff, ready: false, stagedPages: null };
          }

          if (!page.hasMore) {
            return { diff, ready: true, stagedPages };
          }

          if (options.shouldStop?.()) {
            Log.debug('[Database] blob diff page walk stopped; no view retains the database', {
              databaseId,
              stagedPages: stagedPages.pageCount,
              totalDurationMs: Date.now() - walkStartedAt,
            });
            await discardStagedPages();
            return { diff, ready: false, stagedPages: null };
          }

          options.onProvisionalPage?.(diff);
          seenCursors.add(nextCursorKey);
          cursor = new Uint8Array(nextCursor);
          break;
        }

        if (diff.status !== pendingStatus) {
          throw new Error(
            `database blob diff failed: status=${diff.status}, attempts=${attempt}, message=${diff.message ?? 'none'}`
          );
        }

        if (attempt === maxAttempts) {
          Log.warn('[Database] blob diff still pending; abandoning page walk and falling back to row sync', {
            databaseId,
            pageNumber: stagedPages.pageCount + 1,
            stagedPages: stagedPages.pageCount,
            attempts: attempt,
            message: diff.message ?? null,
            ...summarizeDiff(diff),
          });
          await discardStagedPages();
          return { diff, ready: false, stagedPages: null };
        }

        const delayMs = retryDelayMs(diff.retryAfterSecs);

        Log.debug('[Database] blob diff page pending; retrying unchanged cursor', {
          databaseId,
          pageNumber: stagedPages.pageCount + 1,
          attempt,
          nextAttempt: attempt + 1,
          delayMs,
          message: diff.message ?? null,
        });

        attempt += 1;
        await abortableDelay(delayMs, options.signal);
      }
    }
  } catch (error) {
    await discardStagedPages();
    throw error;
  }
}

/**
 * Publishes the RID of a full walk for a delta request that joined it. The
 * walk publishes it itself when the request joined before its checkpoint.
 */
async function publishJoinedWalkRid(databaseId: string, entry: SharedPrefetchEntry) {
  const { storageFence, maxRid } = entry;

  if (entry.ridWritten || !entry.rowsPersisted || !maxRid || !storageFence) return;

  await publishWithDatabaseStorageFence(storageFence, () => {
    if (entry.invalidated || entry.ridWritten) return;
    writeCachedRid(databaseId, maxRid, storageFence);
    entry.ridWritten = true;
  });
}

export async function prefetchDatabaseBlobDiff(workspaceId: string, databaseId: string, options?: PrefetchOptions) {
  synchronizeRowSeedCacheSession();
  const {
    sharedKey,
    entry: existingEntry,
    joinsFullWalk,
  } = findSharedPrefetchEntry(workspaceId, databaseId, options);

  if (
    existingEntry &&
    (!isTokenSessionCurrent(existingEntry.session) ||
      (existingEntry.storageFence && !isDatabaseStorageFenceCurrent(existingEntry.storageFence)))
  ) {
    existingEntry.invalidated = true;
  }

  const retainedSnapshot =
    existingEntry?.needsRevalidation && hasReusableSnapshot(existingEntry, databaseId) ? existingEntry : undefined;

  if (existingEntry?.promise && !existingEntry.invalidated && !existingEntry.needsRevalidation) {
    const canReuseSettledFullSeed = Boolean(
      options?.forceFullSync && existingEntry.settled && existingEntry.hasCompleteSeedSet
    );
    const canReuseSettledSeed = Boolean(
      existingEntry.reuseSettled && existingEntry.settled && existingEntry.hasCompleteSeedSet
    );

    if (!existingEntry.settled || canReuseSettledFullSeed || canReuseSettledSeed || joinsFullWalk) {
      applyPrefetchOptions(databaseId, existingEntry, options);
      if (joinsFullWalk) existingEntry.writesRid = true;

      if (canReuseSettledSeed && !options?.reuseSettled) {
        existingEntry.reuseSettled = false;
      }

      const result = await existingEntry.promise;

      // A restore may join an ordinary prefetch that tolerates unavailable
      // storage. Shared downloads retain each caller's persistence contract.
      if (options?.requirePersistence && !existingEntry.persisted) {
        forgetSharedPrefetchEntry(existingEntry);
        throw new Error('Some restored database rows could not be saved locally. Retry the reload.');
      }

      if (joinsFullWalk) await publishJoinedWalkRid(databaseId, existingEntry);
      return result;
    }
  }

  if (existingEntry) {
    clearPrefetchCallbacks(existingEntry);
    sharedPrefetchEntries.delete(sharedKey);

    // The next delta walk starts from a RID and no longer covers the snapshot.
    // The seeds of this settled walk still do, so later full requests keep
    // reusing them instead of walking every page again.
    if (!options?.forceFullSync && !retainedSnapshot && isSettledCoveringEntry(existingEntry)) {
      const fullKey = fullSharedPrefetchKey(workspaceId, databaseId);
      const fullEntry = sharedPrefetchEntries.get(fullKey);

      if (!fullEntry || (fullEntry.settled && !isSettledCoveringEntry(fullEntry))) {
        if (fullEntry) clearPrefetchCallbacks(fullEntry);
        sharedPrefetchEntries.set(fullKey, existingEntry);
      }
    }
  }

  // The page walk can finish after a workspace switch. Capture its owner now
  // and thread it through tombstone persistence instead of consulting the
  // sync-outbox module's replacement session at completion time.
  const outboxSession = getCurrentOutboxSession(workspaceId);
  const cachedRid = options?.forceFullSync ? null : readCachedRid(databaseId);
  const session = captureTokenSession();
  const isOwnerCurrent = () => isTokenSessionCurrent(session);
  const entry: SharedPrefetchEntry = {
    abortController: new AbortController(),
    downloading: true,
    session,
    seedRowIds: new Set(retainedSnapshot?.seedRowIds),
    priorityRowIds: new Set(),
    invalidatedRowIds: new InvalidatedRows(),
    onSeedsReadyCallbacks: new Set(),
    onSeedsProgressCallbacks: new Set(),
    provisionalRowKeys: new Set(),
    seedsReady: false,
    hasCompleteSeedSet: false,
    coversFullSnapshot: Boolean(retainedSnapshot) || cachedRid === null,
    writesRid: !options?.forceFullSync,
    mustFinish: false,
  };

  entry.invalidatedRowIds.session = session;

  applyPrefetchOptions(databaseId, entry, options);

  const discardUnvalidatedSnapshot = () => {
    if (
      !retainedSnapshot ||
      entry.seedsReady ||
      entry.invalidated ||
      !isOwnerCurrent() ||
      (entry.storageFence && !isDatabaseStorageFenceCurrent(entry.storageFence)) ||
      !isSharedPrefetchEntryRegistered(entry)
    ) {
      return;
    }

    // A failed catch-up must fall back to canonical row loading, not present
    // the retained baseline as a freshly validated complete seed set.
    for (const rowId of new Set([...retainedSnapshot.seedRowIds, ...entry.seedRowIds])) {
      invalidateDatabaseRowDocSeedGeneration(rowId);
    }

    clearDatabaseRowSeeds(databaseId);
    entry.seedRowIds.clear();
    entry.hasCompleteSeedSet = false;
    entry.coversFullSnapshot = false;
  };

  const seedDiff = (diff: database_blob.DatabaseBlobDiffResponse, source: string) => {
    assertPrefetchCurrent(entry);
    for (const update of [...diff.creates, ...diff.updates]) {
      const rowId = rowIdFromBytes(update.rowId);

      if (rowId) entry.seedRowIds.add(rowId);
    }

    for (const deleted of diff.deletes) {
      const rowId = rowIdFromBytes(deleted.rowId);

      if (rowId) entry.seedRowIds.delete(rowId);
    }

    const seedSummary = seedRowDocCacheFromDiff(databaseId, diff, {
      priorityRowIds: Array.from(entry.priorityRowIds),
      invalidatedRowIds: entry.invalidatedRowIds,
      storageFence: entry.storageFence,
      isOwnerCurrent,
    });

    Log.debug('[Database] blob seed cache prepared', {
      databaseId,
      source,
      forceFullSync: options?.forceFullSync ?? false,
      ...seedSummary,
      seedCount: rowDocSeedCache.size,
      lookupCount: rowDocSeedLookup.size,
    });

    return seedSummary;
  };

  const dropProvisionalSeeds = () => {
    if (releaseProvisionalSeeds(entry)) notifySeedsProgress(entry);
  };

  const stagePage = (page: database_blob.DatabaseBlobDiffResponse) => {
    const staged = stageProvisionalSeeds(databaseId, entry, page);

    Log.debug('[Database] blob provisional seeds staged', {
      databaseId,
      staged,
      provisionalRows: entry.provisionalRowKeys.size,
    });
    if (staged > 0) notifySeedsProgress(entry);
  };

  const promise = (async () => {
    const storageFence = await captureDatabaseStorageFence(databaseId, { required: options?.requirePersistence });

    entry.storageFence = storageFence;
    entry.invalidatedRowIds.storageFence = storageFence;
    assertPrefetchCurrent(entry);
    const resumeSnapshot = retainedSnapshot && hasReusableSnapshot(retainedSnapshot, databaseId);

    if (!resumeSnapshot) entry.seedRowIds.clear();
    let capturedRid = resumeSnapshot
      ? retainedSnapshot.snapshotRid!
      : retainedSnapshot || options?.forceFullSync
      ? null
      : readCachedRid(databaseId, storageFence);

    const ridRowSample = capturedRid && !resumeSnapshot ? cachedRidRowSample(entry.priorityRowIds) : [];

    if (capturedRid && ridRowSample.length > 0 && !(await hasSharedCollabData(ridRowSample))) {
      Log.warn('[Database] cached blob RID has no local rows; walking every row', { databaseId, rid: capturedRid });
      dropCachedRid(databaseId, capturedRid);
      capturedRid = null;
    }

    entry.coversFullSnapshot = capturedRid === null || Boolean(resumeSnapshot);
    // Without a RID the server sends every row: one full pass over the database.
    if (capturedRid === null) dashboardLoadStats.recordRowLoadPass(databaseId);
    const sourceLabel = options?.forceFullSync ? 'ready full' : 'ready delta';
    const { diff, ready, stagedPages } = await fetchReadyDiff(workspaceId, databaseId, {
      signal: entry.abortController.signal,
      cachedRid: capturedRid,
      forceFullSync: options?.forceFullSync && !resumeSnapshot,
      assertCurrent: () => assertPrefetchCurrent(entry),
      onProvisionalPage: stagePage,
      onDiscardPages: dropProvisionalSeeds,
      shouldStop: () => {
        if (entry.mustFinish || isDatabaseRowDocSeedCacheRetained(databaseId)) return false;
        entry.stopped = true;
        // A view mounted from now on starts its own walk instead of joining this one.
        forgetSharedPrefetchEntry(entry);
        return true;
      },
    }).finally(() => { entry.downloading = false; });

    if (!ready) {
      releaseProvisionalSeeds(entry);
      discardUnvalidatedSnapshot();
      if (options?.requirePersistence) throw new Error('The restored database is still finalizing. Retry shortly.');
      notifySeedsReady(entry);
      return diff;
    }

    let allPagesPersisted = true;
    let hasMissingRows = false;
    let maxRid: DatabaseBlobRowRid | null = null;
    const pageCount = stagedPages?.pageCount ?? 0;

    if (!stagedPages) {
      throw new Error('database blob diff paging protocol error: Ready walk did not stage any pages');
    }

    try {
      assertPrefetchCurrent(entry);
      if (pageCount === 0) {
        throw new Error('database blob diff paging protocol error: Ready walk did not stage any pages');
      }

      // Decode one provisional page at a time only after the terminal page made
      // the walk committable. This preserves atomic visibility while keeping both
      // the encoded and decoded JS-heap working sets bounded to one page.
      for (let index = 0; index < pageCount; index += 1) {
        const page = database_blob.DatabaseBlobDiffResponse.decode(await stagedPages.read(index));

        seedDiff(page, `ready page ${index + 1}/${pageCount}`);
        hasMissingRows = hasMissingRows || page.missingRowIds.length > 0;
        maxRid = latestRid(maxRid, maxRidFromDiff(page));
      }

      // The pass above applied every committed seed to the shared docs that
      // provisional pages built, so those docs now hold committed data.
      releaseProvisionalSeeds(entry, { commit: true });
      entry.hasCompleteSeedSet = !hasMissingRows;
      notifySeedsReady(entry);

      for (let index = 0; index < pageCount; index += 1) {
        const page = database_blob.DatabaseBlobDiffResponse.decode(await stagedPages.read(index));

        assertPrefetchCurrent(entry);
        const persisted = await persistDiffToIndexedDB(
          databaseId,
          page,
          `${sourceLabel} page ${index + 1}/${pageCount}`,
          outboxSession,
          entry.invalidatedRowIds,
          storageFence
        );

        allPagesPersisted = persisted && allPagesPersisted;
      }

      if (options?.requirePersistence && !allPagesPersisted) {
        throw new Error('Some restored database rows could not be saved locally. Retry the reload.');
      }

      entry.maxRid = maxRid;
      entry.rowsPersisted = allPagesPersisted;
      const checkpointPublished = await publishWithDatabaseStorageFence(storageFence, () => {
        assertPrefetchCurrent(entry);
        // `writesRid` is read here, not when the walk started: a delta request may have joined a full walk.
        if (!entry.invalidated && entry.writesRid && allPagesPersisted && maxRid) {
          writeCachedRid(databaseId, maxRid, storageFence);
          entry.ridWritten = true;
        }
      });

      if (!checkpointPublished || entry.invalidated) throw new Error('Database prefetch superseded by restore');
      assertPrefetchCurrent(entry);
      entry.persisted = allPagesPersisted && !storageFence.nonDurable;
      entry.snapshotRid = latestRid(resumeSnapshot ? retainedSnapshot.snapshotRid ?? null : null, maxRid);
      if (entry.ridWritten) {
        Log.debug('[Database] blob updated rid cache after terminal page', { databaseId, maxRid, pageCount });
      } else if (!allPagesPersisted) {
        Log.warn('[Database] blob rid cache unchanged because one or more pages failed to persist', {
          databaseId,
          pageCount,
        });
      }
    } finally {
      await stagedPages.clear();
    }

    return diff;
  })().finally(() => {
    entry.settled = true;
    // A failed or superseded walk never commits what its pages staged.
    dropProvisionalSeeds();
    if (entry.hasCompleteSeedSet && entry.coversFullSnapshot && isSharedPrefetchEntryCurrent(entry)) {
      markSourceResident(databaseId, entry.storageFence);
    } else if (entry.hasCompleteSeedSet && entry.coversFullSnapshot) {
      // It held the rows (`holdsDatabaseSourceRows`) and a restore retired it before it settled.
      notifySourceResidency();
    }
  });

  entry.promise = promise;
  sharedPrefetchEntries.set(sharedPrefetchKeyForOptions(workspaceId, databaseId, options), entry);

  try {
    return await promise;
  } catch (error) {
    discardUnvalidatedSnapshot();
    forgetSharedPrefetchEntry(entry);
    clearPrefetchCallbacks(entry);
    throw error;
  }
}
