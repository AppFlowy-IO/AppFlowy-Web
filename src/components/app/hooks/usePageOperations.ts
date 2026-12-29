import { MutableRefObject, useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';

import { DatabaseCopyCancelled } from '@/application/database-block';
import { BillingService, FileService, PageService, PublishService, ViewService } from '@/application/services/domains';
import { deleteView as clearViewCache } from '@/application/services/js-services/cache';
import { clearPublishViewInfoCache } from '@/application/services/js-services/cached-api';
import { PageCreationActivation, usesDefaultPageCreation } from '@/application/services/js-services/http/page-default-creation';
import { publishCollabs, PublishCollabMetadata } from '@/application/services/js-services/http/publish-api';
import { gatherDatabasePublishData } from '@/application/services/js-services/publish-database-data';
import {
  CreateOrphanedViewPayload,
  DuplicatePageOperationOptions,
  CreateDatabaseViewPayload,
  CreatePagePayload,
  CreateSpacePayload,
  CreateSpaceWithInitialPagePayload,
  PublishViewPayload,
  PublishConfigPatch,
  Role,
  UpdatePagePayload,
  UpdateSpacePayload,
  View,
  ViewIconType,
} from '@/application/types';
import { isPermissionDeniedError, isRecordNotFoundError } from '@/application/utils/error-utils';
import { containsDatabaseView, isDatabaseLayout } from '@/application/view-utils';
import { findParentView, findView, findViewInShareWithMe } from '@/components/_shared/outline/utils';
import { useAnchoredViewPrompt } from '@/components/feature-prompts/anchored-view-prompt';
import { assertGenericDeepDuplicateIsSafe } from '@/components/app/view-actions/formDuplicateSafety';
import {
  recordMentionViewCreated,
  recordMentionViewDeleted,
  recordMentionViewRenamed,
  recordMentionViewRestored,
} from '@/components/editor/components/panels/mention-panel/mentionLocalIndex';
import { getErrorDiagnostic } from '@/utils/errors';
import { Log } from '@/utils/log';

import { useAuthInternal } from '../contexts/AuthInternalContext';

// Hook for managing page and space operations
const DUPLICATE_PRE_SYNC_TIMEOUT_MS = 8000;
const DOCUMENT_PUBLISH_SERVER_RETRY_DELAYS_MS = [250, 500, 1000, 2000, 4000, 6000] as const;
// Hundreds of pages can be deleted at once. The rest of the app needs connections meanwhile.
const MAX_CONCURRENT_TRASH_REQUESTS = 4;

// Cloud through 0.22.24 stores the supplied name literally. Recreate the previous
// Web address when an unpublished database no longer exposes its saved name.
function legacyDatabasePublishName(view: View): string {
  const slug =
    view.name
      .replace(/[^a-zA-Z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'untitled';

  return `${slug}-${view.view_id.slice(0, 8)}`;
}

function waitForDocumentPublishRetry(delayMs: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, delayMs));
}

function refreshDatabaseCatalogAfterMutation(workspaceId: string): void {
  // Supersede any warm/read request that began before the mutation. The new
  // authoritative request runs in the background so page creation is not held
  // behind a workspace-wide catalog response.
  ViewService.invalidateDatabaseCatalog?.(workspaceId);
  void ViewService.refreshWorkspaceDatabaseCatalog?.(workspaceId).catch((error) => {
    Log.warn('[WorkspaceDatabaseCatalog] failed to refresh after a database mutation', error);
  });
}

/**
 * Deletes these pages for good, one list after the other. A page that is already gone, with the page above it for
 * example, counts as deleted.
 */
async function deletePagesFromTrash(workspaceId: string, lists: readonly (readonly string[])[]) {
  const deletedIds: string[] = [];
  const refusals: { viewId: string; error: unknown }[] = [];
  const failures: unknown[] = [];

  const deleteNext = async (waitingIds: string[]) => {
    for (let viewId = waitingIds.shift(); viewId !== undefined; viewId = waitingIds.shift()) {
      try {
        await PageService.deleteTrash(workspaceId, viewId);
        deletedIds.push(viewId);
      } catch (error) {
        if (isPermissionDeniedError(error) || isRecordNotFoundError(error)) {
          refusals.push({ viewId, error });
        } else {
          failures.push(error);
          waitingIds.length = 0;
        }
      }
    }
  };

  // A page that is gone is refused like one without access, and the list of Trash has neither of them.
  // Only this request tells them apart for every kind of page.
  const checkNext = async () => {
    for (let refusal = refusals.shift(); refusal; refusal = refusals.shift()) {
      const { viewId, error } = refusal;
      const isGone = await ViewService.getNavigation(workspaceId, viewId).then(() => false, isRecordNotFoundError);

      if (isGone) deletedIds.push(viewId);
      else failures.push(error);
    }
  };

  for (const viewIds of lists) {
    const waitingIds = [...viewIds];

    await Promise.all(Array.from({ length: MAX_CONCURRENT_TRASH_REQUESTS }, () => deleteNext(waitingIds)));
    if (failures.length > 0) break;
  }

  await Promise.all(Array.from({ length: MAX_CONCURRENT_TRASH_REQUESTS }, checkNext));
  return { deletedIds, failures };
}

function isDatabaseCatalogView(view: View | null | undefined): boolean {
  return Boolean(
    view &&
      (isDatabaseLayout(view.layout) || view.extra?.is_database_container || typeof view.extra?.database_id === 'string')
  );
}

function isPendingDocumentPublishData(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;

  const { code } = error as { code?: unknown };

  return code === -2 && /record not (?:found|exist)|view .* not found/i.test(getErrorDiagnostic(error));
}

async function publishDocumentWhenServerStateIsReady(
  workspaceId: string,
  viewId: string,
  payload: PublishViewPayload,
  syncServerState?: () => Promise<void>
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await PublishService.publish(workspaceId, viewId, payload);
      return;
    } catch (error) {
      const retryDelay = DOCUMENT_PUBLISH_SERVER_RETRY_DELAYS_MS[attempt];

      if (retryDelay === undefined || !isPendingDocumentPublishData(error)) throw error;
      await syncServerState?.();
      await waitForDocumentPublishRetry(retryDelay);
    }
  }
}

export function usePageOperations({
  outlineRef,
  loadOutline,
  flushAllSync,
  syncAllToServer,
  loadViewChildren,
  getDatabaseIdForViewId,
  loadTrash,
  ensureViewVisibleInOutline,
}: {
  outlineRef: MutableRefObject<View[] | undefined>;
  loadOutline?: (workspaceId: string, force?: boolean) => Promise<void>;
  flushAllSync?: () => Promise<boolean>;
  syncAllToServer?: (workspaceId: string) => Promise<void>;
  loadViewChildren?: (viewId: string) => Promise<View[]>;
  getDatabaseIdForViewId?: (viewId: string) => Promise<string | null | undefined>;
  loadTrash?: (workspaceId: string, options?: { ensureFreshAfterInFlight?: boolean }) => Promise<void>;
  ensureViewVisibleInOutline?: (viewId: string) => Promise<string[]>;
}) {
  const { currentWorkspaceId, userWorkspaceInfo } = useAuthInternal();
  const role = userWorkspaceInfo?.selectedWorkspace.role;
  const confirmViewCreation = useAnchoredViewPrompt();
  const pendingPublishesRef = useRef(new Map<string, Promise<void>>());
  const creationOwnerRef = useRef({ workspaceId: currentWorkspaceId, userId: userWorkspaceInfo?.userId, epoch: 0 });

  if (creationOwnerRef.current.workspaceId !== currentWorkspaceId || creationOwnerRef.current.userId !== userWorkspaceInfo?.userId) {
    creationOwnerRef.current = { workspaceId: currentWorkspaceId, userId: userWorkspaceInfo?.userId, epoch: creationOwnerRef.current.epoch + 1 };
  }

  useEffect(() => () => { creationOwnerRef.current.epoch += 1; }, []);

  const capturePageActivation = useCallback((payload: CreatePagePayload): PageCreationActivation => {
    if (usesDefaultPageCreation(payload) && !ensureViewVisibleInOutline) {
      throw new Error('Page creation navigation is not available');
    }

    const capturedEpoch = creationOwnerRef.current.epoch;
    const assertCurrent = () => {
      if (creationOwnerRef.current.epoch !== capturedEpoch || creationOwnerRef.current.workspaceId !== currentWorkspaceId) {
        throw new Error('The page creation workspace changed');
      }
    };

    return {
      assertCurrent,
      activate: ensureViewVisibleInOutline ? async (page) => {
        assertCurrent();
        await ensureViewVisibleInOutline(page.view_id);
        assertCurrent();
        if (!findView(outlineRef.current ?? [], page.view_id)) throw new Error('Created page navigation is not ready');
      } : undefined,
    };
  }, [currentWorkspaceId, ensureViewVisibleInOutline, outlineRef]);

  // Add a new page
  const addPage = useCallback(
    async (parentViewId: string, payload: CreatePagePayload) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      // Shared-with-me placement does not remove a member's write access to the
      // parent page. The creation request enforces its current server permissions.
      if (role === Role.Guest) {
        toast.error('No permission to create pages');
        throw new Error('No permission to create pages');
      }

      try {
        const activation = capturePageActivation(payload);
        const response = await PageService.add(currentWorkspaceId, parentViewId, payload, activation);

        activation.assertCurrent?.();

        // Mentionable at once, before the outline lists it.
        recordMentionViewCreated(currentWorkspaceId, {
          viewId: response.view_id,
          name: payload.name ?? '',
          layout: payload.layout,
          parentViewId,
          databaseId: response.database_id,
        });
        ViewService.invalidateCache(currentWorkspaceId, parentViewId);
        if (isDatabaseLayout(payload.layout)) {
          refreshDatabaseCatalogAfterMutation(currentWorkspaceId);
        }

        // Keep a resilient fallback when realtime delivery is unavailable.
        // This guarantees sidebar eventual consistency after creation.
        if (!usesDefaultPageCreation(payload)) void loadOutline?.(currentWorkspaceId, false);
        return response;
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [currentWorkspaceId, role, loadOutline, capturePageActivation]
  );

  // Delete a page (move to trash)
  const deletePage = useCallback(
    async (id: string) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      // Shared navigation does not remove Full Access to the target page.
      // The trash endpoint checks its current permissions before deleting it.
      if (role === Role.Guest) {
        throw new Error('Guest cannot delete pages');
      }

      try {
        const parentView = findParentView(outlineRef.current || [], id);
        const deletedView = findView(outlineRef.current || [], id);

        await PageService.moveToTrash(currentWorkspaceId, id);
        // The view from before the move: the index's outline may have dropped its subtree since.
        recordMentionViewDeleted(currentWorkspaceId, id, deletedView);
        if (isDatabaseCatalogView(deletedView)) {
          refreshDatabaseCatalogAfterMutation(currentWorkspaceId);
        }

        ViewService.invalidateCache(currentWorkspaceId, id);
        if (parentView) {
          ViewService.invalidateCache(currentWorkspaceId, parentView.view_id);
        }

        void loadTrash?.(currentWorkspaceId, { ensureFreshAfterInFlight: true }).catch((error) => {
          Log.warn('[Trash] Failed to refresh after moving a page to trash', error);
        });
        void loadOutline?.(currentWorkspaceId, false).catch((error) => {
          Log.warn('[Outline] Failed to refresh after moving a page to trash', error);
        });
        return;
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [currentWorkspaceId, outlineRef, role, loadOutline, loadTrash]
  );

  // Normal folder notifications exclude another user's private subtree.
  // Every successful shared-page metadata edit must refresh its projection.
  const refreshSharedPageMetadata = useCallback(
    (viewId: string) => {
      if (!currentWorkspaceId || !findViewInShareWithMe(outlineRef.current || [], viewId)) return;

      void loadOutline?.(currentWorkspaceId, false).catch((error) => {
        Log.warn('[Outline] Failed to refresh Shared with me after updating a page', error);
      });
    },
    [currentWorkspaceId, outlineRef, loadOutline]
  );

  // Update page metadata, including sidebar renames and icon changes.
  const updatePage = useCallback(
    async (viewId: string, payload: UpdatePagePayload) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      try {
        await PageService.update(currentWorkspaceId, viewId, payload);
        // Icon and cover changes send the current name, which records nothing.
        if (typeof payload.name === 'string') recordMentionViewRenamed(currentWorkspaceId, viewId, payload.name);
        // Drop the cached view metadata (memory + disk) so a stale name/icon
        // can't be re-served if the WebSocket notification is dropped.
        ViewService.invalidateCache(currentWorkspaceId, viewId);
        refreshSharedPageMetadata(viewId);
        return;
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [currentWorkspaceId, refreshSharedPageMetadata]
  );

  // Update page icon
  const updatePageIcon = useCallback(
    async (viewId: string, icon: { ty: ViewIconType; value: string }) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      try {
        await PageService.updateIcon(currentWorkspaceId, viewId, icon);
        ViewService.invalidateCache(currentWorkspaceId, viewId);
        refreshSharedPageMetadata(viewId);
        return;
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [currentWorkspaceId, refreshSharedPageMetadata]
  );

  // Update the page title through the dedicated name endpoint.
  const updatePageName = useCallback(
    async (viewId: string, name: string) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      try {
        await PageService.updateName(currentWorkspaceId, viewId, name);
        recordMentionViewRenamed(currentWorkspaceId, viewId, name);
        ViewService.invalidateCache(currentWorkspaceId, viewId);
        refreshSharedPageMetadata(viewId);

        return;
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [currentWorkspaceId, refreshSharedPageMetadata]
  );

  const duplicatePage = useCallback(
    async (viewId: string, options: DuplicatePageOperationOptions = {}) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      const { afterPreSync, onDuplicated, databaseCopyConfirmation = {}, ...duplicateOptions } = options;

      try {
        const source = await assertGenericDeepDuplicateIsSafe({
          workspaceId: currentWorkspaceId,
          viewId,
          knownView: findView(outlineRef.current || [], viewId),
        });

        if (containsDatabaseView(source)) {
          databaseCopyConfirmation.decision ??= confirmViewCreation();
          if (!(await databaseCopyConfirmation.decision)) throw new DatabaseCopyCancelled();
        }

        // Sync all collab documents to the server via HTTP API before duplicating.
        // This ensures the server has the latest data (including unregistered row
        // documents) before the duplicate operation, matching MoreActionsContent behavior.
        if (syncAllToServer) {
          await Promise.race([
            syncAllToServer(currentWorkspaceId),
            new Promise<void>((resolve) => {
              window.setTimeout(resolve, DUPLICATE_PRE_SYNC_TIMEOUT_MS);
            }),
          ]);
        } else {
          await flushAllSync?.();
        }

        await afterPreSync?.();

        if (onDuplicated) await PageService.duplicate(currentWorkspaceId, viewId, duplicateOptions, onDuplicated);
        else await PageService.duplicate(currentWorkspaceId, viewId, duplicateOptions);
        refreshDatabaseCatalogAfterMutation(currentWorkspaceId);
        await loadOutline?.(currentWorkspaceId, false);

        if (duplicateOptions.parentViewId) {
          ViewService.invalidateCache(currentWorkspaceId, duplicateOptions.parentViewId);
          await loadViewChildren?.(duplicateOptions.parentViewId);
        }
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [currentWorkspaceId, confirmViewCreation, syncAllToServer, flushAllSync, loadOutline, loadViewChildren, outlineRef]
  );

  // Move page
  const movePage = useCallback(
    async (viewId: string, parentId: string, prevViewId?: string) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      if (role === Role.Guest) {
        throw new Error('Guest cannot move pages');
      }

      try {
        const lastChild = findView(outlineRef.current || [], parentId)?.children?.slice(-1)[0];
        const prevId = prevViewId || lastChild?.view_id;
        const oldParentView = findParentView(outlineRef.current || [], viewId);

        await PageService.moveTo(currentWorkspaceId, viewId, parentId, prevId);
        // Both the old and new parents' cached subtrees changed.
        if (oldParentView) {
          ViewService.invalidateCache(currentWorkspaceId, oldParentView.view_id);
        }

        ViewService.invalidateCache(currentWorkspaceId, parentId);
        void loadOutline?.(currentWorkspaceId, false);
        return;
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [currentWorkspaceId, outlineRef, loadOutline, role]
  );

  // Delete exactly these pages from trash permanently
  const deleteTrash = useCallback(
    async (...viewIds: (readonly string[])[]) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      const { deletedIds, failures } = await deletePagesFromTrash(currentWorkspaceId, viewIds);

      if (deletedIds.length > 0) {
        refreshDatabaseCatalogAfterMutation(currentWorkspaceId);

        // Clear IndexedDB cache for permanently deleted views (parallel)
        await Promise.allSettled(deletedIds.map((id) => clearViewCache(id)));

        void loadOutline?.(currentWorkspaceId, false);
      }

      if (failures.length > 0) return Promise.reject(failures[0]);
    },
    [currentWorkspaceId, loadOutline]
  );

  const loadTrashViews = useCallback(async () => {
    if (!currentWorkspaceId) throw new Error('No workspace or service found');

    return ViewService.getTrash(currentWorkspaceId);
  }, [currentWorkspaceId]);

  // Restore page from trash
  const restorePage = useCallback(
    async (viewId?: string) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      try {
        await PageService.restore(currentWorkspaceId, viewId);
        recordMentionViewRestored(currentWorkspaceId, viewId);
        refreshDatabaseCatalogAfterMutation(currentWorkspaceId);
        if (viewId) ViewService.invalidateCache(currentWorkspaceId, viewId);
        void loadTrash?.(currentWorkspaceId, { ensureFreshAfterInFlight: true }).catch((error) => {
          Log.warn('[Trash] Failed to refresh after restoring a page', error);
        });
        void loadOutline?.(currentWorkspaceId, false);
        return;
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [currentWorkspaceId, loadOutline, loadTrash]
  );

  // Create space
  const createSpace = useCallback(
    async (payload: CreateSpacePayload) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      try {
        const res = await PageService.createSpace(currentWorkspaceId, payload);

        void loadOutline?.(currentWorkspaceId, false);
        return res;
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [currentWorkspaceId, loadOutline]
  );

  const createSpaceWithInitialPage = useCallback(
    async (payload: CreateSpaceWithInitialPagePayload) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      // Structured spaces compose their initial default page through the same
      // creation boundary as Add Page, including current sidebar publication.
      const activation = payload.permission && usesDefaultPageCreation(payload.initial_page)
        ? capturePageActivation(payload.initial_page) : undefined;
      const res = await PageService.createSpaceWithInitialPage(currentWorkspaceId, payload, activation);

      activation?.assertCurrent?.();
      if (!activation) void loadOutline?.(currentWorkspaceId, false);
      return res;
    },
    [currentWorkspaceId, loadOutline, capturePageActivation]
  );

  // Update space
  const updateSpace = useCallback(
    async (payload: UpdateSpacePayload) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      try {
        const res = await PageService.updateSpace(currentWorkspaceId, payload);

        void loadOutline?.(currentWorkspaceId, false);
        return res;
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [currentWorkspaceId, loadOutline]
  );

  // Create database view (linked view using new endpoint)
  const createDatabaseView = useCallback(
    async (viewId: string, payload: CreateDatabaseViewPayload) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      try {
        const res = await PageService.createDatabaseView(currentWorkspaceId, viewId, payload);

        refreshDatabaseCatalogAfterMutation(currentWorkspaceId);
        // The database response already contains the new view and its Yjs
        // update. Do not hold tab creation and navigation behind a separate
        // workspace-wide outline refresh: either outline request can remain
        // pending while the linked view itself was created successfully.
        void loadOutline?.(currentWorkspaceId, false).catch((error) => {
          Log.warn('[createDatabaseView] failed to refresh outline after creating a linked view', error);
        });
        return res;
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [currentWorkspaceId, loadOutline]
  );

  // Upload file
  const uploadFile = useCallback(
    async (viewId: string, file: File, onProgress?: (n: number) => void) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      try {
        const res = await FileService.upload(currentWorkspaceId, viewId, file, onProgress);

        return res;
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [currentWorkspaceId]
  );

  // Get subscriptions
  const getSubscriptions = useCallback(async () => {
    if (!currentWorkspaceId) {
      throw new Error('No service found');
    }

    try {
      const res = await BillingService.getWorkspaceSubscriptions(currentWorkspaceId);

      return res;
    } catch (e) {
      return Promise.reject(e);
    }
  }, [currentWorkspaceId]);

  // Public plan pricing catalog; not scoped to a workspace.
  const getPricingCatalog = useCallback(() => BillingService.getPricingCatalog(), []);

  // Publish view
  const performPublish = useCallback(
    async (view: View, publishName?: string, visibleViewIds?: string[], config?: PublishConfigPatch) => {
      if (!currentWorkspaceId) return;
      const viewId = view.view_id;
      const isDatabaseView = isDatabaseLayout(view.layout);

      if (isDatabaseView) {
        // Database views: gather data client-side and send via binary publish endpoint
        // (same approach as the desktop client — fixes #8464). Kick the WS
        // drain in the background — the binary publish below carries the
        // authoritative local state, so we don't need to block the publish
        // on WS quiescence (which can stall up to 5s if the socket is
        // reconnecting).
        void flushAllSync?.();

        // Always resolve all sibling views from the database container so every
        // tab (Grid, Board, Calendar, etc.) appears on the published page.
        let resolvedVisibleViewIds = visibleViewIds;

        if (view.extra?.is_database_container) {
          resolvedVisibleViewIds = [viewId, ...view.children.map((child) => child.view_id)];
        } else if (outlineRef.current) {
          const parentView = findParentView(outlineRef.current, viewId);

          if (parentView?.extra?.is_database_container && parentView.children?.length > 0) {
            resolvedVisibleViewIds = parentView.children.map((c) => c.view_id);
          }
        }

        const databaseId = view.extra?.database_id ?? (await getDatabaseIdForViewId?.(viewId));
        const data = await gatherDatabasePublishData(viewId, resolvedVisibleViewIds, databaseId);

        const toTimestamp = (s?: string) => {
          if (!s) return 0;
          const t = new Date(s).getTime();

          return isNaN(t) ? 0 : Math.floor(t / 1000);
        };

        const toPublishViewInfo = (publishView: View): PublishCollabMetadata['metadata']['view'] => ({
          view_id: publishView.view_id,
          name: publishView.name,
          icon: publishView.icon,
          layout: publishView.layout,
          extra: publishView.extra
            ? typeof publishView.extra === 'string'
              ? publishView.extra
              : JSON.stringify(publishView.extra)
            : null,
          created_by: null,
          last_edited_by: null,
          last_edited_time: toTimestamp(publishView.last_edited_time),
          created_at: toTimestamp(publishView.created_at),
          child_views: null,
        });
        const visibleViewIdSet = new Set(resolvedVisibleViewIds ?? []);

        const meta: PublishCollabMetadata = {
          view_id: viewId,
          publish_name: publishName || view.publish_name || legacyDatabasePublishName(view),
          use_default_publish_name: publishName ? undefined : true,
          config,
          metadata: {
            view: toPublishViewInfo(view),
            child_views: view.children.filter((child) => visibleViewIdSet.has(child.view_id)).map(toPublishViewInfo),
            ancestor_views: [],
          },
        };

        await publishCollabs(currentWorkspaceId, [{ meta, data }]);
        clearPublishViewInfoCache(viewId);
      } else {
        // Document publishing gathers the folder, document, and referenced
        // dependencies on the server. Push the browser's current state first,
        // then tolerate the provisioning/projection interval under load.
        const outboxDrained = await flushAllSync?.();
        let fullSyncPromise: Promise<void> | undefined;
        const ensureServerState = syncAllToServer
          ? () => {
              fullSyncPromise ??= syncAllToServer(currentWorkspaceId);
              return fullSyncPromise;
            }
          : undefined;

        if (outboxDrained !== true) {
          await ensureServerState?.();
        }

        await publishDocumentWhenServerStateIsReady(
          currentWorkspaceId,
          viewId,
          {
            publish_name: publishName,
            visible_database_view_ids: visibleViewIds,
            ...config,
          },
          ensureServerState
        );
      }

      await loadOutline?.(currentWorkspaceId, false);
    },
    [currentWorkspaceId, loadOutline, flushAllSync, syncAllToServer, outlineRef, getDatabaseIdForViewId]
  );

  const publish = useCallback(
    (view: View, publishName?: string, visibleViewIds?: string[], config?: PublishConfigPatch): Promise<void> => {
      if (!currentWorkspaceId) return Promise.resolve();

      const key = `${currentWorkspaceId}:${view.view_id}`;
      const pendingPublishes = pendingPublishesRef.current;
      const pendingPublish = pendingPublishes.get(key);

      if (pendingPublish) return pendingPublish;

      // Share the entire operation, including sync and retries, so repeated
      // triggers cannot start another publish while this page is still busy.
      const publishPromise = performPublish(view, publishName, visibleViewIds, config).finally(() => {
        pendingPublishes.delete(key);
      });

      pendingPublishes.set(key, publishPromise);
      return publishPromise;
    },
    [currentWorkspaceId, performPublish]
  );

  // Unpublish view
  const unpublish = useCallback(
    async (viewId: string) => {
      if (!currentWorkspaceId) return;
      await PublishService.unpublish(currentWorkspaceId, viewId);
      await loadOutline?.(currentWorkspaceId, false);
    },
    [currentWorkspaceId, loadOutline]
  );

  // Create orphaned view
  const createOrphanedViewOp = useCallback(
    async (payload: CreateOrphanedViewPayload) => {
      if (!currentWorkspaceId) {
        throw new Error('No workspace or service found');
      }

      try {
        const res = await ViewService.createOrphaned(currentWorkspaceId, payload);

        return res;
      } catch (e) {
        return Promise.reject(e);
      }
    },
    [currentWorkspaceId]
  );

  return {
    addPage,
    deletePage,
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
    createOrphanedView: createOrphanedViewOp,
  };
}
