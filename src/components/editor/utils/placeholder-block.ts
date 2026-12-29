import { Editor, Transforms } from 'slate';

import { YjsEditor } from '@/application/slate-yjs';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { BlockData } from '@/application/types';

/**
 * The origin of a change that completes or takes back the insertion of a
 * placeholder block. The change is saved and synced like any local edit, but it
 * is no step of the undo history: the step is the insertion.
 */
export const PLACEHOLDER_SETTLED = {};

/**
 * Give a placeholder block the data it was put in for. An undo then removes the
 * block, and a redo brings it back with this data, not as a placeholder.
 */
export function fillPlaceholderBlock(editor: YjsEditor, blockId: string, data: BlockData): boolean {
  if (editor.readOnly || !YjsEditor.connected(editor)) return false;
  editor.flushLocalChanges();
  const entry = findSlateEntryByBlockId(editor, blockId);

  if (!entry) return false;
  Editor.withoutNormalizing(editor, () => {
    Transforms.setNodes(editor, { data }, { at: entry[1] });
    editor.flushLocalChanges(PLACEHOLDER_SETTLED);
  });
  return true;
}
