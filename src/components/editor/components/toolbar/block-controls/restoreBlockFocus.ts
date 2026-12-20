import { ReactEditor } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';

export function restoreBlockFocus(editor: YjsEditor, blockId: string) {
  // Both portaled menus close after this event. Restore real DOM focus so
  // keyboard Undo works even if Slate still considers the editor focused.
  requestAnimationFrame(() => {
    if (editor.readOnly || !YjsEditor.connected(editor)) return;
    const entry = findSlateEntryByBlockId(editor, blockId);

    if (!entry || editor.isElementReadOnly(entry[0])) return;
    if (!editor.selection) editor.select(editor.start(entry[1]));
    ReactEditor.blur(editor);
    ReactEditor.focus(editor);
  });
}
