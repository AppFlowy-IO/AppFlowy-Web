import { Editor, Range, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';

/** Menu dismissal can return focus to the trigger. A later edit belongs to the user. */
export function captureMentionFocus(editor: ReactEditor) {
  const selection = editor.selection;
  const active = document.activeElement;

  return () => {
    const current = document.activeElement;

    if (editor.selection !== selection && !(selection && editor.selection && Range.equals(selection, editor.selection))) {
      return false;
    }

    return current === active || !current || current === document.body ||
      ReactEditor.hasDOMNode(editor, current, { editable: true });
  };
}

/** Track the user's newer selection through a synchronous block or leaf replacement. */
export function preserveLinkSelection(editor: ReactEditor, replace: () => void) {
  const selection = editor.selection && Editor.rangeRef(editor, editor.selection, { affinity: 'forward' });

  try {
    replace();
  } finally {
    const range = selection?.unref();

    if (range) Transforms.select(editor, range);
    else Transforms.deselect(editor);
  }
}
