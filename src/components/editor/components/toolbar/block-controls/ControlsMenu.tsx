import { Button, Divider } from '@mui/material';
import { PopoverProps } from '@mui/material/Popover';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Path, Transforms } from 'slate';
import { ReactEditor, useSlateSelector, useSlateStatic } from 'slate-react';

import { prefetchDatabaseBlobDiff } from '@/application/database-blob';
import { DatabaseCopyCancelled } from '@/application/database-block';
import { createLinkedDefaultDatabaseView } from '@/application/database-yjs/creation/create-linked-default-view';
import { createLinkedDatabaseViewForLayout } from '@/application/database-yjs/linked-view-creation';
import { ViewService } from '@/application/services/domains';
import { getAxios, executeAPIRequest, APIResponse } from '@/application/services/js-services/http/core';
import { getView } from '@/application/services/js-services/http/view-api';
import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { BlockType, DatabaseViewLayout, View, ViewLayout } from '@/application/types';
import { getDatabaseIdFromExtra } from '@/application/view-utils';
import { ReactComponent as DeleteIcon } from '@/assets/icons/delete.svg';
import { ReactComponent as DuplicateIcon } from '@/assets/icons/duplicate.svg';
import { ReactComponent as CopyLinkIcon } from '@/assets/icons/link.svg';
import { notify } from '@/components/_shared/notify';
import { Popover } from '@/components/_shared/popover';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { AudioBlockMenu } from '@/components/editor/components/blocks/audio/AudioBlockMenu';
import { CodeMenu } from '@/components/editor/components/blocks/code/CodeMenu';
import {
  createDatabaseDuplicatePlaceholderData,
  createDatabaseNodeData,
} from '@/components/editor/components/blocks/database/utils/databaseBlockUtils';
import { DividerTurnInto } from '@/components/editor/components/blocks/divider/DividerTurnInto';
import { GoogleDriveBlockMenu } from '@/components/editor/components/blocks/google-drive/GoogleDriveBlockMenu';
import { hasUnfinishedImageUpload } from '@/components/editor/components/blocks/image/image-duplication';
import { ImageBlockMenu } from '@/components/editor/components/blocks/image/ImageBlockMenu';
import { imageMenuPaper, ImageMenuRow } from '@/components/editor/components/blocks/image/ImageIcons';
import { BookmarkMenu } from '@/components/editor/components/blocks/link-preview/BookmarkMenu';
import { MathEquationMenu } from '@/components/editor/components/blocks/math-equation/MathEquationMenu';
import { PDFBlockMenu } from '@/components/editor/components/blocks/pdf/PDFBlockMenu';
import { deleteBlocksWithSimpleTable } from '@/components/editor/components/blocks/simple-table/SimpleTable.convert';
import { scrollSimpleTableFromMenu } from '@/components/editor/components/blocks/simple-table/SimpleTable.scroll';
import { SimpleTableBlockControls } from '@/components/editor/components/blocks/simple-table/SimpleTableBlockControls';
import { VideoBlockMenu } from '@/components/editor/components/blocks/video/VideoBlockMenu';
import CalloutTextColor from '@/components/editor/components/toolbar/block-controls/CalloutTextColor';
import {
  OutlineCollapseControl,
  OutlineDepthControl,
} from '@/components/editor/components/toolbar/block-controls/OutlineControls';
import {
  AudioBlockNode,
  LinkPreviewNode,
  VideoBlockNode,
  ImageBlockNode,
  GoogleDriveBlockNode,
  PDFNode,
  CalloutNode,
  CodeNode,
  DatabaseNode,
  MathEquationNode,
  OutlineNode,
} from '@/components/editor/editor.type';
import { useEditorContext, useEditorLocalState } from '@/components/editor/EditorContext';
import {
  captureBlockCreationTarget,
  captureExistingDatabaseBlock,
} from '@/components/editor/utils/block-creation-target';
import { copyBlockLink } from '@/components/editor/utils/copy-block-link';
import { notifyViewCreationError } from '@/components/error/notify-view-creation-error';
import { getErrorMessage } from '@/utils/errors';

import { BlockTurnInto } from './BlockTurnInto';
import { CalloutWritingActions } from './CalloutBlockActions';
import CalloutIconControl from './CalloutIconControl';
import CalloutQuickStyleControl from './CalloutQuickStyleControl';
import Color from './Color';
import {
  assertLinkedDatabaseBlockDuplicateIsSafe,
  findDuplicatedContainerChild,
  getDatabaseLayoutFromBlockType,
  isDatabaseBlockType,
  loadDatabaseDuplicateSourceViews,
} from './databaseDuplicateUtils';
import { duplicateBlockSelection, finalizeDuplicatedBlockData } from './duplicateBlockSelection';
import { useAnchoredViewPrompt } from '@/components/feature-prompts/anchored-view-prompt';
import { useBlockMenuNode } from './useBlockMenuNode';

function getViewNoCache(workspaceId: string, viewId: string, depth: number = 1): Promise<View> {
  const url = `/api/workspace/${workspaceId}/view/${viewId}?depth=${depth}&_t=${Date.now()}`;

  return executeAPIRequest<View>(() => getAxios()?.get<APIResponse<View>>(url));
}

const DUPLICATED_DATABASE_METADATA_ATTEMPTS = 20;
const DUPLICATED_DATABASE_METADATA_INTERVAL_MS = 300;

interface FreshDatabaseView {
  viewId: string;
  databaseId: string;
}

interface FreshDuplicatedContainer {
  container: View;
  primaryViewId: string;
  databaseId: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function pollForDuplicateMetadata<T>(loadMetadata: () => Promise<T | undefined>): Promise<T | undefined> {
  for (let attempt = 0; attempt < DUPLICATED_DATABASE_METADATA_ATTEMPTS; attempt++) {
    const metadata = await loadMetadata();

    if (metadata) {
      return metadata;
    }

    if (attempt < DUPLICATED_DATABASE_METADATA_ATTEMPTS - 1) {
      await sleep(DUPLICATED_DATABASE_METADATA_INTERVAL_MS);
    }
  }

  return undefined;
}

async function findFreshDatabaseViewInContainer(params: {
  workspaceId: string;
  sourceContainerId: string;
  beforeChildIds: Set<string>;
  sourceDatabaseId: string;
}): Promise<FreshDatabaseView | undefined> {
  return pollForDuplicateMetadata(async () => {
    ViewService.invalidateCache(params.workspaceId, params.sourceContainerId);
    const afterContainer = await getViewNoCache(params.workspaceId, params.sourceContainerId, 2);
    const candidate = (afterContainer.children ?? []).find((child) => !params.beforeChildIds.has(child.view_id));

    if (!candidate) {
      return undefined;
    }

    ViewService.invalidateCache(params.workspaceId, candidate.view_id);
    const candidateView = await getViewNoCache(params.workspaceId, candidate.view_id, 1);
    const candidateDatabaseId = getDatabaseIdFromExtra(candidateView);

    // The deep copy must yield a fresh database; keep polling until the new
    // child view reports a database id distinct from the source.
    if (!candidateDatabaseId || candidateDatabaseId === params.sourceDatabaseId) {
      return undefined;
    }

    return {
      viewId: candidate.view_id,
      databaseId: candidateDatabaseId,
    };
  });
}

async function findFreshDuplicatedContainer(params: {
  workspaceId: string;
  parentId: string;
  beforeParentView: View;
  sourceContainerId: string;
  sourceContainerView: View;
  sourceViewId: string;
  sourceDatabaseId: string;
  duplicateCopySuffix: string;
}): Promise<FreshDuplicatedContainer | undefined> {
  return pollForDuplicateMetadata(async () => {
    ViewService.invalidateCache(params.workspaceId, params.parentId);
    const afterParentView = await getViewNoCache(params.workspaceId, params.parentId, 2);

    const candidate = findDuplicatedContainerChild({
      beforeChildren: params.beforeParentView.children,
      afterChildren: afterParentView.children,
      sourceContainerId: params.sourceContainerId,
      duplicatedName: `${params.sourceContainerView.name}${params.duplicateCopySuffix}`,
    });

    if (!candidate) {
      return undefined;
    }

    ViewService.invalidateCache(params.workspaceId, candidate.view_id);
    const candidateContainer = await getViewNoCache(params.workspaceId, candidate.view_id, 2);
    const candidatePrimaryViewId = candidateContainer.children?.[0]?.view_id;
    const candidateDatabaseId = getDatabaseIdFromExtra(candidateContainer);

    // Inline duplication must produce a brand-new container with a new child view
    // and a new database_id. Keep polling until the fresh duplicate is visible.
    if (
      !candidatePrimaryViewId ||
      !candidateDatabaseId ||
      candidatePrimaryViewId === params.sourceViewId ||
      candidateDatabaseId === params.sourceDatabaseId
    ) {
      return undefined;
    }

    return {
      container: candidateContainer,
      primaryViewId: candidatePrimaryViewId,
      databaseId: candidateDatabaseId,
    };
  });
}

function waitForDatabaseBlobSeeds(workspaceId: string, databaseId: string): Promise<void> {
  const timeoutMs = 10000;

  return new Promise((resolve) => {
    let resolved = false;
    const finish = () => {
      if (resolved) return;
      resolved = true;
      window.clearTimeout(timeoutId);
      resolve();
    };

    const timeoutId = window.setTimeout(finish, timeoutMs);

    void prefetchDatabaseBlobDiff(workspaceId, databaseId, {
      reuseSettled: true,
      onSeedsReady: finish,
    })
      .then(finish)
      .catch(finish);
  });
}

const simpleTextBlockTypes = new Set<BlockType>([
  BlockType.Paragraph,
  BlockType.HeadingBlock,
  BlockType.BulletedListBlock,
  BlockType.NumberedListBlock,
  BlockType.QuoteBlock,
  BlockType.TodoListBlock,
  BlockType.ToggleListBlock,
]);

// Flutter's block-action headers for media that still use the shared menu.
// Dedicated media menus supply their own titles; text/structural blocks keep
// their existing actions and header conventions.
const blockMenuTitles: Partial<Record<BlockType, { key: string; fallback: string }>> = {
  [BlockType.Paragraph]: { key: 'chat.input.button.paragraph', fallback: 'Paragraph' },
  [BlockType.CalloutBlock]: { key: 'document.slashMenu.name.callout', fallback: 'Callout' },
  [BlockType.FileBlock]: { key: 'document.slashMenu.name.file', fallback: 'File' },
};

const popoverProps: Partial<PopoverProps> = {
  transformOrigin: {
    vertical: 'center',
    horizontal: 'right',
  },
  anchorOrigin: {
    vertical: 'center',
    horizontal: 'left',
  },
  keepMounted: false,
  disableRestoreFocus: true,
  disableEnforceFocus: true,
};

function selectPathStartSafely(editor: YjsEditor, path: Path) {
  try {
    const [node] = editor.node(path);

    if ('type' in node && node.type === BlockType.SimpleTableBlock) {
      Transforms.deselect(editor);
      return;
    }

    const point = editor.start(path);

    if (!ReactEditor.hasRange(editor, { anchor: point, focus: point })) {
      Transforms.deselect(editor);
      return;
    }

    Transforms.select(editor, point);
    ReactEditor.focus(editor);
  } catch {
    Transforms.deselect(editor);
  }
}

function ControlsMenu({
  open,
  onClose,
  anchorEl,
  divider,
}: {
  divider?: { id: string; fitsLeft: boolean };
  open: boolean;
  onClose: () => void;
  anchorEl: HTMLElement | null;
}) {
  const { selectedBlockIds } = useEditorLocalState();
  const editorContext = useEditorContext();
  const confirmViewCreation = useAnchoredViewPrompt();
  const outline = useContext(AppOutlineContext);
  const creationRef = useRef({ context: editorContext, outline });

  creationRef.current = { context: editorContext, outline };
  const {
    workspaceId,
    loadViewMeta,
    loadView,
    bindViewSync,
    scheduleDeferredCleanup,
    duplicatePage,
    createDatabaseView,
    deletePage,
    updatePage,
  } = editorContext;
  const editor = useSlateStatic() as YjsEditor;
  const onlySingleBlockSelected = selectedBlockIds?.length === 1;
  const selectedBlockId = selectedBlockIds?.[0];
  const node = useBlockMenuNode(selectedBlockId);
  // Never transfer an open menu to a replacement block.
  const dividerChanged = divider && (
    !onlySingleBlockSelected || node?.blockId !== divider.id || node.type !== BlockType.DividerBlock ||
    editor.readOnly || editor.isElementReadOnly(node)
  );
  const [bookmark] = useState(() =>
    onlySingleBlockSelected && node?.type === BlockType.LinkPreview
      ? { id: node.blockId, url: (node as LinkPreviewNode).data.url }
      : undefined
  );
  const bookmarkChanged = bookmark && (
    !onlySingleBlockSelected ||
    node?.blockId !== bookmark.id ||
    node.type !== BlockType.LinkPreview ||
    (node as LinkPreviewNode).data.url !== bookmark.url ||
    editor.isElementReadOnly(node)
  );

  const closeStaleMenu = Boolean(bookmarkChanged || dividerChanged);

  useEffect(() => {
    if (closeStaleMenu) onClose();
  }, [closeStaleMenu, onClose]);

  const duplicateBlocked = useSlateSelector(
    useCallback(
      (current) =>
        (selectedBlockIds ?? []).some((id) => {
          const live = findSlateEntryByBlockId(current, id)?.[0];

          return live && hasUnfinishedImageUpload(current as YjsEditor, live);
        }),
      [selectedBlockIds]
    )
  );
  const isSimpleTable = onlySingleBlockSelected && node?.type === BlockType.SimpleTableBlock;
  const isSimpleTextBlock = !!node && simpleTextBlockTypes.has(node.type);
  const isPageBlock = node?.type === BlockType.SubpageBlock || node?.type === BlockType.LinkedPageBlock;
  const isCallout = node?.type === BlockType.CalloutBlock;
  const hasTextBlockMenu = isSimpleTextBlock || isCallout;
  const menuTitle = onlySingleBlockSelected && node ? blockMenuTitles[node.type] : undefined;

  const { t } = useTranslation();
  const duplicateCopySuffix = useMemo(() => ` (${t('menuAppHeader.pageNameSuffix')})`, [t]);

  const setDatabaseBlockData = useCallback(
    (blockId: string, nextData: DatabaseNode['data']) => {
      if (!finalizeDuplicatedBlockData(editor, blockId, nextData)) {
        throw new Error(t('document.plugins.subPage.errors.failedDuplicatePage'));
      }
    },
    [editor, t]
  );

  const resolveDuplicatedDatabaseBlockData = useCallback(
    async (sourceNode: DatabaseNode, targetBlockId: string): Promise<DatabaseNode['data']> => {
      const target = captureBlockCreationTarget(editor, targetBlockId);
      const parentId = sourceNode.data.parent_id;
      const sourceViewIds = sourceNode.data.view_ids?.length
        ? sourceNode.data.view_ids
        : sourceNode.data.view_id
        ? [sourceNode.data.view_id]
        : [];
      const databaseId = sourceNode.data.database_id;

      if (!parentId || sourceViewIds.length === 0 || !databaseId) {
        throw new Error(t('document.plugins.subPage.errors.failedDuplicateFindView'));
      }

      if (!loadViewMeta || editor.firstBody || editorContext.readOnly || editorContext.canWrite === false) {
        throw new Error(t('document.plugins.subPage.errors.failedDuplicatePage'));
      }

      const firstSourceView = await loadViewMeta(sourceViewIds[0]);

      target.assertCurrent();
      if (!firstSourceView) {
        throw new Error(t('document.plugins.subPage.errors.failedDuplicateFindView'));
      }

      const isLinkedDuplicate = firstSourceView.parent_view_id === parentId;

      if (isLinkedDuplicate) {
        const sourceViews = await loadDatabaseDuplicateSourceViews({
          sourceViewIds,
          firstSourceView,
          loadViewMeta,
        });

        target.assertCurrent();
        // The generic linked-view path below does not copy Form's per-view
        // settings. Reject the entire block before creating any children so a
        // mixed Grid/Form block cannot be partially duplicated or silently
        // lose its Form projection.
        assertLinkedDatabaseBlockDuplicateIsSafe(sourceViews);

        const duplicatedViewIds = await Promise.all(
          sourceViewIds.map(async (_, i) => {
            const sourceView = sourceViews[i];
            const layout = sourceView?.layout ?? getDatabaseLayoutFromBlockType(sourceNode.type);

            if (layout === undefined) {
              throw new Error(t('document.plugins.subPage.errors.failedDuplicateFindView'));
            }

            if (layout === ViewLayout.Dashboard) {
              if (!createDatabaseView) throw new Error('Dashboard duplication is unavailable');
            // The copy of a dashboard keeps the source's widgets, with its own copies of the views they own.
            const { response } = await createLinkedDatabaseViewForLayout(layout, {
              requestViewId: parentId,
              sourceViewId: sourceView?.view_id ?? sourceViewIds[i],
              duplicate: true,
              payload: {
                parent_view_id: parentId,
                database_id: databaseId,
                name: sourceView?.name,
                embedded: true,
              },
              createDatabaseView,
              loadView,
              loadViewMeta,
              updatePage,
              deletePage,
              bindViewSync,
              scheduleDeferredCleanup,
              });

              target.assertCurrent();
              return response.view_id;
            }

            if (!workspaceId || editor.firstBody) throw new Error('Linked Database creation is unavailable');
            const layouts: Partial<Record<ViewLayout, DatabaseViewLayout>> = {
              [ViewLayout.Grid]: DatabaseViewLayout.Grid,
              [ViewLayout.Board]: DatabaseViewLayout.Board,
              [ViewLayout.Calendar]: DatabaseViewLayout.Calendar,
              [ViewLayout.Chart]: DatabaseViewLayout.Chart,
              [ViewLayout.List]: DatabaseViewLayout.List,
              [ViewLayout.Gallery]: DatabaseViewLayout.Gallery,
              [ViewLayout.Feed]: DatabaseViewLayout.Feed,
              [ViewLayout.Form]: DatabaseViewLayout.Form,
              [ViewLayout.Timeline]: DatabaseViewLayout.Timeline,
            };
            const requestedLayout = layouts[layout];
            const assertCurrent = () => {
              const current = creationRef.current;

              target.assertCurrent();
              if (
                current.context.workspaceId !== workspaceId ||
                current.context.viewId !== editorContext.viewId ||
                editor.firstBody
              ) {
                throw new Error('Linked Database creation owner changed');
              }
            };

            if (requestedLayout === undefined) throw new Error('Unsupported Database view layout');
            const response = await createLinkedDefaultDatabaseView({
              workspaceId,
              requestViewId: parentId,
              sourceViewId: sourceView?.view_id ?? sourceViewIds[i],
              layout: requestedLayout,
              payload: { parent_view_id: parentId, database_id: databaseId, name: sourceView?.name, embedded: true },
              loadView,
              bindViewSync,
              scheduleDeferredCleanup,
              assertCurrent,
              findExistingActivation: (id) => captureExistingDatabaseBlock(editor, parentId, databaseId, id),
              activate: async (id) => {
                const ensure = creationRef.current.outline?.ensureViewVisibleInOutline;

                if (!ensure) throw new Error('The sidebar creation owner is unavailable');
                assertCurrent();
                const ancestors = await ensure(id);

                assertCurrent();
                if (ancestors.length === 0) throw new Error('Created view is absent from the sidebar');
              },
            });

            return response.view_id;
          })
        );

        return createDatabaseNodeData({
          parentId,
          viewIds: duplicatedViewIds,
          databaseId,
        });
      }

      if (!workspaceId || !duplicatePage) {
        // duplicatePage is not available in every editor context.
        // Fall back to the shallow block copy without database-specific rewiring.
        return sourceNode.data;
      }

      const sourceContainerId = firstSourceView.parent_view_id;

      if (!sourceContainerId) {
        throw new Error(t('document.plugins.subPage.errors.failedDuplicateFindView'));
      }

      ViewService.invalidateCache(workspaceId, sourceContainerId);
      ViewService.invalidateCache(workspaceId, parentId);

      const duplicateBlobPreSync = async () => {
        await prefetchDatabaseBlobDiff(workspaceId, databaseId, {
          forceFullSync: true,
        });
      };

      // Fetch both views concurrently (single round trip). The source container is
      // a folder view in both cases, so it must resolve; `parentId` is a regular
      // folder view only when the grid is embedded in a normal document — inside a
      // database row page it is an orphan row-document the view API 404s on. Probe
      // it, tolerating failure, to choose the discovery strategy below.
      const [sourceContainerResult, parentResult] = await Promise.allSettled([
        getView(workspaceId, sourceContainerId, 2),
        getView(workspaceId, parentId, 2),
      ]);

      if (sourceContainerResult.status === 'rejected') {
        throw sourceContainerResult.reason;
      }

      target.assertCurrent();
      const sourceContainerView = sourceContainerResult.value;
      const beforeParentView: View | null = parentResult.status === 'fulfilled' ? parentResult.value : null;

      // Row-page case: parentId is an orphan row document the folder API can't see.
      // Duplicate the child database view directly — the server deep-copies the
      // embedded database and registers the new view under the same container — then
      // discover the new view by diffing the (resolvable) source container's children.
      if (!beforeParentView) {
        const beforeContainerChildIds = new Set((sourceContainerView.children ?? []).map((c) => c.view_id));

        await duplicatePage(sourceViewIds[0], {
          databaseCopyConfirmation: { decision: true },
          includeChildren: true,
          suffix: duplicateCopySuffix,
          source: 0,
          afterPreSync: duplicateBlobPreSync,
        });

        const rowPageDuplicate = await findFreshDatabaseViewInContainer({
          workspaceId,
          sourceContainerId,
          beforeChildIds: beforeContainerChildIds,
          sourceDatabaseId: databaseId,
        });

        if (!rowPageDuplicate) {
          throw new Error(t('document.plugins.subPage.errors.failedDuplicatePage'));
        }

        await waitForDatabaseBlobSeeds(workspaceId, rowPageDuplicate.databaseId);

        target.assertCurrent();
        return createDatabaseNodeData({
          parentId,
          viewIds: [rowPageDuplicate.viewId],
          databaseId: rowPageDuplicate.databaseId,
        });
      }

      // Normal-document case (unchanged): duplicate the container under the document
      // and find the freshly created container by diffing the document's children.
      await duplicatePage(sourceContainerId, {
        databaseCopyConfirmation: { decision: true },
        parentViewId: parentId,
        includeChildren: true,
        suffix: duplicateCopySuffix,
        source: 0,
        afterPreSync: duplicateBlobPreSync,
      });

      // The folder duplicate call is async with respect to sidebar/view metadata updates.
      // Poll the refreshed parent view instead of assuming the new child is visible immediately.
      // Use cache-busting (_t param) and depth=2 to ensure fresh, complete children lists.
      const duplicatedContainer = await findFreshDuplicatedContainer({
        workspaceId,
        parentId,
        beforeParentView,
        sourceContainerId,
        sourceContainerView,
        sourceViewId: sourceViewIds[0],
        sourceDatabaseId: databaseId,
        duplicateCopySuffix,
      });

      if (!duplicatedContainer) {
        throw new Error(t('document.plugins.subPage.errors.failedDuplicatePage'));
      }

      await waitForDatabaseBlobSeeds(workspaceId, duplicatedContainer.databaseId);

      target.assertCurrent();
      // Map source view IDs to their index positions within the source container,
      // then select the same positions from the duplicated container. This preserves
      // the block's tab subset (e.g., if the block only shows tabs B and C out of
      // A, B, C, the duplicate will also show only B' and C').
      const duplicatedChildIds = duplicatedContainer.container.children?.map((c) => c.view_id) ?? [];
      const sourceContainerChildIds = sourceContainerView.children?.map((c) => c.view_id) ?? [];
      const mappedViewIds = sourceViewIds
        .map((id) => sourceContainerChildIds.indexOf(id))
        .filter((i) => i >= 0 && i < duplicatedChildIds.length)
        .map((i) => duplicatedChildIds[i]);

      const allDuplicatedViewIds =
        mappedViewIds.length > 0
          ? mappedViewIds
          : duplicatedChildIds.length > 0
          ? duplicatedChildIds.slice(0, sourceViewIds.length)
          : [duplicatedContainer.primaryViewId];

      return createDatabaseNodeData({
        parentId,
        viewIds: allDuplicatedViewIds,
        databaseId: duplicatedContainer.databaseId,
      });
    },
    [
      editor,
      editorContext.viewId,
      editorContext.readOnly,
      editorContext.canWrite,
      bindViewSync,
      duplicateCopySuffix,
      createDatabaseView,
      deletePage,
      duplicatePage,
      loadView,
      loadViewMeta,
      scheduleDeferredCleanup,
      t,
      updatePage,
      workspaceId,
    ]
  );

  const duplicateSelectedBlocks = useCallback(async () => {
    const includesDatabase = selectedBlockIds?.some((id) => {
      const source = findSlateEntryByBlockId(editor, id)?.[0];

      return source && isDatabaseBlockType(source.type as BlockType);
    });

    if (includesDatabase && !(await confirmViewCreation())) return;
    const duplicated = await duplicateBlockSelection(
      editor,
      selectedBlockIds ?? [],
      editorContext,
      (source) => isDatabaseBlockType(source.type as BlockType)
        ? createDatabaseDuplicatePlaceholderData((source as DatabaseNode).data.parent_id)
        : undefined,
      includesDatabase ? { decision: true } : undefined
    );
    const newBlockIds = duplicated.map(({ blockId }) => blockId);
    let hasDatabaseBlock = false;

    for (const { source: selectedNode, blockId: newBlockId } of duplicated) {
      const isDatabaseBlock = isDatabaseBlockType(selectedNode.type as BlockType);

      if (isDatabaseBlock) {
        hasDatabaseBlock = true;

        try {
          const nextDatabaseBlockData = await resolveDuplicatedDatabaseBlockData(
            selectedNode as DatabaseNode,
            newBlockId
          );

          setDatabaseBlockData(newBlockId, nextDatabaseBlockData);
        } catch (error) {
          if (YjsEditor.connected(editor) && !editor.readOnly) {
            for (const id of newBlockIds) {
              CustomEditor.deleteBlock(editor, id);
            }
          }

          throw error;
        }
      }
    }

    if (hasDatabaseBlock) {
      notify.success(t('button.duplicateSuccessfully'));
    }

    if (hasDatabaseBlock) {
      Transforms.deselect(editor);
      return;
    }

    const entry = findSlateEntryByBlockId(editor, newBlockIds[0]);

    if (entry) {
      selectPathStartSafely(editor, entry[1]);
    }
  }, [confirmViewCreation, editor, editorContext, resolveDuplicatedDatabaseBlockData, selectedBlockIds, setDatabaseBlockData, t]);

  const options = useMemo(() => {
    return [
      {
        key: 'delete',
        content: t('button.delete'),
        icon: <DeleteIcon />,
        onClick: () => {
          const blockIds = selectedBlockIds ?? [];

          if (
            blockIds.some((blockId) => findSlateEntryByBlockId(editor, blockId)?.[0].type === BlockType.SimpleTableBlock)
          ) {
            deleteBlocksWithSimpleTable(editor, blockIds);
          } else {
            blockIds.forEach((blockId) => CustomEditor.deleteBlock(editor, blockId));
          }
        },
      },
      {
        key: 'duplicate',
        content: t('button.duplicate'),
        icon: <DuplicateIcon />,
        onClick: duplicateSelectedBlocks,
      },
      onlySingleBlockSelected && {
        key: 'copyLinkToBlock',
        content: t('document.plugins.optionAction.copyLinkToBlock'),
        icon: <CopyLinkIcon />,
        onClick: async () => {
          const blockId = selectedBlockIds?.[0];

          await copyBlockLink(editorContext.workspaceId, editorContext.viewId, blockId);
        },
      },
    ].filter(Boolean) as {
      key: string;
      content: string;
      icon: JSX.Element;
      onClick: () => void | Promise<void>;
    }[];
  }, [t, duplicateSelectedBlocks, selectedBlockIds, onlySingleBlockSelected, editor, editorContext.workspaceId, editorContext.viewId]);

  if (closeStaleMenu) return null;

  if (open && onlySingleBlockSelected && node?.type === BlockType.CodeBlock && anchorEl) {
    return (
      <CodeMenu
        node={node as CodeNode}
        anchorEl={anchorEl}
        onClose={onClose}
        anchorOrigin={popoverProps.anchorOrigin}
        transformOrigin={popoverProps.transformOrigin}
      />
    );
  }

  if (onlySingleBlockSelected && node?.type === BlockType.AudioBlock && anchorEl && open) {
    return <AudioBlockMenu node={node as AudioBlockNode} anchorEl={anchorEl} onClose={onClose}
      anchorOrigin={popoverProps.anchorOrigin} transformOrigin={popoverProps.transformOrigin} />;
  }

  if (onlySingleBlockSelected && node?.type === BlockType.LinkPreview && anchorEl && open) {
    return (
      <BookmarkMenu
        node={node as LinkPreviewNode}
        anchorEl={anchorEl}
        onClose={onClose}
        anchorOrigin={popoverProps.anchorOrigin}
        transformOrigin={popoverProps.transformOrigin}
      />
    );
  }

  if (onlySingleBlockSelected && node?.type === BlockType.ImageBlock && anchorEl && open) {
    return (
      <ImageBlockMenu
        node={node as ImageBlockNode}
        anchorEl={anchorEl}
        onClose={onClose}
        anchorOrigin={popoverProps.anchorOrigin}
        transformOrigin={popoverProps.transformOrigin}
      />
    );
  }

  if (onlySingleBlockSelected && node?.type === BlockType.VideoBlock && anchorEl && open) {
    return (
      <VideoBlockMenu
        node={node as VideoBlockNode}
        anchorEl={anchorEl}
        onClose={onClose}
        anchorOrigin={popoverProps.anchorOrigin}
        transformOrigin={popoverProps.transformOrigin}
      />
    );
  }

  if (onlySingleBlockSelected && node?.type === BlockType.GoogleDriveBlock && anchorEl && open) {
    return (
      <GoogleDriveBlockMenu
        node={node as GoogleDriveBlockNode}
        anchorEl={anchorEl}
        onClose={onClose}
        anchorOrigin={popoverProps.anchorOrigin}
        transformOrigin={popoverProps.transformOrigin}
      />
    );
  }

  if (onlySingleBlockSelected && node?.type === BlockType.PDFBlock && anchorEl && open) {
    return (
      <PDFBlockMenu
        node={node as PDFNode}
        anchorEl={anchorEl}
        onClose={onClose}
        anchorOrigin={popoverProps.anchorOrigin}
        transformOrigin={popoverProps.transformOrigin}
      />
    );
  }

  if (onlySingleBlockSelected && node?.type === BlockType.EquationBlock && anchorEl && open) {
    return (
      <MathEquationMenu
        node={node as MathEquationNode}
        anchorEl={anchorEl}
        onClose={onClose}
        anchorOrigin={popoverProps.anchorOrigin}
        transformOrigin={popoverProps.transformOrigin}
      />
    );
  }

  if (divider && node && anchorEl) {
    return (
      <Popover
        {...popoverProps}
        open={open}
        onClose={onClose}
        anchorEl={anchorEl}
        anchorOrigin={{ vertical: -4, horizontal: divider.fitsLeft ? -32 : 32 }}
        transformOrigin={{ vertical: 'top', horizontal: divider.fitsLeft ? 'right' : 'left' }}
        PaperProps={imageMenuPaper}
      >
        <div data-testid='controls-menu' className='w-[240px] max-w-[calc(100vw-32px)] p-2'>
          <div className='px-2 py-1.5 text-xs font-medium leading-[18px] text-text-tertiary'>
            {t('document.slashMenu.name.divider')}
          </div>
          {options.map(({ key, content, onClick }) => (
            <ImageMenuRow
              key={key}
              data-testid={key}
              icon={key === 'delete' ? 'delete' : key === 'duplicate' ? 'duplicate' : 'link'}
              danger={key === 'delete'}
              onClick={() => {
                onClose();
                void Promise.resolve(onClick()).catch((error) => notify.error(getErrorMessage(error)));
              }}
            >
              {content}
            </ImageMenuRow>
          ))}
          <DividerTurnInto blockId={node.blockId} onClose={onClose} />
        </div>
      </Popover>
    );
  }

  return (
    <Popover
      anchorEl={anchorEl}
      onClose={() => {
        const path = selectedBlockId ? findSlateEntryByBlockId(editor, selectedBlockId)?.[1] : undefined;

        if (path) {
          window.getSelection()?.removeAllRanges();
          selectPathStartSafely(editor, path);
        }

        onClose();
      }}
      open={open}
      onWheel={
        isSimpleTable
          ? (event) => {
              const entry = findSlateEntryByBlockId(editor, selectedBlockIds?.[0] ?? '');

              if (entry) scrollSimpleTableFromMenu(event, ReactEditor.toDOMNode(editor, entry[0]));
            }
          : undefined
      }
      {...popoverProps}
      PaperProps={{
        ...popoverProps.PaperProps,
        className: `block-controls-menu-paper${hasTextBlockMenu ? ' text-block-menu-paper' : ''}`,
      }}
    >
      <div
        data-testid='controls-menu'
        className={`block-controls-menu flex w-[238px] flex-col p-2 ${hasTextBlockMenu ? 'text-block-menu' : ''} ${
          isSimpleTable ? 'simple-table-block-menu' : ''
        } ${isCallout ? 'callout-block-menu' : ''}`}
      >
        {menuTitle && (
          <div className='px-2 py-1.5 text-xs font-medium leading-[18px] tracking-[0.1px] text-text-tertiary'>
            {t(menuTitle.key, { defaultValue: menuTitle.fallback })}
          </div>
        )}
        {options.map((option) => {
          return (
            <Button
              data-testid={option.key}
              key={option.key}
              disabled={option.key === 'duplicate' && duplicateBlocked}
              startIcon={option.icon}
              size={'small'}
              color={'inherit'}
              className='justify-start'
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                onClose();
                Promise.resolve(option.onClick()).catch((error) => {
                  if (error instanceof DatabaseCopyCancelled) return;
                  notifyViewCreationError(
                    error,
                    t,
                    getErrorMessage(error, t('document.plugins.subPage.errors.failedDuplicatePage'))
                  );
                });
              }}
            >
              {option.content}
            </Button>
          );
        })}

        {onlySingleBlockSelected && node && <BlockTurnInto key={node.blockId} node={node} onClose={onClose} />}

        {isSimpleTable && selectedBlockId ? (
          <SimpleTableBlockControls key={selectedBlockId} blockId={selectedBlockId} onClose={onClose} />
        ) : null}

        {(isSimpleTextBlock || (isPageBlock && onlySingleBlockSelected)) && node && (
          <>
            <Divider className='my-2' />
            <Color node={node} onSelectColor={onClose} />
          </>
        )}

        {node?.type === BlockType.OutlineBlock && onlySingleBlockSelected && (
          <>
            <Divider className='my-2' />
            <OutlineCollapseControl node={node as OutlineNode} onToggle={onClose} />
            <OutlineDepthControl node={node as OutlineNode} onClose={onClose} />
            <Color node={node} onSelectColor={onClose} />
          </>
        )}

        {node?.type === BlockType.CalloutBlock && onlySingleBlockSelected && (
          <>
            <Divider className='my-2' />
            <CalloutQuickStyleControl node={node as CalloutNode} onSelectStyle={onClose} />
            <CalloutIconControl node={node as CalloutNode} onSelectIcon={onClose} />
            <CalloutTextColor node={node as CalloutNode} onSelectColor={onClose} />
            <Color node={node} onSelectColor={onClose} />
            <CalloutWritingActions node={node as CalloutNode} onClose={onClose} />
          </>
        )}
      </div>
    </Popover>
  );
}

export default ControlsMenu;
