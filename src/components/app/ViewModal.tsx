import { Button, Dialog, Divider, IconButton, Tooltip, Zoom } from '@mui/material';
import { TransitionProps } from '@mui/material/transitions';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { APP_EVENTS } from '@/application/constants';
import { ViewService, WorkspaceService } from '@/application/services/domains';
import { getAxiosInstance } from '@/application/services/js-services/http';
import {
  MentionSearchOptions,
  MentionSearchRequest,
  UIVariant,
  View,
  ViewComponentProps,
  ViewLayout,
  ViewMetaProps,
  YDoc,
  YDocWithMeta,
} from '@/application/types';
import { getFirstChildView, isDatabaseContainer } from '@/application/view-utils';
import { ReactComponent as ArrowDownIcon } from '@/assets/icons/alt_arrow_down.svg';
import { ReactComponent as CloseIcon } from '@/assets/icons/close.svg';
import { ReactComponent as ExpandIcon } from '@/assets/icons/full_screen.svg';
import { findAncestors, findView } from '@/components/_shared/outline/utils';
import SpaceIcon from '@/components/_shared/view-icon/SpaceIcon';
import {
  useAppOperations,
  useAppOutline,
  useCurrentWorkspaceId,
  useEventEmitter,
  useGetMentionUser,
  useLoadDatabaseRelations,
  useLoadViews,
  useOpenPageModal,
  useScheduleDeferredCleanup,
  useSetOpenPageModalEffectiveViewId,
} from '@/components/app/app.hooks';
import {
  PAGE_PREVIEW_WIDTH,
  type PagePreviewOptions,
  ViewPermissionPendingContext,
} from '@/components/app/contexts/AppNavigationContext';
import { useMeetingChatWidth } from '@/components/app/contexts/MeetingChatPeek';
import DatabaseView from '@/components/app/DatabaseView';
import MoreActions from '@/components/app/header/MoreActions';
import { DATABASE_TAB_VIEW_ID_QUERY_PARAM } from '@/components/app/hooks/resolveSidebarSelectedViewId';
import { type SetPanelSearch, usePanelSearch } from '@/components/app/hooks/usePanelSearch';
import {
  INITIAL_VIEW_OBJECT_CAPABILITIES,
  useViewObjectPermission,
} from '@/components/app/hooks/useViewObjectPermission';
import {
  getViewCanCommentStatus,
  getViewCanWriteStatus,
  useViewOperations,
} from '@/components/app/hooks/useViewOperations';
import MovePagePopover from '@/components/app/view-actions/MovePagePopover';
import { RowPeekPending } from '@/components/database/row-peek/RowPeekPending';
import { Document } from '@/components/document';
import RecordNotFound from '@/components/error/RecordNotFound';
import {
  useInlineCommentComposeOptional,
  useInlineCommentPanelOptional,
} from '@/components/inline-comment/InlineCommentContext';
import { useCurrentUser } from '@/components/main/app.hooks';
import { usePresentationEntryEnabled } from '@/components/presentation/feature-flags';
import PresentEntry from '@/components/presentation/PresentEntry';
import { TitleAutoFocusContext } from '@/components/view-meta/TitleAutoFocusContext';
import { cn } from '@/lib/utils';

import ShareButton from 'src/components/app/share/ShareButton';

import { Users } from './header/Users';

const Transition = React.forwardRef(function Transition(
  props: TransitionProps & {
    children: React.ReactElement;
  },
  ref: React.Ref<unknown>
) {
  return <Zoom ref={ref} {...props} />;
});

function ViewModal({ viewId, open, onClose, previewOptions }: {
  viewId?: string; open: boolean; onClose: () => void; previewOptions?: PagePreviewOptions;
}) {
  const presentationEntryEnabled = usePresentationEntryEnabled();
  const workspaceId = useCurrentWorkspaceId();
  const { t } = useTranslation();
  const operations = useAppOperations();
  const {
    toView,
    loadViewMeta,
    createRow,
    loadView,
    bindViewSync,
    updatePage,
    addPage,
    deletePage,
    setWordCount,
    uploadFile,
  } = operations;
  const openPageModal = useOpenPageModal();
  const setOpenPageModalEffectiveViewId = useSetOpenPageModalEffectiveViewId();
  const loadViews = useLoadViews();
  const eventEmitter = useEventEmitter();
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
  const scheduleDeferredCleanup = useScheduleDeferredCleanup();

  const outline = useAppOutline();
  const requestInstance = getAxiosInstance();
  const { getViewReadOnlyStatus } = useViewOperations();
  const isCommentPanelOpen = useInlineCommentPanelOptional()?.isPanelOpen ?? false;
  const hasPendingComment = Boolean(useInlineCommentComposeOptional()?.pendingComment);

  // Document state
  const [doc, setDoc] = useState<{ id: string; doc: YDoc } | undefined>(undefined);
  const [notFound, setNotFound] = useState(false);
  const [syncBound, setSyncBound] = useState(false);
  const loadRequestRevisionRef = useRef(0);

  // Fallback view metadata fetched from server (used when view not in outline yet).
  // Stores the full View (including children/extra) so getFirstChildView can
  // resolve database containers to their first child view.
  const [fallbackMeta, setFallbackMeta] = useState<View | null>(null);

  // Get view from outline
  const outlineView = useMemo(() => {
    if (!outline || !viewId) return undefined;
    return findView(outline, viewId);
  }, [outline, viewId]);

  // A collapsed container can be present in the sidebar before its tabs are loaded.
  const requestedView = outlineView && (!isDatabaseContainer(outlineView) || outlineView.children?.length)
    ? outlineView : fallbackMeta?.view_id === viewId ? fallbackMeta : undefined;
  const primaryTab = getFirstChildView(requestedView);
  const effectiveViewId = primaryTab?.view_id ?? viewId;

  // A database container and the child it mounts are independent permission
  // targets. Report the effective child to AppBusinessLayer, then consume only
  // the capability that was probed and stored for that exact folder view.
  const probedObjectPermission = useViewObjectPermission(effectiveViewId);
  const objectPermission = probedObjectPermission ?? INITIAL_VIEW_OBJECT_CAPABILITIES;
  const canReadEffectiveView = probedObjectPermission?.can_read === true;

  useEffect(() => {
    if (!open || !viewId || !effectiveViewId) return;

    setOpenPageModalEffectiveViewId?.(viewId, effectiveViewId);
    return () => setOpenPageModalEffectiveViewId?.(viewId);
  }, [effectiveViewId, open, setOpenPageModalEffectiveViewId, viewId]);

  // Get effective view from outline
  const effectiveOutlineView = useMemo(() => {
    if (!outline || !effectiveViewId) return undefined;
    return findView(outline, effectiveViewId);
  }, [outline, effectiveViewId]);

  // Fetch fallback metadata when view not in outline
  useEffect(() => {
    if (!open || requestedView || !viewId || !workspaceId) return;

    let cancelled = false;

    ViewService.get(workspaceId, viewId)
      .then((fetchedView) => {
        if (cancelled) return;
        if (fetchedView) setFallbackMeta(fetchedView);
        else setNotFound(true);
      })
      .catch((e) => {
        if (cancelled) return;
        setNotFound(true);
        console.warn('[ViewModal] Failed to fetch view metadata for', viewId, e);
      });

    return () => {
      cancelled = true;
    };
  }, [open, requestedView, viewId, workspaceId]);

  // Load document
  const loadPageDoc = useCallback(
    async (targetViewId: string) => {
      const requestRevision = loadRequestRevisionRef.current + 1;

      loadRequestRevisionRef.current = requestRevision;
      setNotFound(false);
      setDoc(undefined);
      setSyncBound(false);
      try {
        const loadedDoc = await loadView(targetViewId, false, true);

        if (loadRequestRevisionRef.current !== requestRevision) return;
        setDoc({ doc: loadedDoc, id: targetViewId });
      } catch (e) {
        if (loadRequestRevisionRef.current !== requestRevision) return;
        setNotFound(true);
        console.error('[ViewModal] Failed to load document:', e);
      }
    },
    [loadView]
  );

  // Wait for metadata (outline or fallback) before loading the doc.
  // This ensures database containers resolve to their first child view,
  // and the correct layout is known for the page-view API call.
  const resolvedView = primaryTab ? effectiveOutlineView || primaryTab : requestedView;

  // Gate on metadata availability via a boolean so outline updates (e.g. a
  // title edit propagating through the outline tree) don't churn the dep
  // array and re-trigger loadPageDoc — which would setDoc(undefined) and
  // remount the editor mid-keystroke.
  const hasResolvedView = !!resolvedView;

  useEffect(() => {
    if (open && effectiveViewId && hasResolvedView && canReadEffectiveView && doc?.id !== effectiveViewId) {
      void loadPageDoc(effectiveViewId);
    }
  }, [canReadEffectiveView, doc?.id, effectiveViewId, hasResolvedView, loadPageDoc, open]);

  const layout = resolvedView?.layout ?? ViewLayout.Document;

  // Build viewMeta for the View component
  const viewMeta: ViewMetaProps | null = useMemo(() => {
    if (!resolvedView) return null;

    // When we have full outline view, use all properties
    if (effectiveOutlineView) {
      return {
        name: effectiveOutlineView.name,
        icon: effectiveOutlineView.icon || undefined,
        cover: effectiveOutlineView.extra?.cover || undefined,
        layout: effectiveOutlineView.layout,
        visibleViewIds: [],
        viewId: effectiveOutlineView.view_id,
        extra: effectiveOutlineView.extra,
        workspaceId,
      };
    }

    // Fallback: resolvedView is a full View from the server
    return {
      name: resolvedView.name,
      icon: resolvedView.icon || undefined,
      cover: resolvedView.extra?.cover || undefined,
      layout: resolvedView.layout,
      visibleViewIds: [],
      viewId: resolvedView.view_id,
      extra: resolvedView.extra,
      workspaceId,
    };
  }, [resolvedView, effectiveOutlineView, workspaceId]);

  const handleClose = useCallback(() => {
    loadRequestRevisionRef.current += 1;
    setDoc(undefined);
    setSyncBound(false);
    setFallbackMeta(null);
    onClose();
  }, [onClose]);

  // AppBusinessLayer can close this modal directly when permission is
  // revoked, bypassing handleClose. An explicit read denial must also clear
  // the retained document, even before the parent closes the modal. Pending
  // permission checks keep the already authorized document in read-only mode.
  useLayoutEffect(() => {
    if (open && probedObjectPermission?.can_read !== false) return;

    loadRequestRevisionRef.current += 1;
    setDoc(undefined);
    setSyncBound(false);
    setFallbackMeta(null);
    setNotFound(false);
  }, [open, probedObjectPermission?.can_read]);

  useEffect(
    () => () => {
      loadRequestRevisionRef.current += 1;
    },
    []
  );

  useEffect(() => {
    if (!doc || !bindViewSync || syncBound) return;

    const docWithMeta = doc.doc as YDocWithMeta;
    const docViewId = docWithMeta.view_id ?? docWithMeta.object_id;

    if (docViewId !== doc.id) {
      return;
    }

    if (docWithMeta._syncBound) {
      setSyncBound(true);
      return;
    }

    const syncContext = bindViewSync(doc.doc);

    if (syncContext) {
      setSyncBound(true);
    }
  }, [doc, bindViewSync, syncBound]);

  const handleUploadFile = useCallback(
    (file: File, onProgress?: (progress: number) => void) => {
      if (resolvedView && uploadFile) {
        return uploadFile(resolvedView.view_id, file, onProgress);
      }

      return Promise.reject();
    },
    [uploadFile, resolvedView]
  );

  const ref = useRef<HTMLDivElement | null>(null);
  const [movePageOpen, setMovePageOpen] = useState(false);
  const meetingWidth = useMeetingChatWidth();
  const sidePanel = previewOptions?.placement === 'side';
  const [panelSearch, setPanelSearch] = usePanelSearch(previewOptions);

  // New options are another opening, so choosing the same source again returns the keyboard to it.
  useEffect(() => {
    if (!open || !sidePanel || previewOptions?.rowPeek) return;
    const trigger = document.activeElement;
    const panel = ref.current;

    panel?.focus();
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected &&
        (panel?.contains(document.activeElement) || document.activeElement === document.body)) trigger.focus();
    };
  }, [open, previewOptions, sidePanel, viewId]);

  const renderModalTitle = useCallback(() => {
    if (!effectiveViewId) return null;
    const space = findAncestors(outline || [], effectiveViewId)?.find((item) => item.extra?.is_space);

    return (
      <div className={'sticky top-0 z-[10] flex w-full items-center justify-between gap-2 bg-surface-primary px-4 py-4'}>
        <div className={'flex items-center gap-4'}>
          <Tooltip title={t('tooltip.openAsPage')}>
            <IconButton
              size={'small'}
              onClick={async () => {
                await toView(
                  panelSearch.get(DATABASE_TAB_VIEW_ID_QUERY_PARAM) || effectiveViewId,
                  panelSearch.get('r') || undefined
                );
                handleClose();
              }}
            >
              <ExpandIcon className={'h-5 w-5 text-text-primary opacity-80'} />
            </IconButton>
          </Tooltip>
          <Divider orientation={'vertical'} className={'h-4'} />
          {space && ref.current && (
            <MovePagePopover
              viewId={effectiveViewId}
              open={movePageOpen}
              onOpenChange={setMovePageOpen}
              onMoved={() => {
                setMovePageOpen(false);
              }}
            >
              <Button
                size={'small'}
                startIcon={
                  <SpaceIcon
                    bgColor={space.extra?.space_icon_color}
                    value={space.extra?.space_icon || ''}
                    char={space.extra?.space_icon ? undefined : space.name.slice(0, 1)}
                  />
                }
                color={'inherit'}
                className={'justify-start px-1.5'}
                endIcon={<ArrowDownIcon />}
              >
                {space.name}
              </Button>
            </MovePagePopover>
          )}
        </div>

        <div className={'flex items-center gap-4'}>
          <Users viewId={effectiveViewId} />
          {presentationEntryEnabled && resolvedView?.layout === ViewLayout.Document && (
            <PresentEntry viewId={effectiveViewId} />
          )}
          <ShareButton viewId={effectiveViewId} />
          {ref.current && (
            <MoreActions
              menuContentProps={{
                container: ref.current,
                align: 'end',
              }}
              onDeleted={handleClose}
              viewId={effectiveViewId}
              viewMetadata={resolvedView}
            />
          )}

          <Divider orientation={'vertical'} className={'h-4'} />
          <IconButton aria-label={t('button.close')} data-testid={'view-modal-close'} size={'small'} onClick={handleClose}>
            <CloseIcon />
          </IconButton>
        </div>
      </div>
    );
  }, [effectiveViewId, handleClose, movePageOpen, outline, panelSearch, presentationEntryEnabled, resolvedView, t, toView]);

  // Check if view is in shareWithMe and determine readonly status.
  // `resolvedView` includes the server-fetched fallback, so locked pages opened
  // before their outline branch is loaded still flip the editor to read-only.
  const isReadOnly = useMemo(() => {
    if (!effectiveViewId) return false;
    return getViewReadOnlyStatus(effectiveViewId, outline, resolvedView, objectPermission);
  }, [effectiveViewId, getViewReadOnlyStatus, objectPermission, outline, resolvedView]);

  // Comment permission is independent from editability, so a locked or
  // read-and-comment page opened in the modal still offers the comment action.
  const canComment = useMemo(() => {
    if (!effectiveViewId) return false;
    return getViewCanCommentStatus(effectiveViewId, outline, resolvedView, objectPermission);
  }, [effectiveViewId, objectPermission, outline, resolvedView]);

  const canWrite = useMemo(() => {
    if (!effectiveViewId) return false;
    return getViewCanWriteStatus(effectiveViewId, outline, resolvedView, objectPermission);
  }, [effectiveViewId, objectPermission, outline, resolvedView]);
  const canEditMobileCalendar =
    isReadOnly && !!effectiveViewId && canWrite && !getViewReadOnlyStatus(effectiveViewId, outline, resolvedView, objectPermission, 'calendar');
  const canShare = objectPermission.can_share;

  const View = useMemo(() => {
    switch (layout) {
      case ViewLayout.Document:
        return Document;
      case ViewLayout.Grid:
      case ViewLayout.Board:
      case ViewLayout.Calendar:
      case ViewLayout.Chart:
      case ViewLayout.List:
      case ViewLayout.Gallery:
      case ViewLayout.Feed:
      case ViewLayout.Form:
      case ViewLayout.Timeline:
      case ViewLayout.Dashboard:
        return DatabaseView;
      default:
        return null;
    }
  }, [layout]) as React.FC<ViewComponentProps & {
    panelSearch?: URLSearchParams;
    setPanelSearch?: SetPanelSearch;
    onCloseRowPeek?: () => void;
  }>;

  const viewDom = useMemo(() => {
    // A visibility-triggered re-probe temporarily removes the permission entry.
    // Loading still requires confirmed read access above, but unmounting an
    // already loaded editor here would reload PDFs and lose their scroll state.
    if (!open || probedObjectPermission?.can_read === false || !doc || !viewMeta || doc.id !== viewMeta.viewId) return null;
    return (
      <View
        key={previewOptions?.rowId}
        {...(sidePanel && View === DatabaseView && { panelSearch, setPanelSearch })}
        {...(previewOptions?.rowPeek && View === DatabaseView && { onCloseRowPeek: handleClose })}
        requestInstance={requestInstance}
        workspaceId={workspaceId || ''}
        doc={doc.doc}
        readOnly={!canReadEffectiveView || isReadOnly}
        canComment={canReadEffectiveView && canComment}
        canWrite={canReadEffectiveView && canWrite}
        canEditMobileCalendar={canReadEffectiveView && canEditMobileCalendar}
        canShare={canReadEffectiveView && canShare}
        viewMeta={viewMeta}
        navigateToView={toView}
        loadViewMeta={loadViewMeta}
        createRow={createRow}
        loadView={loadView}
        bindViewSync={bindViewSync}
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
        loadDatabasePrompts={operations.loadDatabasePrompts}
        testDatabasePromptConfig={operations.testDatabasePromptConfig}
        checkIfRowDocumentExists={operations.checkIfRowDocumentExists}
        loadRowDocument={operations.loadRowDocument}
        createRowDocument={operations.createRowDocument}
        duplicateRowDocument={operations.duplicateRowDocument}
        updatePageIcon={operations.updatePageIcon}
        updatePageName={operations.updatePageName}
        generateAISummaryForRow={operations.generateAISummaryForRow}
        generateAITranslateForRow={operations.generateAITranslateForRow}
      />
    );
  }, [
    doc,
    previewOptions?.rowId,
    previewOptions?.rowPeek,
    handleClose,
    sidePanel,
    panelSearch,
    setPanelSearch,
    open,
    canReadEffectiveView,
    probedObjectPermission?.can_read,
    viewMeta,
    View,
    requestInstance,
    workspaceId,
    isReadOnly,
    canEditMobileCalendar,
    canComment,
    canWrite,
    canShare,
    toView,
    loadViewMeta,
    createRow,
    loadView,
    bindViewSync,
    updatePage,
    addPage,
    deletePage,
    operations,
    openPageModal,
    loadViews,
    setWordCount,
    handleUploadFile,
    scheduleDeferredCleanup,
    getMentionUser,
    searchMentions,
    eventEmitter,
    loadDatabaseRelations,
  ]);

  const currentUser = useCurrentUser();

  useEffect(() => {
    const handleShareViewsChanged = ({ emails, viewId: id }: { emails: string[]; viewId: string }) => {
      if (id === effectiveViewId && emails.includes(currentUser?.email || '')) {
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
  }, [eventEmitter, effectiveViewId, currentUser?.email]);

  if (previewOptions?.rowPeek && open) {
    const failed = notFound || (hasResolvedView && View !== DatabaseView);

    if (failed || !viewDom) return <RowPeekPending onClose={handleClose} failed={failed} />;
    return (
      <ViewPermissionPendingContext.Provider value={!probedObjectPermission}>
        {viewDom}
      </ViewPermissionPendingContext.Provider>
    );
  }

  const content = <>
    {renderModalTitle()}
    {notFound ? <RecordNotFound viewId={effectiveViewId} /> : (
      <ViewPermissionPendingContext.Provider value={!probedObjectPermission}>
        <div className={'h-full w-full'}>{viewDom}</div>
      </ViewPermissionPendingContext.Provider>
    )}
  </>;

  if (sidePanel && open) {
    return (
      <div
        ref={ref}
        role='complementary'
        aria-label={resolvedView?.name || t('chat.view.placeholder')}
        data-testid='chat-source-panel'
        tabIndex={-1}
        onKeyDown={(event) => {
          // This Escape cancels the text an input method is composing.
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (event.key === 'Escape' && !event.defaultPrevented && event.currentTarget.contains(event.target as Node)) {
            handleClose();
          }
        }}
        style={{ width: PAGE_PREVIEW_WIDTH, right: meetingWidth }}
        className='appflowy-scroll-container appflowy-scroller fixed inset-y-0 right-0 z-40 flex flex-col overflow-auto border-l border-line-border bg-background-primary outline-none max-sm:!w-full'
      >
        {/* The reader is still in the chat, so typing must not rename the source. */}
        <TitleAutoFocusContext.Provider value={false}>{content}</TitleAutoFocusContext.Provider>
      </div>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      fullWidth={true}
      keepMounted={false}
      // Comment controls use viewport coordinates and therefore portal to the
      // body. Relax focus enforcement only while an external comment surface
      // needs focus; otherwise the modal keeps its normal focus boundary.
      disableEnforceFocus={isCommentPanelOpen || hasPendingComment}
      disableRestoreFocus={true}
      disableScrollLock={true}
      disablePortal={false}
      TransitionComponent={Transition}
      sx={meetingWidth ? { '& .MuiDialog-container': { paddingRight: `${meetingWidth}px` } } : undefined}
      PaperProps={{
        ref,
        // Keep the dialog clear of the comments panel while it is open.
        className: cn(
          'max-w-[70vw] appflowy-scroll-container transform relative w-[1188px] flex flex-col h-[80vh] appflowy-scroller',
          isCommentPanelOpen && 'mr-[352px]'
        ),
      }}
    >
      {content}
    </Dialog>
  );
}

export default ViewModal;
