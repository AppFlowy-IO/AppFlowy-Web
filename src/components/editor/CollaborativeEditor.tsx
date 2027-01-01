import { debounce } from 'lodash-es';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createEditor, Descendant, Editor, Element as SlateElement, Node, Operation } from 'slate';
import { ReactEditor, Slate, withReact } from 'slate-react';
import * as Y from 'yjs';

import { isDatabaseBlockType } from '@/application/database-block';
import type { FirstBodyOwner } from '@/application/row-document/first-body-owner';
import { CustomEditor } from '@/application/slate-yjs/command';
import { withYHistory } from '@/application/slate-yjs/plugins/withHistory';
import { withYjs, YjsEditor } from '@/application/slate-yjs/plugins/withYjs';
import { ensureValidSelection } from '@/application/slate-yjs/utils/transformSelection';
import { CollabOrigin, YDoc } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import { useAudioUploadAccount } from '@/components/editor/components/blocks/audio/audio-upload-ownership';
import { DockableOutline } from '@/components/editor/components/blocks/outline/DockableOutline';
import { OutlineNavigationProvider } from '@/components/editor/components/blocks/outline/OutlineNavigation';
import { useVideoUploadAccount } from '@/components/editor/components/blocks/video/video-upload-ownership';
import { FindReplaceProvider } from '@/components/editor/components/find-replace/FindReplaceContext';
import { createDatabaseBlockDeletionTracker } from '@/components/editor/database-block-lifecycle';
import EditorEditable from '@/components/editor/Editable';
import { useEditorContext } from '@/components/editor/EditorContext';
import { useEditorPreviewId } from '@/components/editor/EditorPreviewContext';
import { withPlugins } from '@/components/editor/plugins';
import { clipboardFormatKey } from '@/components/editor/plugins/withCopy';
import { withRemoteSelection } from '@/components/editor/plugins/withRemoteSelection';
import { observeSubpageLifecycle } from '@/components/editor/subpage/subpage-lifecycle';
import { cancelPendingDatabaseBlocks } from '@/components/editor/utils/loading-database-block';
import { useInlineCommentEditorRegistration } from '@/components/inline-comment/editor/useInlineCommentEditorRegistration';
import { useInlineCommentEditorBridgeOptional } from '@/components/inline-comment/InlineCommentContext';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { getErrorMessage } from '@/utils/errors';
import { Log } from '@/utils/log';
import { isDevelopmentOrTestEnvironment } from '@/utils/runtime-config';
import { getTextCount } from '@/utils/word';

// Patch ReactEditor.hasDOMNode to handle "Cannot resolve a DOM node" errors
// gracefully. During page transitions the editor state can be temporarily out
// of sync with the DOM (e.g., editor.connect() populates children before the
// Editable component re-renders). When this happens, hasDOMNode should return
// false instead of throwing, so that event handlers simply ignore the event.
{
  const originalHasDOMNode = ReactEditor.hasDOMNode;

  ReactEditor.hasDOMNode = (editor, target, options) => {
    try {
      return originalHasDOMNode(editor, target, options);
    } catch (error) {
      if (error instanceof Error && error.message.includes('Cannot resolve a DOM node')) {
        return false;
      }

      throw error;
    }
  };
}

const defaultInitialValue: Descendant[] = [];
const DATABASE_VIEW_DELETION_GRACE_MS = 1500;

type DatabaseBlockInfo = {
  blockId: string;
  parentId: string;
  viewIds: string[];
};

function isDatabaseBlockNode(node: Node): boolean {
  return SlateElement.isElement(node) && isDatabaseBlockType((node as unknown as { type?: unknown }).type);
}

function isDatabaseBlockLifecycleOperation(editor: YjsEditor, op: Operation): boolean {
  if (op.type === 'insert_node' || op.type === 'remove_node') {
    return isDatabaseBlockNode(op.node);
  }

  if (op.type !== 'set_node') return false;
  if (!('data' in op.properties) && !('data' in op.newProperties)) return false;

  try {
    const node = Node.get(editor, op.path);

    return isDatabaseBlockNode(node);
  } catch {
    return false;
  }
}

function CollaborativeEditor({
  doc,
  firstBody,
  dockableOutline = false,
  onEditorConnected,
  onSelectionChange,
}: {
  doc: YDoc;
  firstBody?: FirstBodyOwner;
  dockableOutline?: boolean;
  onEditorConnected?: (editor: YjsEditor) => void;
  onSelectionChange?: (editor: YjsEditor) => void;
}) {
  const context = useEditorContext();
  const uploadAccount = useAuthenticatedUserIdOptional();
  const contextRef = useRef(context);

  contextRef.current = context;
  const previewId = useEditorPreviewId();
  const inlineCommentBridge = useInlineCommentEditorBridgeOptional();
  const inlineComments = previewId ? null : inlineCommentBridge;
  const readSummary = context.readSummary;
  const onRendered = context.onRendered;
  const uploadFile = context.uploadFile;
  const readOnly = context.readOnly;
  const canComment = context.canComment ?? false;
  const canWrite = context.canWrite ?? !readOnly;
  const viewId = context.viewId;
  const onWordCountChange = context.onWordCountChange;
  const [contentClock, setClock] = useState(0);
  const databaseBlocksRef = useRef<Map<string, DatabaseBlockInfo>>(new Map());
  const pendingDatabaseViewDeletionRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const onContentChange = useCallback(
    (content: Descendant[]) => {
      const wordCount = getTextCount(content);

      onWordCountChange?.(viewId, wordCount);
      setClock((prev) => prev + 1);
      onRendered?.();
    },
    [onWordCountChange, viewId, onRendered]
  );

  const debounceCalculateWordCount = useMemo(() => {
    return debounce((editor) => {
      const wordCount = getTextCount(editor.children);

      onWordCountChange?.(viewId, wordCount);
    }, 300);
  }, [onWordCountChange, viewId]);

  const collectDatabaseBlocks = useCallback((editor: YjsEditor) => {
    const currentBlocks = new Map<string, DatabaseBlockInfo>();

    for (const [node] of Editor.nodes(editor, {
      at: [],
      match: isDatabaseBlockNode,
    })) {
      const element = node as unknown as {
        blockId?: string;
        data?: { parent_id?: string; view_ids?: unknown; view_id?: unknown };
        type?: unknown;
      };

      const blockId = element.blockId;

      if (!blockId) continue;

      const data = element.data ?? {};
      const parentId = typeof data.parent_id === 'string' ? data.parent_id : '';
      const viewIds = Array.isArray(data.view_ids)
        ? data.view_ids.filter((id): id is string => typeof id === 'string')
        : typeof data.view_id === 'string'
        ? [data.view_id]
        : [];

      if (viewIds.length === 0) continue;

      currentBlocks.set(blockId, { blockId, parentId, viewIds });
    }

    return currentBlocks;
  }, []);

  const handleSelectionChange = useCallback(
    (editor: YjsEditor) => {
      onSelectionChange?.(editor);

      debounceCalculateWordCount(editor);
    },
    [onSelectionChange, debounceCalculateWordCount]
  );
  // Keep the editor and its history across profile changes, while selection
  // updates use the current awareness callback rather than its initial avatar.
  const selectionChangeRef = useRef(handleSelectionChange);

  useLayoutEffect(() => {
    selectionChangeRef.current = handleSelectionChange;
  }, [handleSelectionChange]);

  const retainedEditor = useRef<YjsEditor>();
  const editor = useMemo(
    () => {
      // The detached row-page owner already rebound this mounted editor after
      // replaying staged input. Preserve its DOM and selection across handoff.
      if (retainedEditor.current?.sharedRoot.doc === doc) return retainedEditor.current;
      const next = withPlugins(
        withReact(
          withYHistory(
            withYjs(createEditor(), doc, {
              firstBody,
              readOnly,
              localOrigin: CollabOrigin.Local,
              readSummary,
              onContentChange,
              uploadFile,
              id: viewId,
              onSelectionChange: (editor) => selectionChangeRef.current(editor),
            })
          ),
          clipboardFormatKey
        ),
        () => contextRef.current
      ) as YjsEditor;

      retainedEditor.current = withRemoteSelection(next);
      return next;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [viewId, doc]
  );

  // A dropped file starts uploading before its block has mounted.
  useAudioUploadAccount(editor, uploadAccount);
  useVideoUploadAccount(editor, uploadAccount);

  const databaseDeletionTracker = useMemo(() => createDatabaseBlockDeletionTracker(
    () => ({
      ...contextRef.current,
      // Pending requests belong to this editor, even after navigation swaps context.
      readOnly: contextRef.current.readOnly || !YjsEditor.connected(editor),
    }),
    (viewId) => Array.from(collectDatabaseBlocks(editor).values()).some((info) => info.viewIds.includes(viewId)),
    (viewId, error) => Log.error('[CollaborativeEditor] Failed to reconcile database deletion', { viewId, error })
  ), [collectDatabaseBlocks, editor]);

  const handleDatabaseBlockLifecycle = useCallback(
    (editor: YjsEditor) => {
      if (!YjsEditor.connected(editor)) return;
      if (editor.interceptLocalChange) return;

      // Avoid scanning the whole document on every keystroke. Only react to operations that can
      // affect database block presence or database view references.
      const hasDatabaseBlockOps = editor.operations.some((op) => {
        return isDatabaseBlockLifecycleOperation(editor, op);
      });

      if (!hasDatabaseBlockOps) return;

      const previousBlocks = databaseBlocksRef.current;
      const currentBlocks = collectDatabaseBlocks(editor);

      // Collect all child view IDs that are still referenced by current blocks
      const referencedViewIds = new Set<string>();

      for (const info of currentBlocks.values()) {
        for (const viewId of info.viewIds) {
          referencedViewIds.add(viewId);
        }
      }

      databaseBlocksRef.current = currentBlocks;

      // Cancel pending deletions if the view is re-referenced (e.g., undo)
      for (const childViewId of Array.from(pendingDatabaseViewDeletionRef.current.keys())) {
        if (!referencedViewIds.has(childViewId)) continue;

        const timeoutId = pendingDatabaseViewDeletionRef.current.get(childViewId);

        if (!timeoutId) continue;

        clearTimeout(timeoutId);
        pendingDatabaseViewDeletionRef.current.delete(childViewId);
      }

      databaseDeletionTracker.restoreReferencedViews(referencedViewIds);

      const removedBlocks = Array.from(previousBlocks.values()).filter((info) => !currentBlocks.has(info.blockId));

      if (removedBlocks.length === 0) return;

      for (const removed of removedBlocks) {
        // viewIds contains child database views (Grid/Board/Calendar); we need to find their parent (the container)
        const firstViewId = removed.viewIds[0];

        if (!firstViewId) continue;
        if (pendingDatabaseViewDeletionRef.current.has(firstViewId)) continue;

        const timeoutId = setTimeout(async () => {
          pendingDatabaseViewDeletionRef.current.delete(firstViewId);

          // Check again that this view is not referenced by any current blocks
          const latestBlocks = databaseBlocksRef.current;
          const stillReferenced = Array.from(latestBlocks.values()).some((info) => info.viewIds.includes(firstViewId));

          if (stillReferenced) return;

          await databaseDeletionTracker.reconcile(firstViewId);
        }, DATABASE_VIEW_DELETION_GRACE_MS);

        pendingDatabaseViewDeletionRef.current.set(firstViewId, timeoutId);
      }
    },
    [collectDatabaseBlocks, databaseDeletionTracker]
  );

  // Keep the editor instance stable across capability probes while making its
  // imperative permission guards follow the latest canonical permission. A
  // newly mounted cached document may start in the safe read-only fallback and
  // become writable once the permission request resolves.
  useLayoutEffect(() => {
    if (editor) {
      editor.readOnly = readOnly;
    }
  }, [editor, readOnly]);

  const handleSlateChange = useCallback(() => {
    ensureValidSelection(editor);
    handleDatabaseBlockLifecycle(editor);
    inlineComments?.handleEditorChange(editor);
  }, [editor, handleDatabaseBlockLifecycle, inlineComments]);

  const [, setIsConnected] = useState(false);

  useEffect(() => {
    inlineComments?.updateEditorAccess(editor, {
      canComment,
      canWrite,
      readOnly,
      viewId,
    });
  }, [canComment, canWrite, editor, inlineComments, readOnly, viewId]);

  // A wholesale content swap (the doc arriving after connect, a version reset)
  // bumps the content clock without emitting Slate operations, so the comment
  // anchors have to be rescanned from the new children.
  useEffect(() => {
    if (!editor) return;

    inlineComments?.refreshAnchors(editor);
  }, [contentClock, editor, inlineComments]);

  useInlineCommentEditorRegistration(editor, inlineComments, {
    canComment,
    canWrite,
    readOnly,
    viewId,
  });

  useEffect(() => {
    if (!editor) return;

    editor.connect();
    const stopSubpages = observeSubpageLifecycle(editor, () => contextRef.current, (error) => notify.error(getErrorMessage(error)));

    setIsConnected(true);
    onEditorConnected?.(editor);
    databaseBlocksRef.current = collectDatabaseBlocks(editor);
    const pendingDatabaseViewDeletion = pendingDatabaseViewDeletionRef.current;

    // Expose editor and doc for E2E testing in development/test mode
    const isE2ETest = !previewId && (
      isDevelopmentOrTestEnvironment() || (typeof window !== 'undefined' && 'Cypress' in window)
    );

    if (isE2ETest) {
      const testWindow = window as Window & {
        __TEST_EDITOR__?: YjsEditor;
        __TEST_EDITORS__?: Record<string, YjsEditor | undefined>;
        __TEST_CUSTOM_EDITOR__?: typeof CustomEditor;
        __TEST_DOC__?: Y.Doc;
        Y?: typeof Y;
      };

      testWindow.__TEST_EDITOR__ = editor;
      testWindow.__TEST_EDITORS__ = testWindow.__TEST_EDITORS__ ?? {};
      testWindow.__TEST_EDITORS__[viewId] = editor;
      testWindow.__TEST_CUSTOM_EDITOR__ = CustomEditor;
      testWindow.__TEST_DOC__ = doc;
      testWindow.Y = Y; // Expose Yjs module for creating test blocks
    }

    return () => {
      for (const timeoutId of pendingDatabaseViewDeletion.values()) {
        clearTimeout(timeoutId);
      }

      cancelPendingDatabaseBlocks(editor);
      stopSubpages();
      pendingDatabaseViewDeletion.clear();
      databaseBlocksRef.current.clear();

      Log.debug('disconnect');
      editor.disconnect();
      // Clean up test references
      if (isE2ETest) {
        const testWindow = window as Window & {
          __TEST_EDITOR__?: YjsEditor;
          __TEST_EDITORS__?: Record<string, YjsEditor | undefined>;
          __TEST_CUSTOM_EDITOR__?: typeof CustomEditor;
          __TEST_DOC__?: Y.Doc;
          Y?: typeof Y;
        };

        delete testWindow.__TEST_EDITOR__;
        if (testWindow.__TEST_EDITORS__) {
          delete testWindow.__TEST_EDITORS__[viewId];
        }

        delete testWindow.__TEST_DOC__;
        // Keep Y exposed as it might be needed for other editors
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  // A first-body handoff changes the backing document, not the mounted Slate
  // editor. A genuinely new editor (including a restore) still remounts Slate.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const key = useMemo(() => `${viewId}:${doc.clientID}`, [editor, viewId]);

  return (
    <Slate key={key} editor={editor} initialValue={defaultInitialValue} onChange={handleSlateChange}>
      <OutlineNavigationProvider dockable={dockableOutline} contentVersion={contentClock}>
        <FindReplaceProvider>
          <EditorEditable />
          {dockableOutline && <DockableOutline />}
        </FindReplaceProvider>
      </OutlineNavigationProvider>
    </Slate>
  );
}

export default memo(CollaborativeEditor);
