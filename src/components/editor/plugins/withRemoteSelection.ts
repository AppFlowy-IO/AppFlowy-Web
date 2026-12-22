import { flushSync } from 'react-dom';
import { Range } from 'slate';
import { ReactEditor } from 'slate-react';

import type { YjsEditor } from '@/application/slate-yjs/plugins/withYjs';
import { CollabOrigin } from '@/application/types';

/**
 * Slate queues onChange in a microtask. If React defers the render again,
 * the next beforeinput can restore a stale DOM target over the rebased caret.
 */
export function withRemoteSelection(editor: YjsEditor) {
  const { applyRemoteEvents, onChange } = editor;
  let selectionMoved = false;

  editor.applyRemoteEvents = (events, transaction) => {
    const before = editor.selection;

    applyRemoteEvents(events, transaction);
    if (
      (transaction.origin === CollabOrigin.Remote || transaction.origin === null) &&
      before &&
      editor.selection &&
      !Range.equals(before, editor.selection)
    ) {
      selectionMoved = true;
    }
  };

  editor.onChange = (options) => {
    const sync = selectionMoved && ReactEditor.isFocused(editor) && !ReactEditor.isComposing(editor);

    selectionMoved = false;
    if (sync) flushSync(() => onChange(options));
    else onChange(options);
  };

  return editor;
}
