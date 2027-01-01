import EventEmitter from 'events';
import type { CreateDatabaseViewPayload, CreateDatabaseViewResponse } from '@/application/types';


import { AxiosInstance } from 'axios';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import type { DashboardExtraFilter } from '@/application/database-yjs/dashboard.type';
import { retainDatabaseHistoryRow } from '@/application/database-yjs/history-row-store';
import { getOverlayTarget } from '@/application/database-yjs/view-conditions-overlay';
import type { RowOrdersSource, RowOrdersStore } from '@/application/database-yjs/row-orders-store';
import {
  BindViewSync,
  CreateRow,
  DatabaseRelations,
  DateFormat,
  DuplicatePageOperationOptions,
  GenerateAISummaryRowPayload,
  GenerateAITranslateRowPayload,
  LoadDatabasePrompts,
  LoadRowDocument,
  LoadView,
  LoadViewMeta,
  MentionSearchContext,
  RowId,
  SearchMentions,
  Subscription,
  TestDatabasePromptConfig,
  TimeFormat,
  UIVariant,
  UpdatePagePayload,
  View,
  YDatabase,
  YDatabaseRow,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
  YSharedRoot,
  YDatabaseView,
} from '@/application/types';
import { DefaultTimeSetting, MetadataKey } from '@/application/user-metadata';
import { useCurrentUser } from '@/components/main/app.hooks';

/** Where a record is opened from, for the "Open pages in" resolver (WP13 §3.8). */
export interface NavigateToRowOptions {
  /** New pages open for editing. Drill-downs use the chart's record-opening defaults. */
  source?: 'drilldown' | 'new_row';
}

export interface DatabaseContextState {
  readOnly: boolean;
  /** Immutable historical sessions must never fall back to live caches or services. */
  dataSource?: { type: 'history'; id: string };
  /**
   * Whether the current user may comment on this database's row documents.
   * Independent from [readOnly] — Read-and-comment access is read-only but
   * still permits inline comments.
   */
  canComment?: boolean;
  /** Canonical server write permission, independent from database UI state. */
  canWrite?: boolean;
  /** Only overrides mobile presentation for event actions on unlocked pages. */
  canEditMobileCalendar?: boolean;
  /** Canonical server permission to change sharing and public Form access. */
  canShare?: boolean;
  databaseDoc: YDoc;
  /**
   * The database's page ID in the folder/outline structure.
   * This is the main entry point for the database and remains constant
   * regardless of which view tab is currently selected.
   */
  databasePageId: string;
  /**
   * The currently active/selected view tab ID (Grid, Board, or Calendar).
   * Changes when the user switches between different view tabs.
   * Defaults to databasePageId when no specific tab is selected via URL.
   */
  activeViewId: string;
  rowMap: Record<RowId, YDoc> | null;
  /** Mounted view orders shared with row peeks in this database component. */
  rowOrdersStore?: RowOrdersStore;
  rowOrdersSource?: RowOrdersSource;
  /**
   * Set while the row-template editor edits its hidden source row. That row
   * never joins `row_orders`, so relation edits on it must not write
   * reciprocal back-links from real rows to the phantom template row.
   */
  templateEditingRowId?: RowId;
  /**
   * Set while the row is a calendar event that is not saved yet: nobody else can open it, and it may
   * be discarded. Keeps a message about it until it is saved, and then sends it with the title.
   * Without `send`, the message with this key is dropped.
   */
  notifyOnceSaved?: (key: string, send?: (rowTitle: string) => Promise<void>) => void;
  ensureRow?: (rowId: string) => Promise<YDoc | undefined> | void;
  loadRowFromSeed?: (rowId: string) => Promise<YDoc | undefined>;
  /**
   * Synchronous shared read-only doc for filter/sort. Reuses an existing
   * row doc when cached; otherwise builds one shared in-memory Y.Doc from
   * seed bytes without touching IndexedDB or consuming the seed.
   */
  peekRowDocFromSeed?: (rowId: string) => YDoc | null;
  bindRowSync?: (rowId: string) => void;
  /**
   * Local mutation provenance used for safe, additive derived-metadata writes.
   * Realtime registration alone does not imply that a seed doc is fresh.
   */
  hasCellLocalMutation?: (rowId: string, fieldId: string) => boolean;
  markCellLocalMutation?: (rowId: string, fieldId: string) => void;
  getCellLocalMutationRevision?: (fieldId: string) => string;
  subscribeToCellLocalMutations?: (fieldId: string, onStoreChange: () => void) => () => void;
  /**
   * True once the row walk finished. A database that serves `getRowPassState`
   * keeps it there and leaves this field unset: read it through
   * `useRowPassState`, which falls back to this field for a static provider.
   */
  blobPrefetchComplete?: boolean;
  /** True as soon as row seeds are cached (before IndexedDB persist completes). See `blobPrefetchComplete`. */
  seedsReady?: boolean;
  /**
   * `blobPrefetchComplete` and `seedsReady` as a subscription. Only the row
   * loaders read them; as context state, each change would re-render every
   * cell of the view, and every widget of a dashboard reading that database.
   */
  getRowPassState?: () => RowPassState;
  subscribeToRowPassState?: (onStoreChange: () => void) => () => void;
  /**
   * Revision of the row seeds readable through `peekRowDocFromSeed` before
   * `seedsReady`: 0 until a page of a blob walk still in flight was staged,
   * then it changes with each staged page (and when a restart drops them).
   */
  getSeedsRevision?: () => number;
  subscribeToSeedsProgress?: (onStoreChange: () => void) => () => void;
  isDatabaseRowPage?: boolean;
  paddingStart?: number;
  paddingEnd?: number;
  isDocumentBlock?: boolean;
  embeddedHeight?: number;
  /**
   * Set when this database renders inside a dashboard widget. `DatabaseViews`
   * then renders the widget's own composition (`WidgetDatabaseViews`: the
   * widget header instead of the tabs, conditions in popovers, the card as
   * the viewport) and `DatabaseActions` the widget's tools (`WidgetTools`).
   * The few components that differ inside a widget (the grid, the chart, the
   * layout settings) read it too.
   */
  isDashboardWidget?: boolean;
  // use different view id to navigate to row
  navigateToRow?: (rowId: string, viewId?: string, options?: NavigateToRowOptions) => void;
  /** Reuse this peek for an embedded database without inheriting the host's permissions. */
  openRowInHostPeek?: (
    rowId: string,
    viewId: string,
    permissions: DatabaseRowPermissions,
    source?: DatabaseRowPeekSource,
    options?: NavigateToRowOptions
  ) => void;
  loadView?: LoadView;
  bindViewSync?: BindViewSync;
  scheduleDeferredCleanup?: (objectId: string, delayMs?: number) => void;
  createRow?: CreateRow;
  loadViewMeta?: LoadViewMeta;
  /**
   * Load a row sub-document (document content inside a database row).
   * In app mode: loads from server via authenticated API.
   * In publish mode: loads from published cache.
   */
  loadRowDocument?: LoadRowDocument;
  /**
   * Create a row document on the server (orphaned view).
   * Only available in app mode - not provided in publish mode.
   * Returns the doc_state (Y.js update) to initialize the local document.
   */
  createRowDocument?: import('@/application/types').CreateRowDocument;
  /** Fire-and-forget: ask the server to duplicate the row document with inline DB deep copy. */
  duplicateRowDocument?: import('@/application/types').DuplicateRowDocument;
  navigateToView?: (viewId: string, blockId?: string) => Promise<void>;
  onRendered?: () => void;
  showActions?: boolean;
  /** The host is still resolving which tabs belong to this block. Rows remain independently editable. */
  tabStructureReadOnly?: boolean;
  workspaceId: string;
  createDatabaseView?: (viewId: string, payload: CreateDatabaseViewPayload) => Promise<CreateDatabaseViewResponse>;
  updatePage?: (viewId: string, payload: UpdatePagePayload) => Promise<void>;
  addPage?: (
    parentId: string,
    payload: import('@/application/types').CreatePagePayload
  ) => Promise<import('@/application/types').CreatePageResponse>;
  openPageModal?: (viewId: string) => void;
  deletePage?: (viewId: string) => Promise<void>;
  restorePage?: (viewId: string) => Promise<void>;
  loadTrashViews?: () => Promise<View[]>;
  movePage?: (viewId: string, parentId: string) => Promise<void>;
  duplicatePage?: (viewId: string, options?: DuplicatePageOperationOptions) => Promise<void>;
  generateAISummaryForRow?: (payload: GenerateAISummaryRowPayload) => Promise<string>;
  generateAITranslateForRow?: (payload: GenerateAITranslateRowPayload) => Promise<string>;
  loadDatabaseRelations?: (options?: { refresh?: boolean }) => Promise<DatabaseRelations | undefined>;
  searchMentions?: SearchMentions;
  mentionContext?: MentionSearchContext;
  loadViews?: () => Promise<View[]>;
  uploadFile?: (file: File) => Promise<string>;
  loadDatabasePrompts?: LoadDatabasePrompts;
  testDatabasePromptConfig?: TestDatabasePromptConfig;
  requestInstance?: AxiosInstance | null;
  checkIfRowDocumentExists?: (documentId: string) => Promise<boolean>;
  eventEmitter?: EventEmitter;
  getSubscriptions?: (() => Promise<Subscription[]>) | undefined;
  getViewIdFromDatabaseId?: (databaseId: string) => Promise<string | null>;
  variant?: UIVariant;
  openPageModalViewId?: string;
  // Close row detail modal (when in modal context)
  closeRowDetailModal?: () => void;
}

export interface DatabaseRowPeekSource {
  rowOrdersSource?: RowOrdersSource;
  permissionSource?: {
    sourceViewId: string;
    sourceDatabaseId?: string;
    inheritedReadOnly: boolean;
    variant?: UIVariant;
  };
}

export type DatabaseRowPermissions = Pick<DatabaseContextState, 'readOnly' | 'canWrite' | 'canComment' | 'canShare'>;

export const DatabaseContext = createContext<DatabaseContextState | null>(null);

/**
 * Dashboard global filters resolved for this database (plain filter nodes in
 * the persisted view-filter shape). They are AND-ed with the view's own
 * filters by `useRowOrdersSelector`; a widget without a mapped property
 * receives none. Kept out of `DatabaseContext` so a filter change only
 * re-renders the row selectors, not every database context consumer.
 */
export const DatabaseExtraFiltersContext = createContext<DashboardExtraFilter[] | undefined>(undefined);

/**
 * A viewer's local stand-in for the active view (see
 * `view-conditions-overlay.ts`): its filters and sorts are a private copy,
 * everything else is the real view. Set by a dashboard widget in View mode.
 */
export const DatabaseViewOverlayContext = createContext<YDatabaseView | undefined>(undefined);

/**
 * The committed (debounced, trimmed) row search of the view instance (WP09
 * §1.2): a session-only term the row selectors AND into the effective rows.
 * `''` is no search. Kept out of `DatabaseContext` so typing only re-renders
 * the row selectors. Gallery and Feed keep their card-level search and leave
 * it empty (`DatabaseSearchProvider` `applyToRows`).
 */
export const DatabaseSearchQueryContext = createContext<string>('');

/** Optional note-body matches for this view's current query. Never part of a saved filter. */
export const DatabaseSearchRowIdsContext = createContext<ReadonlySet<RowId> | undefined>(undefined);

export const useDatabaseSearchQuery = () => useContext(DatabaseSearchQueryContext);

export const useDatabaseViewOverlay = () => useContext(DatabaseViewOverlayContext);

export const useDatabaseExtraFilters = () => useContext(DatabaseExtraFiltersContext);

export const useDatabaseContext = () => {
  const context = useContext(DatabaseContext);

  if (!context) {
    throw new Error('DatabaseContext is not provided');
  }

  return context;
};

/**
 * Optional variant of useDatabaseContext that returns undefined
 * instead of throwing when used outside DatabaseContextProvider.
 * Use this in components that may render outside database context.
 */
export const useDatabaseContextOptional = (): DatabaseContextState | undefined => {
  return useContext(DatabaseContext) ?? undefined;
};

export const useDocGuid = () => {
  return useDatabaseContext().databaseDoc.guid;
};

export const useSharedRoot = () => {
  return useDatabaseContext().databaseDoc?.getMap(YjsEditorKey.data_section) as YSharedRoot;
};

export const useCreateRow = () => {
  const context = useDatabaseContext();

  return context.createRow;
};

type DatabaseExternalStore = {
  getDatabase: () => YDatabase | undefined;
  getSnapshot: () => number;
  subscribe: (onStoreChange: () => void) => () => void;
};

const databaseExternalStores = new WeakMap<YDoc, DatabaseExternalStore>();

function createDatabaseExternalStore(databaseDoc: YDoc): DatabaseExternalStore {
  const dataSection = databaseDoc.getMap(YjsEditorKey.data_section);
  const subscribers = new Set<() => void>();
  let database = dataSection.get(YjsEditorKey.database) as YDatabase | undefined;
  let revision = 0;
  let observing = false;

  const publish = () => {
    revision += 1;
    subscribers.forEach((subscriber) => subscriber());
  };

  const handleDatabaseChange = () => publish();
  const readCurrentDatabase = () => dataSection.get(YjsEditorKey.database) as YDatabase | undefined;
  const replaceObservedDatabase = (nextDatabase: YDatabase | undefined) => {
    if (nextDatabase === database) return false;

    if (observing) {
      try {
        database?.unobserveDeep(handleDatabaseChange);
      } catch {
        // The previous database map may already have been destroyed.
      }
    }

    database = nextDatabase;

    if (observing) database?.observeDeep(handleDatabaseChange);
    return true;
  };

  const handleDataSectionChange = () => {
    replaceObservedDatabase(readCurrentDatabase());
    publish();
  };

  const attach = () => {
    if (observing) return;

    database = readCurrentDatabase();
    observing = true;
    dataSection.observe(handleDataSectionChange);
    database?.observeDeep(handleDatabaseChange);

    // Close the render-to-subscribe gap with a primitive cached revision. This
    // is deliberately not an object snapshot: useSyncExternalStore requires
    // getSnapshot to stay referentially stable until the Yjs store changes.
    revision += 1;
  };

  const detach = () => {
    if (!observing) return;

    observing = false;
    dataSection.unobserve(handleDataSectionChange);
    try {
      database?.unobserveDeep(handleDatabaseChange);
    } catch {
      // Ignore teardown of an already-destroyed Yjs map.
    }
  };

  return {
    getDatabase: () => database,
    getSnapshot: () => revision,
    subscribe: (onStoreChange) => {
      subscribers.add(onStoreChange);
      if (subscribers.size === 1) attach();

      return () => {
        subscribers.delete(onStoreChange);
        if (subscribers.size === 0) detach();
      };
    },
  };
}

function getDatabaseExternalStore(databaseDoc: YDoc) {
  let store = databaseExternalStores.get(databaseDoc);

  if (!store) {
    store = createDatabaseExternalStore(databaseDoc);
    databaseExternalStores.set(databaseDoc, store);
  }

  return store;
}

const emptyOptionalDatabaseStore = {
  subscribe: () => () => undefined,
  getSnapshot: () => 0,
  getDatabase: (): YDatabase | undefined => undefined,
};

/** Optional readers share the normal hydration observer without requiring a database provider. */
export const useDatabaseOptional = () => {
  const context = useDatabaseContextOptional();
  const store = context?.databaseDoc ? getDatabaseExternalStore(context.databaseDoc) : emptyOptionalDatabaseStore;

  useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return store.getDatabase();
};

export const useDatabase = () => {
  const context = useDatabaseContext();
  const databaseDoc = context.databaseDoc;
  const store = getDatabaseExternalStore(databaseDoc);

  useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  // Preserve the established hook contract. During initial hydration the
  // runtime value may still be absent (as before), but widening this return
  // type would force unrelated consumers to add guards across the codebase.
  return store.getDatabase() as YDatabase;
};

/**
 * Observe a stable projection of the database instead of its global revision.
 * Return a primitive or an existing Yjs handle; allocate derived objects outside
 * the selector. Field readers can observe their own handle's contents without
 * re-rendering for edits in another view, while still following hydration and
 * replacement of the database, fields map, or selected field.
 */
export function useDatabaseSelector<T>(selector: (database: YDatabase | undefined) => T): T {
  const { databaseDoc } = useDatabaseContext();
  const store = getDatabaseExternalStore(databaseDoc);
  const getSnapshot = useCallback(() => selector(store.getDatabase()), [selector, store]);

  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

export const useNavigateToRow = () => {
  return useDatabaseContext().navigateToRow;
};

export interface RowPassState {
  blobPrefetchComplete: boolean;
  seedsReady: boolean;
}

const noRowPassSubscription = () => () => undefined;
const NO_ROW_PASS: RowPassState = Object.freeze({ blobPrefetchComplete: false, seedsReady: false });

/**
 * `blobPrefetchComplete` and `seedsReady` of the given database context,
 * re-rendering only the caller when they change. A provider without
 * `getRowPassState` (a history preview, a published page) gives them as plain
 * context fields.
 *
 * @param enabled - False for a caller that reads nothing now (an inactive row
 *   loader): it gets both false and is not re-rendered when they change.
 */
export function useRowPassState(
  context: Pick<
    DatabaseContextState,
    'blobPrefetchComplete' | 'seedsReady' | 'getRowPassState' | 'subscribeToRowPassState'
  >,
  enabled = true
): RowPassState {
  const { getRowPassState, subscribeToRowPassState } = context;
  const blobPrefetchComplete = Boolean(context.blobPrefetchComplete);
  const seedsReady = Boolean(context.seedsReady);
  const fieldState = useMemo(() => ({ blobPrefetchComplete, seedsReady }), [blobPrefetchComplete, seedsReady]);
  const getSnapshot = useCallback(
    () => (enabled ? getRowPassState?.() ?? fieldState : NO_ROW_PASS),
    [enabled, getRowPassState, fieldState]
  );
  const subscribe = enabled && subscribeToRowPassState ? subscribeToRowPassState : noRowPassSubscription;

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export const useRowMap = () => {
  return useDatabaseContext().rowMap;
};

export const useIsDatabaseRowPage = () => {
  return useDatabaseContext().isDatabaseRowPage;
};

/**
 * Hook to access and observe a row document.
 * Ensures the row doc is loaded and re-renders when row data changes.
 */
export const useRow = (rowId: string) => {
  const { rowMap, ensureRow } = useDatabaseContext();
  const [, forceUpdate] = useState(0);
  const rowDoc = rowMap?.[rowId];

  useEffect(() => retainDatabaseHistoryRow(rowMap, rowDoc), [rowMap, rowDoc]);

  // Ensure row document is loaded.
  useEffect(() => {
    let cancelled = false;

    if (ensureRow && rowId) {
      const promise = ensureRow(rowId);

      if (promise) {
        promise.catch((error: unknown) => {
          if (!cancelled) {
            console.error('[useRow] Failed to ensure row doc:', error);
          }
        });
      }
    }

    return () => {
      cancelled = true;
    };
  }, [ensureRow, rowId]);

  // Observe row document for changes and re-render when data updates.
  useEffect(() => {
    if (!rowDoc || !rowDoc.share.has(YjsEditorKey.data_section)) {
      return;
    }

    const rowSharedRoot = rowDoc.getMap(YjsEditorKey.data_section);

    let detachRowObserver: (() => void) | null = null;
    const update = () => {
      forceUpdate((prev) => prev + 1);
    };

    const attachRowObserver = () => {
      const row = rowSharedRoot.get(YjsEditorKey.database_row) as
        | { observeDeep?: (cb: () => void) => void; unobserveDeep?: (cb: () => void) => void }
        | undefined;

      if (!row?.observeDeep || !row?.unobserveDeep) return;

      const unobserve = row.unobserveDeep.bind(row);

      row.observeDeep(update);
      detachRowObserver = () => {
        try {
          unobserve(update);
        } catch {
          // Ignore errors from unobserving destroyed Yjs objects
        }
      };
    };

    const handleRootChange = (event: { keysChanged?: Set<string> }) => {
      if (!event.keysChanged?.has(YjsEditorKey.database_row)) return;
      if (detachRowObserver) {
        detachRowObserver();
        detachRowObserver = null;
      }

      attachRowObserver();
      update();
    };

    rowSharedRoot.observe(handleRootChange);
    attachRowObserver();
    update();

    return () => {
      if (detachRowObserver) {
        detachRowObserver();
      }

      rowSharedRoot.unobserve(handleRootChange);
    };
  }, [rowDoc, rowId]);

  return rowDoc?.getMap(YjsEditorKey.data_section);
};

export const useRowData = (rowId: string) => {
  return useRow(rowId)?.get(YjsEditorKey.database_row) as YDatabaseRow;
};

/**
 * Returns true once the row's collab content has been loaded into the local
 * doc (i.e. the `database_row` YMap is present in the row's data_section).
 * Useful for showing a loading indicator on rows that have no local
 * IndexedDB cache yet while their first sync arrives.
 */
export const useIsRowLoaded = (rowId: string) => {
  const dataSection = useRow(rowId);

  return Boolean(dataSection?.has(YjsEditorKey.database_row));
};

/**
 * Returns the currently active view tab ID.
 * This is the view that is currently being displayed (Grid, Board, or Calendar).
 */
export const useDatabaseViewId = () => {
  const context = useDatabaseContext();

  return context?.activeViewId;
};

export const useReadOnly = () => {
  const context = useDatabaseContext();

  return context?.readOnly === undefined ? true : context?.readOnly;
};

/**
 * Read-only for the filter / sort controls. A view overlay makes them
 * editable for everyone: the changes stay with the viewer (Notion lets
 * view-only users use a dashboard widget's filters and sorts).
 */
export const useConditionsReadOnly = () => {
  const readOnly = useReadOnly();
  const overlay = useDatabaseViewOverlay();

  return readOnly && !overlay;
};

export const useDatabaseView = () => {
  const database = useDatabase();
  const viewId = useDatabaseViewId();
  const overlay = useDatabaseViewOverlay();
  const views = database?.get(YjsDatabaseKey.views);
  const view = viewId ? views?.get(viewId) : undefined;

  // Only the view the overlay stands in for: a nested context (the calendar's
  // draft doc, another database) reads its own view.
  return overlay && view && getOverlayTarget(overlay) === view ? overlay : view;
};

export function useDatabaseFields() {
  const database = useDatabase();

  return database?.get(YjsDatabaseKey.fields);
}

export const useDatabaseSelectedView = (viewId: string) => {
  const database = useDatabase();

  return database?.get(YjsDatabaseKey.views)?.get(viewId);
};

export const useDefaultTimeSetting = (): DefaultTimeSetting => {
  const currentUser = useCurrentUser();

  return {
    dateFormat: (currentUser?.metadata?.[MetadataKey.DateFormat] as DateFormat) ?? DateFormat.Local,
    timeFormat: (currentUser?.metadata?.[MetadataKey.TimeFormat] as TimeFormat) ?? TimeFormat.TwelveHour,
    startWeekOn: (currentUser?.metadata?.[MetadataKey.StartWeekOn] as number) ?? 0,
  };
};
