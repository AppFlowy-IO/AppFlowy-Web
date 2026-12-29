import CircularProgress from '@mui/material/CircularProgress';
import { forwardRef, memo, useContext, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Element, Transforms } from 'slate';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';

import { getDatabaseLayoutFromBlockType } from '@/application/database-block';
import { DatabaseContextState, useDatabaseContextOptional } from '@/application/database-yjs';
import { type LinkedDatabaseSource, UIVariant, YjsEditorKey, YSharedRoot } from '@/application/types';
import { useEmbeddedVisibleViewIds } from '@/components/database/hooks';
import {
  persistRecoveredDatabaseViewId,
  resolveEmbeddedDatabaseViewId,
} from '@/components/editor/database-block-lifecycle';
import { DatabaseNode, EditorElementProps } from '@/components/editor/editor.type';
import { useEditorContext } from '@/components/editor/EditorContext';
import { Log } from '@/utils/log';

import { TemplateParentContext } from '@/components/database/components/template/TemplateParentContext';
import { DraftDatabaseBlock } from '@/components/database/components/template/DraftDatabaseBlock';
import { DatabaseSources } from './components/DatabaseSources';
import { DatabaseContent } from './components/DatabaseContent';
import { useDatabaseDeletionStatus } from './hooks/useDatabaseDeletionStatus';
import { useDocumentLoader } from './hooks/useDocumentLoader';
import {
  EmbeddedDatabasePermissionsResolver,
  resolveEmbeddedDatabaseCollabId,
} from './hooks/useEmbeddedDatabasePermissions';
import { useResizePositioning } from './hooks/useResizePositioning';
import { useViewMeta } from './hooks/useViewMeta';
import { useViewSelection } from './hooks/useViewSelection';
import {
  getLegacyTabIds,
  getViewIds,
  hasLegacyTabMembership,
  isDatabaseDuplicatePlaceholder,
  isLoadingDatabaseBlock,
  replaceViewIds,
} from './utils/databaseBlockUtils';

type DatabasePlaceholderKind = 'duplicate' | 'loading';

/** What a block shows in place of a database that is not made yet, if anything. */
function getDatabasePlaceholderKind(data: DatabaseNode['data']): DatabasePlaceholderKind | null {
  if (isDatabaseDuplicatePlaceholder(data)) return 'duplicate';
  return isLoadingDatabaseBlock(data) ? 'loading' : null;
}

function DatabasePlaceholder({ kind }: { kind: DatabasePlaceholderKind }) {
  const { t } = useTranslation();

  return (
    <div
      data-testid={kind === 'duplicate' ? 'database-duplicate-placeholder' : 'database-loading-placeholder'}
      className='flex min-h-12 w-full items-center gap-3 rounded border border-line-divider bg-background-primary px-3 text-sm font-medium text-text-secondary'
    >
      <CircularProgress size={16} />
      <span>
        {kind === 'duplicate'
          ? t('document.inlineDatabase.duplicating', 'Duplicating database...')
          : t('document.inlineDatabase.loading', 'Loading database...')}
      </span>
    </div>
  );
}

type DatabaseBlockBodyProps = {
  node: DatabaseNode;
  editor: ReactEditor;
  source?: LinkedDatabaseSource;
  readOnly: boolean;
};

function DatabaseBlockBody({ node, editor, source, readOnly }: DatabaseBlockBodyProps) {
  const data = source ?? node.data;
  const persistedViewIds = getViewIds(data);
  const legacyTabs = hasLegacyTabMembership(data);
  const persistedViewId = persistedViewIds[0] ?? '';
  const parentViewId = typeof node.data?.parent_id === 'string' ? node.data.parent_id : '';
  const databaseId = typeof data.database_id === 'string' ? data.database_id : undefined;
  const preferredLayout = getDatabaseLayoutFromBlockType(node.type);
  const context = useEditorContext();
  const hostDatabase = useDatabaseContextOptional();
  // The host peek shows this block's rows using the embedded database's permissions.
  // A second peek would close the host and unmount this block with it.
  const openRowInHostPeek = hostDatabase?.openRowInHostPeek;
  const workspaceId = context.workspaceId;
  const recoveryKey = parentViewId && databaseId ? `${parentViewId}:${databaseId}` : '';
  const [recoveredView, setRecoveredView] = useState<{ key: string; viewId: string } | null>(null);
  const recoveredViewId = recoveredView?.key === recoveryKey ? recoveredView.viewId : '';
  const persistedRecoveryKeyRef = useRef('');
  const viewId = persistedViewId || recoveredViewId;

  const navigateToView = context?.navigateToView;
  const loadView = context?.loadView;
  const createRow = context?.createRow;
  const bindViewSync = context?.bindViewSync;
  const scheduleDeferredCleanup = context?.scheduleDeferredCleanup;

  const [hasDatabase, setHasDatabase] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Compose focused hooks instead of one monolithic hook
  // 1. Document loading
  const { doc, notFound, noAccess, setNotFound } = useDocumentLoader({
    viewId,
    databaseId,
    loadView,
    bindViewSync,
    scheduleDeferredCleanup,
    eventEmitter: context.eventEmitter,
  });

  const { databaseName, loadViewMeta, viewMeta } = useViewMeta({
    viewId,
    loadViewMeta: context.loadViewMeta,
    includeChildren: legacyTabs,
    ignoreMetaErrors: true,
  });
  const databaseCollabId = resolveEmbeddedDatabaseCollabId(databaseId, doc);
  const blockViewIds = legacyTabs && viewMeta
    ? getLegacyTabIds(viewMeta, databaseId ?? viewMeta.extra?.database_id ?? databaseCollabId)
    : persistedViewIds;
  const allowedViewIds = !blockViewIds.length && recoveredViewId ? [recoveredViewId] : blockViewIds;
  // Saving a partial list would permanently hide the other nested tabs after reconnecting.
  const membershipReady = !legacyTabs || Boolean(viewMeta && (!viewMeta.has_children || viewMeta.children?.length));
  const { visibleViewIds, onViewAdded: onVisibleViewAdded } = useEmbeddedVisibleViewIds({
    allowedViewIds,
  });

  // 3. View selection management
  const { selectedViewId, onChangeView, onViewAddedSelection } = useViewSelection({
    viewId,
    visibleViewIds,
  });

  // 5. Detect when the database page is deleted from (or restored to) trash.
  const deletionStatus = useDatabaseDeletionStatus({
    workspaceId,
    viewId,
    databaseId,
    hasDatabase,
    eventEmitter: context.eventEmitter,
    notFound,
    setNotFound,
  });
  const effectiveDeletionStatus =
    context.variant === UIVariant.Publish && deletionStatus === null ? 'none' : deletionStatus;

  // Combined callback when a view is added
  const onViewAdded = useCallback(
    (newViewId: string) => {
      onVisibleViewAdded(newViewId);
      onViewAddedSelection(newViewId);
    },
    [onVisibleViewAdded, onViewAddedSelection]
  );

  // Track latest valid scroll position to restore if layout shift resets it
  const latestScrollTop = useRef<number>(0);

  useEffect(() => {
    let scrollContainer: HTMLElement | null = null;

    try {
      const domNode = ReactEditor.toDOMNode(editor, editor);

      scrollContainer = domNode.closest('.appflowy-scroll-container');
    } catch {
      // ignore
    }

    if (!scrollContainer) {
      scrollContainer = document.querySelector('.appflowy-scroll-container');
    }

    if (!scrollContainer) return;

    // Initialize with current scroll position if already scrolled
    if (scrollContainer.scrollTop > 0) {
      latestScrollTop.current = scrollContainer.scrollTop;
    }

    const handleScroll = () => {
      if (scrollContainer && scrollContainer.scrollTop > 0) {
        latestScrollTop.current = scrollContainer.scrollTop;
      }
    };

    scrollContainer.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      scrollContainer?.removeEventListener('scroll', handleScroll);
    };
  }, [editor]);

  const handleRendered = useCallback(() => {
    const restore = () => {
      try {
        let scrollContainer: HTMLElement | null = null;

        try {
          const domNode = ReactEditor.toDOMNode(editor, editor);

          scrollContainer = domNode.closest('.appflowy-scroll-container');
        } catch {
          // fallback
        }

        if (!scrollContainer) {
          scrollContainer = document.querySelector('.appflowy-scroll-container');
        }

        // Only restore if scroll position was reset to 0 (or close to 0) and we had a previous scroll
        if (scrollContainer && scrollContainer.scrollTop < 10 && latestScrollTop.current > 50) {
          scrollContainer.scrollTop = latestScrollTop.current;
        }
      } catch {
        // Ignore
      }
    };

    restore();
    // Try next tick in case of layout shifts
    setTimeout(restore, 50);

    // Clear the ref only after attempts to allow future 0-scrolls if valid
    setTimeout(() => {
      latestScrollTop.current = 0;
    }, 1000);
  }, [editor]);

  const handleNavigateToRow = useCallback(
    async (rowId: string) => {
      if (!viewId) return;
      await navigateToView?.(viewId, rowId);
    },
    [navigateToView, viewId]
  );

  /**
   * Callback to update view_ids in the block data when views are added or removed.
   * Similar to Flutter's onViewIdsChanged callback in database_view_widget.dart.
   */
  const handleViewIdsChanged = useCallback(
    (currentViewIds: string[]) => {
      if (readOnly) return false;

      const existingViewIds = getViewIds(data);
      const updatedData = replaceViewIds(data, currentViewIds);
      const nextViewIds = getViewIds(updatedData);

      // Find new view IDs (additions)
      const addedViewIds = nextViewIds.filter((id) => !existingViewIds.includes(id));

      // Find removed view IDs (deletions)
      const removedViewIds = existingViewIds.filter((id) => !nextViewIds.includes(id));
      const orderChanged =
        existingViewIds.length !== nextViewIds.length ||
        existingViewIds.some((viewId, index) => viewId !== nextViewIds[index]);

      // Deleting the last nested tab leaves the same primary ID but still needs an explicit one-tab list.
      if (!orderChanged && !hasLegacyTabMembership(data)) return true;

      Log.debug('[DatabaseBlock] View IDs changed', {
        addedViewIds,
        removedViewIds,
        existingViewIds,
        currentViewIds: nextViewIds,
      });

      // Update the Slate node
      try {
        const path = ReactEditor.findPath(editor, node as unknown as Element);

        const next = source ? {
          ...node.data,
          linked_sources: node.data.linked_sources?.map((entry) =>
            entry === source ? { ...source, view_ids: nextViewIds } : entry),
        } : updatedData;

        Transforms.setNodes(editor, { data: next }, { at: path });
        return true;
      } catch (e) {
        console.error('[DatabaseBlock] Error updating view_ids:', e);
        return false;
      }
    },
    [editor, node, readOnly, data, source]
  );

  useEffect(() => {
    const loadViewMeta = context.loadViewMeta;

    if (persistedViewId || recoveredViewId || !recoveryKey || !databaseId || !loadViewMeta) return;

    let cancelled = false;

    void resolveEmbeddedDatabaseViewId(parentViewId, databaseId, loadViewMeta, preferredLayout)
      .then((resolvedViewId) => {
        if (cancelled || !resolvedViewId) return;

        setRecoveredView({ key: recoveryKey, viewId: resolvedViewId });
      })
      .catch((error) => {
        if (cancelled) return;
        Log.warn('[DatabaseBlock] Failed to recover linked database view id', {
          parentViewId,
          databaseId,
          error,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [context.loadViewMeta, databaseId, parentViewId, persistedViewId, preferredLayout, recoveredViewId, recoveryKey]);

  useEffect(() => {
    // Read-only members render from recovered local state. Editors repair the
    // shared block once so subsequent clients do not need recovery.
    if (readOnly || persistedViewId || !recoveredViewId || persistedRecoveryKeyRef.current === recoveryKey) return;

    let cancelled = false;

    void persistRecoveredDatabaseViewId(recoveredViewId, handleViewIdsChanged, {
      isCancelled: () => cancelled,
    }).then((persisted) => {
      if (cancelled) return;

      if (persisted) {
        persistedRecoveryKeyRef.current = recoveryKey;
        return;
      }

      Log.warn('[DatabaseBlock] Failed to persist recovered database view id', {
        parentViewId,
        databaseId,
        recoveredViewId,
      });
    });

    return () => {
      cancelled = true;
    };
  }, [databaseId, handleViewIdsChanged, parentViewId, persistedViewId, readOnly, recoveredViewId, recoveryKey]);

  const { paddingStart, paddingEnd, width } = useResizePositioning({
    editor,
    node: node as unknown as Element,
  });

  useEffect(() => {
    const sharedRoot = doc?.getMap(YjsEditorKey.data_section) as YSharedRoot;

    if (!sharedRoot) return;

    const setStatus = () => {
      const hasDb = !!sharedRoot.get(YjsEditorKey.database);

      setHasDatabase(hasDb);
    };

    setStatus();
    sharedRoot.observe(setStatus);

    return () => {
      sharedRoot.unobserve(setStatus);
    };
  }, [doc, viewId]);

  return (
      <div
        contentEditable={false}
        ref={containerRef}
        className='container-bg relative my-1 flex w-full select-none flex-col'
      >
        <EmbeddedDatabasePermissionsResolver
          sourceViewId={viewId}
          sourceDatabaseId={databaseCollabId}
          variant={context.variant}
          inheritedReadOnly={readOnly}
          publishCanWrite={context.canWrite}
          publishCanShare={context.canShare}
          permissionOptions={{ allowCachedPermission: !source, eventEmitter: context.eventEmitter }}
        >
          {(databasePermissions, access) => (
            <DatabaseContent
              baseViewId={viewId}
              selectedViewId={selectedViewId}
              hasDatabase={hasDatabase}
              notFound={notFound}
              noAccess={noAccess}
              access={access}
              deletionStatus={effectiveDeletionStatus}
              paddingStart={paddingStart}
              paddingEnd={paddingEnd}
              width={width}
              doc={doc}
              workspaceId={workspaceId}
              createRow={createRow}
              loadView={loadView}
              navigateToView={navigateToView}
              onOpenRowPage={handleNavigateToRow}
              openRowInHostPeek={openRowInHostPeek}
              loadViewMeta={loadViewMeta}
              databaseName={databaseName}
              visibleViewIds={visibleViewIds}
              onChangeView={onChangeView}
              onViewAdded={onViewAdded}
              onRendered={handleRendered}
              onViewIdsChanged={membershipReady ? handleViewIdsChanged : undefined}
              permissionSource={{
                sourceViewId: viewId,
                sourceDatabaseId: databaseCollabId,
                inheritedReadOnly: readOnly,
                variant: context.variant,
              }}
              databaseReadOnly={databasePermissions.readOnly}
              databaseCanWrite={databasePermissions.canWrite}
              canEditMobileCalendar={
                context.canEditMobileCalendar &&
                !!viewMeta &&
                !viewMeta.is_locked &&
                !viewMeta.children?.find((view) => view.view_id === selectedViewId)?.is_locked &&
                !editor.isElementReadOnly(node as unknown as Element)
              }
              databaseCanShare={databasePermissions.canShare}
              // EditorContextState shares common fields with DatabaseContextState but not all
              // The missing fields (databaseDoc, databasePageId, activeViewId, rowMap) are
              // explicitly set by DatabaseContent via baseViewId, selectedViewId, and doc props
              context={context as unknown as DatabaseContextState}
            />
          )}
        </EmbeddedDatabasePermissionsResolver>
      </div>
  );
}

export const DatabaseBlock = memo(
  forwardRef<HTMLDivElement, EditorElementProps<DatabaseNode>>(({ node, children, ...attributes }, ref) => {
    const owner = useContext(TemplateParentContext);
    const { viewId } = useEditorContext();
    const draft = owner?.documentId === viewId ? owner.draft : undefined;
    const placeholderKind = getDatabasePlaceholderKind(node.data);
    const editor = useSlateStatic();
    const readOnly = useReadOnly() || editor.isElementReadOnly(node as unknown as Element);

    if (draft && !placeholderKind) {
      return (
        <div {...attributes} className='relative w-full'>
          <div ref={ref} className='absolute left-0 top-0 h-full w-full caret-transparent'>
            {children}
          </div>
          <div contentEditable={false} className='container-bg relative my-1 flex w-full select-none flex-col'>
            <DraftDatabaseBlock node={node} draft={draft} readOnly={readOnly} />
          </div>
        </div>
      );
    }

    if (placeholderKind) {
      return (
        <div {...attributes} contentEditable={readOnly ? false : undefined} className='relative w-full cursor-pointer'>
          <div ref={ref} className='absolute left-0 top-0 h-full w-full caret-transparent'>
            {children}
          </div>
          <div contentEditable={false} className='container-bg relative my-1 flex w-full select-none flex-col'>
            <DatabasePlaceholder kind={placeholderKind} />
          </div>
        </div>
      );
    }

    return (
      <div {...attributes} contentEditable={readOnly ? false : undefined} className='relative w-full cursor-pointer'>
        <div ref={ref} className='absolute left-0 top-0 h-full w-full caret-transparent'>
          {children}
        </div>
        <DatabaseSources key={node.blockId} node={node} readOnly={readOnly}>
          {(source) => (
            <DatabaseBlockBody
              key={source?.database_id ?? node.data.database_id}
              node={node}
              editor={editor}
              readOnly={readOnly}
              source={source}
            />
          )}
        </DatabaseSources>
      </div>
    );
  }),
  (prevProps, nextProps) => {
    const prevViewIds = getViewIds(prevProps.node.data);
    const nextViewIds = getViewIds(nextProps.node.data);
    const prevDatabaseId = prevProps.node.data.database_id;
    const nextDatabaseId = nextProps.node.data.database_id;
    const prevParentViewId = prevProps.node.data.parent_id;
    const nextParentViewId = nextProps.node.data.parent_id;
    const prevPlaceholderKind = getDatabasePlaceholderKind(prevProps.node.data);
    const nextPlaceholderKind = getDatabasePlaceholderKind(nextProps.node.data);

    return (
      prevProps.node.data.linked_sources === nextProps.node.data.linked_sources &&
      prevDatabaseId === nextDatabaseId &&
      prevParentViewId === nextParentViewId &&
      prevPlaceholderKind === nextPlaceholderKind &&
      hasLegacyTabMembership(prevProps.node.data) === hasLegacyTabMembership(nextProps.node.data) &&
      prevViewIds.length === nextViewIds.length &&
      prevViewIds.every((id, index) => id === nextViewIds[index])
    );
  }
);

export default DatabaseBlock;
