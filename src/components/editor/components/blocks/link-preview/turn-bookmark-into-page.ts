import cloneDeep from 'lodash-es/cloneDeep';
import isEqual from 'lodash-es/isEqual';
import { ReactEditor } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { BlockType, SubpageNodeData, ViewLayout } from '@/application/types';
import { LinkPreviewNode } from '@/components/editor/editor.type';
import { EditorContextState } from '@/components/editor/EditorContext';
import { buildFallbackLinkPreviewData } from '@/utils/link-preview';

const creating = new WeakSet<YjsEditor>();

/** Create the child with its content before replacing the source with a page link. */
export async function turnBookmarkIntoPage(editor: YjsEditor, context: EditorContextState, blockId: string) {
  const entry = findSlateEntryByBlockId(editor, blockId);

  if (
    !context.addPage ||
    creating.has(editor) ||
    editor.readOnly ||
    !YjsEditor.connected(editor) ||
    !entry ||
    entry[0].type !== BlockType.LinkPreview ||
    editor.isElementReadOnly(entry[0])
  )
    return;

  creating.add(editor);
  try {
    editor.flushLocalChanges();
    const source = cloneDeep(entry[0]) as LinkPreviewNode;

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
      !isEqual(current[0], source)
    ) {
      await context.deletePage?.(view_id);
      return;
    }

    ReactEditor.blur(editor);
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
    const insertedEntry = findSlateEntryByBlockId(editor, inserted);

    if (insertedEntry) editor.select(editor.start(insertedEntry[1]));
    // Keep keyboard Undo on the parent document that owns the conversion.
    ReactEditor.focus(editor);
  } finally {
    creating.delete(editor);
  }
}
