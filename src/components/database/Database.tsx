import EventEmitter from 'events';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import {
  getDatabaseRowDocFromSeed,
  holdsDatabaseSourceRows,
  isDatabaseSourceResident,
  peekDatabaseRowDocSeed,
  prefetchDatabaseBlobDiff,
  releaseDatabaseRowDocSeedCache,
  retainDatabaseRowDocSeedCache,
  subscribeToDatabaseSourceResidency,
} from '@/application/database-blob';
import { hasRowConditionData } from '@/application/database-yjs/condition-value-cache';
import {
  DatabaseExtraFiltersContext,
  DatabaseViewOverlayContext,
  type NavigateToRowOptions,
  type RowPassState,

  DatabaseContextState,
  DatabaseRowPermissions,
  DatabaseRowPeekSource} from '@/application/database-yjs/context';
import { dashboardLoadStats, isDashboardLoadStatsRecording } from '@/application/database-yjs/dashboard-load-stats';
import type { DashboardExtraFilter } from '@/application/database-yjs/dashboard.type';
import { combineFilters, hasEffectiveFilters } from '@/application/database-yjs/filter';
import { registerDatabaseHistoryRowDoc, registerDatabaseHistoryRowDocs } from '@/application/database-yjs/history';
import { shareCanonicalRowDoc } from '@/application/database-yjs/hooks/useBackgroundRowDocLoader';
import { readViewLayout, readViewOpenPagesIn, resolveRecordOpening } from '@/application/database-yjs/open-pages-in';
import { createRowOrdersStore } from '@/application/database-yjs/row-orders-store';
import {
  isAnchoredView,
  observeViewRowOrders,
  showsDefaultOrder,
  viewMembershipRowOrders,
  viewRowOrderEntries,
} from '@/application/database-yjs/row-placements-doc';
import { ROW_SYNC_RETRY_DELAYS_MS } from '@/application/database-yjs/row-sync';
import { getRowKey } from '@/application/database-yjs/row_meta';
import {
  type RowOrdersLoadReport,
  type RowOrdersLoadReporter,
  RowOrdersLoadReporterContext,
} from '@/application/database-yjs/selector';
import { templatePreview } from '@/application/database-yjs/template/draft-database';
import { getOverlayTarget, observeOverlayConditions } from '@/application/database-yjs/view-conditions-overlay';
import { getCachedRowDoc, openRowDoc } from '@/application/services/js-services/cache';
import {
  AppendBreadcrumb,
  BindViewSync,
  type CreateDatabaseViewPayload,
  type CreateDatabaseViewResponse,
  DuplicatePageOperationOptions,
  CreatePagePayload,
  CreatePageResponse,
  CreateRow,
  DatabaseRelations,
  DatabaseViewLayout,
  GenerateAISummaryRowPayload,
  GenerateAITranslateRowPayload,
  LoadRowDocument,
  LoadView,
  LoadViewMeta,
  RowId,
  SearchMentions,
  Subscription,
  UIVariant,
  UpdatePagePayload,
  View,
  YDatabase,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
  YDatabaseView,
} from '@/application/types';
import { useMobileContext } from '@/components/_shared/hooks/useMobileContext';
import { useDatabaseRestoreNotice } from '@/components/app/DatabaseRestoreNotice';
import { useHoldWidgetView } from '@/components/database/dashboard/WidgetContext';
import { DatabaseRow } from '@/components/database/DatabaseRow';
import DatabaseRowModal from '@/components/database/DatabaseRowModal';
import DatabaseViews, { type EmbeddedGrid } from '@/components/database/DatabaseViews';
import { shouldUseFixedDatabaseViewport } from '@/components/database/layout';
import { RowPeekOrderContext } from '@/components/database/row-peek/RowPeekOrder';
import { EmbeddedDatabasePermissionsResolver } from '@/components/editor/components/blocks/database/hooks/useEmbeddedDatabasePermissions';
import { subscribeCollabDocReset } from '@/components/ws/sync/subscribeCollabDocReset';
import { cn } from '@/lib/utils';
import { Log } from '@/utils/log';

import { DatabaseContextProvider } from './DatabaseContext';
import { usePublishMountedDatabase } from './mounted-database';

const PRIORITY_ROW_SEED_LIMIT = 200;
/**
 * Provisional blob pages can arrive every few milliseconds; each publish
 * re-runs filter/sort over the rows read so far, so publish at most this often.
 */
const SEEDS_PROGRESS_INTERVAL_MS = 250;

/**
 * How long, after the row pass is complete, a view may take to mount before
 * the load counts as complete without a derived result. A layout is loaded
 * lazily, and a view that never reports must not keep its host waiting.
 */
const DERIVED_RESULT_GRACE_MS = 1000;

/**
 * What a `Database` reports about its load, each at most once while it is
 * mounted: `first-data` when it shows something real (rows with data, or the
 * first matches of a filter), then `complete` when every row was read and the
 * view's sorted and filtered result is final. `failed` when the row download
 * failed; no `complete` follows it.
 */
export type DatabaseLoadState = 'first-data' | 'complete' | 'failed';

/** What a view needs from the blob walk: nothing, the rows changed since the last one, or every row. */
type RowDataNeed = 'none' | 'delta' | 'full';

function createDeferredGate() {
  let open = false;
  let resolvePromise!: () => void;
  const promise = new Promise<void>((r) => {
    resolvePromise = r;
  });

  return {
    promise,
    resolve: () => {
      open = true;
      resolvePromise();
    },
    isOpen: () => open,
  };
}

type DeferredGate = ReturnType<typeof createDeferredGate>;

/**
 * Counts the provisional pages of a blob walk (and their drops) before its
 * seeds are ready, so filter and sort can evaluate the rows a long walk already
 * delivered. A subscription rather than context state: only the row loaders of
 * views with conditions read it, and every cell would re-render on a context
 * change.
 *
 * Pages can arrive every few milliseconds and each publish re-runs filter and
 * sort over the rows read so far, so `notify` publishes at most once per
 * `intervalMs`: the first page at once, then one publish for all the pages
 * staged during an interval.
 */
function createSeedsProgressStore(intervalMs: number) {
  let revision = 0;
  let publishedAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const subscribers = new Set<() => void>();
  const publish = () => {
    publishedAt = Date.now();
    revision += 1;
    subscribers.forEach((subscriber) => subscriber());
  };

  return {
    /** 0 until a page was staged, then one more for each publish. */
    getRevision: () => revision,
    subscribe: (onStoreChange: () => void) => {
      subscribers.add(onStoreChange);
      return () => {
        subscribers.delete(onStoreChange);
      };
    },
    /** A page was staged or dropped. */
    notify: () => {
      // A publish is already scheduled; it reads every page staged until then.
      if (timer !== null) return;
      const wait = publishedAt + intervalMs - Date.now();

      if (wait <= 0) {
        publish();
        return;
      }

      timer = setTimeout(() => {
        timer = null;
        publish();
      }, wait);
    },
    /** Back to "no page staged"; a scheduled publish is cancelled. */
    reset: () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      publishedAt = 0;
      if (revision === 0) return;
      revision = 0;
      subscribers.forEach((subscriber) => subscriber());
    },
  };
}

/**
 * Whether the row walk committed its seeds (`seedsReady`) and finished
 * (`blobPrefetchComplete`). Like the seeds progress, a subscription rather than
 * context state: only the row loaders read the two, and a context change
 * re-renders every cell of the view. On a dashboard that is every widget on the
 * database at the same moment, when its walk ends.
 */
function createRowPassStore() {
  let state: RowPassState = { blobPrefetchComplete: false, seedsReady: false };
  const subscribers = new Set<() => void>();

  return {
    getState: () => state,
    subscribe: (onStoreChange: () => void) => {
      subscribers.add(onStoreChange);
      return () => {
        subscribers.delete(onStoreChange);
      };
    },
    set: (change: Partial<RowPassState>) => {
      const next = { ...state, ...change };

      if (next.blobPrefetchComplete === state.blobPrefetchComplete && next.seedsReady === state.seedsReady) return;
      state = next;
      subscribers.forEach((subscriber) => subscriber());
    },
  };
}

type RowSyncRegistration = {
  rowKey: string;
  status: 'pending' | 'registered' | 'release-pending' | 'released';
  revision: number;
  cleanup?: (objectId: string, delayMs?: number) => void;
  promise?: Promise<YDoc | undefined>;
  /** The row document the binding syncs, once it is registered. */
  doc?: YDoc;
  forceSyncPromise?: Promise<YDoc | undefined>;
  forceSyncedDoc?: YDoc;
  reconciliationPromise?: Promise<void>;
};

type CellLocalMutationStore = {
  fieldIdsByRowId: Map<RowId, Set<string>>;
  fieldRevisions: Map<string, number>;
  globalRevision: number;
  locallyCreatedRowIds: Set<RowId>;
  subscribersByFieldId: Map<string, Set<() => void>>;
};

function createCellLocalMutationStore(): CellLocalMutationStore {
  return {
    fieldIdsByRowId: new Map(),
    fieldRevisions: new Map(),
    globalRevision: 0,
    locallyCreatedRowIds: new Set(),
    subscribersByFieldId: new Map(),
  };
}

function cleanupRegisteredRowSync(registration: RowSyncRegistration) {
  const rowId = registration.rowKey.split('_rows_')[1];

  if (!rowId || !registration.cleanup) return;

  try {
    registration.cleanup(rowId);
  } catch (error) {
    console.error('[Database] row sync cleanup failed', rowId, error);
  }
}

function releaseRowSyncRegistration(registration: RowSyncRegistration) {
  registration.revision += 1;

  if (registration.status === 'pending') {
    // createRow registers the sync context before resolving. Defer the matching
    // release until that async registration has actually completed.
    registration.status = 'release-pending';
    return;
  }

  if (registration.status !== 'registered') return;

  registration.status = 'released';
  cleanupRegisteredRowSync(registration);
}

function completeRowSyncRegistration(registration: RowSyncRegistration) {
  if (registration.status === 'release-pending') {
    registration.status = 'released';
    cleanupRegisteredRowSync(registration);
    return;
  }

  if (registration.status === 'pending') {
    registration.status = 'registered';
  }
}

/**
 * Whether the tab holds every row of the database in memory under a current
 * storage fence (`isDatabaseSourceResident`). Suites that mock the blob module
 * without it get a database that is never resident.
 */
function isSourceResident(databaseId: string) {
  return typeof isDatabaseSourceResident === 'function' && isDatabaseSourceResident(databaseId);
}

/**
 * Whether the tab holds every row of the database in memory: it is resident,
 * or its walk committed the complete seed set and is still writing it to
 * storage (`holdsDatabaseSourceRows`).
 */
function holdsSourceRows(databaseId: string) {
  return typeof holdsDatabaseSourceRows === 'function' && holdsDatabaseSourceRows(databaseId);
}

function databaseIdOfRowKey(rowKey: string) {
  return rowKey.split('_rows_')[0] ?? '';
}

/**
 * The realtime row bindings of views that unmounted while the tab held every
 * row of their source, by database and row key, one entry per sync owner.
 * They stay registered until the tab no longer holds them (the source's idle
 * release, the release limit, a sign-out or a restore), so a view of the
 * source mounted within that window adopts them instead of binding its rows
 * again.
 */
const parkedRowSyncs = new Map<string, Map<string, RowSyncRegistration[]>>();
let stopWatchingParkedRowSyncs: (() => void) | null = null;

function releaseParkedRowSyncs(databaseId: string) {
  const parked = parkedRowSyncs.get(databaseId);

  if (parked) {
    parkedRowSyncs.delete(databaseId);
    // One still registering is released once it completes, as an unmounted view's is.
    parked.forEach((owners) => owners.forEach(releaseRowSyncRegistration));
  }

  if (parkedRowSyncs.size === 0 && stopWatchingParkedRowSyncs) {
    stopWatchingParkedRowSyncs();
    stopWatchingParkedRowSyncs = null;
  }
}

/** The bindings of a released source go with it. */
function releaseParkedRowSyncsOfReleasedSources() {
  Array.from(parkedRowSyncs.keys()).forEach((databaseId) => {
    if (!holdsSourceRows(databaseId)) releaseParkedRowSyncs(databaseId);
  });
}

/**
 * Keeps the registration of an ending lifecycle, registered or still
 * registering, while the tab holds the rows of its source. False when it has
 * to be released now, as before.
 */
function parkRowSyncRegistration(registration: RowSyncRegistration) {
  const databaseId = databaseIdOfRowKey(registration.rowKey);
  const live = registration.status === 'pending' || (registration.status === 'registered' && Boolean(registration.doc));

  if (!live || !databaseId || !holdsSourceRows(databaseId)) return false;

  // Work the ending lifecycle still has in flight leaves the binding alone.
  registration.revision += 1;
  registration.forceSyncPromise = undefined;
  registration.reconciliationPromise = undefined;
  let parked = parkedRowSyncs.get(databaseId);

  if (!parked) {
    parked = new Map();
    parkedRowSyncs.set(databaseId, parked);
  }

  parked.set(registration.rowKey, [...(parked.get(registration.rowKey) ?? []), registration]);
  stopWatchingParkedRowSyncs ??= subscribeToDatabaseSourceResidency(releaseParkedRowSyncsOfReleasedSources);
  return true;
}

/**
 * Takes a binding that an earlier view of the source left for the row. One
 * whose registration failed meanwhile holds nothing and is skipped; one whose
 * rows the tab stopped holding without a notice (the storage fence moved), or
 * whose row document a version reset replaced while it was parked, is
 * released instead.
 */
function adoptParkedRowSync(rowKey: string): RowSyncRegistration | undefined {
  const databaseId = databaseIdOfRowKey(rowKey);
  const parked = parkedRowSyncs.get(databaseId);
  const owners = parked?.get(rowKey);

  if (!parked || !owners) return undefined;
  let registration = owners.pop();

  while (registration?.status === 'released') registration = owners.pop();
  if (owners.length === 0) parked.delete(rowKey);
  if (parked.size === 0) releaseParkedRowSyncs(databaseId);
  if (!registration) return undefined;

  if (!holdsSourceRows(databaseId)) {
    releaseRowSyncRegistration(registration);
    releaseParkedRowSyncs(databaseId);
    return undefined;
  }

  if (registration.status === 'registered' && getCachedRowDoc(rowKey) !== registration.doc) {
    releaseRowSyncRegistration(registration);
    return undefined;
  }

  return registration;
}

export interface Database2Props {
  /** Read all underlying rows with normal sync and peek, without mounting this view's Grid or applying its conditions. */
  sourceProjection?: React.ReactElement;
  /** The projection opens individual rows through ensureRow and needs no database-wide seed walk. */
  projectionOnDemand?: boolean;
  /** A single Grid with host-supplied chrome, backed by the normal database lifecycle. */
  embeddedGrid?: EmbeddedGrid;
  workspaceId: string;
  doc: YDoc;
  initialRowMap?: Record<RowId, YDoc>;
  readOnly?: boolean;
  /** Authenticated read-only embeds still need row data for filters and sorts. */
  loadReadOnlyRows?: boolean;
  /** Mounted app views may lend live loaders to read-only projections while they stay open. */
  shareResources?: boolean;
  /**
   * Comment permission for the containing view. Independent from [readOnly]:
   * Read-and-comment access renders a read-only database but still allows
   * inline comments inside a row document.
   */
  canComment?: boolean;
  /** Canonical server write permission for row-document comment anchors. */
  canWrite?: boolean;
  /** Only overrides mobile presentation for event actions on unlocked pages. */
  canEditMobileCalendar?: boolean;
  /** Canonical server permission to change sharing and public Form access. */
  canShare?: boolean;
  createRow?: CreateRow;
  loadView?: LoadView;
  bindViewSync?: BindViewSync;
  checkIfRowDocumentExists?: (documentId: string) => Promise<boolean>;
  /**
   * Load a row sub-document (document content inside a database row).
   * In app mode: loads from server via authenticated API.
   * In publish mode: loads from published cache.
   */
  loadRowDocument?: LoadRowDocument;
  /**
   * Create a row document on the server (orphaned view).
   * Only available in app mode - not provided in publish mode.
   */
  createRowDocument?: import('@/application/types').CreateRowDocument;
  duplicateRowDocument?: import('@/application/types').DuplicateRowDocument;
  navigateToView?: (viewId: string, blockId?: string) => Promise<void>;
  loadViewMeta?: LoadViewMeta;
  /**
   * The currently active/selected view tab ID (Grid, Board, or Calendar).
   * Changes when the user switches between different view tabs.
   */
  activeViewId: string;
  databaseName: string;
  rowId?: string;
  /** With rowId, show only its side peek. The host remounts for a new target and unmounts on close. */
  onCloseRowPeek?: () => void;
  modalRowId?: string;
  appendBreadcrumb?: AppendBreadcrumb;
  onChangeView: (viewId: string) => void;
  onViewAdded?: (viewId: string) => void;
  onOpenRowPage?: (rowId: string) => void | Promise<void>;
  /**
   * For a database nested in a peeked row's document: that host peek shows the
   * rows itself (replacing the peeked row, like desktop) instead of this
   * database stacking a second peek.
   */
  openRowInHostPeek?: DatabaseContextState['openRowInHostPeek'];
  embeddedPermissionSource?: DatabaseRowPeekSource['permissionSource'];
  /**
   * For embedded databases: restricts which views are shown (from block data).
   * For standalone databases: should be undefined to show all non-embedded views.
   */
  visibleViewIds?: string[];
  tabStructureReadOnly?: boolean;
  /**
   * Durably persist a database-tab reorder by moving the view within its folder
   * container. Provided in app mode for container-backed databases; omitted for
   * publish/embedded contexts (which use the local tab order).
   */
  onReorderViews?: (movedViewId: string, prevViewId: string | null) => void | Promise<void>;
  /**
   * The database's page ID in the folder/outline structure.
   * This is the main entry point for the database and remains constant.
   */
  databasePageId: string;
  variant?: UIVariant;
  onRendered?: () => void;
  isDocumentBlock?: boolean;
  /** Render as a dashboard widget: widget header instead of tabs, viewport = row height. */
  isDashboardWidget?: boolean;
  /** Dashboard global filters resolved for this database; AND-ed with the view filters. */
  extraFilters?: DashboardExtraFilter[];
  /** A dashboard widget in View mode: the viewer's local filters / sorts (see `view-conditions-overlay.ts`). */
  viewConditionsOverlay?: YDatabaseView;
  paddingStart?: number;
  paddingEnd?: number;
  showActions?: boolean;
  createDatabaseView?: (viewId: string, payload: CreateDatabaseViewPayload) => Promise<CreateDatabaseViewResponse>;
  getViewIdFromDatabaseId?: (databaseId: string) => Promise<string | null>;
  loadDatabaseRelations?: (options?: { refresh?: boolean }) => Promise<DatabaseRelations | undefined>;
  getSubscriptions?: () => Promise<Subscription[]>;
  searchMentions?: SearchMentions;
  loadViews?: (variant?: UIVariant) => Promise<View[] | undefined>;
  embeddedHeight?: number;
  /**
   * Callback when view IDs change (views added or removed).
   * Used to update the block data in embedded database blocks.
   */
  onViewIdsChanged?: (viewIds: string[]) => void;
  /**
   * Update a page/view (name, icon, etc.) in the folder structure.
   * This is used by database tab rename to sync with the sidebar.
   */
  addPage?: (parentId: string, payload: CreatePagePayload) => Promise<CreatePageResponse>;
  openPageModal?: (viewId: string) => void;
  updatePage?: (viewId: string, payload: UpdatePagePayload) => Promise<void>;
  duplicatePage?: (viewId: string, options?: DuplicatePageOperationOptions) => Promise<void>;
  /**
   * Delete a page/view (move to trash).
   * This is used by database tab delete to sync with the sidebar.
   */
  deletePage?: (viewId: string) => Promise<void>;
  restorePage?: (viewId: string) => Promise<void>;
  loadTrashViews?: () => Promise<View[]>;
  movePage?: (viewId: string, parentId: string) => Promise<void>;
  /**
   * Event emitter for app-wide events like OUTLINE_LOADED.
   * Used by DatabaseTabs to listen for outline updates after rename/delete.
   */
  eventEmitter?: EventEmitter;
  /**
   * Upload a file to storage and return the URL.
   */
  uploadFile?: (file: File) => Promise<string>;
  generateAISummaryForRow?: (payload: GenerateAISummaryRowPayload) => Promise<string>;
  generateAITranslateForRow?: (payload: GenerateAITranslateRowPayload) => Promise<string>;
  /**
   * Schedule deferred cleanup of a sync context after a delay.
   */
  scheduleDeferredCleanup?: (objectId: string, delayMs?: number) => void;
  /** Reports the load of this database's rows and of its active view; see `DatabaseLoadState`. */
  onLoadStateChange?: (state: DatabaseLoadState) => void;
}

function Database(props: Database2Props) {
  const { t } = useTranslation();
  const {
    doc,
    createRow,
    activeViewId,
    databasePageId,
    databaseName,
    visibleViewIds,
    rowId,
    onChangeView,
    onViewAdded,
    onOpenRowPage,
    openRowInHostPeek,
    appendBreadcrumb,
    readOnly = true,
    canComment = false,
    canWrite = !readOnly,
    canShare = false,
    loadView,
    bindViewSync,
    checkIfRowDocumentExists,
    loadRowDocument,
    createRowDocument,
    duplicateRowDocument,
    navigateToView,
    modalRowId,
    extraFilters,
    viewConditionsOverlay,
    onViewIdsChanged,
    onReorderViews,
    workspaceId,
    addPage,
    openPageModal,
    loadDatabaseRelations,
    searchMentions,
    loadViews,
    generateAISummaryForRow,
    generateAITranslateForRow,
    onLoadStateChange,
  } = props;
  // The single-view Grid host owns its viewport. Derive the database geometry
  // from that same source so the scroller and its parent never disagree.
  const projecting = Boolean(props.sourceProjection);
  const viewport = props.embeddedGrid?.options.viewport;
  const _isDocumentBlock = viewport ? viewport.scroll === 'inner' : props.isDocumentBlock;
  const isDashboardWidget = !viewport && props.isDashboardWidget;
  const embeddedHeight = viewport ? viewport.height : props.embeddedHeight;
  const paddingStart = viewport ? viewport.paddingStart : props.paddingStart;
  const paddingEnd = viewport ? viewport.paddingEnd : props.paddingEnd;
  const shouldUseFixedViewport = shouldUseFixedDatabaseViewport({
    embeddedHeight,
    isDocumentBlock: _isDocumentBlock,
    variant: props.variant,
  });

  const [rowMap, setRowMap] = useState<Record<RowId, YDoc>>(() => props.initialRowMap ?? {});
  const preview = templatePreview(doc);
  const localPreview = preview && !preview.linked ? preview : undefined;
  const skipRowPrefetch =
    !!localPreview || (readOnly && (!props.loadReadOnlyRows || props.variant === UIVariant.Publish));
  const [rowOrdersStore] = useState(createRowOrdersStore);
  const rowMapRef = useRef(rowMap);
  const pendingRowDocsRef = useRef<Map<RowId, Promise<YDoc | undefined>>>(new Map());
  const prefetchPromisesRef = useRef<Map<string, Promise<void>>>(new Map());
  const blobPrefetchPromiseRef = useRef<Promise<void> | null>(null);
  const localCachePrimedRef = useRef(false);
  const rowSyncRegistrationsRef = useRef<Map<string, RowSyncRegistration>>(new Map());
  const cellLocalMutationStoreRef = useRef(createCellLocalMutationStore());
  const remoteRowsNeedingReconciliationRef = useRef<Set<RowId>>(new Set());
  const batchPreloadDoneRef = useRef(false);
  // Async blob work is scoped to one workspace/database lifecycle. A later
  // generation makes completions from the previous lifecycle inert.
  const blobPrefetchGenerationRef = useRef(0);
  // A retained component can replace its document/workspace without remounting.
  const failedBlobPrefetchGenerationRef = useRef<number | null>(null);
  // Gate that ensureRow awaits. Resolves after batch preload (or immediately when skipRowPrefetch is true).
  const seedsGateRef = useRef(createDeferredGate());
  const [rowPass] = useState(createRowPassStore);
  const [seedsProgress] = useState(() => createSeedsProgressStore(SEEDS_PROGRESS_INTERVAL_MS));
  // The walk was skipped (a read-only snapshot, or a dashboard host): the prefetch
  // counts as complete, although no seed was fetched. Snapshots also open the gate.
  const walkSkippedRef = useRef(false);
  // Rows the view lists first. Their `ensureRow` passes the seeds gate as soon
  // as a page of the walk in flight delivered them.
  const priorityRowIdsRef = useRef(new Set<RowId>());
  const rowGateWaitersRef = useRef(new Map<RowId, Set<() => void>>());
  // Rows opened before the walk committed its seeds, still without data.
  const earlyOpenedRowIdsRef = useRef(new Set<RowId>());
  // The walk in flight only refreshes a resident source, whose rows showed
  // from memory before it started: a row without data waits for its commit
  // before it counts as missing.
  const residentRefreshInFlightRef = useRef(false);

  // --- Load state (`onLoadStateChange`) ---
  const onLoadStateChangeRef = useRef(onLoadStateChange);
  const emittedLoadStatesRef = useRef(new Set<DatabaseLoadState>());
  // Every page of the row pass was committed, or there is no pass to wait for.
  const rowPassCompleteRef = useRef(false);
  // What each row-orders result mounted under this database last reported.
  const derivedLoadReportsRef = useRef(new Map<object, RowOrdersLoadReport>());
  const derivedResultGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useLayoutEffect(() => {
    onLoadStateChangeRef.current = onLoadStateChange;
  }, [onLoadStateChange]);

  const emitLoadState = useCallback((state: DatabaseLoadState) => {
    const emitted = emittedLoadStatesRef.current;

    if (emitted.has(state) || (state === 'complete' && emitted.has('failed'))) return;
    emitted.add(state);
    onLoadStateChangeRef.current?.(state);
  }, []);
  const registerRowDocWithHistory = useCallback(
    (rowId: RowId, rowDoc: YDoc) => {
      registerDatabaseHistoryRowDoc(doc, rowId, rowDoc);
    },
    [doc]
  );

  const publishCellLocalMutationChange = useCallback((fieldId?: string) => {
    const store = cellLocalMutationStoreRef.current;

    if (fieldId) {
      store.fieldRevisions.set(fieldId, (store.fieldRevisions.get(fieldId) ?? 0) + 1);
      store.subscribersByFieldId.get(fieldId)?.forEach((subscriber) => subscriber());
      return;
    }

    store.globalRevision += 1;
    const subscribers = new Set<() => void>();

    store.subscribersByFieldId.forEach((fieldSubscribers) => {
      fieldSubscribers.forEach((subscriber) => subscribers.add(subscriber));
    });
    subscribers.forEach((subscriber) => subscriber());
  }, []);
  const markCellLocalMutation = useCallback(
    (rowId: RowId, fieldId: string) => {
      const store = cellLocalMutationStoreRef.current;
      let fieldIds = store.fieldIdsByRowId.get(rowId);

      if (fieldIds?.has(fieldId)) return;
      if (!fieldIds) {
        fieldIds = new Set();
        store.fieldIdsByRowId.set(rowId, fieldIds);
      }

      fieldIds.add(fieldId);
      publishCellLocalMutationChange(fieldId);
    },
    [publishCellLocalMutationChange]
  );
  const markLocallyCreatedRow = useCallback(
    (rowId: RowId) => {
      const store = cellLocalMutationStoreRef.current;

      if (store.locallyCreatedRowIds.has(rowId)) return;
      store.locallyCreatedRowIds.add(rowId);
      publishCellLocalMutationChange();
    },
    [publishCellLocalMutationChange]
  );
  const subscribeToCellLocalMutations = useCallback((fieldId: string, onStoreChange: () => void) => {
    const store = cellLocalMutationStoreRef.current;
    const existingSubscribers = store.subscribersByFieldId.get(fieldId);
    const subscribers = existingSubscribers ?? new Set<() => void>();

    if (!existingSubscribers) store.subscribersByFieldId.set(fieldId, subscribers);

    subscribers.add(onStoreChange);
    return () => {
      subscribers.delete(onStoreChange);
      if (subscribers.size === 0) store.subscribersByFieldId.delete(fieldId);
    };
  }, []);
  const getCellLocalMutationRevision = useCallback((fieldId: string) => {
    const store = cellLocalMutationStoreRef.current;

    return `${store.globalRevision}:${store.fieldRevisions.get(fieldId) ?? 0}`;
  }, []);

  // Layout phase, and declared before the lifecycle-reset effect below, so that
  // in a commit where both `rowMap` and the lifecycle changed this mirror runs
  // first and the reset's `rowMapRef.current = initialRowMap` wins. As a passive
  // effect it ran *after* the reset and wrote the previous lifecycle's row docs
  // back into the ref — the one path in this file not covered by the
  // isCurrentEnsure/isCurrentLoad guards.
  useLayoutEffect(() => {
    rowMapRef.current = rowMap;
  }, [rowMap]);

  // Get the actual database ID from the Yjs doc, falling back to doc.guid
  // for legacy/incomplete metadata cases.
  const getDatabaseId = useCallback(() => {
    const sharedRoot = doc.getMap(YjsEditorKey.data_section);
    const database = sharedRoot?.get(YjsEditorKey.database) as YDatabase | undefined;
    const databaseId = database?.get(YjsDatabaseKey.id);

    return databaseId || doc.guid;
  }, [doc]);

  // Yjs mutations do not schedule a React render, so reading the id during
  // render would only refresh it as a side effect of an unrelated re-render —
  // and since it feeds `databaseLifecycleIdentity`, which drives a destructive
  // teardown, that could reset the lifecycle at an arbitrary later moment.
  // `database` is a direct key of the shared root and `id` a direct key of the
  // database map, so shallow observers cover every way the id can change
  // without waking React on unrelated row/field edits.
  const subscribeToDatabaseId = useCallback(
    (onStoreChange: () => void) => {
      const sharedRoot = doc.getMap(YjsEditorKey.data_section);
      let database = sharedRoot?.get(YjsEditorKey.database) as YDatabase | undefined;

      // The database map can be created after the first subscribe, so re-attach
      // the inner observer whenever the root swaps it.
      const handleRootChange = () => {
        const nextDatabase = sharedRoot?.get(YjsEditorKey.database) as YDatabase | undefined;

        if (nextDatabase !== database) {
          database?.unobserve(onStoreChange);
          database = nextDatabase;
          database?.observe(onStoreChange);
        }

        onStoreChange();
      };

      sharedRoot.observe(handleRootChange);
      database?.observe(onStoreChange);

      return () => {
        sharedRoot.unobserve(handleRootChange);
        database?.unobserve(onStoreChange);
      };
    },
    [doc]
  );

  const currentDatabaseId = useSyncExternalStore(subscribeToDatabaseId, getDatabaseId, getDatabaseId);

  useDatabaseRestoreNotice(workspaceId, props.variant === UIVariant.Publish ? undefined : currentDatabaseId);
  // A shared background loader can retain a callback and first invoke it after
  // reset, so invocation-time generation checks alone cannot identify stale work.
  const databaseLifecycleIdentity = useMemo(
    () => ({
      workspaceId,
      doc,
      databaseId: currentDatabaseId,
      hasInitialRowMap: props.initialRowMap !== undefined,
    }),
    [workspaceId, doc, currentDatabaseId, props.initialRowMap]
  );
  const hasCellLocalMutation = useCallback((rowId: RowId, fieldId: string) => {
    const store = cellLocalMutationStoreRef.current;

    return store.locallyCreatedRowIds.has(rowId) || Boolean(store.fieldIdsByRowId.get(rowId)?.has(fieldId));
  }, []);
  const activeDatabaseLifecycleRef = useRef<typeof databaseLifecycleIdentity | null>(databaseLifecycleIdentity);
  const previousDatabaseLifecycleRef = useRef(databaseLifecycleIdentity);

  const getPriorityRowIds = useCallback(() => {
    const sharedRoot = doc.getMap(YjsEditorKey.data_section);
    const database = sharedRoot?.get(YjsEditorKey.database) as YDatabase | undefined;
    const view = database?.get(YjsDatabaseKey.views)?.get(activeViewId);

    if (isAnchoredView(view) || showsDefaultOrder(database, view)) {
      // The first rows of an anchored view follow its placements, not an array of its own, and
      // a view without rows of its own shows the storage view's.
      return (viewRowOrderEntries(database, view) ?? []).slice(0, PRIORITY_ROW_SEED_LIMIT).map((row) => row.id);
    }

    const rowOrders = view?.get(YjsDatabaseKey.row_orders);

    if (!rowOrders || rowOrders.length === 0) return [];

    const limit = Math.min(rowOrders.length, PRIORITY_ROW_SEED_LIMIT);
    const ids: string[] = [];

    for (let index = 0; index < limit; index += 1) {
      const row = rowOrders.get(index) as { id?: string } | undefined;
      const rowId = row?.id;

      if (rowId) {
        ids.push(rowId);
      }
    }

    return ids;
  }, [doc, activeViewId]);

  const getActiveViewRowCount = useCallback(() => {
    const sharedRoot = doc.getMap(YjsEditorKey.data_section);
    const database = sharedRoot?.get(YjsEditorKey.database) as YDatabase | undefined;

    return viewMembershipRowOrders(database, database?.get(YjsDatabaseKey.views)?.get(activeViewId))?.length;
  }, [doc, activeViewId]);

  /**
   * Emits the load states this database has reached. `complete` needs the row
   * pass (or a view without rows, whose empty result is final at once) and
   * every mounted row-orders result to be complete. A view reports once it is
   * mounted; with none after the grace period, the pass alone decides.
   */
  const evaluateLoadState = useCallback(
    (withoutDerivedResults = false) => {
      const reports = Array.from(derivedLoadReportsRef.current.values());

      if (reports.some((report) => report.hasMatches)) emitLoadState('first-data');
      if (!reports.every((report) => report.complete)) return;
      if (!rowPassCompleteRef.current && getActiveViewRowCount() !== 0) return;

      if (reports.length === 0 && !withoutDerivedResults) {
        if (derivedResultGraceTimerRef.current === null) {
          derivedResultGraceTimerRef.current = setTimeout(() => {
            derivedResultGraceTimerRef.current = null;
            evaluateLoadState(true);
          }, DERIVED_RESULT_GRACE_MS);
        }

        return;
      }

      emitLoadState('first-data');
      emitLoadState('complete');
    },
    [emitLoadState, getActiveViewRowCount]
  );

  useEffect(
    () => () => {
      if (derivedResultGraceTimerRef.current !== null) clearTimeout(derivedResultGraceTimerRef.current);
      derivedResultGraceTimerRef.current = null;
    },
    []
  );

  const markRowPassComplete = useCallback(() => {
    rowPassCompleteRef.current = true;
    evaluateLoadState();
  }, [evaluateLoadState]);

  const loadReporter = useMemo<RowOrdersLoadReporter>(
    () => ({
      report: (source, report) => {
        derivedLoadReportsRef.current.set(source, report);
        evaluateLoadState();
      },
      // The remaining results are judged at their next report or when the pass completes.
      release: (source) => {
        derivedLoadReportsRef.current.delete(source);
      },
    }),
    [evaluateLoadState]
  );

  // Rows with data in the row map are rows the view can show.
  useEffect(() => {
    if (emittedLoadStatesRef.current.has('first-data')) return;

    for (const rowId in rowMap) {
      if (hasRowConditionData(rowMap[rowId])) {
        emitLoadState('first-data');
        return;
      }
    }
  }, [rowMap, emitLoadState]);

  // The active view's row search (WP09 §3.1): like a filter, it reads every row.
  const [searchActive, setSearchActive] = useState(false);

  const getActiveViewRowDataNeed = useCallback((): RowDataNeed => {
    if (projecting) return props.projectionOnDemand ? 'none' : 'full';
    const sharedRoot = doc.getMap(YjsEditorKey.data_section);
    const database = sharedRoot?.get(YjsEditorKey.database) as YDatabase | undefined;
    const view = database?.get(YjsDatabaseKey.views)?.get(activeViewId);
    const fields = database?.get(YjsDatabaseKey.fields);
    const layout = Number(view?.get(YjsDatabaseKey.layout)) as DatabaseViewLayout;

    // A dashboard lists no row of its own database: each widget mounts the
    // database of its view, this one included, with its own row pipeline.
    if (layout === DatabaseViewLayout.Dashboard) return 'none';
    // A full row page shows one row: its view's chart, groups, filters and
    // sorts never apply to it, so it only catches up on the rows that changed.
    if (rowId) return 'delta';
    // A chart aggregates every row of its view, so the walk seeds them all.
    if (layout === DatabaseViewLayout.Chart) return 'full';

    const isGroupedView =
      [DatabaseViewLayout.Grid, DatabaseViewLayout.Board, DatabaseViewLayout.List].includes(layout) &&
      (view?.get(YjsDatabaseKey.groups)?.length ?? 0) > 0;
    // A dashboard widget filters and sorts with the viewer's private copy and
    // the dashboard's global filters, which need every row as much as the view's own.
    const conditionsView =
      viewConditionsOverlay && view && getOverlayTarget(viewConditionsOverlay) === view ? viewConditionsOverlay : view;
    const filters = combineFilters(conditionsView?.get(YjsDatabaseKey.filters), extraFilters, fields);

    return isGroupedView ||
      searchActive ||
      hasEffectiveFilters(filters, fields) ||
      (conditionsView?.get(YjsDatabaseKey.sorts)?.length ?? 0) > 0
      ? 'full'
      : 'delta';
  }, [doc, activeViewId, rowId, viewConditionsOverlay, extraFilters, searchActive, projecting, props.projectionOnDemand]);

  const activeViewRowDataNeed = useSyncExternalStore(
    useCallback(
      (onStoreChange) => {
        const sharedRoot = doc.getMap(YjsEditorKey.data_section);
        const database = sharedRoot?.get(YjsEditorKey.database) as YDatabase | undefined;
        const view = database?.get(YjsDatabaseKey.views)?.get(activeViewId);

        if (view) {
          view.observeDeep(onStoreChange);
          const unobserveOverlay = viewConditionsOverlay
            ? observeOverlayConditions(viewConditionsOverlay, onStoreChange)
            : undefined;

          return () => {
            view.unobserveDeep(onStoreChange);
            unobserveOverlay?.();
          };
        }

        if (database) {
          database.observeDeep(onStoreChange);
          return () => {
            database.unobserveDeep(onStoreChange);
          };
        }

        return () => undefined;
      },
      [doc, activeViewId, viewConditionsOverlay]
    ),
    getActiveViewRowDataNeed,
    getActiveViewRowDataNeed
  );

  const registerRowSync = useCallback(
    (rowKey: string, forceSync = false, refreshForceSync = false) => {
      if (!createRow) {
        return;
      }

      if (activeDatabaseLifecycleRef.current !== databaseLifecycleIdentity) {
        return;
      }

      if (localPreview) return localPreview.row(rowKey);
      const lifecycleRegistrations = rowSyncRegistrationsRef.current;
      const existingRegistration = lifecycleRegistrations.get(rowKey);

      if (existingRegistration) {
        if (forceSync && existingRegistration.status === 'registered') {
          if (!refreshForceSync && existingRegistration.forceSyncedDoc) {
            return Promise.resolve(existingRegistration.forceSyncedDoc);
          }

          if (!existingRegistration.forceSyncPromise) {
            const registrationRevision = existingRegistration.revision;
            const forceSyncPromise = createRow(rowKey, { forceSync: true }).catch((error) => {
              console.error('[Database] row sync retry failed', rowKey, error);
              return undefined;
            });

            existingRegistration.forceSyncPromise = forceSyncPromise;
            void forceSyncPromise.then((doc) => {
              if (
                lifecycleRegistrations.get(rowKey) !== existingRegistration ||
                existingRegistration.forceSyncPromise !== forceSyncPromise ||
                existingRegistration.revision !== registrationRevision
              ) {
                return;
              }

              if (doc) {
                existingRegistration.promise = Promise.resolve(doc);
                existingRegistration.doc = doc;
                existingRegistration.forceSyncedDoc = hasRowConditionData(doc) ? doc : undefined;
              }

              existingRegistration.forceSyncPromise = undefined;
            });
          }

          return existingRegistration.forceSyncPromise;
        }

        return existingRegistration.promise;
      }

      const parked = adoptParkedRowSync(rowKey);

      if (parked) {
        // An earlier view of this source left the binding live (or still
        // registering): it needs no new owner, and its doc no forced re-sync,
        // so a return within the residency window binds no row again.
        if (parked.status === 'registered') {
          parked.forceSyncedDoc = parked.doc && hasRowConditionData(parked.doc) ? parked.doc : undefined;
          parked.promise = Promise.resolve(parked.doc);
        } else {
          parked.promise = parked.promise?.then((doc) => {
            if (parked.status !== 'registered') {
              // It failed: the row registers anew the next time it is asked for.
              if (lifecycleRegistrations.get(rowKey) === parked) lifecycleRegistrations.delete(rowKey);
              return doc;
            }

            if (doc && hasRowConditionData(doc)) parked.forceSyncedDoc ??= doc;
            return doc;
          });
        }

        lifecycleRegistrations.set(rowKey, parked);
        return parked.promise;
      }

      const registration: RowSyncRegistration = {
        rowKey,
        status: 'pending',
        revision: 0,
        cleanup: props.scheduleDeferredCleanup,
      };

      lifecycleRegistrations.set(rowKey, registration);
      const promise = createRow(rowKey)
        .then((doc) => {
          completeRowSyncRegistration(registration);
          registration.doc = doc;
          // The row now has a realtime binding, owned by this database.
          dashboardLoadStats.recordRowsBound(rowKey.split('_rows_')[0]);
          return doc;
        })
        .catch((e) => {
          registration.status = 'released';
          console.error('[Database] registerRowSync failed', rowKey, e);

          // Remove only this lifecycle's failed registration. A replacement
          // lifecycle may already own the same row key in a different Map.
          if (lifecycleRegistrations.get(rowKey) === registration) {
            lifecycleRegistrations.delete(rowKey);
          }

          return undefined;
        });

      registration.promise = promise;
      return promise;
    },
    [createRow, databaseLifecycleIdentity, props.scheduleDeferredCleanup, localPreview]
  );

  const scheduleRowSyncReconciliation = useCallback(
    (rowId: string) => {
      const lifecycleReconciliationRows = remoteRowsNeedingReconciliationRef.current;

      if (!lifecycleReconciliationRows.has(rowId)) return;
      if (activeDatabaseLifecycleRef.current !== databaseLifecycleIdentity) return;

      const rowKey = getRowKey(getDatabaseId(), rowId);
      const registrations = rowSyncRegistrationsRef.current;
      const registration = registrations.get(rowKey);

      // Reconciliation is started by ensureRow after the visible row has
      // acquired its one sync owner. Off-screen rows remain seed-only.
      if (!registration || registration.status !== 'registered' || registration.reconciliationPromise) return;

      const registrationRevision = registration.revision;
      const reconciliationPromise = (async () => {
        for (const delayMs of ROW_SYNC_RETRY_DELAYS_MS) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));

          if (
            !lifecycleReconciliationRows.has(rowId) ||
            activeDatabaseLifecycleRef.current !== databaseLifecycleIdentity ||
            registrations.get(rowKey) !== registration ||
            registration.status !== 'registered' ||
            registration.revision !== registrationRevision
          ) {
            return;
          }

          const canonicalDoc = await registerRowSync(rowKey, true, true);

          if (
            !canonicalDoc ||
            activeDatabaseLifecycleRef.current !== databaseLifecycleIdentity ||
            registrations.get(rowKey) !== registration ||
            registration.revision !== registrationRevision
          ) {
            continue;
          }

          registerRowDocWithHistory(rowId, canonicalDoc);
          setRowMap((prev) => (prev[rowId] === canonicalDoc ? prev : { ...prev, [rowId]: canonicalDoc }));
        }
      })();

      registration.reconciliationPromise = reconciliationPromise;
      const clearReconciliationPromise = () => {
        if (registration.reconciliationPromise === reconciliationPromise) {
          registration.reconciliationPromise = undefined;
          lifecycleReconciliationRows.delete(rowId);
        }
      };

      void reconciliationPromise.then(clearReconciliationPromise, clearReconciliationPromise);
    },
    [databaseLifecycleIdentity, getDatabaseId, registerRowDocWithHistory, registerRowSync]
  );

  useEffect(() => {
    const eventEmitter = props.eventEmitter;

    if (!eventEmitter) return;

    const handleCollabDocReset = (payload: { objectId?: string; doc?: YDoc }) => {
      const { objectId, doc: canonicalDoc } = payload;

      if (!objectId || !canonicalDoc) return;
      if (!rowMapRef.current[objectId]) return;

      registerRowDocWithHistory(objectId, canonicalDoc);
      setRowMap((prev) => {
        // This Database owns only the row ids already present in its map. The
        // same app-wide event also carries resets for pages and databases.
        if (!prev[objectId] || prev[objectId] === canonicalDoc) return prev;
        return { ...prev, [objectId]: canonicalDoc };
      });

      const rowKey = getRowKey(getDatabaseId(), objectId);
      const registration = rowSyncRegistrationsRef.current.get(rowKey);

      if (registration?.status === 'registered') {
        registration.revision += 1;
        registration.promise = Promise.resolve(canonicalDoc);
        registration.doc = canonicalDoc;
        registration.forceSyncPromise = undefined;
        registration.forceSyncedDoc = hasRowConditionData(canonicalDoc) ? canonicalDoc : undefined;
        registration.reconciliationPromise = undefined;
      }
    };

    return subscribeCollabDocReset(eventEmitter, handleCollabDocReset);
  }, [getDatabaseId, props.eventEmitter, registerRowDocWithHistory]);

  const bindRowSync = useCallback(
    (rowId: string) => {
      if (!createRow || !rowId) return;
      const databaseId = getDatabaseId();
      const rowKey = getRowKey(databaseId, rowId);

      void registerRowSync(rowKey);
    },
    [createRow, getDatabaseId, registerRowSync]
  );

  const loadRowFromSeed = useCallback(
    async (rowId: string): Promise<YDoc | undefined> => {
      if (!rowId) return undefined;
      const loadLifecycleIdentity = databaseLifecycleIdentity;
      const loadGeneration = blobPrefetchGenerationRef.current;
      const gate = seedsGateRef.current;
      const isCurrentLoad = () =>
        activeDatabaseLifecycleRef.current === loadLifecycleIdentity &&
        getDatabaseId() === loadLifecycleIdentity.databaseId &&
        blobPrefetchGenerationRef.current === loadGeneration &&
        seedsGateRef.current === gate;

      if (!isCurrentLoad()) return undefined;
      const databaseId = loadLifecycleIdentity.databaseId;
      const rowKey = getRowKey(databaseId, rowId);
      const existing = rowMapRef.current[rowId];

      if (hasRowConditionData(existing)) return existing;

      const pending = pendingRowDocsRef.current.get(rowId);

      if (pending) {
        const rowDoc = await pending;

        return isCurrentLoad() ? rowDoc : undefined;
      }

      const cachedRowDoc = getCachedRowDoc(rowKey);
      const seed = peekDatabaseRowDocSeed(rowKey);

      if (hasRowConditionData(cachedRowDoc)) {
        registerRowDocWithHistory(rowId, cachedRowDoc);
        setRowMap((prev) => {
          if (prev[rowId]) return prev;
          return { ...prev, [rowId]: cachedRowDoc };
        });
        return cachedRowDoc;
      }

      if (!seed) return undefined;

      const promise = (async () => {
        const rowDoc = await openRowDoc(rowKey, seed);

        return rowDoc;
      })();

      pendingRowDocsRef.current.set(rowId, promise);

      try {
        const rowDoc = await promise;

        if (rowDoc && isCurrentLoad()) {
          registerRowDocWithHistory(rowId, rowDoc);
          setRowMap((prev) => {
            if (prev[rowId]) return prev;
            return { ...prev, [rowId]: rowDoc };
          });
        }

        return isCurrentLoad() ? rowDoc : undefined;
      } finally {
        if (pendingRowDocsRef.current.get(rowId) === promise) {
          pendingRowDocsRef.current.delete(rowId);
        }
      }
    },
    [databaseLifecycleIdentity, getDatabaseId, registerRowDocWithHistory]
  );

  // Synchronous shared read-only doc for filter/sort. Reuses an existing row
  // doc when cached, otherwise builds one shared in-memory Y.Doc from seed
  // bytes without touching IndexedDB or consuming the seed.
  const peekRowDocFromSeed = useCallback(
    (rowId: string): YDoc | null => {
      if (!rowId) return null;
      const databaseId = getDatabaseId();
      const rowKey = getRowKey(databaseId, rowId);

      return getDatabaseRowDocFromSeed(rowKey);
    },
    [getDatabaseId]
  );

  const runBatchPreload = useCallback(
    (prefetchGeneration: number) => {
      if (blobPrefetchGenerationRef.current !== prefetchGeneration) return;
      if (batchPreloadDoneRef.current) return;
      batchPreloadDoneRef.current = true;
      const gate = seedsGateRef.current;
      const isCurrentPreload = () =>
        blobPrefetchGenerationRef.current === prefetchGeneration && seedsGateRef.current === gate;
      const databaseId = getDatabaseId();
      const priorityRowIds = getPriorityRowIds();

      if (priorityRowIds.length === 0) {
        gate.resolve();
        return;
      }

      // Collect seeds for the first N priority rows (visible + overscan) in a single pass
      const BATCH_SIZE = 30;
      const rowsWithSeeds: {
        rowId: string;
        rowKey: string;
        seed: NonNullable<ReturnType<typeof peekDatabaseRowDocSeed>>;
      }[] = [];

      for (const rowId of priorityRowIds) {
        if (rowsWithSeeds.length >= BATCH_SIZE) break;
        if (hasRowConditionData(rowMapRef.current[rowId])) continue;

        const rowKey = getRowKey(databaseId, rowId);
        const seed = peekDatabaseRowDocSeed(rowKey);

        if (seed) {
          rowsWithSeeds.push({ rowId, rowKey, seed });
        }
      }

      if (rowsWithSeeds.length === 0) {
        gate.resolve();
        return;
      }

      Promise.all(
        rowsWithSeeds.map(async ({ rowId, rowKey, seed }) => {
          try {
            const rowDoc = await openRowDoc(rowKey, seed ?? undefined);

            return { rowId, rowDoc };
          } catch {
            return null;
          }
        })
      )
        .then((results) => {
          if (!isCurrentPreload()) return;

          const newEntries: Record<string, YDoc> = {};

          for (const result of results) {
            if (result?.rowDoc && !rowMapRef.current[result.rowId]) {
              newEntries[result.rowId] = result.rowDoc;
            }
          }

          const count = Object.keys(newEntries).length;

          if (count > 0) {
            // Keep seed-only rows local. ensureRow attaches realtime only when a
            // row is actually rendered, preserving the viewport boundary.
            Object.entries(newEntries).forEach(([rowId, rowDoc]) => {
              registerRowDocWithHistory(rowId, rowDoc);
            });
            // Interactive sync may have queued a canonical row in this React batch
            // before rowMapRef's layout effect runs. Seeds only fill missing entries.
            setRowMap((prev) => ({ ...newEntries, ...prev }));
          }

          // Open the gate — ensureRow calls can now proceed
          gate.resolve();
        })
        .catch(() => {
          if (!isCurrentPreload()) return;

          // Ensure the gate always resolves even on unexpected errors,
          // otherwise ensureRow calls would be permanently blocked.
          gate.resolve();
        });
    },
    [getDatabaseId, getPriorityRowIds, registerRowDocWithHistory]
  );

  // Self-healing for a lying delta watermark: the RID cursor lives in
  // localStorage while row data lives in IndexedDB, so the two can diverge
  // (storage eviction, partial clears). The delta diff then reports "no
  // changes", no seeds exist, and a visible row opens as an empty doc whose
  // only remaining data path is per-row realtime sync — slow or never on
  // rows without a live collab. When that happens, force one full blob
  // resync per database lifecycle and re-seed the already-open row docs.
  const missingRowRecoveryLifecycleRef = useRef<unknown>(null);

  const scheduleMissingRowRecovery = useCallback(() => {
    // A failed transport does not prove a lying watermark. Its error stays
    // terminal for this prefetch generation; a new lifecycle can recover.
    if (skipRowPrefetch || failedBlobPrefetchGenerationRef.current === blobPrefetchGenerationRef.current) return;
    if (missingRowRecoveryLifecycleRef.current === databaseLifecycleIdentity) return;

    const databaseId = getDatabaseId();
    const recoveryGeneration = blobPrefetchGenerationRef.current;

    if (!workspaceId || !databaseId) return;
    missingRowRecoveryLifecycleRef.current = databaseLifecycleIdentity;

    Log.warn('[Database] visible row has no local data after blob prefetch; forcing full blob resync', {
      workspaceId,
      databaseId,
    });

    void prefetchDatabaseBlobDiff(workspaceId, databaseId, {
      forceFullSync: true,
      priorityRowIds: getPriorityRowIds(),
      onSeedsReady: () => {
        if (blobPrefetchGenerationRef.current !== recoveryGeneration) return;
        if (activeDatabaseLifecycleRef.current !== databaseLifecycleIdentity) return;

        // openRowDoc reuses the cached doc entry, so applying the fresh seed
        // mutates the same Y.Doc instances the UI already observes — spinners
        // clear through the row observers without touching rowMap.
        const currentDatabaseId = getDatabaseId();

        for (const [rowId, rowDoc] of Object.entries(rowMapRef.current)) {
          if (hasRowConditionData(rowDoc)) continue;

          const rowKey = getRowKey(currentDatabaseId, rowId);
          const seed = peekDatabaseRowDocSeed(rowKey);

          if (!seed) continue;
          void openRowDoc(rowKey, seed).catch(() => undefined);
        }
      },
    }).catch((error) => {
      Log.warn('[Database] full blob resync for missing rows failed', { workspaceId, databaseId, error });
    });
  }, [skipRowPrefetch, workspaceId, databaseLifecycleIdentity, getDatabaseId, getPriorityRowIds]);

  // The rows `ensureRow` opened before the walk committed its seeds got no
  // seed. Apply the committed one now; a row the walk did not bring at all is
  // the same case `ensureRow` recovers from after the gate.
  const seedEarlyOpenedRows = useCallback(() => {
    const rowIds = Array.from(earlyOpenedRowIdsRef.current);

    earlyOpenedRowIdsRef.current.clear();
    if (rowIds.length === 0) return;
    const databaseId = getDatabaseId();

    rowIds.forEach((rowId) => {
      if (hasRowConditionData(rowMapRef.current[rowId])) return;

      const rowKey = getRowKey(databaseId, rowId);
      const seed = peekDatabaseRowDocSeed(rowKey);

      if (!seed) {
        scheduleMissingRowRecovery();
        return;
      }

      // openRowDoc reuses the cached doc entry: the seed lands in the doc the row already renders.
      void openRowDoc(rowKey, seed).catch(() => undefined);
    });
  }, [getDatabaseId, scheduleMissingRowRecovery]);

  /** Whether a page of the blob walk, staged or committed, delivered the row. */
  const isRowDelivered = useCallback(
    (rowId: string) => hasRowConditionData(getDatabaseRowDocFromSeed(getRowKey(getDatabaseId(), rowId))),
    [getDatabaseId]
  );

  /**
   * What `ensureRow` waits for before it opens a row that is not loaded yet.
   * Most rows wait for the gate: the terminal page of the walk and the batch
   * preload. A priority row (one the view lists first) only waits for the page
   * that delivers it, so the first rows show before the last page of a long
   * walk. Its seed is still provisional then: the row opens its live doc and
   * binds realtime, as every rendered row does, and gets the committed seed
   * when the walk ends (`seedEarlyOpenedRows`). A dashboard starts no walk: a
   * row it opens (a row detail) waits for nothing. On a resident source every
   * row the tab holds passes at once, whatever the walk that refreshes them
   * does.
   */
  const waitForRowGate = useCallback(
    (rowId: string, gate: DeferredGate) => {
      if (activeViewRowDataNeed === 'none') return Promise.resolve();
      if (isSourceResident(getDatabaseId()) && isRowDelivered(rowId)) return Promise.resolve();
      if (gate.isOpen() || !priorityRowIdsRef.current.has(rowId)) return gate.promise;
      if (seedsProgress.getRevision() > 0 && isRowDelivered(rowId)) return Promise.resolve();

      return new Promise<void>((resolve) => {
        const waiters = rowGateWaitersRef.current;
        const rowWaiters = waiters.get(rowId) ?? new Set<() => void>();
        const open = () => {
          rowWaiters.delete(open);
          if (rowWaiters.size === 0 && waiters.get(rowId) === rowWaiters) waiters.delete(rowId);
          resolve();
        };

        waiters.set(rowId, rowWaiters);
        rowWaiters.add(open);
        void gate.promise.then(open);
      });
    },
    [activeViewRowDataNeed, getDatabaseId, isRowDelivered, seedsProgress]
  );

  // Each page the walk stages may deliver rows that wait at the gate.
  useEffect(
    () =>
      seedsProgress.subscribe(() => {
        if (seedsProgress.getRevision() === 0) return;

        Array.from(rowGateWaitersRef.current).forEach(([rowId, rowWaiters]) => {
          if (isRowDelivered(rowId)) Array.from(rowWaiters).forEach((open) => open());
        });
      }),
    [isRowDelivered, seedsProgress]
  );

  const ensureBlobPrefetch = useCallback(() => {
    const prefetchGeneration = blobPrefetchGenerationRef.current;
    const gate = seedsGateRef.current;
    const isCurrentPrefetch = () =>
      blobPrefetchGenerationRef.current === prefetchGeneration && seedsGateRef.current === gate;

    // Published snapshots do not have an authenticated blob endpoint.
    // Presentations opt into fetching while their editing controls stay disabled.
    if (skipRowPrefetch) {
      walkSkippedRef.current = true;
      gate.resolve();
      rowPass.set({ blobPrefetchComplete: true, seedsReady: true });
      markRowPassComplete();
      return null;
    }

    // None for a Dashboard layout either: it shows no row of its own database
    // (each widget mounts the database of its view), so neither the walk nor
    // the row preload runs. The gate stays closed: no row of this view waits
    // on it, and a tab that lists rows later waits for the walk it starts. A
    // walk this lifecycle already started keeps its course and its state.
    if (activeViewRowDataNeed === 'none') {
      if (blobPrefetchPromiseRef.current) return blobPrefetchPromiseRef.current;
      walkSkippedRef.current = true;
      rowPass.set({ blobPrefetchComplete: true, seedsReady: true });
      markRowPassComplete();
      return null;
    }

    const databaseId = getDatabaseId();

    if (!workspaceId || !databaseId) {
      gate.resolve();
      markRowPassComplete();
      return null;
    }

    const forceFullSync = activeViewRowDataNeed === 'full';
    const prefetchKey = `${databaseId}:${forceFullSync ? 'full' : 'delta'}`;
    const priorityRowIds = getPriorityRowIds();

    priorityRowIds.forEach((rowId) => priorityRowIdsRef.current.add(rowId));
    const existingPromise = prefetchPromisesRef.current.get(prefetchKey);

    if (existingPromise) {
      blobPrefetchPromiseRef.current = existingPromise;
      return existingPromise;
    }

    // A walk that follows a skipped one (the widget turned writable, the tab
    // left the dashboard) starts from "nothing fetched": row loaders stop
    // loading rows one by one and wait for its seeds.
    const restartsAfterSkip = walkSkippedRef.current;

    walkSkippedRef.current = false;
    if (forceFullSync || restartsAfterSkip) {
      rowPass.set({ blobPrefetchComplete: false, seedsReady: false });
      rowPassCompleteRef.current = false;
    }

    const commitSeeds = () => {
      // Seeds are cached — filter/sort can now build ephemeral docs from them
      // without waiting for IndexedDB persist.
      rowPass.set({ seedsReady: true });
      seedEarlyOpenedRows();
      // Also kick off batch preload for visible rows (heavy IndexedDB path).
      runBatchPreload(prefetchGeneration);
      markRowPassComplete();
    };

    // A resident source holds every row in memory already: its rows show from
    // there now, and the delta walk only refreshes them in the background,
    // applying what changed to the open row documents.
    if (!forceFullSync && isSourceResident(databaseId)) {
      residentRefreshInFlightRef.current = true;
      commitSeeds();
    }

    const promise = prefetchDatabaseBlobDiff(workspaceId, databaseId, {
      priorityRowIds,
      forceFullSync,
      onSeedsProgress: () => {
        if (!isCurrentPrefetch()) return;
        seedsProgress.notify();
      },
      onSeedsReady: () => {
        if (!isCurrentPrefetch()) return;
        residentRefreshInFlightRef.current = false;
        commitSeeds();
      },
    })
      .then(() => {
        if (!isCurrentPrefetch()) return;

        if (residentRefreshInFlightRef.current) {
          // The refresh ended without a commit of its own: a row it left
          // without data gets its seed now, or the one-shot recovery.
          residentRefreshInFlightRef.current = false;
          seedEarlyOpenedRows();
        }

        rowPass.set({ blobPrefetchComplete: true });
        markRowPassComplete();
      })
      .catch(() => {
        if (!isCurrentPrefetch()) return;

        failedBlobPrefetchGenerationRef.current = prefetchGeneration;
        residentRefreshInFlightRef.current = false;
        // Keep this terminal pass memoized: a later row read must not start a
        // new source request after the dashboard released this load's slot.
        gate.resolve(); // Unblock ensureRow on failure
        rowPass.set({ blobPrefetchComplete: true, seedsReady: true });
        // Rows still load one by one, but the pass itself did not complete.
        rowPassCompleteRef.current = true;
        emitLoadState('failed');
      });

    prefetchPromisesRef.current.set(prefetchKey, promise);
    blobPrefetchPromiseRef.current = promise;
    return promise;
  }, [
    skipRowPrefetch,
    workspaceId,
    getDatabaseId,
    getPriorityRowIds,
    activeViewRowDataNeed,
    runBatchPreload,
    rowPass,
    seedsProgress,
    seedEarlyOpenedRows,
    markRowPassComplete,
    emitLoadState,
  ]);

  useEffect(() => {
    if (localPreview) return;
    retainDatabaseRowDocSeedCache(currentDatabaseId);

    return () => {
      releaseDatabaseRowDocSeedCache(currentDatabaseId);
    };
  }, [currentDatabaseId, localPreview]);

  const createNewRow = useCallback(
    async (rowKey: string) => {
      if (!createRow) {
        throw new Error('createRow function is not provided');
      }

      const createLifecycleIdentity = databaseLifecycleIdentity;
      const createGeneration = blobPrefetchGenerationRef.current;
      const isCurrentCreate = () =>
        activeDatabaseLifecycleRef.current === createLifecycleIdentity &&
        blobPrefetchGenerationRef.current === createGeneration;

      const [rowKeyDatabaseId, rowId] = rowKey.split('_rows_');
      const currentDatabaseId = getDatabaseId();
      const belongsToCurrentDatabase = rowKeyDatabaseId === currentDatabaseId;

      // Database owns one sync registration per row key for its whole
      // lifecycle. Relation, rollup, picker, and modal callers all share it,
      // and the lifecycle cleanup releases it even if registration settles
      // after unmount.
      const rowDoc = await registerRowSync(rowKey);

      if (!rowDoc) {
        throw new Error('Failed to create row doc');
      }

      // The row exists on the server either way, so still hand it back to the
      // caller. Local state writes require both the active lifecycle and this
      // database's ownership below.
      if (!isCurrentCreate()) return rowDoc;

      // Add the new row doc to rowMap so grouping logic can see it immediately
      if (belongsToCurrentDatabase && rowId && rowDoc) {
        markLocallyCreatedRow(rowId);
        registerRowDocWithHistory(rowId, rowDoc);
        setRowMap((prev) => {
          if (prev[rowId]) return prev;
          return { ...prev, [rowId]: rowDoc };
        });
      }

      if (belongsToCurrentDatabase && !localCachePrimedRef.current) {
        localCachePrimedRef.current = true;
        void ensureBlobPrefetch();
      }

      return rowDoc;
    },
    [
      createRow,
      databaseLifecycleIdentity,
      getDatabaseId,
      ensureBlobPrefetch,
      markLocallyCreatedRow,
      registerRowDocWithHistory,
      registerRowSync,
    ]
  );

  const ensureRow = useCallback(
    async (rowId: string, priority: 'background' | 'interactive' = 'background') => {
      if (!createRow || !rowId) return;

      if (localPreview) {
        const row = localPreview.rows[rowId];

        if (row && !rowMapRef.current[rowId]) setRowMap((prev) => ({ ...prev, [rowId]: row }));
        return row;
      }

      const ensureLifecycleIdentity = databaseLifecycleIdentity;
      const ensureGeneration = blobPrefetchGenerationRef.current;
      const gate = seedsGateRef.current;
      const isCurrentEnsure = () =>
        activeDatabaseLifecycleRef.current === ensureLifecycleIdentity &&
        getDatabaseId() === ensureLifecycleIdentity.databaseId &&
        blobPrefetchGenerationRef.current === ensureGeneration &&
        seedsGateRef.current === gate;
      const finishEnsure = (rowDoc: YDoc | undefined) => {
        if (rowDoc && isCurrentEnsure()) {
          scheduleRowSyncReconciliation(rowId);

          if (hasRowConditionData(rowDoc)) {
            // Visible Grid and drill rows connect without a background live
            // loader. Sibling charts must follow the same canonical document.
            shareCanonicalRowDoc(rowId, rowDoc);
          } else {
            if (gate.isOpen() && !residentRefreshInFlightRef.current) {
              // The local pipeline (seed cache + IndexedDB) produced no row data —
              // the delta watermark is ahead of the local store. Trigger the
              // one-shot full resync instead of leaving the row to realtime sync.
              scheduleMissingRowRecovery();
            } else {
              // The row passed the gate ahead of the walk's terminal page, or
              // of the refresh of a resident source: its seed is applied once
              // the walk commits.
              earlyOpenedRowIdsRef.current.add(rowId);
            }
          }
        }

        return rowDoc;
      };

      if (!isCurrentEnsure()) return;

      // Fast path: row already loaded (e.g. by batch preload or previous call).
      // Check before awaiting the gate to avoid blocking on already-available rows.
      const existing = rowMapRef.current[rowId];

      if (hasRowConditionData(existing)) {
        // Published JSON snapshots already contain the authoritative static
        // row docs. Opening a local transport doc would replace them with an
        // empty Y.Doc because publish pages do not establish realtime sync.
        if (readOnly && ensureLifecycleIdentity.hasInitialRowMap) return existing;

        const databaseId = getDatabaseId();
        const rowKey = getRowKey(databaseId, rowId);
        const syncedRowDoc = await registerRowSync(rowKey, true);

        if (!isCurrentEnsure()) return;
        const canonicalRowDoc = syncedRowDoc ?? existing;

        if (canonicalRowDoc !== existing) {
          registerRowDocWithHistory(rowId, canonicalRowDoc);
          setRowMap((prev) => (prev[rowId] === canonicalRowDoc ? prev : { ...prev, [rowId]: canonicalRowDoc }));
        }

        return finishEnsure(canonicalRowDoc);
      }

      if (priority !== 'interactive') await waitForRowGate(rowId, gate);

      if (!isCurrentEnsure()) return;

      const existingAfterGate = rowMapRef.current[rowId];

      if (hasRowConditionData(existingAfterGate)) {
        if (readOnly && ensureLifecycleIdentity.hasInitialRowMap) return existingAfterGate;

        const databaseId = getDatabaseId();
        const rowKey = getRowKey(databaseId, rowId);
        const syncedRowDoc = await registerRowSync(rowKey, true);

        if (!isCurrentEnsure()) return;
        const canonicalRowDoc = syncedRowDoc ?? existingAfterGate;

        if (canonicalRowDoc !== existingAfterGate) {
          registerRowDocWithHistory(rowId, canonicalRowDoc);
          setRowMap((prev) => (prev[rowId] === canonicalRowDoc ? prev : { ...prev, [rowId]: canonicalRowDoc }));
        }

        return finishEnsure(canonicalRowDoc);
      }

      const pending = pendingRowDocsRef.current.get(rowId);

      if (pending) {
        const rowDoc = await pending;

        if (!rowDoc || !isCurrentEnsure()) return;

        // Seed hydration shares this pending map but does not register sync.
        // Search candidates may call ensureRow only once, so this caller must
        // acquire the row's sync owner even when it joined a seed-only load.
        const syncedRowDoc = await registerRowSync(getRowKey(getDatabaseId(), rowId));

        if (!isCurrentEnsure()) return;
        const canonicalRowDoc = syncedRowDoc ?? rowDoc;

        registerRowDocWithHistory(rowId, canonicalRowDoc);
        setRowMap((prev) => (prev[rowId] === canonicalRowDoc ? prev : { ...prev, [rowId]: canonicalRowDoc }));
        return finishEnsure(canonicalRowDoc);
      }

      // A row whose local doc (seed or IndexedDB) has data shows it at once;
      // its realtime sync then updates that doc in place. Waiting for each
      // row's sync round trip lands the rows one by one, and each lands as a
      // `rowMap` change, which re-renders every cell of the view.
      const showLocalRowDoc = (rowDoc: YDoc) => {
        if (!hasRowConditionData(rowDoc) || !isCurrentEnsure()) return;
        registerRowDocWithHistory(rowId, rowDoc);
        setRowMap((prev) => (prev[rowId] ? prev : { ...prev, [rowId]: rowDoc }));
      };

      const promise = (async () => {
        const databaseId = getDatabaseId();
        const rowKey = getRowKey(databaseId, rowId);
        const cachedRowDoc = getCachedRowDoc(rowKey);
        const seed = peekDatabaseRowDocSeed(rowKey);

        if (hasRowConditionData(cachedRowDoc)) {
          showLocalRowDoc(cachedRowDoc);
          const syncedRowDoc = await registerRowSync(rowKey, true);

          return syncedRowDoc ?? cachedRowDoc;
        }

        // Neither the tab nor a page of the walk holds the row: it is read on
        // its own, from IndexedDB or its realtime sync.
        if (!seed && isDashboardLoadStatsRecording() && !isRowDelivered(rowId)) {
          dashboardLoadStats.recordRowsRead(databaseId, 1);
        }

        try {
          const rowDoc = await openRowDoc(rowKey, seed ?? undefined);

          if (!isCurrentEnsure()) return undefined;
          showLocalRowDoc(rowDoc);

          // Bind sync for this row - only visible rows call ensureRow
          // Non-visible rows rely on blob diff cached data
          const syncedRowDoc = await registerRowSync(rowKey, true);

          if (!localCachePrimedRef.current) {
            localCachePrimedRef.current = true;
            void ensureBlobPrefetch();
          }

          return syncedRowDoc ?? rowDoc;
        } catch {
          if (!isCurrentEnsure()) return undefined;

          if (!localCachePrimedRef.current) {
            localCachePrimedRef.current = true;
            void ensureBlobPrefetch();
          }

          return undefined;
        }
      })();

      pendingRowDocsRef.current.set(rowId, promise);

      try {
        const rowDoc = await promise;

        if (rowDoc && isCurrentEnsure()) {
          registerRowDocWithHistory(rowId, rowDoc);
          setRowMap((prev) => {
            // A version reset may replace the sync context's Y.Doc while the
            // row map still points at the old instance. The canonical doc must
            // win so future remote updates reach selectors and Board cards.
            if (prev[rowId] === rowDoc) return prev;
            return { ...prev, [rowId]: rowDoc };
          });
        }

        return finishEnsure(isCurrentEnsure() ? rowDoc : undefined);
      } finally {
        if (pendingRowDocsRef.current.get(rowId) === promise) {
          pendingRowDocsRef.current.delete(rowId);
        }
      }
    },
    // Omitted deps are stable: setRowMap (useState setter), refs (rowMapRef, pendingRowDocsRef,
    // localCachePrimedRef), and module-level imports (openRowDoc, getCachedRowDoc, peekDatabaseRowDocSeed, getRowKey).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      createRow,
      databaseLifecycleIdentity,
      getDatabaseId,
      ensureBlobPrefetch,
      isRowDelivered,
      localPreview,
      readOnly,
      registerRowDocWithHistory,
      registerRowSync,
      scheduleRowSyncReconciliation,
      scheduleMissingRowRecovery,
      waitForRowGate,
    ]
  );

  // Row orders and DatabaseRow collabs are independent objects. Remember
  // remote additions here, but defer all transport work to ensureRow so an
  // off-screen bulk import does not acquire thousands of sync owners.
  useEffect(() => {
    if (!createRow || readOnly) return;

    const sharedRoot = doc.getMap(YjsEditorKey.data_section);
    const database = sharedRoot.get(YjsEditorKey.database) as YDatabase | undefined;
    const view = database?.get(YjsDatabaseKey.views)?.get(activeViewId);

    if (!view) return;

    // An anchored view, and a view without rows of its own, holds the rows of the Database,
    // which the storage view lists. An empty Database can have no list yet.
    const readOrderedRowIds = () =>
      new Set(
        ((viewMembershipRowOrders(database, view)?.toJSON() ?? []) as { id: string; is_deleted?: boolean }[])
          .filter((row) => !row.is_deleted)
          .map((row) => row.id)
      );
    let knownOrderedRowIds = readOrderedRowIds();

    const handleRowOrdersChange = (transaction: { local: boolean }) => {
      const nextOrderedRowIds = readOrderedRowIds();
      const lifecycleReconciliationRows = remoteRowsNeedingReconciliationRef.current;

      if (!transaction.local) {
        nextOrderedRowIds.forEach((rowId) => {
          if (!knownOrderedRowIds.has(rowId)) {
            lifecycleReconciliationRows.add(rowId);
          }
        });
      }

      knownOrderedRowIds.forEach((rowId) => {
        if (!nextOrderedRowIds.has(rowId)) {
          lifecycleReconciliationRows.delete(rowId);
        }
      });
      knownOrderedRowIds = nextOrderedRowIds;
    };

    return observeViewRowOrders(database, view, handleRowOrdersChange);
  }, [activeViewId, createRow, doc, readOnly]);

  useLayoutEffect(() => {
    const previousLifecycleIdentity = previousDatabaseLifecycleRef.current;
    const nextRemoteRowsNeedingReconciliation =
      previousLifecycleIdentity?.doc === databaseLifecycleIdentity.doc &&
      previousLifecycleIdentity.databaseId !== databaseLifecycleIdentity.databaseId
        ? new Set(remoteRowsNeedingReconciliationRef.current)
        : new Set<RowId>();

    previousDatabaseLifecycleRef.current = databaseLifecycleIdentity;
    activeDatabaseLifecycleRef.current = databaseLifecycleIdentity;
    const cellLocalMutationStore = cellLocalMutationStoreRef.current;

    if (cellLocalMutationStore.fieldIdsByRowId.size > 0 || cellLocalMutationStore.locallyCreatedRowIds.size > 0) {
      cellLocalMutationStore.fieldIdsByRowId.clear();
      cellLocalMutationStore.fieldRevisions.clear();
      cellLocalMutationStore.locallyCreatedRowIds.clear();
      publishCellLocalMutationChange();
    }

    const lifecycleRowSyncRegistrations = new Map<string, RowSyncRegistration>();
    const prefetchGeneration = blobPrefetchGenerationRef.current + 1;
    const previousGate = seedsGateRef.current;

    blobPrefetchGenerationRef.current = prefetchGeneration;
    previousGate.resolve();
    const initialRowMap = props.initialRowMap ?? {};

    rowMapRef.current = {};
    pendingRowDocsRef.current.clear();
    prefetchPromisesRef.current.clear();
    // A remote update can hydrate the database id and append row orders in the
    // same Yjs transaction. Carry those markers into the real-id lifecycle;
    // unrelated document/workspace lifecycle changes still start empty.
    remoteRowsNeedingReconciliationRef.current = nextRemoteRowsNeedingReconciliation;
    blobPrefetchPromiseRef.current = null;
    localCachePrimedRef.current = false;
    rowSyncRegistrationsRef.current = lifecycleRowSyncRegistrations;
    batchPreloadDoneRef.current = false;
    const lifecycleGate = createDeferredGate();

    seedsGateRef.current = lifecycleGate;
    rowMapRef.current = initialRowMap;
    registerDatabaseHistoryRowDocs(doc, initialRowMap);
    setRowMap(initialRowMap);
    rowPass.set({ blobPrefetchComplete: false, seedsReady: false });
    seedsProgress.reset();
    walkSkippedRef.current = false;
    rowPassCompleteRef.current = false;
    priorityRowIdsRef.current = new Set();
    rowGateWaitersRef.current = new Map();
    earlyOpenedRowIdsRef.current = new Set();
    residentRefreshInFlightRef.current = false;

    return () => {
      // A page of this lifecycle's walk must not publish into the next one.
      seedsProgress.reset();
      if (activeDatabaseLifecycleRef.current === databaseLifecycleIdentity) {
        activeDatabaseLifecycleRef.current = null;
      }

      if (blobPrefetchGenerationRef.current === prefetchGeneration) {
        blobPrefetchGenerationRef.current += 1;
      }

      lifecycleRowSyncRegistrations.forEach((registration) => {
        if (!parkRowSyncRegistration(registration)) releaseRowSyncRegistration(registration);
      });
      lifecycleRowSyncRegistrations.clear();
      lifecycleGate.resolve();
    };
  }, [databaseLifecycleIdentity, doc, props.initialRowMap, publishCellLocalMutationChange, rowPass, seedsProgress]);

  // Trigger blob prefetch when database opens
  useEffect(() => {
    if (workspaceId && currentDatabaseId) {
      ensureBlobPrefetch()?.catch((error: unknown) => {
        console.error('[Database] Failed to prefetch blob:', error);
      });
    }
  }, [workspaceId, currentDatabaseId, ensureBlobPrefetch]);

  const onCloseRowPeek = rowId ? props.onCloseRowPeek : undefined;
  const initialModalRowId = onCloseRowPeek ? rowId : modalRowId;
  // Combined modal state to avoid multiple re-renders when updating related values
  const [modalState, setModalState] = useState<{
    rowId: string | null;
    viewId: string | null;
    databaseDoc: YDoc | null;
    rowMap: Record<RowId, YDoc> | null;
    /** How the open record shows: the centre modal or the side peek (WP13 §3.8). */
    mode: 'center_peek' | 'side_peek';
    permissions?: DatabaseRowPermissions;
    source?: DatabaseRowPeekSource;
  }>(() => ({
    rowId: initialModalRowId || null,
    viewId: initialModalRowId ? activeViewId : null,
    databaseDoc: null,
    rowMap: null,
    mode: onCloseRowPeek ? 'side_peek' : 'center_peek',
  }));

  const mobileContext = useMobileContext();

  const prepareRowNavigation = useRef<(() => Promise<boolean>) | null>(null);
  const rowOpenRequest = useRef(0);
  const releasePeekSource = useRef<(() => void) | undefined>();

  useEffect(() => () => releasePeekSource.current?.(), []);
  const registerRowPrepare = useCallback((prepare: (() => Promise<boolean>) | null) => {
    prepareRowNavigation.current = prepare;
  }, []);

  useEffect(
    () => () => {
      rowOpenRequest.current += 1;
    },
    [doc, workspaceId]
  );

  const handleOpenRow = useCallback(
    async (rowId: string, viewId?: string, permissions?: DatabaseRowPermissions, source?: DatabaseRowPeekSource, options?: NavigateToRowOptions) => {
      const peekSource = source ?? {
        rowOrdersSource: rowOrdersStore.get(doc, viewId || activeViewId),
        peekOrder: options?.peekOrder,
        permissionSource: !viewId || viewId === activeViewId ? props.embeddedPermissionSource : undefined,
      };

      if (openRowInHostPeek) {
        openRowInHostPeek(
          rowId,
          viewId || activeViewId,
          permissions ?? { readOnly, canWrite, canComment, canShare },
          peekSource,
          options
        );
        return;
      }

      const request = ++rowOpenRequest.current;

      // Retain before awaiting draft commits/loading, then transfer this lease to
      // the peek. Row-keyed remounts and embedded publisher cleanup cannot erase it.
      const releaseSource = peekSource.rowOrdersSource?.subscribe(() => undefined);
      let transferred = false;
      const transferSource = () => {
        releasePeekSource.current?.();
        const releaseHost = options?.retainPeek?.();

        releasePeekSource.current = () => {
          releaseHost?.();
          releaseSource?.();
        };

        transferred = true;
      };

      // A locked document's embedded database must keep the row detail inside
      // this Database context so the row editor inherits the document's
      // read-only permission. Navigating to the source database would reopen
      // the same row with that page's independent (usually editable) context.
      // Published databases still use route-based row pages because their row
      // documents are loaded through the publish navigation/cache path.
      // Then a mobile context opens records full screen, and otherwise the
      // view's "Open pages in" decides (WP13 §3.8): a dashboard widget or a
      // drill-down, and every view layout except Timeline, opens a side peek by
      // default; Timeline opens the centre peek.
      const opening = resolveRecordOpening({
        readOnly,
        isDocumentBlock: Boolean(_isDocumentBlock),
        publish: props.variant === UIVariant.Publish,
        mobile: mobileContext,
        raw: projecting ? 'side_peek' : props.embeddedGrid?.options.rows?.openPagesIn ?? readViewOpenPagesIn(doc, activeViewId),
        layout: readViewLayout(doc, activeViewId),
        source: options?.source ?? (isDashboardWidget ? 'dashboard_widget' : 'view'),
      });

      const shouldNavigateReadonlyRow = readOnly && props.variant === UIVariant.Publish;

      try {
        if (prepareRowNavigation.current && !(await prepareRowNavigation.current())) return;
        if (request !== rowOpenRequest.current) return;
        if (shouldNavigateReadonlyRow) {
          if (viewId) {
            if (!navigateToView) throw new Error('Row navigation is not available');
            await navigateToView(viewId, rowId);
            return;
          }

          if (!onOpenRowPage) throw new Error('Row navigation is not available');
          await onOpenRowPage(rowId);
          return;
        }

        // Full screen (a phone) or a full page, when there is a page to go to.
        if ((opening === 'mobile_page' || opening === 'full_page') && (viewId ? navigateToView : onOpenRowPage)) {
          if (viewId) await navigateToView?.(viewId, rowId);
          else await onOpenRowPage?.(rowId);
          return;
        }

        const mode = opening === 'side_peek' ? 'side_peek' : 'center_peek';

        const database = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase | undefined;

        if (viewId && !database?.get(YjsDatabaseKey.views)?.has(viewId)) {
          const viewDoc = await loadView?.(viewId);

          if (request !== rowOpenRequest.current) return;

          if (!viewDoc) {
            // A missing source doc cannot bypass a locked embed's local row
            // editor by reopening the source with independent permissions.
            if (readOnly && _isDocumentBlock && props.variant !== UIVariant.Publish) {
              throw new Error('Database view could not be loaded');
            }

            if (!navigateToView) throw new Error('Database view could not be loaded');
            await navigateToView(viewId, rowId);
            return;
          }

          const rowDoc = await createNewRow(getRowKey(viewDoc.guid, rowId));

          if (request !== rowOpenRequest.current) return;

          if (!rowDoc) {
            throw new Error('Row document not found');
          }

          transferSource();
          // Update all modal state in a single setState call
          setModalState((previous) => ({
            rowId,
            viewId,
            databaseDoc: viewDoc,
            rowMap: { ...(previous.databaseDoc === viewDoc ? previous.rowMap : {}), [rowId]: rowDoc },
            mode,
          permissions,
            source: peekSource,
          }));
          return;
        }

        transferSource();
        setModalState({
          rowId,
          viewId: viewId || activeViewId,
          databaseDoc: null,
          rowMap: null,
          mode,
          permissions,
          source: peekSource,
        });
      } catch (error) {
        Log.error('[Database] Failed to open row', { rowId, viewId: viewId ?? activeViewId, error });
        toast.error(t('chat.openPagePreviewFailedToast'));
      } finally {
        if (!transferred) releaseSource?.();
      }
    },
    [
      mobileContext,
      isDashboardWidget,
      _isDocumentBlock,
      activeViewId,
      canComment,
      canShare,
      canWrite,
      createNewRow,
      doc,
      loadView,
      navigateToView,
      onOpenRowPage,
      openRowInHostPeek,
      props.variant,
      projecting,
      props.embeddedGrid?.options.rows?.openPagesIn,
      props.embeddedPermissionSource,
      rowOrdersStore,
      readOnly,
      t,
    ]
  );

  // Navigation inside the peek continues to use the view that opened it,
  // which differs from the active tab for a relation link or while a tab
  // switch waits for the peek's edits to save.
  const handleNavigateInPeek = useCallback(
    (rowId: string, viewId?: string, options?: NavigateToRowOptions) => {
      const permissions = !viewId || viewId === modalState.viewId ? modalState.permissions : undefined;

      return handleOpenRow(
        rowId,
        viewId || modalState.viewId || undefined,
        permissions,
        !viewId || viewId === modalState.viewId ? modalState.source : undefined,
        options
      );
    },
    [handleOpenRow, modalState.permissions, modalState.viewId, modalState.source]
  );

  const ensurePeekRow = useCallback(
    async (rowId: string) => {
      const targetDoc = modalState.databaseDoc;

      if (!targetDoc) return ensureRow(rowId, rowId === modalState.rowId ? 'interactive' : 'background');
      // Related peeks have their own row map. Loading through the source view's
      // seed/ensure functions would mix databases and use the wrong filter data.
      const rowDoc = await createNewRow(getRowKey(targetDoc.guid, rowId));

      setModalState((previous) => {
        if (previous.databaseDoc !== targetDoc || previous.rowMap?.[rowId] === rowDoc) return previous;
        return { ...previous, rowMap: { ...previous.rowMap, [rowId]: rowDoc } };
      });
      return rowDoc;
    },
    [createNewRow, ensureRow, modalState.databaseDoc, modalState.rowId]
  );

  const ensurePageRow = useCallback(
    (targetRowId: string) => ensureRow(targetRowId, targetRowId === rowId ? 'interactive' : 'background'),
    [ensureRow, rowId]
  );

  const handleCloseRowModal = useCallback(() => {
    rowOpenRequest.current += 1;
    releasePeekSource.current?.();
    releasePeekSource.current = undefined;
    setModalState({
      rowId: null,
      viewId: null,
      databaseDoc: null,
      rowMap: null,
      mode: 'center_peek',
    });
    onCloseRowPeek?.();
  }, [onCloseRowPeek]);

  useHoldWidgetView(modalState.rowId !== null);

  // Desktop #1531: switching tabs closes the peek opened from the previous
  // tab, once its pending edits pass the save barrier the close button uses.
  // A failed save keeps it open, and a row opened from another view (a
  // relation link) does not belong to the tab.
  const latestActiveViewId = useRef(activeViewId);

  useEffect(() => {
    const previousViewId = latestActiveViewId.current;

    latestActiveViewId.current = activeViewId;
    if (previousViewId === activeViewId || !modalState.rowId || modalState.viewId !== previousViewId) return;
    const request = rowOpenRequest.current;
    const prepare = prepareRowNavigation.current;

    void (async () => {
      if (prepare && !(await prepare())) return;
      // Another row took the peek, or the user returned to its tab, while saving.
      if (request !== rowOpenRequest.current || latestActiveViewId.current === previousViewId) return;
      handleCloseRowModal();
    })();
  }, [activeViewId, handleCloseRowModal, modalState.rowId, modalState.viewId]);

  const handleOpenPeekAsPage = useCallback(
    async (rowId: string) => {
      if (modalState.viewId && navigateToView && (modalState.databaseDoc || modalState.viewId !== activeViewId)) {
        await navigateToView(modalState.viewId, rowId);
      } else {
        await onOpenRowPage?.(rowId);
      }
    },
    [activeViewId, modalState.databaseDoc, modalState.viewId, navigateToView, onOpenRowPage]
  );

  // Memoized callback for modal open change to avoid inline function in JSX
  const handleModalOpenChange = useCallback(
    (status: boolean) => {
      if (!status) {
        handleCloseRowModal();
      }
    },
    [handleCloseRowModal]
  );

  const loadViewsForContext = useCallback(async () => {
    return (await loadViews?.()) ?? [];
  }, [loadViews]);

  const handleNavigateToRow = useCallback(
    (rowId: string, viewId?: string, options?: NavigateToRowOptions) =>
      handleOpenRow(rowId, viewId, undefined, undefined, options),
    [handleOpenRow]
  );

  // Shared context properties - extracted to reduce duplication between main and modal contexts
  const sharedContextProps = useMemo(
    () => ({
      rowOrdersStore,
      readOnly,
      canComment,
      canWrite,
      canShare,
      ensureRow,
      loadRowFromSeed,
      peekRowDocFromSeed,
      bindRowSync,
      hasCellLocalMutation,
      markCellLocalMutation,
      getCellLocalMutationRevision,
      subscribeToCellLocalMutations,
      getRowPassState: rowPass.getState,
      subscribeToRowPassState: rowPass.subscribe,
      getSeedsRevision: seedsProgress.getRevision,
      subscribeToSeedsProgress: seedsProgress.subscribe,
      paddingStart,
      paddingEnd,
      isDocumentBlock: _isDocumentBlock,
      embeddedHeight,
      isDashboardWidget,
      navigateToRow: handleNavigateToRow,
      loadView,
      bindViewSync,
      scheduleDeferredCleanup: props.scheduleDeferredCleanup,
      createRow: createNewRow,
      checkIfRowDocumentExists,
      loadRowDocument,
      createRowDocument,
      duplicateRowDocument,
      loadViewMeta: props.loadViewMeta,
      navigateToView,
      onRendered: props.onRendered,
      showActions: props.showActions,
      workspaceId,
      addPage,
      openPageModal,
      createDatabaseView: props.createDatabaseView,
      updatePage: props.updatePage,
      deletePage: props.deletePage,
      restorePage: props.restorePage,
      loadTrashViews: props.loadTrashViews,
      movePage: props.movePage,
      duplicatePage: props.duplicatePage,
      eventEmitter: props.eventEmitter,
      getViewIdFromDatabaseId: props.getViewIdFromDatabaseId,
      loadDatabaseRelations,
      getSubscriptions: props.getSubscriptions,
      searchMentions,
      loadViews: loadViews ? loadViewsForContext : undefined,
      variant: props.variant,
      uploadFile: props.uploadFile,
      generateAISummaryForRow,
      generateAITranslateForRow,
    }),
    [
      rowOrdersStore,
      readOnly,
      canComment,
      canWrite,
      canShare,
      ensureRow,
      loadRowFromSeed,
      peekRowDocFromSeed,
      bindRowSync,
      hasCellLocalMutation,
      markCellLocalMutation,
      getCellLocalMutationRevision,
      subscribeToCellLocalMutations,
      rowPass,
      seedsProgress,
      paddingStart,
      paddingEnd,
      _isDocumentBlock,
      embeddedHeight,
      isDashboardWidget,
      handleNavigateToRow,
      loadView,
      bindViewSync,
      props.scheduleDeferredCleanup,
      createNewRow,
      checkIfRowDocumentExists,
      loadRowDocument,
      createRowDocument,
      duplicateRowDocument,
      props.loadViewMeta,
      navigateToView,
      props.onRendered,
      props.showActions,
      workspaceId,
      addPage,
      openPageModal,
      props.createDatabaseView,
      props.updatePage,
      props.deletePage,
      props.restorePage,
      props.loadTrashViews,
      props.movePage,
      props.duplicatePage,
      props.eventEmitter,
      props.getViewIdFromDatabaseId,
      loadDatabaseRelations,
      props.getSubscriptions,
      searchMentions,
      loadViews,
      loadViewsForContext,
      props.variant,
      generateAISummaryForRow,
      generateAITranslateForRow,
      props.uploadFile,
    ]
  );

  // Memoize context value to prevent unnecessary re-renders of consumers
  const mainContextValue = useMemo(() => {
    return {
      ...sharedContextProps,
      databaseDoc: doc,
      databasePageId,
      activeViewId,
      tabStructureReadOnly: props.tabStructureReadOnly,
      canEditMobileCalendar: props.canEditMobileCalendar && !rowId && !localPreview && props.variant !== UIVariant.Publish,
      rowMap,
      ensureRow: rowId ? ensurePageRow : ensureRow,
      isDatabaseRowPage: !!rowId,
    };
  }, [sharedContextProps, doc, databasePageId, activeViewId, props.tabStructureReadOnly,
    props.canEditMobileCalendar, localPreview, props.variant, rowMap, rowId, ensurePageRow, ensureRow]);

  usePublishMountedDatabase(mainContextValue, databaseName, props.shareResources);

  // Memoize modal context value separately - only compute when modal is open
  const modalContextValue = useMemo(
    () =>
      modalState.rowId
        ? {
            ...sharedContextProps,
            ...modalState.permissions,
            rowOrdersSource: modalState.source?.rowOrdersSource,
            databaseDoc: modalState.databaseDoc || doc,
            databasePageId: modalState.databaseDoc ? modalState.viewId || databasePageId : databasePageId,
            activeViewId: modalState.viewId || activeViewId,
            rowMap: modalState.rowMap || rowMap,
            ensureRow: ensurePeekRow,
            loadRowFromSeed: modalState.databaseDoc ? undefined : loadRowFromSeed,
            peekRowDocFromSeed: modalState.databaseDoc ? undefined : peekRowDocFromSeed,
            bindRowSync: modalState.databaseDoc ? undefined : bindRowSync,
            isDatabaseRowPage: false,
            navigateToRow: handleNavigateInPeek,
            openRowInHostPeek: handleOpenRow,
            closeRowDetailModal: handleCloseRowModal,
          }
        : null,
    [
      modalState.rowId,
      modalState.databaseDoc,
      modalState.viewId,
      modalState.rowMap,
      modalState.permissions,
      modalState.source,
      sharedContextProps,
      doc,
      databasePageId,
      activeViewId,
      rowMap,
      ensurePeekRow,
      loadRowFromSeed,
      peekRowDocFromSeed,
      bindRowSync,
      handleNavigateInPeek,
      handleOpenRow,
      handleCloseRowModal,
    ]
  );

  if (!activeViewId) {
    return onCloseRowPeek ? null : <div className={'min-h-[120px] w-full'} />;
  }

  const rowPeek = modalState.rowId && modalContextValue ? (
    <PeekContextProvider value={modalContextValue} source={modalState.source}>
      <RowPeekOrderContext.Provider value={modalState.source?.peekOrder}>
        <DatabaseRowModal
          key={modalContextValue.databaseDoc.guid}
          rowId={modalState.rowId}
          open={Boolean(modalState.rowId)}
          initialMode={modalState.mode === 'side_peek' ? 'side' : 'center'}
          openPage={onOpenRowPage || (modalState.databaseDoc && navigateToView) ? handleOpenPeekAsPage : undefined}
          onOpenChange={handleModalOpenChange}
          onRegisterPrepare={registerRowPrepare}
        />
      </RowPeekOrderContext.Provider>
    </PeekContextProvider>
  ) : null;

  if (onCloseRowPeek) return rowPeek;
  if (props.sourceProjection) {
    return (
      <>
        <DatabaseContextProvider value={mainContextValue}>{props.sourceProjection}</DatabaseContextProvider>
        {rowPeek}
      </>
    );
  }

  return (
    <RowOrdersLoadReporterContext.Provider value={loadReporter}>
      <DatabaseViewOverlayContext.Provider value={viewConditionsOverlay}>
        <DatabaseExtraFiltersContext.Provider value={extraFilters}>
          <div className={'flex min-h-0 w-full flex-1 justify-center'}>
            <DatabaseContextProvider value={mainContextValue}>
              {rowId ? (
                <DatabaseRow appendBreadcrumb={appendBreadcrumb} rowId={rowId} />
              ) : (
                <div
                  className={cn(
                    'appflowy-database relative flex w-full select-text flex-col',
                    // A dashboard widget's card clips its own content, and its ring and
                    // shadow are drawn just outside the card: do not clip them here.
                    shouldUseFixedViewport
                      ? isDashboardWidget
                        ? 'min-h-0 flex-1'
                        : 'min-h-0 flex-1 overflow-hidden'
                      : 'overflow-visible'
                  )}
                >
                  <DatabaseViews
                    embeddedGrid={props.embeddedGrid}
                    visibleViewIds={visibleViewIds}
                    databasePageId={databasePageId}
                    viewName={databaseName}
                    onChangeView={onChangeView}
                    onViewAdded={onViewAdded}
                    activeViewId={activeViewId}
                    fixedHeight={embeddedHeight}
                    onViewIdsChanged={onViewIdsChanged}
                    onReorderViews={onReorderViews}
                    onSearchActiveChange={setSearchActive}
                  />
                </div>
              )}
            </DatabaseContextProvider>
            {rowPeek}
          </div>
        </DatabaseExtraFiltersContext.Provider>
      </DatabaseViewOverlayContext.Provider>
    </RowOrdersLoadReporterContext.Provider>
  );
}

function PeekContextProvider({
  value,
  source,
  children,
}: {
  value: DatabaseContextState;
  source?: DatabaseRowPeekSource;
  children: React.ReactNode;
}) {
  const ordersSource = value.rowOrdersSource ?? value.rowOrdersStore?.get(value.databaseDoc, value.activeViewId);

  // This owner survives the row-keyed modal, including peeks opened by URL.
  useLayoutEffect(() => ordersSource?.subscribe(() => undefined), [ordersSource]);

  if (source?.permissionSource) {
    return (
      <EmbeddedDatabasePermissionsResolver
        {...source.permissionSource}
        publishCanWrite={value.canWrite}
        publishCanShare={value.canShare}
      >
        {(permissions) => (
          <DatabaseContextProvider value={{ ...value, ...permissions }}>{children}</DatabaseContextProvider>
        )}
      </EmbeddedDatabasePermissionsResolver>
    );
  }

  return <DatabaseContextProvider value={value}>{children}</DatabaseContextProvider>;
}

export default Database;
