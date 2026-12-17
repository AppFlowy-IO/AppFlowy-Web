import cloneDeep from 'lodash-es/cloneDeep';
import isEqual from 'lodash-es/isEqual';
import { ReactEditor } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { findSlateEntryByBlockId, isInsideSimpleTableCell } from '@/application/slate-yjs/utils/editor';
import { getBlock } from '@/application/slate-yjs/utils/yjs';
import { BlockType, SubpageNodeData, ViewLayout, YBlock } from '@/application/types';
import { LinkPreviewNode } from '@/components/editor/editor.type';
import { EditorContextState } from '@/components/editor/EditorContext';
import { buildFallbackLinkPreviewData } from '@/utils/link-preview';

const creating = new WeakSet<YBlock>();

export function canContainBookmarkPage(editor: YjsEditor, blockId: string) {
  return !editor.firstBody && !isInsideSimpleTableCell(editor, blockId);
}

/** Create the child with its content before replacing the source with a page link. */
export async function turnBookmarkIntoPage(editor: YjsEditor, context: EditorContextState, blockId: string) {
  const entry = findSlateEntryByBlockId(editor, blockId);

  if (
    !context.addPage ||
    editor.readOnly ||
    !YjsEditor.connected(editor) ||
    !entry ||
    entry[0].type !== BlockType.LinkPreview ||
    editor.isElementReadOnly(entry[0]) ||
    !canContainBookmarkPage(editor, blockId)
  )
    return;

  const block = getBlock(blockId, editor.sharedRoot);

  if (!block || creating.has(block)) return;
  creating.add(block);
  try {
    editor.flushLocalChanges();
    const source = cloneDeep(entry[0]) as LinkPreviewNode;
    const selection = editor.selection;
    const focused = document.activeElement;
    const { view_id } = await context.addPage(context.viewId, {
      layout: ViewLayout.Document,
      name: (source.data.link_name || buildFallbackLinkPreviewData(source.data.url || '').title || 'Web Bookmark').slice(
        0,
        128
      ),
      page_data: {
        type: BlockType.Page,
        children: [
          {
            type: BlockType.LinkPreview,
            data: {
              ...source.data,
              url: source.data.url || '',
            },
            children: [],
          },
        ],
      },
    });
    const current = findSlateEntryByBlockId(editor, blockId);

    // A request can outlive the editor, or a collaborator can edit its source.
    // Never remove content that wasn't included in the created page.
    if (
      editor.readOnly ||
      !YjsEditor.connected(editor) ||
      !current ||
      editor.isElementReadOnly(current[0]) ||
      !canContainBookmarkPage(editor, blockId) ||
      !isEqual(current[0], source)
    ) {
      await context.deletePage?.(view_id);
      return;
    }

    // The menu unmounts while the server creates the child. Leave any newer
    // caret or focused input in place when the request finishes.
    const restoreFocus =
      isEqual(editor.selection, selection) &&
      (document.activeElement === focused || document.activeElement === document.body);

    if (restoreFocus) ReactEditor.blur(editor);
    editor.flushLocalChanges();
    if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
    const data: SubpageNodeData = { view_id };
    const inserted = CustomEditor.turnToBlock(editor, blockId, BlockType.SubpageBlock, data);

    if (!inserted) {
      await context.deletePage?.(view_id);
      return;
    }

    editor.flushLocalChanges();
    if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
    if (!restoreFocus) return;
    const insertedEntry = findSlateEntryByBlockId(editor, inserted);

    if (insertedEntry) editor.select(editor.start(insertedEntry[1]));
    // Keep keyboard Undo on the parent document that owns the conversion.
    ReactEditor.focus(editor);
  } finally {
    creating.delete(block);
  }
}
