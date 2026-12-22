import { Path, Range } from 'slate';
import { ReactEditor } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';

export function restoreBlockFocus(editor: YjsEditor, blockId: string, mode: 'target' | 'preserve' = 'target') {
  const selectionOnClose = editor.selection;

  // Both portaled menus close after this event. Restore real DOM focus so
  // keyboard Undo works even if Slate still considers the editor focused.
  requestAnimationFrame(() => {
    if (editor.readOnly || !YjsEditor.connected(editor)) return;
    const entry = findSlateEntryByBlockId(editor, blockId);

    if (!entry || editor.isElementReadOnly(entry[0])) return;
    const { selection } = editor;

    // Replacing a block can move Slate's caret to its next sibling. Correct
    // that fallback without overriding a newer selection made after the click.
    if (mode === 'target' && selection && selection !== selectionOnClose) return;
    if (!selection || (mode === 'target' && Range.isCollapsed(selection) && !Path.isAncestor(entry[1], selection.anchor.path))) {
      editor.select(editor.start(entry[1]));
    }

    ReactEditor.blur(editor);
    ReactEditor.focus(editor);
  });
}
