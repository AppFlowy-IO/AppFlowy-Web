import React, { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { APP_EVENTS } from '@/application/constants';
import { ViewService, WorkspaceService } from '@/application/services/domains';
import { getAxiosInstance } from '@/application/services/js-services/http';
import {
  MentionSearchOptions,
  MentionSearchRequest,
  Types,
  UIVariant,
  View,
  ViewLayout,
  ViewMetaProps,
  YDoc,
  YDocWithMeta,
} from '@/application/types';
import { AppError, determineErrorType, formatErrorForLogging } from '@/application/utils/error-utils';
import { getFirstChildView, isDatabaseContainer } from '@/application/view-utils';
import Help from '@/components/_shared/help/Help';
import LoadingDots from '@/components/_shared/LoadingDots';
import { findView } from '@/components/_shared/outline/utils';
import { AIChat } from '@/components/ai-chat';
import {
  useAppOperations,
  useAppOutline,
  useAppRendered,
  useAppViewId,
  useAppendBreadcrumb,
  useCurrentWorkspaceId,
  useAIEnabled,
  useEventEmitter,
  useGetMentionUser,
  useLoadDatabaseRelations,
  useLoadViews,
  useOnRendered,
  useOpenPageModal,
  useScheduleDeferredCleanup,
} from '@/components/app/app.hooks';
import DatabaseView from '@/components/app/DatabaseView';
import {
  INITIAL_VIEW_OBJECT_CAPABILITIES,
  useViewObjectPermission,
} from '@/components/app/hooks/useViewObjectPermission';
import {
  getViewCanCommentStatus,
  getViewCanWriteStatus,
  getViewReadOnlyStatus,
} from '@/components/app/hooks/useViewOperations';
import { RevertedDialog } from '@/components/app/RevertedDialog';
import { Document } from '@/components/document';
import { recordMentionViewOpened } from '@/components/editor/components/panels/mention-panel/mentionLocalIndex';
import RecordNotFound from '@/components/error/RecordNotFound';
import { useCurrentUser } from '@/components/main/app.hooks';
import { Log } from '@/utils/log';

const ViewHelmet = lazy(() => import('@/components/_shared/helmet/ViewHelmet'));

function AppPage() {
  const viewId = useAppViewId();
  const objectPermission = useViewObjectPermission(viewId) ?? INITIAL_VIEW_OBJECT_CAPABILITIES;
  const outline = useAppOutline();
  const ref = React.useRef<HTMLDivElement>(null);
  const workspaceId = useCurrentWorkspaceId();
  const aiEnabled = useAIEnabled();
  const operations = useAppOperations();
  const {
    toView,
    loadViewMeta,
    createRow,
    loadView,
    updatePage,
    addPage,
    deletePage,
    setWordCount,
    uploadFile,
    bindViewSync,
  } = operations;
  const appendBreadcrumb = useAppendBreadcrumb();
  const onRendered = useOnRendered();
  const openPageModal = useOpenPageModal();
  const loadViews = useLoadViews();
  const eventEmitter = useEventEmitter();
  const scheduleDeferredCleanup = useScheduleDeferredCleanup();
  const getMentionUser = useGetMentionUser();
  const loadDatabaseRelations = useLoadDatabaseRelations();
  const searchMentions = useCallback(
    (request: MentionSearchRequest, options?: MentionSearchOptions) => {
      if (!workspaceId) {
        return Promise.reject(new Error('workspaceId is required'));
      }

      return WorkspaceService.searchMentions(workspaceId, request, options);
    },
    [workspaceId]
  );

  const currentUser = useCurrentUser();

  // View from outline (may be undefined if outline hasn't updated yet)
  const outlineView = useMemo(() => {
    if (!outline || !viewId) return;
    return findView(outline, viewId);
  }, [outline, viewId]);

  // Fallback view fetched from server when not in outline
  const [fallbackView, setFallbackView] = React.useState<View | null>(null);

  // Fetch view metadata when not found in outline (handles race condition after creating new view)
  useEffect(() => {
    if (outlineView || !viewId || !workspaceId) {
      // Clear fallback when outline has the view
      if (outlineView && fallbackView?.view_id === viewId) {
        setFallbackView(null);
      }

      return;
    }

    // Already fetched for this viewId.
    if (fallbackView?.view_id === viewId) {
      return;
    }

    // View not in outline - fetch from server directly
    let cancelled = false;

    ViewService.get(workspaceId, viewId)
      .then((fetchedView) => {
        if (!cancelled && fetchedView) {
          setFallbackView(fetchedView);
        }
      })
      .catch((e) => {
        if (cancelled) return;

        setError(determineErrorType(e));
        console.warn('[AppPage] Failed to fetch view metadata for', viewId, formatErrorForLogging(e));
      });

    return () => {
      cancelled = true;
    };
  }, [outlineView, viewId, workspaceId, fallbackView?.view_id]);

  // Use outline view if available, otherwise use fallback for the active route only.
  const view = outlineView ?? (fallbackView?.view_id === viewId ? fallbackView : null);
  const layout = view?.layout;

  const rendered = useAppRendered();

  const helmet = useMemo(() => {
    return view && rendered ? (
      <Suspense>
        <ViewHelmet name={view.name} icon={view.icon || undefined} />
      </Suspense>
    ) : null;
  }, [rendered, view]);
  const [doc, setDoc] = React.useState<YDoc | undefined>(undefined);
  // Every view of a database shares the canonical database Y.Doc, and loadView
  // relabels it (`view_id`) in place. Opening another view of the database this
  // page already shows (a dashboard widget's own view) hands back the doc held
  // here, so `setDoc` bails out. This tick re-renders the page with the new label.
  const [, setDocRelabelTick] = React.useState(0);
  const [error, setError] = React.useState<AppError | null>(null);

  // Clear stale error when navigating to a different view so a failed load
  // for the previous page doesn't show "Page not found" for the new one.
  const prevErrorViewIdRef = useRef(viewId);

  if (viewId !== prevErrorViewIdRef.current) {
    prevErrorViewIdRef.current = viewId;

    if (error) {
      setError(null);
    }
  }

  // Track whether sync has been bound for the current doc
  const [syncBound, setSyncBound] = useState(false);
  // Track viewIds that were externally reverted (by another device); show dialog when user opens them
  const [pendingExternalReverts, setPendingExternalReverts] = useState<ReadonlySet<string>>(() => new Set());
  // Derived: show dialog when current view was reverted externally (Vercel rule: derive during render, not in effect)
  const showRevertedDialog = !!viewId && pendingExternalReverts.has(viewId);

  // Track in-progress loads to prevent duplicate requests and enable recovery.
  const loadAttemptRef = useRef<{ viewId: string; timestamp: number; controller: AbortController } | null>(null);
  // Ref to access current doc in timer callbacks without stale closures.
  const docRef = useRef<YDoc | undefined>(undefined);
  // Track the previous doc so we can schedule deferred cleanup when navigating away.
  const prevDocRef = useRef<{ doc: YDoc; guid: string; syncBound: boolean } | null>(null);
  // Track current route to guard async callbacks against stale navigation.
  const currentViewIdRef = useRef<string | undefined>(viewId);
  const getDocViewId = useCallback((doc?: YDoc) => {
    const docWithMeta = doc as YDocWithMeta | undefined;

    return docWithMeta?.view_id ?? docWithMeta?.object_id;
  }, []);

  useEffect(() => {
    docRef.current = doc;
  }, [doc]);

  useLayoutEffect(() => {
    currentViewIdRef.current = viewId;

    // A cached destination can reuse the current doc without starting another load.
    // Retire the previous attempt as soon as navigation commits, even in that case.
    return () => {
      currentViewIdRef.current = undefined;
      loadAttemptRef.current?.controller.abort();
      loadAttemptRef.current = null;
    };
  }, [viewId, workspaceId]);

  // Manage prevDocRef lifecycle in a single effect to avoid fragile
  // cross-effect ordering on the shared mutable ref.
  useEffect(() => {
    if (!doc) return;

    const prev = prevDocRef.current;

    if (prev?.doc === doc) {
      // Same doc — just keep syncBound in sync.
      prev.syncBound = syncBound;
      return;
    }

    // Different doc — schedule deferred cleanup for the previous one.
    if (prev && prev.syncBound && prev.guid !== doc.guid && scheduleDeferredCleanup) {
      scheduleDeferredCleanup(prev.guid);
    }

    // Reset sync state for the newly active doc.
    setSyncBound(false);
    prevDocRef.current = { doc, guid: doc.guid, syncBound: false };
  }, [doc, syncBound, scheduleDeferredCleanup]);

  const loadPageDoc = useCallback(
    async (targetViewId: string) => {
      if (currentViewIdRef.current !== targetViewId) return;

      loadAttemptRef.current?.controller.abort();
      const attempt = { viewId: targetViewId, timestamp: Date.now(), controller: new AbortController() };

      loadAttemptRef.current = attempt;
      setError(null);

      try {
        // loadView now uses view-loader which:
        // 1. Opens from IndexedDB cache if available (instant)
        // 2. Fetches from server only if not cached
        // 3. Does NOT bind sync - that happens after render
        const loadedDoc = await loadView(targetViewId, false, true, { signal: attempt.controller.signal });

        if (loadAttemptRef.current !== attempt) return;

        Log.debug('[AppPage] loadPageDoc complete, setting doc state', {
          viewId: targetViewId,
          docViewId: loadedDoc.view_id,
          docObjectId: loadedDoc.object_id,
        });

        // Set doc state - sync binding happens in separate effect after render
        // No flushSync needed since WebSocket sync starts AFTER render
        const relabelled = loadedDoc === docRef.current;

        setDoc(loadedDoc);
        if (relabelled) setDocRelabelTick((tick) => tick + 1);
      } catch (e) {
        if (loadAttemptRef.current !== attempt) return;

        setError(determineErrorType(e));
        console.error('[AppPage] Error loading view:', formatErrorForLogging(e));
      } finally {
        if (loadAttemptRef.current === attempt) loadAttemptRef.current = null;
      }
    },
    [loadView]
  );

  // Load document when viewId changes. Skip if doc already loaded or load in progress
  // to prevent duplicate requests when outline updates trigger effect re-runs.
  useEffect(() => {
    if (!viewId || layout === undefined || layout === ViewLayout.AIChat) return;

    if (isDatabaseContainer(view)) {
      const firstChild = getFirstChildView(view);

      if (firstChild) {
        // Clear current state to avoid rendering stale content while redirecting
        setError(null);
        setDoc(undefined);
        void toView(firstChild.view_id, undefined, true);
        return;
      }

      // If outline doesn't include container children yet, delegate to toView() so it can
      // resolve the first child (may fetch from server).
      setError(null);
      setDoc(undefined);
      void toView(viewId, undefined, true);
      return;
    }

    // Skip if we already have the doc for this viewId or if a load is already in progress
    // This prevents double-loading when `view` dependency changes (e.g., outline updates)
    if (getDocViewId(docRef.current) === viewId || loadAttemptRef.current?.viewId === viewId) {
      return;
    }

    void loadPageDoc(viewId);
  }, [loadPageDoc, viewId, layout, toView, view, getDocViewId]);

  // Recovery: Re-trigger load if doc doesn't match viewId after timeout.
  // Acts as safety net for edge cases where initial load didn't complete.
  useEffect(() => {
    if (!viewId || layout === undefined || layout === ViewLayout.AIChat) return;
    if (isDatabaseContainer(view)) return;

    // Check if doc matches current viewId
    const docMatchesViewId = getDocViewId(doc) === viewId;

    if (docMatchesViewId) return;

    // Only set recovery timer if there's no active load attempt for this viewId
    // This prevents multiple timers from being set when effect re-runs due to other dependencies
    if (loadAttemptRef.current?.viewId === viewId) {
      // Load already in progress for this viewId, don't set another timer
      return;
    }

    // Doc doesn't match and no load in progress - set up a recovery timer.
    // Use 5s delay to give slow networks sufficient time before retrying.
    const recoveryTimer = setTimeout(() => {
      // Check if doc now matches (load completed while timer was pending)
      if (getDocViewId(docRef.current) === viewId) {
        return;
      }

      // Don't fire recovery if a load is currently in-flight for this viewId
      if (loadAttemptRef.current?.viewId === viewId) {
        const elapsed = Date.now() - loadAttemptRef.current.timestamp;

        if (elapsed > 10000) {
          // More than 10 seconds since load started - likely stuck, re-trigger
          void loadPageDoc(viewId);
        }
        // Otherwise, still in-flight — let it finish
      } else if (!loadAttemptRef.current) {
        // No load attempt recorded - trigger one
        void loadPageDoc(viewId);
      }
    }, 5000);

    return () => clearTimeout(recoveryTimer);
  }, [viewId, layout, view, doc, loadPageDoc, getDocViewId]);

  // An AI chat opens here, never through loadView, which records every other open. The mention
  // picker's local candidates count this one too, so a bare @ lifts a chat this tab created as an
  // open, not for 15 minutes as a creation the user has not opened (MEN-WEB-09).
  useEffect(() => {
    if (!workspaceId || !viewId || layout !== ViewLayout.AIChat || !aiEnabled) return;
    recordMentionViewOpened(workspaceId, viewId);
  }, [aiEnabled, layout, viewId, workspaceId]);

  useEffect(() => {
    if (layout === ViewLayout.AIChat) {
      setDoc(undefined);
      setError(null);
      setSyncBound(false);
    }
  }, [layout]);

  // Bind sync AFTER component renders with the doc
  // This ensures WebSocket sync starts only after UI is ready
  useEffect(() => {
    if (!doc || !viewId || syncBound || !bindViewSync) return;

    const docWithMeta = doc as YDocWithMeta;

    const docViewId = docWithMeta.view_id ?? docWithMeta.object_id;

    // Verify doc matches current viewId
    if (docViewId !== viewId) {
      Log.debug('[AppPage] bindViewSync skipped - doc viewId mismatch', {
        docViewId,
        docObjectId: docWithMeta.object_id,
        viewId,
      });
      return;
    }

    if (docWithMeta._syncBound) {
      setSyncBound(true);
      return;
    }

    Log.debug('[AppPage] bindViewSync starting', {
      viewId,
      docViewId,
      docObjectId: docWithMeta.object_id,
    });

    // Bind sync for the document - starts WebSocket sync
    const syncContext = bindViewSync(doc);

    if (syncContext) {
      setSyncBound(true);
      Log.debug('[AppPage] bindViewSync complete', { viewId });
    }
  }, [doc, viewId, syncBound, bindViewSync]);

  useEffect(() => {
    if (!eventEmitter) return;

    const handleCollabDocReset = ({
      objectId,
      viewId: resetViewId,
      doc: nextDoc,
      isExternalRevert,
    }: {
      objectId: string;
      viewId?: string;
      doc: YDoc;
      isExternalRevert?: boolean;
    }) => {
      Log.debug('[Version] AppPage handleCollabDocReset received:', {
        objectId,
        resetViewId,
        isExternalRevert,
        currentViewId: currentViewIdRef.current,
      });
      // Track external reverts so we can show the dialog when user opens the affected view.
      // Database roots are shared across view IDs and rows belong to that aggregate.
      // Their completed restore is announced once by DatabaseRestoreNoticeProvider.
      const collabType = (nextDoc as YDocWithMeta)._collabType;

      if (isExternalRevert && collabType !== Types.Database && collabType !== Types.DatabaseRow) {
        const targetViewId = resetViewId ?? objectId;

        Log.debug('[Version] AppPage adding to pendingExternalReverts:', { targetViewId });
        setPendingExternalReverts((prev) => {
          const next = new Set(prev);

          next.add(targetViewId);
          return next;
        });
      }

      setDoc((currentDoc) => {
        if (!currentDoc || currentDoc.guid !== objectId) {
          return currentDoc;
        }

        const currentDocWithMeta = currentDoc as YDocWithMeta;

        // Guard against cross-view replacements for shared-guid docs (e.g. database layouts).
        const currentDocViewId = currentDocWithMeta.view_id ?? currentDocWithMeta.object_id;

        if (resetViewId && currentDocViewId && currentDocViewId !== resetViewId) {
          return currentDoc;
        }

        if (resetViewId && currentViewIdRef.current && currentViewIdRef.current !== resetViewId) {
          return currentDoc;
        }

        const nextDocWithMeta = nextDoc as YDocWithMeta;

        if (!nextDocWithMeta.object_id) {
          nextDocWithMeta.object_id = currentDocWithMeta.object_id;
        }

        if (!nextDocWithMeta.view_id) {
          nextDocWithMeta.view_id = currentDocWithMeta.view_id ?? currentDocWithMeta.object_id;
        }

        if (nextDocWithMeta._collabType === undefined) {
          nextDocWithMeta._collabType = currentDocWithMeta._collabType;
        }

        nextDocWithMeta._syncBound = true;
        return nextDoc;
      });
    };

    eventEmitter.on(APP_EVENTS.COLLAB_DOC_RESET, handleCollabDocReset);
    return () => {
      eventEmitter.off(APP_EVENTS.COLLAB_DOC_RESET, handleCollabDocReset);
    };
  }, [eventEmitter]);

  const viewMeta: ViewMetaProps | null = useMemo(() => {
    if (view) {
      return {
        name: view.name,
        icon: view.icon || undefined,
        cover: view.extra?.cover || undefined,
        layout: view.layout,
        visibleViewIds: [],
        viewId: view.view_id,
        parentViewId: view.parent_view_id,
        extra: view.extra,
        workspaceId,
      };
    }

    return null;
  }, [view, workspaceId]);

  const handleUploadFile = useCallback(
    (file: File, onProgress?: (progress: number) => void) => {
      if (viewId && uploadFile) {
        return uploadFile(viewId, file, onProgress);
      }

      return Promise.reject();
    },
    [uploadFile, viewId]
  );

  const requestInstance = getAxiosInstance();

  // Check if view is in shareWithMe and determine readonly status.
  // `view` is the merged outline-or-fallback object, so the lock check honors
  // pages opened by direct URL before the outline branch has loaded.
  const isReadOnly = useMemo(() => {
    if (!viewId) return false;
    return getViewReadOnlyStatus(viewId, outline, view, objectPermission);
  }, [viewId, outline, view, objectPermission]);

  const canComment = useMemo(() => {
    if (!viewId) return false;
    return getViewCanCommentStatus(viewId, outline, view, objectPermission);
  }, [objectPermission, outline, view, viewId]);

  const canWrite = useMemo(() => {
    if (!viewId) return false;
    return getViewCanWriteStatus(viewId, outline, view, objectPermission);
  }, [objectPermission, outline, view, viewId]);
  const canShare = objectPermission.can_share;

  // The doc's label is read on every render: a shared database doc can be relabelled in place.
  const docViewId = getDocViewId(doc);

  const viewDom = useMemo(() => {
    // Check if doc belongs to current viewId (handles race condition when doc from old view arrives after navigation)
    const docForCurrentView = doc && docViewId === viewId ? doc : undefined;

    if (layout === ViewLayout.AIChat && !aiEnabled) {
      return <div data-testid='ai-chat-disabled-view' className='h-full w-full' />;
    }

    if (!docForCurrentView && layout === ViewLayout.AIChat && viewId) {
      return (
        <Suspense>
          <AIChat chatId={viewId} onRendered={onRendered} />
        </Suspense>
      );
    }

    if (!docForCurrentView || !viewMeta || !workspaceId) {
      return null;
    }

    if (layout === ViewLayout.Document) {
      const key = `${viewId}:${docForCurrentView.version}`;

      return (
        <Document
          key={key}
          requestInstance={requestInstance}
          workspaceId={workspaceId}
          doc={docForCurrentView}
          readOnly={isReadOnly}
          canComment={canComment}
          canWrite={canWrite}
          canShare={canShare}
          viewMeta={viewMeta}
          navigateToView={toView}
          loadViewMeta={loadViewMeta}
          createRow={createRow}
          appendBreadcrumb={appendBreadcrumb}
          loadView={loadView}
          bindViewSync={bindViewSync}
          onRendered={onRendered}
          updatePage={updatePage}
          addPage={addPage}
          deletePage={deletePage}
          restorePage={operations.restorePage}
          loadTrashViews={operations.loadTrashViews}
          movePage={operations.movePage}
          duplicatePage={operations.duplicatePage}
          openPageModal={openPageModal}
          loadViews={loadViews}
          onWordCountChange={setWordCount}
          uploadFile={handleUploadFile}
          variant={UIVariant.App}
          scheduleDeferredCleanup={scheduleDeferredCleanup}
          getSubscriptions={operations.getSubscriptions}
          getMentionUser={getMentionUser}
          searchMentions={searchMentions}
          eventEmitter={eventEmitter}
          getViewIdFromDatabaseId={operations.getViewIdFromDatabaseId}
          loadDatabaseRelations={loadDatabaseRelations}
          createDatabaseView={operations.createDatabaseView}
          loadDatabasePrompts={aiEnabled ? operations.loadDatabasePrompts : undefined}
          testDatabasePromptConfig={aiEnabled ? operations.testDatabasePromptConfig : undefined}
          checkIfRowDocumentExists={operations.checkIfRowDocumentExists}
          loadRowDocument={operations.loadRowDocument}
          createRowDocument={operations.createRowDocument}
          duplicateRowDocument={operations.duplicateRowDocument}
          updatePageIcon={operations.updatePageIcon}
          updatePageName={operations.updatePageName}
          generateAISummaryForRow={aiEnabled ? operations.generateAISummaryForRow : undefined}
          generateAITranslateForRow={aiEnabled ? operations.generateAITranslateForRow : undefined}
        />
      );
    }

    return (
      <DatabaseView
        key={viewId}
        isRouteView
        requestInstance={requestInstance}
        workspaceId={workspaceId}
        doc={docForCurrentView}
        readOnly={isReadOnly}
        canComment={canComment}
        canWrite={canWrite}
        canShare={canShare}
        viewMeta={viewMeta}
        navigateToView={toView}
        loadViewMeta={loadViewMeta}
        createRow={createRow}
        appendBreadcrumb={appendBreadcrumb}
        loadView={loadView}
        bindViewSync={bindViewSync}
        onRendered={onRendered}
        updatePage={updatePage}
        addPage={addPage}
        deletePage={deletePage}
        restorePage={operations.restorePage}
        loadTrashViews={operations.loadTrashViews}
        movePage={operations.movePage}
        duplicatePage={operations.duplicatePage}
        openPageModal={openPageModal}
        loadViews={loadViews}
        onWordCountChange={setWordCount}
        uploadFile={handleUploadFile}
        variant={UIVariant.App}
        scheduleDeferredCleanup={scheduleDeferredCleanup}
        getSubscriptions={operations.getSubscriptions}
        getMentionUser={getMentionUser}
        searchMentions={searchMentions}
        eventEmitter={eventEmitter}
        getViewIdFromDatabaseId={operations.getViewIdFromDatabaseId}
        loadDatabaseRelations={loadDatabaseRelations}
        createDatabaseView={operations.createDatabaseView}
        loadDatabasePrompts={aiEnabled ? operations.loadDatabasePrompts : undefined}
        testDatabasePromptConfig={aiEnabled ? operations.testDatabasePromptConfig : undefined}
        checkIfRowDocumentExists={operations.checkIfRowDocumentExists}
        loadRowDocument={operations.loadRowDocument}
        createRowDocument={operations.createRowDocument}
        duplicateRowDocument={operations.duplicateRowDocument}
        updatePageIcon={operations.updatePageIcon}
        updatePageName={operations.updatePageName}
        generateAISummaryForRow={aiEnabled ? operations.generateAISummaryForRow : undefined}
        generateAITranslateForRow={aiEnabled ? operations.generateAITranslateForRow : undefined}
      />
    );
  }, [
    doc,
    docViewId,
    layout,
    viewId,
    viewMeta,
    workspaceId,
    requestInstance,
    isReadOnly,
    canComment,
    canWrite,
    canShare,
    toView,
    loadViewMeta,
    createRow,
    appendBreadcrumb,
    loadView,
    bindViewSync,
    onRendered,
    updatePage,
    addPage,
    deletePage,
    openPageModal,
    loadViews,
    setWordCount,
    handleUploadFile,
    scheduleDeferredCleanup,
    aiEnabled,
    operations,
    getMentionUser,
    searchMentions,
    eventEmitter,
    loadDatabaseRelations,
  ]);

  // Keep current view content visible during same-view transitions, but do not
  // show stale content after navigating to a different view.
  const viewDomRef = useRef<{ viewId: string; node: React.ReactNode } | null>(null);

  // Cache the latest non-null viewDom in an effect (not during render)
  // to keep the render function pure per React concurrent mode rules.
  useEffect(() => {
    if (viewDom !== null && viewId) {
      viewDomRef.current = { viewId, node: viewDom };
    }
  }, [viewDom, viewId]);

  // Clear stale content when an error occurs so the error UI shows immediately
  useEffect(() => {
    if (error) {
      viewDomRef.current = null;
    }
  }, [error]);

  // Show current content, or keep previous content visible during transition.
  // The ref was set by a prior committed effect, so reading it here is safe.
  const cachedEntry = viewDomRef.current;
  const cachedViewDom = cachedEntry && cachedEntry.viewId === viewId ? cachedEntry.node : null;
  const displayDom = viewDom ?? cachedViewDom;
  const isTransitioning = viewDom === null && displayDom !== null;

  useEffect(() => {
    if (!viewId || !workspaceId || !currentUser?.uuid) return;
    // Use workspace and user specific key to avoid cross-user/workspace conflicts
    const key = `last_view_id_${workspaceId}_${currentUser.uuid}`;

    localStorage.setItem(key, viewId);
  }, [viewId, workspaceId, currentUser?.uuid]);

  useEffect(() => {
    const handleShareViewsChanged = ({ emails, viewId: id }: { emails: string[]; viewId: string }) => {
      if (id === viewId && emails.includes(currentUser?.email || '')) {
        toast.success('Permission changed');
      }
    };

    if (eventEmitter) {
      eventEmitter.on(APP_EVENTS.SHARE_VIEWS_CHANGED, handleShareViewsChanged);
    }

    return () => {
      if (eventEmitter) {
        eventEmitter.off(APP_EVENTS.SHARE_VIEWS_CHANGED, handleShareViewsChanged);
      }
    };
  }, [eventEmitter, viewId, currentUser?.email]);

  const handleRetry = useCallback(async () => {
    if (!viewId) {
      return Promise.resolve();
    }

    const retryViewId = viewId;

    // If the view is still missing from outline, retry metadata fetch first so viewMeta/layout can recover.
    if (!outlineView && workspaceId) {
      try {
        const fetchedView = await ViewService.get(workspaceId, retryViewId);

        if (fetchedView && fetchedView.view_id === retryViewId && currentViewIdRef.current === retryViewId) {
          setFallbackView(fetchedView);
        }
      } catch (e) {
        console.warn('[AppPage] Retry metadata fetch failed for', retryViewId, e);
      }
    }

    if (currentViewIdRef.current !== retryViewId) {
      return;
    }

    await loadPageDoc(retryViewId);
  }, [viewId, outlineView, workspaceId, loadPageDoc]);

  // Use currentViewIdRef (advanced-use-latest pattern) so this callback is stable
  // across navigations — no viewId dependency needed.
  const handleDismissRevertedDialog = useCallback(() => {
    const currentViewId = currentViewIdRef.current;

    if (!currentViewId) return;
    setPendingExternalReverts((prev) => {
      const next = new Set(prev);

      next.delete(currentViewId);
      return next;
    });
  }, []);

  if (!viewId) return null;
  return (
    <div ref={ref} className={'relative h-full w-full'}>
      {helmet}

      {error ? (
        <RecordNotFound viewId={viewId} error={error} onRetry={handleRetry} />
      ) : (
        <div className={`h-full w-full ${isTransitioning ? 'pointer-events-none opacity-80' : ''}`}>
          {displayDom}
          {(isTransitioning || !displayDom) && (
            <div className='absolute inset-0 z-10 flex items-center justify-center'>
              <LoadingDots />
            </div>
          )}
        </div>
      )}
      {view && <Help />}
      <RevertedDialog open={showRevertedDialog} onDismiss={handleDismissRevertedDialog} />
    </div>
  );
}

export default memo(AppPage);
