import { type ReactNode, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';

import { APP_EVENTS, ERROR_CODE } from '@/application/constants';
import { filterOwnedTabViewIds } from '@/application/database-yjs/dashboard-owned-views';
import { publishDatabasePageSelection } from '@/application/database-yjs/database-page-state';
import { PageService, ViewService } from '@/application/services/domains';
import { SyncContext } from '@/application/services/js-services/sync-protocol';
import {
  DatabaseViewLayout,
  UIVariant,
  View,
  ViewComponentProps,
  ViewLayout,
  YDatabase,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';
import {
  isDashboardOwnedView,
  isDatabaseContainer,
  isDatabaseLayout,
  resolveActiveDatabaseViewId,
} from '@/application/view-utils';
import { findParentView, findView, setOutlineExpands } from '@/components/_shared/outline/utils';
import ComponentLoading from '@/components/_shared/progress/ComponentLoading';
import CalendarSkeleton from '@/components/_shared/skeleton/CalendarSkeleton';
import DocumentSkeleton from '@/components/_shared/skeleton/DocumentSkeleton';
import GridSkeleton from '@/components/_shared/skeleton/GridSkeleton';
import KanbanSkeleton from '@/components/_shared/skeleton/KanbanSkeleton';
import {
  useAppOutline,
  useBreadcrumb,
  useCurrentWorkspaceIdOptional,
  useEnsureViewVisibleInOutline,
  useEventEmitter,
  useRefreshOutline,
} from '@/components/app/app.hooks';
import { DATABASE_TAB_VIEW_ID_QUERY_PARAM } from '@/components/app/hooks/resolveSidebarSelectedViewId';
import type { SetPanelSearch } from '@/components/app/hooks/usePanelSearch';
import { useUnlistedDatabaseTabReadOnly } from '@/components/app/hooks/useUnlistedDatabaseTabReadOnly';
import { Database } from '@/components/database';
import { loadDashboard } from '@/components/database/dashboard/load';
import { useContainerVisibleViewIds } from '@/components/database/hooks';
import { RowPeekPending } from '@/components/database/row-peek/RowPeekPending';
import { PageEva } from '@/components/editor/components/blocks/ai-meeting/PageEva';
import { Button } from '@/components/ui/button';
import { getErrorMessage, isAPIErrorCode } from '@/utils/errors';
import { Log } from '@/utils/log';

import ViewMetaPreview from 'src/components/view-meta/ViewMetaPreview';

type DatabaseViewProps = ViewComponentProps & {
  /** The tab and row to show while the URL belongs to the page beside this one. */
  panelSearch?: URLSearchParams;
  setPanelSearch?: SetPanelSearch;
  /** Show the row in Grid's own peek when another page owns the list. */
  onCloseRowPeek?: () => void;
  bindViewSync?: (doc: ViewComponentProps['doc']) => SyncContext | null;
  /** Only the main page owns the app header's selected database tab. */
  isRouteView?: boolean;
  /** Only the resolved database tab can determine whether it supports page chat. */
  unsupportedTabFallback?: ReactNode;
};

// Only these tab layouts expose saved rows to the database evidence reader.
const EVA_TAB_LAYOUTS = new Set([
  DatabaseViewLayout.Grid,
  DatabaseViewLayout.Board,
  DatabaseViewLayout.List,
  DatabaseViewLayout.Gallery,
  DatabaseViewLayout.Feed,
]);

const DATABASE_CONTAINER_RETRY_DELAYS_MS = [500, 1500, 3000] as const;

function databaseContainerRetryDelay(error: unknown, retryIndex: number): number {
  const retryAfterSecs =
    typeof error === 'object' && error !== null && 'retryAfterSecs' in error
      ? (error as { retryAfterSecs?: unknown }).retryAfterSecs
      : undefined;

  return typeof retryAfterSecs === 'number' && Number.isFinite(retryAfterSecs) && retryAfterSecs >= 0
    ? retryAfterSecs * 1000
    : DATABASE_CONTAINER_RETRY_DELAYS_MS[retryIndex];
}

function waitForDatabaseContainerRetry(error: unknown, retryIndex: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, databaseContainerRetryDelay(error, retryIndex)));
}

async function upgradeDatabaseContainerWithRetry(workspaceId: string, databasePageId: string) {
  for (let retryIndex = 0; ; retryIndex += 1) {
    try {
      return await PageService.upgradeDatabaseContainer(workspaceId, databasePageId);
    } catch (error) {
      if (!isAPIErrorCode(error, ERROR_CODE.RETRY_LATER) || retryIndex >= DATABASE_CONTAINER_RETRY_DELAYS_MS.length) {
        throw error;
      }

      await waitForDatabaseContainerRetry(error, retryIndex);
    }
  }
}

function DatabaseView(props: DatabaseViewProps) {
  const { viewMeta, uploadFile, panelSearch, setPanelSearch, onCloseRowPeek, navigateToView } = props;
  const { t } = useTranslation();
  const [routeSearch, setRouteSearch] = useSearchParams();
  const search = panelSearch ?? routeSearch;
  const setSearch = useCallback((update: (previous: URLSearchParams) => URLSearchParams, options?: { replace: boolean }) => {
    if (setPanelSearch) setPanelSearch(update);
    else setRouteSearch(update, options);
  }, [setPanelSearch, setRouteSearch]);
  const outline = useAppOutline();

  /**
   * The database's page ID in the folder/outline structure.
   * This is the main entry point for the database and remains constant.
   */
  const databasePageId = viewMeta.viewId || '';
  const breadcrumbs = useBreadcrumb();

  const view = useMemo(() => {
    if (!outline || !databasePageId) return;
    return findView(outline || [], databasePageId);
  }, [outline, databasePageId]);
  const parentViewId = view?.parent_view_id || viewMeta.parentViewId;

  // Use hook to determine container view and visible view IDs
  const { containerView, visibleViewIds: outlineVisibleViewIds } = useContainerVisibleViewIds({
    view,
    outline,
    parentViewId: viewMeta.parentViewId,
    databaseId: viewMeta.extra?.database_id,
    embedded: viewMeta.extra?.embedded,
  });

  const outlineParentView = useMemo((): View | undefined => {
    if (!outline || !databasePageId) return undefined;

    const structuralParent = findParentView(outline, databasePageId);

    if (structuralParent) return structuralParent;

    return parentViewId ? findView(outline, parentViewId) || undefined : undefined;
  }, [databasePageId, outline, parentViewId]);

  const breadcrumbParentView = useMemo((): View | undefined => {
    if (!breadcrumbs?.length) return undefined;
    const currentIdx = breadcrumbs.findIndex((crumb) => crumb.view_id === databasePageId);

    return currentIdx > 0 ? breadcrumbs[currentIdx - 1] : undefined;
  }, [breadcrumbs, databasePageId]);

  // Breadcrumb-based container fallback. The breadcrumb chain is built with
  // server fetches for any ancestor missing from the shallow outline, so it
  // resolves the database container even when the outline tree doesn't yet
  // include the route view's parent (e.g. immediately after refresh while
  // the outline still uses a bounded depth).
  const breadcrumbContainerView = useMemo((): View | undefined => {
    if (containerView && breadcrumbParentView?.view_id !== containerView.view_id) return undefined;

    // A document-owned database's children are embedded too. Its actual parent
    // container still owns their tabs when the sidebar has not loaded that branch.
    // A matching breadcrumb can also supply children missing from an outline shell.
    return breadcrumbParentView && isDatabaseContainer(breadcrumbParentView) ? breadcrumbParentView : undefined;
  }, [breadcrumbParentView, containerView]);

  const visibleViewIds = useMemo(() => {
    if (outlineVisibleViewIds) return outlineVisibleViewIds;
    if (!breadcrumbContainerView?.children.length) return undefined;
    const children = breadcrumbContainerView.children;

    // Omitting this list makes the database selector hide every embedded tab.
    // Dashboard-owned widget views are not tabs (WP05 §1.2).
    return filterOwnedTabViewIds(
      children.map((child) => child.view_id),
      databasePageId,
      (viewId) => isDashboardOwnedView(children.find((child) => child.view_id === viewId))
    );
  }, [breadcrumbContainerView, databasePageId, outlineVisibleViewIds]);

  // Use container view (if present) as the "page meta" view for naming/icon operations.
  const pageView = containerView || breadcrumbContainerView || view;

  const workspaceId = useCurrentWorkspaceIdOptional();
  const refreshOutline = useRefreshOutline();
  const ensureViewVisibleInOutline = useEnsureViewVisibleInOutline();
  const eventEmitter = useEventEmitter();
  const [isUpgradingContainer, setIsUpgradingContainer] = useState(false);
  const [upgradedDatabaseView, setUpgradedDatabaseView] = useState<{
    workspaceId: string;
    viewId: string;
  } | null>(null);
  const [databaseContainerUpgradeStatus, setDatabaseContainerUpgradeStatus] = useState<{
    workspaceId: string;
    viewId: string;
    eligible: boolean;
  } | null>(null);

  // Persist a tab reorder by moving the view within its database container.
  // No-ops for standalone databases (no container), which keep the local order.
  const handleReorderViews = useCallback(
    async (movedViewId: string, prevViewId: string | null) => {
      const container = containerView || breadcrumbContainerView;

      if (!container || !workspaceId) return;

      await PageService.moveTo(workspaceId, movedViewId, container.view_id, prevViewId);
      await refreshOutline?.();
    },
    [containerView, breadcrumbContainerView, workspaceId, refreshOutline]
  );

  const pageMeta = useMemo(() => {
    if (!pageView) {
      return viewMeta;
    }

    return {
      ...viewMeta,
      viewId: pageView.view_id,
      name: pageView.name,
      icon: pageView.icon || undefined,
      extra: pageView.extra,
      cover: pageView.extra?.cover,
      layout: pageView.layout,
    };
  }, [pageView, viewMeta]);

  const doc = props.doc;
  const [, forceUpdate] = useState(0);
  const dataSection = doc?.getMap(YjsEditorKey.data_section);
  const database = dataSection?.get(YjsEditorKey.database) as YDatabase | undefined;
  const databaseViews = database?.get(YjsDatabaseKey.views);
  const hasRestoreGeneration = Boolean(doc?.databaseRestoreId &&
    doc.databaseRestoreId !== '00000000-0000-0000-0000-000000000000');
  // Web writes an owned view's collab mirror before its folder extra, so a view
  // is hidden as soon as either copy names a dashboard.
  const isCollabOwned = (viewId: string) => Boolean(databaseViews?.get(viewId)?.get(YjsDatabaseKey.dashboard_owner));
  const tabViewIds = visibleViewIds && filterOwnedTabViewIds(visibleViewIds, databasePageId, isCollabOwned);
  const restoredVisibleViewIds = (() => {
    if (!hasRestoreGeneration || !databaseViews?.size) return tabViewIds;
    const surviving = tabViewIds?.filter((id) => databaseViews.has(id));

    if (surviving?.length) return surviving;
    // Folder children can all postdate the snapshot. Prefer a restored display
    // view when none of the folder projection's tab ids survives.
    const viewIds = Array.from(databaseViews.keys());
    const displayViews = viewIds.filter((id) => {
      const view = databaseViews.get(id);

      return !view.get(YjsDatabaseKey.is_inline) && !view.get(YjsDatabaseKey.embedded) && !isCollabOwned(id);
    });

    return displayViews.length ? displayViews : viewIds;
  })();

  /**
   * The currently active/selected view tab ID (Grid, Board, or Calendar).
   * Comes from URL param 'v', defaults to the route id for direct child-view
   * routes, or the first visible child when the route points at a database
   * container. A panel defaults to the view it was opened for.
   */
  const tabViewId = search.get(DATABASE_TAB_VIEW_ID_QUERY_PARAM) ?? (panelSearch ? databasePageId : null);
  // A just-created tab can be in Yjs before folder metadata or the throttled
  // observer catches up. Keep that valid selection during restore reconciliation.
  const activeViewId = hasRestoreGeneration && tabViewId && databaseViews?.has(tabViewId)
    ? tabViewId : resolveActiveDatabaseViewId({
      databasePageId,
      tabViewId,
      visibleViewIds: restoredVisibleViewIds,
    });
  // The route and the Folder's tab list are already mounted. The legacy/restore fallback
  // can also select a view that exists only inside the database content.
  const unlistedTab = activeViewId && activeViewId !== databasePageId && !tabViewIds?.includes(activeViewId)
    ? activeViewId : undefined;
  const readOnlyTab = useUnlistedDatabaseTabReadOnly({
    workspaceId: props.workspaceId,
    databaseId: unlistedTab && databaseViews?.has(unlistedTab) ? database?.get(YjsDatabaseKey.id) : undefined,
    viewId: (props.readOnly && !props.canEditMobileCalendar) || props.canWrite === false ? undefined : unlistedTab,
    outline,
    loadViewMeta: props.loadViewMeta,
  });

  useLayoutEffect(() => {
    if (!props.isRouteView || !props.workspaceId || !databasePageId || !activeViewId) return;
    return publishDatabasePageSelection({
      workspaceId: props.workspaceId, databasePageId, tabViewId, activeViewId,
    });
  }, [props.isRouteView, props.workspaceId, databasePageId, tabViewId, activeViewId]);

  useLayoutEffect(() => {
    if (!hasRestoreGeneration || !activeViewId || tabViewId === activeViewId) return;
    // Render the surviving selection with the replacement root, then reconcile
    // the route before paint so closing history never reveals a missing layout.
    setSearch((previous) => {
      const next = new URLSearchParams(previous);

      next.set(DATABASE_TAB_VIEW_ID_QUERY_PARAM, activeViewId);
      return next;
    }, { replace: true });
  }, [activeViewId, hasRestoreGeneration, setSearch, tabViewId]);

  const handleChangeView = useCallback(
    (viewId: string) => {
      setSearch((previous) => {
        const next = new URLSearchParams(previous);

        next.set(DATABASE_TAB_VIEW_ID_QUERY_PARAM, viewId);
        return next;
      });
    },
    [setSearch]
  );

  const handleNavigateToRow = useCallback(
    (rowId: string) => {
      if (onCloseRowPeek) return navigateToView?.(activeViewId || databasePageId, rowId);
      setSearch((prev) => {
        prev.set('r', rowId);
        return prev;
      });
    },
    [activeViewId, databasePageId, navigateToView, onCloseRowPeek, setSearch]
  );

  const rowId = search.get('r') || undefined;
  const modalRowId = search.get('r-modal') || undefined;
  const resolvedParentView = outlineParentView || breadcrumbParentView;
  const hasKnownNonDatabaseParent =
    parentViewId === workspaceId ||
    (resolvedParentView !== undefined &&
      !isDatabaseContainer(resolvedParentView) &&
      !isDatabaseLayout(resolvedParentView.layout));
  const isPotentialLegacyDatabase =
    (upgradedDatabaseView === null ||
      upgradedDatabaseView.workspaceId !== workspaceId ||
      upgradedDatabaseView.viewId !== databasePageId) &&
    !containerView &&
    !breadcrumbContainerView &&
    viewMeta.extra?.embedded !== true &&
    Boolean(databasePageId) &&
    hasKnownNonDatabaseParent &&
    databaseViews?.has(databasePageId) === true;
  const isLegacyDatabase =
    isPotentialLegacyDatabase &&
    databaseContainerUpgradeStatus?.workspaceId === workspaceId &&
    databaseContainerUpgradeStatus?.viewId === databasePageId &&
    databaseContainerUpgradeStatus.eligible;

  // A current linked-database alias has the same local shape as some historical mounted roots.
  // Ask the server, which can compare the Folder projection, Database body, and compatibility
  // catalog. POST performs the same validation again while holding the migration locks.
  useEffect(() => {
    if (!workspaceId || !databasePageId || !isPotentialLegacyDatabase || props.readOnly || props.canWrite === false) {
      return;
    }

    let cancelled = false;
    let retryIndex = 0;
    let retryTimeout: number | undefined;

    const loadStatus = async () => {
      try {
        const status = await PageService.getDatabaseContainerUpgradeStatus(workspaceId, databasePageId);

        if (cancelled) return;

        setDatabaseContainerUpgradeStatus({
          workspaceId,
          viewId: databasePageId,
          eligible: status.eligible && !status.already_upgraded,
        });
      } catch (error) {
        if (cancelled) return;

        if (
          isAPIErrorCode(error, ERROR_CODE.RETRY_LATER) &&
          retryIndex < DATABASE_CONTAINER_RETRY_DELAYS_MS.length
        ) {
          const delay = databaseContainerRetryDelay(error, retryIndex);

          retryIndex += 1;
          retryTimeout = window.setTimeout(() => void loadStatus(), delay);
          return;
        }

        setDatabaseContainerUpgradeStatus({ workspaceId, viewId: databasePageId, eligible: false });
      }
    };

    void loadStatus();

    return () => {
      cancelled = true;
      if (retryTimeout !== undefined) window.clearTimeout(retryTimeout);
    };
  }, [databasePageId, isPotentialLegacyDatabase, props.canWrite, props.readOnly, workspaceId]);

  const handleUpgradeDatabaseContainer = useCallback(async () => {
    if (!workspaceId || !databasePageId || isUpgradingContainer) return;

    setIsUpgradingContainer(true);
    try {
      const result = await upgradeDatabaseContainerWithRetry(workspaceId, databasePageId);

      setUpgradedDatabaseView({ workspaceId, viewId: result.database_view_id });
      toast.success(
        t(result.upgraded ? 'web.databaseContainerUpgrade.success' : 'web.databaseContainerUpgrade.alreadyUpgraded')
      );
      ViewService.invalidateDatabaseCatalog(workspaceId);
      void ViewService.refreshWorkspaceDatabaseCatalog(workspaceId).catch((error) => {
        Log.warn('[DatabaseView] Database upgraded, but catalog reconciliation failed', getErrorMessage(error));
      });
      try {
        await refreshOutline?.();
        const ancestorIds = await ensureViewVisibleInOutline?.(result.database_view_id);

        if (ancestorIds?.length) {
          // Hydration does not expand the sidebar. Persist for reloads and notify the mounted outline.
          ancestorIds.forEach((id) => setOutlineExpands(id, true));
          eventEmitter.emit(APP_EVENTS.OUTLINE_EXPAND_PATH, { workspaceId, ancestorIds });
        }
      } catch (error) {
        // The POST is already committed. Keep its success state and let reload/server
        // notifications reconcile the outline rather than telling the user migration failed.
        Log.warn('[DatabaseView] Database upgraded, but outline reconciliation failed', getErrorMessage(error));
      }
    } catch (error) {
      toast.error(getErrorMessage(error) || t('web.databaseContainerUpgrade.failed'));
    } finally {
      setIsUpgradingContainer(false);
    }
  }, [databasePageId, ensureViewVisibleInOutline, eventEmitter, isUpgradingContainer, refreshOutline, t, workspaceId]);

  // Ref to track if database is available
  const databaseRef = useRef(database);
  const pendingUpdateRef = useRef<number | null>(null);

  databaseRef.current = database;

  // Throttle re-renders to avoid render storms during sync
  const triggerUpdate = useCallback(() => {
    if (pendingUpdateRef.current !== null) return;

    pendingUpdateRef.current = window.requestAnimationFrame(() => {
      pendingUpdateRef.current = null;
      forceUpdate((prev) => prev + 1);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (pendingUpdateRef.current !== null) {
        window.cancelAnimationFrame(pendingUpdateRef.current);
        pendingUpdateRef.current = null;
      }
    };
  }, []);

  // Observe Y.js data section for changes
  // Sync is bound AFTER render, so these observers only fire after component is mounted
  useEffect(() => {
    if (!doc) return;

    const section = doc.getMap(YjsEditorKey.data_section);

    if (!section) return;

    section.observeDeep(triggerUpdate);

    return () => {
      try {
        section.unobserveDeep(triggerUpdate);
      } catch {
        // Ignore errors from unobserving destroyed Yjs objects
      }
    };
  }, [doc, databasePageId, triggerUpdate]);

  // Observe database deep changes when database becomes available
  useEffect(() => {
    if (!database) return;

    database.observeDeep(triggerUpdate);

    return () => {
      try {
        database.unobserveDeep(triggerUpdate);
      } catch {
        // Ignore errors from unobserving destroyed Yjs objects
      }
    };
  }, [database, databasePageId, triggerUpdate]);

  // Polling fallback for when database data hasn't arrived yet
  // This handles edge cases where sync takes longer than expected
  useEffect(() => {
    if (!doc) return;

    // Skip polling if we already have database data
    if (databaseRef.current && databaseRef.current.get(YjsDatabaseKey.views)?.size > 0) {
      return;
    }

    let cancelled = false;
    let attempts = 0;
    const maxAttempts = 50; // 5 seconds max

    const checkForDatabase = () => {
      if (cancelled) return;

      // Check if database data has arrived
      if (databaseRef.current && databaseRef.current.get(YjsDatabaseKey.views)?.size > 0) {
        return;
      }

      const section = doc.getMap(YjsEditorKey.data_section);
      const db = section?.get(YjsEditorKey.database) as YDatabase | undefined;
      const viewsSize = db?.get(YjsDatabaseKey.views)?.size || 0;

      if (db && viewsSize > 0) {
        forceUpdate((prev) => prev + 1);
        return;
      }

      attempts++;
      if (attempts < maxAttempts) {
        setTimeout(checkForDatabase, 100);
      }
    };

    // Start polling after initial render
    const initialTimeout = setTimeout(checkForDatabase, 100);

    return () => {
      cancelled = true;
      clearTimeout(initialTimeout);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.guid, databasePageId]);

  const skeleton = useMemo(() => {
    if (onCloseRowPeek) return <RowPeekPending onClose={onCloseRowPeek} />;
    if (rowId) {
      return <DocumentSkeleton />;
    }

    switch (viewMeta.layout) {
      case ViewLayout.Grid:
      case ViewLayout.List:
      case ViewLayout.Gallery:
      case ViewLayout.Feed:
      case ViewLayout.Dashboard:
        return <GridSkeleton includeTitle={false} />;
      case ViewLayout.Board:
        return <KanbanSkeleton includeTitle={false} />;
      case ViewLayout.Calendar:
      case ViewLayout.Timeline:
        return <CalendarSkeleton includeTitle={false} />;
      default:
        return <ComponentLoading />;
    }
  }, [onCloseRowPeek, rowId, viewMeta.layout]);

  // A dashboard page's code is one lazy chunk (`DashboardPageScope` in
  // `DatabaseViews`): it downloads while the document loads, so the page
  // seldom waits for it once the document is in.
  useEffect(() => {
    if (viewMeta.layout !== ViewLayout.Dashboard) return;
    loadDashboard().catch(() => {
      // The lazy render retries the chunk and reports its failure.
    });
  }, [viewMeta.layout]);

  // Check if database has views - this ensures the data is actually populated
  const hasViews = (database?.get(YjsDatabaseKey.views)?.size ?? 0) > 0;

  // Wait for database data to be available before rendering
  // The Y.js observers will trigger re-render when data arrives via sync
  if (!activeViewId || !doc || !database || !hasViews) return skeleton;

  // The selected tab owns its filters. The database collab and folder container
  // can each back several tabs, and neither identifies the user's visible view.
  // A row loads its own editor after the tab. Leave the corner to that editor throughout.
  const tab = props.isRouteView && props.variant === UIVariant.App && !props.isTemplateThumb &&
    !panelSearch && !onCloseRowPeek && !rowId && !modalRowId && databaseViews?.get(activeViewId);
  const showEva = tab && !tab.get(YjsDatabaseKey.is_inline) && !isCollabOwned(activeViewId) &&
    EVA_TAB_LAYOUTS.has(Number(tab.get(YjsDatabaseKey.layout)));

  return (
    <div
      key={databasePageId}
      style={{
        minHeight:
          viewMeta.layout === ViewLayout.Calendar || viewMeta.layout === ViewLayout.Timeline
            ? 'calc(100vh - 48px)'
            : undefined,
      }}
      className={onCloseRowPeek ? 'contents' : 'relative flex h-full w-full flex-col'}
    >
      {rowId ? null : (
        <>
          <ViewMetaPreview
            {...pageMeta}
            databaseTitleContext={props}
            readOnly={props.readOnly || props.canWrite === false}
            updatePage={props.updatePage}
            updatePageIcon={props.updatePageIcon}
            updatePageName={props.updatePageName}
            uploadFile={uploadFile}
          />
          {isLegacyDatabase && !props.readOnly && props.canWrite !== false ? (
            <div
              className='mx-24 mb-3 flex items-center justify-between gap-4 rounded-300 border border-border-primary bg-fill-content px-4 py-3'
              data-testid='legacy-database-upgrade-banner'
            >
              <span className='text-sm text-text-secondary'>{t('web.databaseContainerUpgrade.description')}</span>
              <Button
                data-testid='upgrade-database-container-button'
                loading={isUpgradingContainer}
                onClick={() => void handleUpgradeDatabaseContainer()}
              >
                {t('web.databaseContainerUpgrade.button')}
              </Button>
            </div>
          ) : null}
        </>
      )}

      {tab && !showEva && props.unsupportedTabFallback}
      {showEva && (
        <PageEva
          database
          workspaceId={props.workspaceId}
          sourceId={activeViewId}
          title={tab.get(YjsDatabaseKey.name) || pageMeta.name || ''}
          readOnly={props.readOnly || props.canWrite === false || readOnlyTab}
        />
      )}

      <Suspense fallback={skeleton}>
        <Database
          key={databasePageId}
          databaseName={pageMeta.name || ''}
          databasePageId={databasePageId || ''}
          {...props}
          activeViewId={activeViewId}
          readOnly={props.readOnly || readOnlyTab}
          canWrite={readOnlyTab ? false : props.canWrite}
          canEditMobileCalendar={
            props.canEditMobileCalendar && !readOnlyTab && !findView(outline ?? [], activeViewId)?.is_locked
          }
          rowId={rowId}
          shareResources={onCloseRowPeek ? false : undefined}
          showActions={true}
          onChangeView={handleChangeView}
          onOpenRowPage={handleNavigateToRow}
          modalRowId={modalRowId}
          visibleViewIds={restoredVisibleViewIds}
          onReorderViews={handleReorderViews}
        />
      </Suspense>
    </div>
  );
}

export default DatabaseView;
