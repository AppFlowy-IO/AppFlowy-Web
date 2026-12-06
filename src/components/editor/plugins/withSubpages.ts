import { t } from 'i18next';
import { Editor, Element } from 'slate';
import { ReactEditor } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { SOFT_BREAK_TYPES } from '@/application/slate-yjs/command/const';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { getBlockEntry, isInsideSimpleTableCell } from '@/application/slate-yjs/utils/editor';
import { BlockType } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import {
  clipboardPayloadToSlateFragment,
  extractAppFlowyClipboardFragment,
} from '@/components/editor/clipboard/appflowy-fragment';
import { stripInlineCommentIds } from '@/components/editor/clipboard/inline-comment-metadata';
import { containsSimpleTableBlocks } from '@/components/editor/clipboard/table-fragment';
import { EditorContextState } from '@/components/editor/EditorContext';
import { containsSubpage, prepareSubpageFragment } from '@/components/editor/subpage/subpage-operations';
import { convertSlateFragmentTo } from '@/components/editor/utils/fragment';
import {
  insertBlocksAtCaret,
  shouldMergeFirstFragmentNodeInline,
} from '@/components/editor/utils/insert-blocks-at-caret';
import { DatabaseCopyCancelled } from '@/components/feature-prompts/anchored-view-policy';
import { getErrorMessage } from '@/utils/errors';

export function withSubpages<T extends ReactEditor>(editor: T, getContext: () => EditorContextState): T {
  const insertData = editor.insertData;
  const e = editor as T & YjsEditor;

  editor.insertData = (data) => {
    if (!editor.selection) return insertData(data);
    const block = getBlockEntry(e)?.[0];

    if (block && SOFT_BREAK_TYPES.includes(block.type as BlockType) && data.getData('text/plain'))
      return insertData(data);
    const html = data.getData('text/html');
    const slateData =
      data.getData('application/x-slate-fragment') ||
      (html
        ? new DOMParser()
            .parseFromString(html, 'text/html')
            .querySelector('[data-slate-fragment]')
            ?.getAttribute('data-slate-fragment')
        : '');
    const fragment =
      extractAppFlowyClipboardFragment(data)?.fragment ?? clipboardPayloadToSlateFragment(slateData || '');

    if (!fragment || !containsSubpage(fragment)) return insertData(data);
    if (e.readOnly || !e.selection) return;
    if (e.firstBody) {
      // Copy/move preparation writes Folder objects before inserting the block.
      // A detached first body cannot own those objects in its atomic request.
      notify.error(t('atomicCreation.finishRowPageFirst'));
      return;
    }

    if (block?.blockId && isInsideSimpleTableCell(e, block.blockId)) {
      // Preserve the existing table-to-TSV paste path before creating any pages.
      if (containsSimpleTableBlocks(fragment)) return insertData(data);
      notify.error(t('document.plugins.subPage.errors.unsupportedInTable'));
      return;
    }

    const target = Editor.rangeRef(editor, e.selection);

    void (async () => {
      const prepared = await prepareSubpageFragment(fragment, getContext(), true);
      let inserted = false;

      try {
        const range = target.current;

        if (!range || !YjsEditor.connected(e) || e.readOnly) return;
        Editor.withoutNormalizing(editor, () => {
          editor.select(range);
          e.flushLocalChanges();
          if (YHistoryEditor.isYHistoryEditor(e)) e.undoManager.stopCapturing();
        });
        const nodes = convertSlateFragmentTo(stripInlineCommentIds(prepared.fragment)).filter(Element.isElement);

        inserted = insertBlocksAtCaret(e, nodes, {
          mergeFirstBlockInline: shouldMergeFirstFragmentNodeInline(nodes[0]),
        });
        e.flushLocalChanges();
        if (YHistoryEditor.isYHistoryEditor(e)) e.undoManager.stopCapturing();
      } finally {
        if (inserted) prepared.commit();
        else await prepared.rollback();
      }
    })()
      .catch((error) => {
        if (!(error instanceof DatabaseCopyCancelled)) notify.error(getErrorMessage(error));
      })
      .finally(() => target.unref());
  };

  return editor;
}
