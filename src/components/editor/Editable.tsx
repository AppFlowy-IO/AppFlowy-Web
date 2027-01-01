import { Skeleton } from '@mui/material';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { BaseRange, Editor, Element as SlateElement, NodeEntry, Range, Text } from 'slate';
import { Editable, ReactEditor, RenderElementProps, useSlate } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { getBlockEntry } from '@/application/slate-yjs/utils/editor';
import { isValidSelection } from '@/application/slate-yjs/utils/transformSelection';
import { BlockType } from '@/application/types';
import { registerSharedAutoScroll } from '@/components/_shared/reorder/sharedAutoScroll';
import { useIsTemplateDocument } from '@/components/database/components/template/TemplateParentContext';
import BlockPopover from '@/components/editor/components/block-popover';
import { BlockPopoverProvider } from '@/components/editor/components/block-popover/BlockPopoverContext';
import { useDecorate } from '@/components/editor/components/blocks/code/useDecorate';
import { useFindReplaceDecorations } from '@/components/editor/components/find-replace/FindReplaceContext';
import { Leaf } from '@/components/editor/components/leaf';
import HrefPopover from '@/components/editor/components/leaf/href/HrefPopover';
import { LeafContext } from '@/components/editor/components/leaf/leaf.hooks';
import { PanelProvider } from '@/components/editor/components/panels/PanelsContext';
import { RemoteSelectionsLayer } from '@/components/editor/components/remote-selections';
import { useEditorContext, useEditorLocalState } from '@/components/editor/EditorContext';
import { useEditorPreviewId } from '@/components/editor/EditorPreviewContext';
import { dropBlockFiles } from '@/components/editor/plugins/insert-block-files';
import { useShortcuts } from '@/components/editor/shortcut.hooks';
import { ElementFallbackRender } from '@/components/error/ElementFallbackRender';
import { getScrollParent } from '@/components/global-comment/utils';
import { InlineCommentEditorControls } from '@/components/inline-comment/editor/InlineCommentEditorControls';
import { cn } from '@/lib/utils';

import { Element } from './components/element';

const EditorOverlay = lazy(() => import('@/components/editor/EditorOverlay'));

/**
 * Custom scrollSelectionIntoView that prevents scroll-to-top jumps.
 *
 * The default slate-react implementation delegates to scroll-into-view-if-needed
 * without specifying `block`, which defaults to centering behavior. When the
 * bounding rect is transiently invalid during re-renders (e.g. code-block syntax
 * highlighting changes the leaf DOM structure), the library receives a zero-rect
 * and centers on {0,0} — jumping the page to the top.
 *
 * This replacement guards against that zero-rect case and uses native
 * scrollIntoView with `block/inline: 'nearest'` for minimal, correct scrolling
 * on both axes (vertical page scroll + horizontal code-block scroll).
 */
function scrollSelectionIntoView(_editor: ReactEditor, domRange: globalThis.Range) {
  if (
    !domRange.getBoundingClientRect ||
    !_editor.selection ||
    !Range.isCollapsed(_editor.selection)
  ) {
    return;
  }

  // Guard against invalid/zero bounding rects that can occur during re-renders
  const rangeRect = domRange.getBoundingClientRect();

  if (rangeRect.height === 0 && rangeRect.width === 0 && rangeRect.top === 0 && rangeRect.left === 0) {
    return;
  }

  const leafEl = domRange.startContainer.parentElement;

  if (!leafEl) return;

  leafEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

const EditorEditable = () => {
  const previewId = useEditorPreviewId();
  const { canComment = false, readOnly, viewId, workspaceId, fullWidth, contentPadding = 'page' } = useEditorContext();
  const { decorateState } = useEditorLocalState();
  const { getMatchDecorations } = useFindReplaceDecorations();
  const editor = useSlate();
  const isTemplate = useIsTemplateDocument((editor as YjsEditor).sharedRoot?.doc);
  const contentPaddingClassName =
    contentPadding === 'template' ? 'px-[60px] max-sm:px-6' : 'px-[var(--row-page-inset,96px)] max-sm:px-6';

  const codeDecorate = useDecorate(editor);

  // Slate renders every block again when this function is a new one, so typing must not change it.
  const decorate = useCallback(
    (entry: NodeEntry): BaseRange[] => {
      const path = entry[1];
      const highlightRanges: (Range & {
        class_name: string;
      })[] = [];

      if (decorateState) {
        Object.values(decorateState).forEach((state) => {
          const intersection = Range.intersection(state.range, Editor.range(editor, path));

          if (intersection) {
            highlightRanges.push({
              ...intersection,
              class_name: state.class_name,
            });
          }
        });
      }

      // Find & replace match highlights (already scoped to this text node's path).
      for (const match of getMatchDecorations(path)) {
        highlightRanges.push(match as Range & { class_name: string });
      }

      return [...codeDecorate(entry), ...highlightRanges];
    },
    [editor, codeDecorate, decorateState, getMatchDecorations]
  );
  const renderElement = useCallback((props: RenderElementProps) => {
    return (
      <Suspense fallback={<Skeleton width={'100%'} height={24} />}>
        <Element {...props} />
      </Suspense>
    );
  }, []);

  const { onKeyDown } = useShortcuts(editor);

  // Paste and navigation can run before Slate's throttled selectionchange.
  // Templates also need the caret immediately after mouse-up and Home/End.
  const syncDOMSelection = useCallback((event: React.SyntheticEvent) => {
    if (ReactEditor.isComposing(editor)) return;
    const selection = event.currentTarget.ownerDocument.getSelection();

    if (
      !selection?.rangeCount ||
      (event.type === 'click' && !selection.isCollapsed) ||
      !ReactEditor.hasSelectableTarget(editor, selection.anchorNode) ||
      !ReactEditor.hasSelectableTarget(editor, selection.focusNode)
    ) return;

    const range = ReactEditor.toSlateRange(editor, selection, { exactMatch: false, suppressThrow: true });

    if (range && isValidSelection(editor, range) && (!editor.selection || !Range.equals(editor.selection, range))) {
      editor.select(range);
    }
  }, [editor]);

  const onCut = useCallback((event: React.ClipboardEvent<HTMLDivElement>) => {
    if (readOnly || !editor.selection || !Range.isCollapsed(editor.selection) || !YjsEditor.isYjsEditor(editor)) return;
    const node = getBlockEntry(editor)?.[0];

    if (!node?.blockId || ![BlockType.SubpageBlock, BlockType.LinkedPageBlock].includes(node.type as BlockType)) return;
    // Page blocks use AppFlowy's embed nodes, so Slate's collapsed-void cut
    // handler does not remove them after serializing the clipboard fragment.
    event.preventDefault();
    editor.setFragmentData(event.clipboardData, 'cut');
    editor.flushLocalChanges();
    if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
    CustomEditor.deleteBlock(editor, node.blockId);
    if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
  }, [editor, readOnly]);

  const onCompositionStart = useCallback((event: React.CompositionEvent<HTMLDivElement>) => {
    const firstBody = (editor as YjsEditor).firstBody;

    if (firstBody && !firstBody.allowSlateMutation()) {
      event.preventDefault();
      return;
    }

    firstBody?.beginComposition();
    const { selection } = editor;

    if (!selection) return;
    if (Range.isExpanded(selection)) {
      editor.delete();
    }
  }, [editor]);

  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      const currentTarget = e.currentTarget as HTMLElement;
      const bottomArea = currentTarget.getBoundingClientRect().bottom - 56 * 4;

      if (e.clientY > bottomArea && e.clientY < bottomArea + 56) {
        const lastBlock = editor.children[editor.children.length - 1] as SlateElement;

        if (!lastBlock) return;
        const isEmptyLine = CustomEditor.getBlockTextContent(lastBlock) === '';
        const type = lastBlock.type;

        if (isEmptyLine && type === BlockType.Paragraph) {
          editor.select(editor.end([editor.children.length - 1]));
          return;
        }

        CustomEditor.addBelowBlock(editor as YjsEditor, lastBlock.blockId as string, BlockType.Paragraph, {});
      } else if (e.detail === 1 && !e.defaultPrevented && ReactEditor.hasEditableTarget(editor, e.target)) {
        // Commit the click now. A delayed render could otherwise restore the clicked
        // offset after the browser has already handled Home or End.
        syncDOMSelection(e);
      }
    },
    [editor, syncDOMSelection]
  );

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    const detail = e.detail;

    if (detail >= 3) {
      e.stopPropagation();
      e.preventDefault();
    }
  }, []);

  const [linkOpen, setLinkOpen] = useState<Text | undefined>(undefined);
  const handleOpenLinkPopover = useCallback((text: Text) => {
    setLinkOpen(text);
  }, []);

  const handleCloseLinkPopover = useCallback(() => {
    setLinkOpen(undefined);
  }, []);
  const leafContextValue = useMemo(
    () => ({
      linkOpen,
      openLinkPopover: handleOpenLinkPopover,
      closeLinkPopover: handleCloseLinkPopover,
    }),
    [linkOpen, handleOpenLinkPopover, handleCloseLinkPopover]
  );

  useEffect(() => {
    // Previews use the host editor's scroll registration.
    if (previewId) return;

    try {
      const editorDom = ReactEditor.toDOMNode(editor, editor);
      const scrollContainer = getScrollParent(editorDom);

      if (!scrollContainer) return;

      return registerSharedAutoScroll({
        element: scrollContainer,
      });
    } catch (e) {
      console.error('Error initializing auto-scroll:', e);
    }
  }, [editor, previewId]);

  return (
    <PanelProvider editor={editor}>
      <BlockPopoverProvider editor={editor}>
        <LeafContext.Provider
          value={leafContextValue}
        >
          <ErrorBoundary FallbackComponent={ElementFallbackRender}>
            <Editable
              role={'textbox'}
              data-testid={'editor-content'}
              decorate={decorate}
              id={`${previewId ?? ''}editor-${viewId}`}
              className={cn(
                'custom-caret min-w-0 max-w-full scroll-mb-[100px] scroll-mt-[300px] pb-56 outline-none focus:outline-none',
                contentPaddingClassName,
                fullWidth ? 'w-full' : 'w-[952px]'
              )}
              renderLeaf={Leaf}
              renderElement={renderElement}
              readOnly={readOnly}
              spellCheck={false}
              autoCorrect={'off'}
              autoComplete={'off'}
              scrollSelectionIntoView={scrollSelectionIntoView}
              onCompositionStart={readOnly ? undefined : onCompositionStart}
              onCompositionEnd={() => (editor as YjsEditor).firstBody?.endComposition()}
              onDrop={readOnly ? undefined : (event) => dropBlockFiles(editor, event)}
              onCut={onCut}
              onPaste={readOnly ? undefined : syncDOMSelection}
              onMouseUp={!readOnly && isTemplate ? syncDOMSelection : undefined}
              onKeyUp={
                !readOnly && isTemplate
                  ? (event) => {
                      if (event.key === 'End' || event.key === 'Home') syncDOMSelection(event);
                    }
                  : undefined
              }
              onKeyDown={readOnly ? undefined : onKeyDown}
              onMouseDown={handleMouseDown}
              onClick={readOnly ? undefined : handleClick}
            />
          </ErrorBoundary>

          {/* Keyboard-created blocks need their input before the lazy toolbar bundle finishes loading. */}
          {!readOnly && (
            <ErrorBoundary fallbackRender={() => null}>
              <BlockPopover />
            </ErrorBoundary>
          )}

          {!readOnly && (
            <Suspense>
              <EditorOverlay workspaceId={workspaceId} viewId={viewId} />
              <HrefPopover open={!!linkOpen} onClose={handleCloseLinkPopover} />
            </Suspense>
          )}

          {readOnly && <InlineCommentEditorControls canComment={canComment} />}

          <div className={cn('pointer-events-none absolute left-0 right-0 top-0 flex h-full justify-center')}>
            <div
              className={cn(
                fullWidth ? 'w-full' : 'w-[952px]',
                'relative h-full min-w-0 max-w-full',
                contentPaddingClassName
              )}
            >
              <ErrorBoundary fallback={null}>
                <RemoteSelectionsLayer editor={editor} />
              </ErrorBoundary>
            </div>
          </div>
        </LeafContext.Provider>
      </BlockPopoverProvider>
    </PanelProvider>
  );
};

export default EditorEditable;
