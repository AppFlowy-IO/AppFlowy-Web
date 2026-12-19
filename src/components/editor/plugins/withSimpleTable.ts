import { Editor, Location, Node, Range, Text, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { replaceTableCells } from '@/application/slate-yjs/utils/simple-table-operations';
import { tableRange } from '@/application/slate-yjs/utils/simple-table-range';

/** Never send a multi-cell range to Slate's linear deletion (which merges the endpoints). */
export const withSimpleTable = (editor: ReactEditor) => {
  const {
    deleteFragment,
    deleteBackward,
    deleteForward,
    delete: remove,
    insertText,
    insertBreak,
    insertSoftBreak,
    addMark,
    removeMark,
    setFragmentData,
    insertData,
  } = editor;
  const e = editor as YjsEditor;

  function targetsSelection(at?: Location) {
    return !at || (Range.isRange(at) && !!editor.selection && Range.equals(editor.selection, at));
  }

  function replace(text = '') {
    const rows = tableRange(editor);

    if (!rows) return false;
    if (e.readOnly) return true;
    const first = rows[0][0];

    replaceTableCells(
      e,
      rows.flat().map(({ node }) => node.blockId as string),
      text
    );
    if (Node.has(editor, first.path)) Transforms.select(editor, Editor.end(editor, first.path));
    return true;
  }

  editor.deleteFragment = (options) => {
    if (!replace()) deleteFragment(options);
  };

  editor.deleteBackward = (unit) => {
    if (!replace()) deleteBackward(unit);
  };

  editor.deleteForward = (unit) => {
    if (!replace()) deleteForward(unit);
  };

  editor.delete = (options) => {
    if (!targetsSelection(options?.at) || !replace()) remove(options);
  };

  editor.insertBreak = () => {
    if (!replace()) insertBreak();
  };

  editor.insertSoftBreak = () => {
    if (!replace()) insertSoftBreak();
  };

  editor.insertText = (text, options) => {
    if (!targetsSelection(options?.at) || !replace(text)) insertText(text, options);
  };

  function mark(key: string, value?: unknown) {
    const rows = tableRange(editor);

    if (!rows) return false;
    if (e.readOnly) return true;
    // Rapid toggles are separate commands, even inside the typing capture window.
    if (YHistoryEditor.isYHistoryEditor(e)) {
      e.flushLocalChanges();
      e.undoManager.stopCapturing();
    }

    Editor.withoutNormalizing(editor, () => {
      for (const { path } of rows.flat()) {
        const options = { at: path, match: Text.isText };

        if (value === undefined) Transforms.unsetNodes(editor, key, options);
        else Transforms.setNodes(editor, { [key]: value }, options);
      }
    });
    return true;
  }

  editor.addMark = (key, value) => {
    if (!mark(key, value)) addMark(key, value);
  };

  editor.removeMark = (key) => {
    if (!mark(key)) removeMark(key);
  };

  editor.setFragmentData = (data, origin) => {
    const rows = tableRange(editor);

    if (!rows) return setFragmentData(data, origin);
    // Slate's native HTML fragment also includes the intervening, unselected cells.
    const table = document.createElement('table');
    const text = rows
      .map((row) => {
        const tr = table.insertRow();

        return row
          .map(({ node }) => {
            const value = node.children
              .filter((child) => !Text.isText(child) && child.type !== 'text')
              .map((child) => CustomEditor.getBlockTextContent(child))
              .join('\n');

            tr.insertCell().textContent = value;
            return value;
          })
          .join('\t');
      })
      .join('\n');

    data.setData('text/plain', text);
    data.setData('text/html', table.outerHTML);
  };

  editor.insertData = (data) => {
    if (editor.selection && Range.isExpanded(editor.selection) && tableRange(editor)) {
      const text = data.getData('text/plain');

      if (text.includes('\t') || /<table\b/i.test(data.getData('text/html'))) {
        if (editor.insertTextData(data)) return;
      }

      if (text) return void replace(text);
      return;
    }

    insertData(data);
  };

  return editor;
};
