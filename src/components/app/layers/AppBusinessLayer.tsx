import { useCallback, useEffect, useMemo, useRef, useState, type FC, type ReactNode } from 'react';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import { validate as uuidValidate } from 'uuid';

import { discardPageCreationsFromEarlierLoads } from '@/application/atomic-creation';
import { APP_EVENTS } from '@/application/constants';
import { deleteCollabDB } from '@/application/db';
import { ViewMetadataError } from '@/application/errors/view-metadata-error';
import { AccessService, ViewService } from '@/application/services/domains';
import {
  getCachedWorkspaceViewMetadata,
  invalidateWorkspaceViewMetadata,
  resolveWorkspaceViewMetadata,
} from '@/application/services/js-services/workspace-view-metadata';
import { getTokenParsed } from '@/application/session/token';
import {
  type CollabObjectPermission,
  LoadViewMetaOptions,
  LoadViewOptions,
  TextCount,
  Types,
  UIVariant,
  View,
} from '@/application/types';
import { isPermissionDeniedError } from '@/application/utils/error-utils';
import { BreadcrumbSource } from '@/components/_shared/breadcrumb/BreadcrumbSource';
import { findNavigationPath } from '@/components/_shared/breadcrumb/findBreadcrumbPath';
import { findParentView, findView } from '@/components/_shared/outline/utils';
import { AppEventEmitterContext } from '@/components/app/contexts/AppEventEmitterContext';
import { AppNavigationContext, AppNavigationContextType, PagePreviewOptions } from '@/components/app/contexts/AppNavigationContext';
import { AppOperationsContext, AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';
import {
  AppOutlineContext,
  AppOutlineContextType,
  AppOutlineReaderContext,
} from '@/components/app/contexts/AppOutlineContext';
import { AppSyncContext, AppSyncContextType } from '@/components/app/contexts/AppSyncContext';
import { useSyncInternal } from '@/components/app/contexts/SyncInternalContext';
import {
  DATABASE_TAB_VIEW_ID_QUERY_PARAM,
  resolveSidebarSelectedViewId,
} from '@/components/app/hooks/resolveSidebarSelectedViewId';
import { MeetingRecorderProvider } from '@/components/editor/components/blocks/ai-meeting/MeetingRecorderProvider';
import { getErrorDiagnostic, getErrorMessage } from '@/utils/errors';
import { Log } from '@/utils/log';

import { AppContextConsumer } from '../components/AppContextConsumer';
import { useAuthInternal } from '../contexts/AuthInternalContext';
import { DatabaseRestoreNoticeProvider } from '../DatabaseRestoreNotice';
import { useDatabaseOperations } from '../hooks/useDatabaseOperations';
import { useMeetingAvailability } from '../hooks/useMeetingEnabled';
import { useMentionLocalIndexSources } from '../hooks/useMentionLocalIndexSources';
import { usePageOperations } from '../hooks/usePageOperations';
import { useRowOfMissingView } from '../hooks/useRowOfMissingView';
import { useRowOperations } from '../hooks/useRowOperations';
import { useViewOperations } from '../hooks/useViewOperations';
import { useWorkspaceData } from '../hooks/useWorkspaceData';

import {
  bumpPermissionProbeRevision,
  clearPermissionProbeCacheForScope,
  createPermissionProbeCacheKey,
  findPermissionProbeView,
  getPermissionProbePurgeObjectIds,
  isCollabObjectPermissionForTarget,
  isSameCollabObjectPermission,
  resolvePermissionProbeTarget,
  type PermissionProbeTarget,
} from './permissionProbe';

interface AppBusinessLayerProps {
  children: ReactNode;
}

const ROUTE_VIEW_EXISTS_CACHE_MAX = 200;
const ROUTE_VIEW_EXISTS_REVALIDATE_MS = 10000;

// Open-time permission probes share one short-lived cache so rapid navigation
// between the same pages does not refire identical permission GETs.
const PERMISSION_PROBE_TTL_MS = 10000;
const PERMISSION_PROBE_CACHE_MAX = 200;
const PERMISSION_PROBE_RETRY_DELAYS_MS = [250, 1000, 3000] as const;
const WS_READY_STATE_OPEN = 1;

// Stable "not resolvable" result for breadcrumb ancestors. Identity matters:
// the fallback-crumb effect depends on `originalCrumbs`, and a fresh [] per
// outline change would re-walk the ancestor chain (one server fetch per
// ancestor, including permanently-403 ones) on every sidebar update.
const NO_BREADCRUMB_ANCESTORS: View[] = [];

type PermissionProbeVerdict = 'allowed' | 'denied' | 'unknown';
type PermissionProbeResult = PermissionProbeTarget & {
  verdict: PermissionProbeVerdict;
  permission?: CollabObjectPermission;
};
const permissionProbeCache = new Map<string, { probedAt: number; promise: Promise<PermissionProbeResult> }>();
const ROUTE_NOT_FOUND_MESSAGE_PATTERN = /\b(not\s*found|record\s*not\s*found|view\s*not\s*found|page\s*not\s*found)\b/i;

type RouteViewExistsCacheEntry = {
  exists: boolean;
  checkedAt: number;
};

function omitObjectPermissions(
  permissions: Record<string, CollabObjectPermission>,
  viewIds: readonly string[]
): Record<string, CollabObjectPermission> {
  if (!viewIds.some((viewId) => viewId in permissions)) return permissions;

  const next = { ...permissions };

  viewIds.forEach((viewId) => delete next[viewId]);
  return next;
}

function isRouteNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;

  const normalizedError = error as {
    code?: number;
    status?: number;
    response?: {
      status?: number;
      data?: {
        code?: number;
      };
    };
  };

  const statusCode = normalizedError.status ?? normalizedError.response?.status;
  const appCode = normalizedError.code ?? normalizedError.response?.data?.code;

  if (statusCode === 404 || appCode === 404) return true;
  return ROUTE_NOT_FOUND_MESSAGE_PATTERN.test(getErrorDiagnostic(error));
}

async function resolvePermissionProbeTargetFromMetadata(
  workspaceId: string,
  viewId: string,
  outline: View[]
): Promise<PermissionProbeTarget> {
  const memoryView =
    findView(outline, viewId) ?? findPermissionProbeView(viewId, ViewService.getCached(workspaceId, viewId));

  let routeView: View | null | undefined = memoryView;

  if (!routeView) {
    const diskResponse = await ViewService.getCachedFromDisk(workspaceId, viewId).catch(() => undefined);

    routeView = findPermissionProbeView(viewId, diskResponse) ?? undefined;
  }

  if (!routeView) {
    const responseRoot = await ViewService.get(workspaceId, viewId);

    routeView = findPermissionProbeView(viewId, responseRoot) ?? undefined;
  }

  const target = resolvePermissionProbeTarget(viewId, routeView);

  if (target.collabType !== Types.Database || target.collabObjectId !== viewId) return target;

  // A pre-container database view has no Folder `extra.database_id`, but its permission belongs to
  // the canonical Database collab. Resolve that identity from the workspace catalog before
  // probing; otherwise the safe initial permission remains read-only and the owner can never see
  // the upgrade action. The catalog is PostgreSQL-first on the server and uses legacy metadata
  // only as its compatibility fallback.
  const databaseId = await ViewService.getDatabaseIdFromWorkspaceCatalog(workspaceId, viewId);

  return databaseId ? { collabObjectId: databaseId, collabType: Types.Database } : target;
}

function purgePermissionProbeTarget(workspaceId: string, routeViewId: string, target: PermissionProbeTarget) {
  ViewService.invalidateCache(workspaceId, routeViewId);
  invalidateWorkspaceViewMetadata(workspaceId, routeViewId);

  // Current database caches use the canonical database id, while older web
  // releases may also have persisted a database under the folder view id.
  // Remove both identities so neither copy can keep revoked content readable.
  for (const collabObjectId of getPermissionProbePurgeObjectIds(routeViewId, target)) {
    void deleteCollabDB(collabObjectId, { destroyDoc: true });
  }
}

// Third layer: Business logic operations
// Handles all business operations like outline management, page operations, database operations
// Depends on workspace ID and sync context from previous layers
export const AppBusinessLayer: FC<AppBusinessLayerProps> = ({ children }) => {
  const authContext = useAuthInternal();
  const meetingEnabled = useMeetingAvailability();
  const { currentWorkspaceId, isAuthenticated, userWorkspaceInfo } = authContext;
  const requesterId = isAuthenticated ? getTokenParsed()?.user?.id ?? userWorkspaceInfo?.userId : undefined;
  const currentRequesterIdRef = useRef(requesterId);
  const permissionProbeSessionRevisionRef = useRef(0);
  const permissionProbeRevisionRef = useRef<Map<string, number>>(new Map());
  const [permissionProbeRefreshRevision, setPermissionProbeRefreshRevision] = useState(0);

  currentRequesterIdRef.current = requesterId;
  const syncContext = useSyncInternal();
  const { revertCollabVersion } = syncContext;
  const params = useParams();
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();

  // UI state
  const [rendered, setRendered] = useState(false);
  const [pagePreview, setPagePreview] = useState<{ viewId: string; options?: PagePreviewOptions }>();
  const openModalViewId = pagePreview?.viewId;
  const [openModalEffectiveViewId, setOpenModalEffectiveViewId] = useState<string | undefined>(undefined);
  const openModalViewIdRef = useRef(openModalViewId);
  const wordCountRef = useRef<Record<string, TextCount>>({});
  const routeViewExistsCacheRef = useRef<Map<string, RouteViewExistsCacheEntry>>(new Map());
  const routeViewExistsInFlightRef = useRef<Map<string, Promise<boolean | null>>>(new Map());

  // Calculate view ID from params
  const viewId = useMemo(() => {
    const id = params.viewId;

    if (id && !uuidValidate(id)) return;
    return id;
  }, [params.viewId]);
  const tabViewId = searchParams.get(DATABASE_TAB_VIEW_ID_QUERY_PARAM) ?? undefined;

  openModalViewIdRef.current = openModalViewId;

  // Initialize workspace data management
  const {
    outline,
    favoriteViews,
    recentViews,
    trashList,
    workspaceDatabases,
    requestAccessError,
    loadOutline,
    loadFavoriteViews,
    loadRecentViews,
    loadTrash,
    loadDatabaseRelations,
    loadViews,
    getMentionUser,
    loadMentionableUsers,
    stableOutlineRef,
    loadedViewIds,
    loadViewChildren,
    loadViewChildrenBatch,
    markViewChildrenStale,
    ensureViewVisibleInOutline,
    revalidateSidebarOutline,
  } = useWorkspaceData();

  // The mention picker's local candidates read the same outline, recent views and trash.
  useMentionLocalIndexSources({
    workspaceId: currentWorkspaceId,
    requesterId,
    outline,
    recentViews,
    trashList,
    eventEmitter: syncContext.eventEmitter,
  });

  const breadcrumbViewId = useMemo(() => {
    return resolveSidebarSelectedViewId({
      routeViewId: viewId,
      tabViewId,
      outline,
    });
  }, [outline, tabViewId, viewId]);

  // Initialize view operations
  const {
    loadView,
    toView,
    awarenessMap,
    getDatabaseIdForViewId,
    getViewIdFromDatabaseId,
    bindViewSync,
    getCollabHistory,
    previewCollabVersion,
  } = useViewOperations({ loadDatabaseRelations });

  // Initialize row operations
  const { createRow } = useRowOperations();

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const globalWindow = window as typeof window & {
      Cypress?: unknown;
      __APPFLOWY_AWARENESS_MAP__?: Record<string, import('y-protocols/awareness').Awareness>;
    };

    if (globalWindow.Cypress) {
      globalWindow.__APPFLOWY_AWARENESS_MAP__ = awarenessMap;
    }
  }, [awarenessMap]);

  // Initialize page operations
  const {
    addPage,
    deletePage: rawDeletePage,
    duplicatePage,
    updatePage,
    updatePageIcon,
    updatePageName,
    movePage,
    deleteTrash,
    restorePage,
    loadTrashViews,
    createSpace,
    createSpaceWithInitialPage,
    updateSpace,
    createDatabaseView,
    uploadFile,
    getSubscriptions,
    getPricingCatalog,
    publish,
    unpublish,
    createOrphanedView,
  } = usePageOperations({
    outlineRef: stableOutlineRef,
    loadOutline,
    ensureViewVisibleInOutline,
    flushAllSync: syncContext.flushAllSync,
    syncAllToServer: syncContext.syncAllToServer,
    loadViewChildren,
    getDatabaseIdForViewId,
    loadTrash,
  });

  // Check if current view has been deleted
  const viewHasBeenDeleted = useMemo(() => {
    if (!viewId) return false;
    return trashList?.some((v) => v.view_id === viewId);
  }, [trashList, viewId]);

  const [routeViewExists, setRouteViewExists] = useState<boolean | null>(null);

  // Reset when viewId changes so stale false from a previous page
  // doesn't flash "Page not found" for the new page.
  const prevViewIdRef = useRef(viewId);

  if (viewId !== prevViewIdRef.current) {
    prevViewIdRef.current = viewId;

    if (routeViewExists === false) {
      setRouteViewExists(null);
    }
  }

  const setRouteViewExistsCache = useCallback((key: string, exists: boolean) => {
    const cache = routeViewExistsCacheRef.current;

    if (cache.size >= ROUTE_VIEW_EXISTS_CACHE_MAX) {
      const oldestKey = cache.keys().next().value;

      if (oldestKey) {
        cache.delete(oldestKey);
      }
    }

    cache.set(key, {
      exists,
      checkedAt: Date.now(),
    });
  }, []);

  useEffect(() => {
    routeViewExistsCacheRef.current.clear();
    routeViewExistsInFlightRef.current.clear();
  }, [currentWorkspaceId]);

  // Route-level not-found guard:
  // 1) If view is in current outline tree, it exists.
  // 2) Otherwise validate via server to support depth=1 lazy outlines.
  useEffect(() => {
    if (!viewId || viewHasBeenDeleted) {
      setRouteViewExists(null);
      return;
    }

    if (findView(outline ?? [], viewId)) {
      setRouteViewExists(true);
      return;
    }

    if (!currentWorkspaceId) {
      setRouteViewExists(null);
      return;
    }

    const cacheKey = `${currentWorkspaceId}:${viewId}`;
    const cached = routeViewExistsCacheRef.current.get(cacheKey);
    const cacheExpired = cached ? Date.now() - cached.checkedAt >= ROUTE_VIEW_EXISTS_REVALIDATE_MS : true;

    // Cache policy: both true and false are periodically revalidated.
    // A false entry may be stale if the view was created or synced after
    // the original check (e.g. sync lag, eventual consistency).
    if (cached && !cacheExpired) {
      setRouteViewExists(cached.exists);
      return;
    }

    let cancelled = false;
    const hasCachedTrue = cached?.exists === true;

    if (!hasCachedTrue) {
      setRouteViewExists(null);
    } else {
      // Keep UI stable while doing background revalidation for stale cached true.
      setRouteViewExists(true);
    }

    let inFlight = routeViewExistsInFlightRef.current.get(cacheKey);

    if (!inFlight) {
      inFlight = ViewService.get(currentWorkspaceId, viewId)
        .then(() => {
          setRouteViewExistsCache(cacheKey, true);
          return true;
        })
        .catch((error: unknown) => {
          // Only cache "missing" when server confirms not-found.
          // Network/transient/server errors should remain unknown (null).
          if (isRouteNotFoundError(error)) {
            setRouteViewExistsCache(cacheKey, false);
            return false;
          }

          return null;
        })
        .then((exists) => {
          routeViewExistsInFlightRef.current.delete(cacheKey);
          return exists;
        });
      routeViewExistsInFlightRef.current.set(cacheKey, inFlight);
    }

    void inFlight.then((exists) => {
      if (!cancelled) {
        if (exists === null && hasCachedTrue) {
          setRouteViewExists(true);
        } else {
          setRouteViewExists(exists);
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [viewId, viewHasBeenDeleted, outline, currentWorkspaceId, setRouteViewExistsCache]);

  const viewNotFound = Boolean(viewId && !viewHasBeenDeleted && routeViewExists === false);

  useRowOfMissingView({
    workspaceId: currentWorkspaceId,
    viewId,
    viewNotFound,
    trashList,
    getViewIdFromDatabaseId,
  });

  // Open-time permission gate: local-first rendering serves cached pages
  // without consulting the server, so a user whose access was revoked could
  // otherwise keep reading a page from IndexedDB indefinitely. Probe the
  // object-permission API in the background on navigation; on a definitive
  // denial show the no-access page and purge the local copies.
  //
  // The denied view id (not a boolean) is stored so `viewNoAccess` derives
  // during render — navigating away never flashes the no-access screen on
  // the next page while waiting for an effect to reset a flag.
  const [noAccessViewId, setNoAccessViewId] = useState<string | null>(null);
  const [objectPermissions, setObjectPermissions] = useState<Record<string, CollabObjectPermission>>({});
  const viewNoAccess = Boolean(viewId && noAccessViewId === viewId);
  const activePermissionViewIds = useMemo(
    () =>
      Array.from(
        new Set(
          [
            viewHasBeenDeleted ? undefined : viewId,
            openModalViewId,
            openModalViewId ? openModalEffectiveViewId : undefined,
          ].filter((activeViewId): activeViewId is string => Boolean(activeViewId))
        )
      ),
    [openModalEffectiveViewId, openModalViewId, viewHasBeenDeleted, viewId]
  );

  useEffect(() => {
    const invalidatePermissionProbeSession = () => {
      permissionProbeSessionRevisionRef.current += 1;

      if (requesterId && currentWorkspaceId) {
        clearPermissionProbeCacheForScope(permissionProbeCache, requesterId, currentWorkspaceId);
      }
    };

    // Module-level verdicts are reusable only within one authenticated layer
    // session. Clear this identity's scope on mount, auth/workspace changes,
    // and unmount so A -> logout -> A always performs a fresh probe.
    invalidatePermissionProbeSession();
    return invalidatePermissionProbeSession;
  }, [currentWorkspaceId, requesterId]);

  useEffect(() => {
    // A denial belongs to the requester/workspace that produced it. Clear the
    // rendered gate immediately when either identity changes; the probe below
    // then runs under the new requester-scoped cache key.
    setNoAccessViewId(null);
    setObjectPermissions({});
  }, [currentWorkspaceId, requesterId]);

  useEffect(() => {
    if (!currentWorkspaceId || !requesterId) return;

    // The journal keeps interrupted creations that still need explicit recovery.
    discardPageCreationsFromEarlierLoads(currentWorkspaceId).catch((error) => {
      Log.warn('[AtomicCreation] Could not discard page creations from an earlier load', {
        message: getErrorMessage(error),
      });
    });
  }, [currentWorkspaceId, requesterId]);

  useEffect(() => {
    if (!currentWorkspaceId || !requesterId) return;

    // A page modal owns a separate collab from the route underneath it. A
    // database-container modal also mounts its first child, so probe both the
    // requested container and the effective child before cached content is
    // allowed to render.
    if (activePermissionViewIds.length === 0) return;

    // Only active routes need to participate in render permissions. Pruning
    // old entries bounds the context and prevents a prior navigation from
    // accidentally becoming a fallback permission source.
    setObjectPermissions((current) => {
      const activeViewIdSet = new Set(activePermissionViewIds);
      const retained = Object.fromEntries(
        Object.entries(current).filter(([permissionViewId]) => activeViewIdSet.has(permissionViewId))
      );

      return Object.keys(retained).length === Object.keys(current).length ? current : retained;
    });

    let cancelled = false;
    const workspaceId = currentWorkspaceId;
    const sessionRevision = permissionProbeSessionRevisionRef.current;
    const retryTimers = new Set<ReturnType<typeof setTimeout>>();

    const probeActiveView = (activeViewId: string, retryAttempt = 0) => {
      const cacheKey = createPermissionProbeCacheKey(requesterId, workspaceId, activeViewId);
      const probeRevision = permissionProbeRevisionRef.current.get(cacheKey) ?? 0;
      const cached = permissionProbeCache.get(cacheKey);
      let probe = cached && Date.now() - cached.probedAt < PERMISSION_PROBE_TTL_MS ? cached.promise : undefined;

      if (!probe) {
        const outline = stableOutlineRef.current ?? [];
        const fallbackTarget = resolvePermissionProbeTarget(
          activeViewId,
          findView(outline, activeViewId) ??
            findPermissionProbeView(activeViewId, ViewService.getCached(workspaceId, activeViewId))
        );

        const probePermission = (target: PermissionProbeTarget) =>
          AccessService.getObjectPermission(workspaceId, target.collabObjectId, target.collabType)
            .then((permission): PermissionProbeResult => {
              if (!isCollabObjectPermissionForTarget(permission, target)) {
                return { ...target, verdict: 'unknown' };
              }

              return {
                ...target,
                permission,
                verdict: permission.can_read ? 'allowed' : 'denied',
              };
            })
            .catch((error: unknown): PermissionProbeResult => {
              return {
                ...target,
                // Authentication, transient, and not-found failures do not prove
                // that this user lost object access. Only the server's explicit
                // permission denial is authoritative enough to evict local data.
                verdict: isPermissionDeniedError(error) ? 'denied' : 'unknown',
              };
            });

        probe = resolvePermissionProbeTargetFromMetadata(workspaceId, activeViewId, outline)
          // Resolving the target reads folder metadata, which is not a permission
          // signal: the workspace-scoped view endpoint 403s for guests, who hold
          // view-level access without workspace membership. Treating that as a
          // denial gated legitimately shared pages and purged their local copy.
          // Fall back to the cached identity and let the object-permission API —
          // which guests can call — return the authoritative verdict.
          .catch(() => fallbackTarget)
          .then(probePermission);
        if (permissionProbeCache.size >= PERMISSION_PROBE_CACHE_MAX) {
          const oldestKey = permissionProbeCache.keys().next().value;

          if (oldestKey !== undefined) permissionProbeCache.delete(oldestKey);
        }

        permissionProbeCache.set(cacheKey, { probedAt: Date.now(), promise: probe });
      }

      void probe.then((result) => {
        // Denials can be restored at any moment, while unknown results need a
        // bounded retry instead of remaining inert for the cache TTL. Key the
        // eviction on promise identity so an older result cannot drop a newer
        // probe created by a permission notification.
        if (result.verdict !== 'allowed') {
          const retained = permissionProbeCache.get(cacheKey);

          if (retained && retained.promise === probe) permissionProbeCache.delete(cacheKey);
        }

        // Ignore a result superseded by an auth transition or an explicit
        // revoke/restore notification. Route-only navigation does not change
        // the revision, so a confirmed revoke still purges an off-screen page.
        if (currentRequesterIdRef.current !== requesterId) return;
        if (permissionProbeSessionRevisionRef.current !== sessionRevision) return;
        if ((permissionProbeRevisionRef.current.get(cacheKey) ?? 0) !== probeRevision) return;
        const latestProbe = permissionProbeCache.get(cacheKey);

        // A TTL refresh may replace an unresolved probe without a push event.
        // In that case only the newest promise is allowed to mutate access state.
        if (latestProbe && latestProbe.promise !== probe) return;

        const permission = result.permission;

        if (permission && !cancelled) {
          setObjectPermissions((current) =>
            isSameCollabObjectPermission(current[activeViewId], permission)
              ? current
              : { ...current, [activeViewId]: permission }
          );
        }

        if (result.verdict === 'denied') {
          // Evict even if this navigation was superseded — revoked content must
          // not stay readable from the local caches.
          purgePermissionProbeTarget(workspaceId, activeViewId, result);
          if (!cancelled) {
            // A background re-probe keeps the previous capabilities while it
            // runs; a denial without a permission body must not leave them behind.
            if (!permission) setObjectPermissions((current) => omitObjectPermissions(current, [activeViewId]));
            if (activeViewId === viewId) setNoAccessViewId(activeViewId);
            // ViewModal owns its loaded Y.Doc and does not consume the route's
            // no-access state, so close it to stop rendering revoked content.
            if (activeViewId === openModalViewId || activeViewId === openModalEffectiveViewId) {
              setPagePreview(undefined);
            }
          }
        } else if (result.verdict === 'allowed' && !cancelled && activeViewId === viewId) {
          setNoAccessViewId((prev) => (prev === activeViewId ? null : prev));
        } else if (
          result.verdict === 'unknown' &&
          !cancelled &&
          retryAttempt < PERMISSION_PROBE_RETRY_DELAYS_MS.length
        ) {
          const timer = setTimeout(() => {
            retryTimers.delete(timer);
            if (!cancelled) probeActiveView(activeViewId, retryAttempt + 1);
          }, PERMISSION_PROBE_RETRY_DELAYS_MS[retryAttempt]);

          retryTimers.add(timer);
        }
      });
    };

    activePermissionViewIds.forEach((activeViewId) => probeActiveView(activeViewId));

    return () => {
      cancelled = true;
      retryTimers.forEach(clearTimeout);
    };
  }, [
    activePermissionViewIds,
    viewId,
    openModalViewId,
    openModalEffectiveViewId,
    currentWorkspaceId,
    requesterId,
    stableOutlineRef,
    permissionProbeRefreshRevision,
  ]);

  // Push path: targeted share notifications carry a view id, while broad
  // permission notifications can identify a workspace group. Keep the active
  // route and modal probes outside the outline layer so both rendered targets
  // are re-checked even when the notification cannot name an affected view.
  useEffect(() => {
    const invalidatePermissionProbe = (changedViewId: string) => {
      if (!currentWorkspaceId || !requesterId) return;

      AccessService.invalidateObjectPermissionRequests(currentWorkspaceId);
      const cacheKey = createPermissionProbeCacheKey(requesterId, currentWorkspaceId, changedViewId);

      permissionProbeCache.delete(cacheKey);
      bumpPermissionProbeRevision(permissionProbeRevisionRef.current, cacheKey);
    };

    // A targeted share notification does not name affected descendants, and a
    // broad permission notification may name a group instead of a view.
    // Conservatively re-probe the few currently rendered targets.
    //
    // What consumers see while the re-probe runs depends on why it runs:
    // - A permission notification says access changed. Existing capabilities
    //   may have been downgraded, so remove them first; editors, comments, and
    //   share controls fall back to the safe read-only state instead of
    //   retaining stale authority.
    // - A reconnect, a return to the tab, or coming online only means a
    //   notification may have been missed. Keep the last verified capabilities
    //   until the server answers (`retainCapabilities`). Dropping them flipped
    //   every open page to read-only and back, and tore down permission-gated
    //   dialogs, each time the user came back to the tab. A denial or a
    //   downgrade still applies as soon as the answer arrives.
    const revalidateActiveViews = ({
      excludedViewId,
      retainCapabilities = false,
    }: { excludedViewId?: string; retainCapabilities?: boolean } = {}) => {
      const activeViewIds = activePermissionViewIds.filter((activeViewId) => activeViewId !== excludedViewId);

      if (activeViewIds.length === 0) return;
      if (!retainCapabilities) {
        setObjectPermissions((current) => omitObjectPermissions(current, activeViewIds));
      }

      activeViewIds.forEach(invalidatePermissionProbe);
      setPermissionProbeRefreshRevision((revision) => revision + 1);
    };

    const revalidateAfterPossiblyMissedNotification = () => revalidateActiveViews({ retainCapabilities: true });

    const handlePermissionChanged = () => {
      revalidateActiveViews();
    };

    const handleViewAccessRevoked = (payload?: { viewId?: string | null }) => {
      const revokedViewId = payload?.viewId;

      if (!revokedViewId) return;
      invalidatePermissionProbe(revokedViewId);
      setNoAccessViewId(revokedViewId);
      setObjectPermissions((current) => omitObjectPermissions(current, [revokedViewId]));

      if (revokedViewId === openModalViewId || revokedViewId === openModalEffectiveViewId) {
        setPagePreview(undefined);
      }

      revalidateActiveViews({ excludedViewId: revokedViewId });
    };

    const handleViewAccessRestored = (payload?: { viewId?: string | null }) => {
      const restoredViewId = payload?.viewId;

      if (!restoredViewId) return;
      invalidatePermissionProbe(restoredViewId);
      setNoAccessViewId((prev) => (prev === restoredViewId ? null : prev));
      // Unlike revocation, restoration must include the restored active view
      // itself so its safe read-only state can be replaced by fresh
      // capabilities from the object-permission API.
      revalidateActiveViews();
    };

    // Permission notifications sent while the websocket is disconnected are
    // not replayed. Re-probe the active route and modal after connectivity or
    // browser lifecycle events that can follow a missed notification.
    let lastReadyState = syncContext.eventEmitter?.webSocketReadyState;
    let disconnectedSinceLastOpen = lastReadyState !== undefined && lastReadyState !== WS_READY_STATE_OPEN;

    const handleWebSocketStatus = (readyState: number) => {
      if (readyState === lastReadyState) return;

      lastReadyState = readyState;
      if (readyState !== WS_READY_STATE_OPEN) {
        disconnectedSinceLastOpen = true;
        return;
      }

      if (disconnectedSinceLastOpen) {
        disconnectedSinceLastOpen = false;
        revalidateAfterPossiblyMissedNotification();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        revalidateAfterPossiblyMissedNotification();
      }
    };

    const handleOnline = () => {
      revalidateAfterPossiblyMissedNotification();
    };

    syncContext.eventEmitter?.on(APP_EVENTS.PERMISSION_CHANGED, handlePermissionChanged);
    syncContext.eventEmitter?.on(APP_EVENTS.VIEW_ACCESS_REVOKED, handleViewAccessRevoked);
    syncContext.eventEmitter?.on(APP_EVENTS.VIEW_ACCESS_RESTORED, handleViewAccessRestored);
    syncContext.eventEmitter?.on(APP_EVENTS.WEBSOCKET_STATUS, handleWebSocketStatus);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);

    return () => {
      syncContext.eventEmitter?.off(APP_EVENTS.PERMISSION_CHANGED, handlePermissionChanged);
      syncContext.eventEmitter?.off(APP_EVENTS.VIEW_ACCESS_REVOKED, handleViewAccessRevoked);
      syncContext.eventEmitter?.off(APP_EVENTS.VIEW_ACCESS_RESTORED, handleViewAccessRestored);
      syncContext.eventEmitter?.off(APP_EVENTS.WEBSOCKET_STATUS, handleWebSocketStatus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, [
    activePermissionViewIds,
    syncContext.eventEmitter,
    currentWorkspaceId,
    requesterId,
    openModalEffectiveViewId,
    openModalViewId,
  ]);

  // Calculate breadcrumbs based on current view
  const originalCrumbs = useMemo(() => {
    if (!outline || !breadcrumbViewId) return NO_BREADCRUMB_ANCESTORS;
    return findNavigationPath(outline, breadcrumbViewId) || NO_BREADCRUMB_ANCESTORS;
  }, [outline, breadcrumbViewId]);

  // Reconnecting can update the active page without delivering the sidebar
  // notification. Only refresh lists still showing the unavailable page.
  const outdatedOutline = viewNoAccess && originalCrumbs.length > 0;
  const outdatedFavorites = viewNoAccess && favoriteViews?.some((view) => view.view_id === viewId);
  // A shallow root refresh preserves lazy-loaded children. Refresh their actual
  // sidebar parent too, since row and tab breadcrumbs can follow a different path.
  const parentId = useMemo(() => {
    if (outdatedOutline && outline && viewId) return findParentView(outline, viewId)?.view_id;
  }, [outdatedOutline, outline, viewId]);
  const outdatedParentId = parentId && loadedViewIds.has(parentId) ? parentId : undefined;

  useEffect(() => {
    if (currentWorkspaceId && outdatedOutline) void loadOutline(currentWorkspaceId, false);
  }, [currentWorkspaceId, loadOutline, outdatedOutline]);

  useEffect(() => {
    if (currentWorkspaceId && outdatedParentId) void loadViewChildren(outdatedParentId);
  }, [currentWorkspaceId, loadViewChildren, outdatedParentId]);

  useEffect(() => {
    if (currentWorkspaceId && outdatedFavorites) void loadFavoriteViews();
  }, [currentWorkspaceId, loadFavoriteViews, outdatedFavorites]);

  const outlineRoot = originalCrumbs[0];
  const outlineRootParentId = outlineRoot && BreadcrumbSource.fromView(outlineRoot, UIVariant.App).parentViewId;
  // Navigation responses can start at a detached view. A nonempty outline
  // path is complete only when its logical parent is already accounted for.
  const hasCompleteOutlinePath = originalCrumbs.length > 0 && (
    !outlineRootParentId ||
    outlineRootParentId === currentWorkspaceId ||
    originalCrumbs.some((view) => view.view_id === outlineRootParentId)
  );
  const [fallbackCrumbs, setFallbackCrumbs] = useState<View[]>([]);

  useEffect(() => {
    if (viewNoAccess || !breadcrumbViewId) {
      setFallbackCrumbs([]);
      return;
    }

    if (hasCompleteOutlinePath) {
      setFallbackCrumbs([]);
      return;
    }

    if (!currentWorkspaceId) {
      setFallbackCrumbs([]);
      return;
    }

    let cancelled = false;

    void (async () => {
      const visited = new Set<string>();
      const chain: View[] = [];
      const lookup = { loadView: (id: string) => ViewService.get(currentWorkspaceId, id), getViewIdFromDatabaseId };
      let source: BreadcrumbSource | undefined;
      let cursorId: string | undefined = breadcrumbViewId;

      while (cursorId && cursorId !== currentWorkspaceId && !visited.has(cursorId)) {
        visited.add(cursorId);

        let currentView: View | null = findView(stableOutlineRef.current || [], cursorId);

        if (!currentView) {
          try {
            currentView = await (source ? source.loadParent(cursorId, lookup) : lookup.loadView(cursorId));
          } catch {
            break;
          }
        }

        if (!currentView) break;
        chain.unshift(currentView);
        source = BreadcrumbSource.fromView(currentView, UIVariant.App);
        cursorId = source.parentViewId;
      }

      if (!cancelled) {
        setFallbackCrumbs(chain);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    viewNoAccess,
    breadcrumbViewId,
    originalCrumbs,
    hasCompleteOutlinePath,
    currentWorkspaceId,
    stableOutlineRef,
    getViewIdFromDatabaseId,
  ]);

  const sourceCrumbs = !hasCompleteOutlinePath && fallbackCrumbs[fallbackCrumbs.length - 1]?.view_id === breadcrumbViewId
    ? fallbackCrumbs
    : originalCrumbs;

  // Trailing crumb appended by pages without their own route ancestry (e.g. a
  // database row opened as a full page). Held separately from the ancestor
  // chain so outline refreshes, which rebuild sourceCrumbs, cannot erase it.
  const [appendedCrumb, setAppendedCrumb] = useState<View | undefined>(undefined);

  const appendBreadcrumb = useCallback((view?: View) => {
    setAppendedCrumb(view);
  }, []);

  const breadcrumbs = useMemo(() => {
    if (viewNoAccess) return NO_BREADCRUMB_ANCESTORS;
    if (!appendedCrumb) return sourceCrumbs;
    const index = sourceCrumbs.findIndex((v) => v.view_id === appendedCrumb.view_id);

    if (index === -1) return [...sourceCrumbs, appendedCrumb];
    return [...sourceCrumbs.slice(0, index), appendedCrumb];
  }, [sourceCrumbs, appendedCrumb, viewNoAccess]);

  // Load view metadata — with server fallback for lazy-loaded outline
  const loadViewMeta = useCallback(
    async (viewId: string, callback?: (meta: View | null) => void, options?: LoadViewMetaOptions) => {
      const deletedView = trashList?.find((v) => v.view_id === viewId);

      // Authoritative callers reconcile mutations that may have completed
      // before the rendered trash list catches up.
      if (deletedView && !options?.authoritative) {
        throw new ViewMetadataError('in_trash');
      }

      let view: View | null | undefined =
        options?.metadataOnly || options?.authoritative ? undefined : findView(stableOutlineRef.current || [], viewId);

      // Metadata-only callers use the recursively primed flat index rather
      // than stableOutlineRef directly. Permission changes clear that index,
      // so a virtualized header remount cannot promote a stale outline value.
      // Default navigation callers still retain the original outline-first,
      // depth-preserving contract.
      if (!view && currentWorkspaceId) {
        if (options?.metadataOnly) {
          view = options.authoritative ? undefined : getCachedWorkspaceViewMetadata(currentWorkspaceId, viewId);

          if (!view) {
            const loader = () =>
              options.authoritative
                ? ViewService.refresh(currentWorkspaceId, viewId)
                : ViewService.get(currentWorkspaceId, viewId);

            view = options.authoritative
              ? await resolveWorkspaceViewMetadata(currentWorkspaceId, viewId, loader, { refresh: true })
              : await resolveWorkspaceViewMetadata(currentWorkspaceId, viewId, loader);
          }
        } else {
          // Preserve the original contract for navigation, database tabs,
          // and editor callers: a direct folder lookup retains its
          // immediate children instead of returning flattened metadata. An
          // authoritative recovery must also bypass ViewService's short
          // positive cache without flattening away those children.
          view = options?.authoritative
            ? await ViewService.refresh(currentWorkspaceId, viewId)
            : await ViewService.get(currentWorkspaceId, viewId);
        }
      }

      if (!view) {
        if (!currentWorkspaceId) throw new Error('Workspace is unavailable while loading view metadata');
        throw new ViewMetadataError('not_found');
      }

      const viewWithDatabaseRelations = {
        ...view,
        database_relations: workspaceDatabases,
      };

      callback?.(viewWithDatabaseRelations);

      return viewWithDatabaseRelations;
    },
    [stableOutlineRef, trashList, workspaceDatabases, currentWorkspaceId]
  );

  // Word count management
  const getWordCount = useCallback((viewId: string) => {
    return wordCountRef.current[viewId];
  }, []);

  const setWordCount = useCallback((viewId: string, count: TextCount) => {
    wordCountRef.current[viewId] = count;
  }, []);

  // UI callbacks
  const onRendered = useCallback(() => {
    setRendered(true);
  }, []);

  const setOpenPageModalEffectiveViewId = useCallback((modalViewId: string, effectiveViewId?: string) => {
    // Ignore cleanup or metadata results from a modal that was superseded by
    // another target while its async resolution was still in flight.
    if (openModalViewIdRef.current !== modalViewId) return;
    setOpenModalEffectiveViewId(effectiveViewId);
  }, []);

  const openPageModal = useCallback((viewId: string, options?: PagePreviewOptions) => {
    // Opening the view that is already open keeps its mounted child and that child's permission.
    if (openModalViewIdRef.current !== viewId) setOpenModalEffectiveViewId(undefined);
    setPagePreview({ viewId, options });
  }, []);

  const closePageModal = useCallback(() => {
    setOpenModalEffectiveViewId(undefined);
    setPagePreview(undefined);
  }, []);

  useEffect(() => {
    // Workspace pages such as Meetings and Trash have no view ID. The path
    // distinguishes them without closing a peek on a query-only change.
    setPagePreview((current) => current?.options?.placement === 'side' ? undefined : current);
  }, [currentWorkspaceId, pathname]);

  // Refresh outline
  const refreshOutline = useCallback(async () => {
    if (!currentWorkspaceId) return;
    await loadOutline(currentWorkspaceId, false);
  }, [currentWorkspaceId, loadOutline]);

  // Enhanced toView that uses loadViewMeta
  const enhancedToView = useCallback(
    async (viewId: string, blockId?: string, keepSearch?: boolean) => {
      return toView(viewId, blockId, keepSearch, loadViewMeta);
    },
    [toView, loadViewMeta]
  );

  // Enhanced loadView with outline context
  const enhancedLoadView = useCallback(
    async (viewId: string, isSubDocument = false, loadAwareness = false, options?: LoadViewOptions) => {
      return loadView(viewId, isSubDocument, loadAwareness, stableOutlineRef.current, options);
    },
    [loadView, stableOutlineRef]
  );

  // usePageOperations owns the post-mutation trash refresh, so no wrapper is
  // needed here. Keeping the original callback also avoids an extra promise
  // and callback layer for every consumer.
  const enhancedDeletePage = rawDeletePage;

  // Initialize database operations
  const {
    generateAISummaryForRow,
    generateAITranslateForRow,
    loadDatabasePrompts,
    testDatabasePromptConfig,
    checkIfRowDocumentExists,
    loadRowDocument,
    createRowDocument,
    duplicateRowDocument,
  } = useDatabaseOperations(enhancedLoadView, createRow, syncContext.syncAllToServer, loadViewMeta);

  // ── Focused context values ──────────────────────────────────────────────────
  // Each useMemo has only its own deps, so unrelated changes don't propagate.

  // Navigation state — HIGH change frequency (viewId, breadcrumbs, rendered, notFound)
  const navigationValue: AppNavigationContextType = useMemo(
    () => ({
      viewId,
      breadcrumbs,
      appendBreadcrumb,
      rendered,
      onRendered,
      notFound: viewNotFound,
      viewNoAccess,
      objectPermissions,
      viewHasBeenDeleted,
      openPageModalViewId: openModalViewId,
      pagePreviewOptions: pagePreview?.options,
      setOpenPageModalEffectiveViewId,
      openPageModal,
      closePageModal,
    }),
    [
      viewId,
      breadcrumbs,
      appendBreadcrumb,
      rendered,
      onRendered,
      viewNotFound,
      viewNoAccess,
      objectPermissions,
      viewHasBeenDeleted,
      openModalViewId,
      pagePreview?.options,
      setOpenPageModalEffectiveViewId,
      openPageModal,
      closePageModal,
    ]
  );

  // The outline read at call time (the ref is kept in step with the state):
  // for callbacks that must not re-render their owner on folder changes.
  const readOutline = useCallback(() => stableOutlineRef.current, [stableOutlineRef]);

  // Outline state — MEDIUM change frequency (outline, favorites, recent, trash)
  const outlineValue: AppOutlineContextType = useMemo(
    () => ({
      outline,
      favoriteViews,
      recentViews,
      trashList,
      loadedViewIds,
      loadViewChildren,
      loadViewChildrenBatch,
      markViewChildrenStale,
      ensureViewVisibleInOutline,
      revalidateSidebarOutline,
      loadFavoriteViews,
      loadRecentViews,
      loadTrash,
      loadViews,
      refreshOutline,
      loadDatabaseRelations,
      getMentionUser,
      loadMentionableUsers,
    }),
    [
      outline,
      favoriteViews,
      recentViews,
      trashList,
      loadedViewIds,
      loadViewChildren,
      loadViewChildrenBatch,
      markViewChildrenStale,
      ensureViewVisibleInOutline,
      revalidateSidebarOutline,
      loadFavoriteViews,
      loadRecentViews,
      loadTrash,
      loadViews,
      refreshOutline,
      loadDatabaseRelations,
      getMentionUser,
      loadMentionableUsers,
    ]
  );

  // Operations callbacks — LOW change frequency (stable callbacks)
  const operationsValue: AppOperationsContextType = useMemo(
    () => ({
      toView: enhancedToView,
      loadViewMeta,
      loadView: enhancedLoadView,
      createRow,
      bindViewSync,
      addPage,
      deletePage: enhancedDeletePage,
      duplicatePage,
      updatePage,
      updatePageIcon,
      updatePageName,
      movePage,
      deleteTrash,
      restorePage,
      loadTrashViews,
      createSpace,
      createSpaceWithInitialPage,
      updateSpace,
      createDatabaseView,
      uploadFile,
      getSubscriptions,
      getPricingCatalog,
      publish,
      unpublish,
      createOrphanedView,
      generateAISummaryForRow,
      generateAITranslateForRow,
      loadDatabasePrompts,
      testDatabasePromptConfig,
      openPageModal,
      checkIfRowDocumentExists,
      loadRowDocument,
      createRowDocument,
      duplicateRowDocument,
      getViewIdFromDatabaseId,
      getWordCount,
      setWordCount,
      getCollabHistory,
      previewCollabVersion,
      revertCollabVersion,
      onChangeWorkspace: authContext.onChangeWorkspace,
    }),
    [
      enhancedToView,
      loadViewMeta,
      enhancedLoadView,
      createRow,
      bindViewSync,
      addPage,
      enhancedDeletePage,
      duplicatePage,
      updatePage,
      updatePageIcon,
      updatePageName,
      movePage,
      deleteTrash,
      restorePage,
      loadTrashViews,
      createSpace,
      createSpaceWithInitialPage,
      updateSpace,
      createDatabaseView,
      uploadFile,
      getSubscriptions,
      getPricingCatalog,
      publish,
      unpublish,
      createOrphanedView,
      generateAISummaryForRow,
      generateAITranslateForRow,
      loadDatabasePrompts,
      testDatabasePromptConfig,
      openPageModal,
      checkIfRowDocumentExists,
      loadRowDocument,
      createRowDocument,
      duplicateRowDocument,
      getViewIdFromDatabaseId,
      getWordCount,
      setWordCount,
      getCollabHistory,
      previewCollabVersion,
      revertCollabVersion,
      authContext.onChangeWorkspace,
    ]
  );

  // Sync / realtime state — MUTABLE change frequency (awarenessMap changes per document)
  const syncValue: AppSyncContextType = useMemo(
    () => ({
      awarenessMap,
      scheduleDeferredCleanup: syncContext.scheduleDeferredCleanup,
    }),
    [awarenessMap, syncContext.scheduleDeferredCleanup]
  );

  return (
    <AppNavigationContext.Provider value={navigationValue}>
      <AppOutlineReaderContext.Provider value={readOutline}>
        <AppOutlineContext.Provider value={outlineValue}>
          <AppOperationsContext.Provider value={operationsValue}>
            <AppEventEmitterContext.Provider value={syncContext.eventEmitter}>
              <AppSyncContext.Provider value={syncValue}>
                <DatabaseRestoreNoticeProvider
                  key={`${requesterId}:${currentWorkspaceId}`}
                  workspaceId={currentWorkspaceId || ''}
                  eventEmitter={syncContext.eventEmitter}
                >
                  <MeetingRecorderProvider
                    workspaceId={currentWorkspaceId || ''}
                    userId={requesterId}
                    enabled={meetingEnabled && authContext.aiEnabled !== false}
                    bindViewSync={bindViewSync}
                    scheduleDeferredCleanup={syncContext.scheduleDeferredCleanup}
                    toView={enhancedToView}
                  >
                    <AppContextConsumer
                      requestAccessError={requestAccessError}
                      openModalViewId={openModalViewId}
                      previewOptions={pagePreview?.options}
                      closeModal={closePageModal}
                    >
                      {children}
                    </AppContextConsumer>
                  </MeetingRecorderProvider>
                </DatabaseRestoreNoticeProvider>
              </AppSyncContext.Provider>
            </AppEventEmitterContext.Provider>
          </AppOperationsContext.Provider>
        </AppOutlineContext.Provider>
      </AppOutlineReaderContext.Provider>
    </AppNavigationContext.Provider>
  );
};
