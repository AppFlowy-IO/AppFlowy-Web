import { Editor, Element, Location, Node, Range, Text, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { replaceTableCells } from '@/application/slate-yjs/utils/simple-table-operations';
import { selectedTableContent, tableRange } from '@/application/slate-yjs/utils/simple-table-range';
import { BlockType } from '@/application/types';
import { APPFLOWY_FRAGMENT_MIME, APPFLOWY_HTML_FRAGMENT_ATTR } from '@/components/editor/clipboard/appflowy-fragment';
import { stripInlineCommentIds } from '@/components/editor/clipboard/inline-comment-metadata';
import { isSimpleTableCellNode, isSimpleTableRowNode } from '@/components/editor/components/blocks/simple-table/simple-table.utils';
import { mergedTableCells, visibleTableCells } from '@/components/editor/components/blocks/simple-table/SimpleTable.merge';
import type { SimpleTableNode } from '@/components/editor/editor.type';

const CELL_MARK_TAGS = [
  ['bold', 'strong'], ['italic', 'em'], ['underline', 'u'], ['strikethrough', 's'], ['code', 'code'],
] as const;

// Other applications and pastes into existing grids consume the HTML fallback.
// Serialize the selected leaves only, without toolbar DOM or comment metadata.
function appendCellContent(parent: HTMLElement, node: Node): string {
  if (Element.isElement(node) && node.type !== BlockType.EquationBlock) {
    return node.children.map(child => appendCellContent(parent, child)).join('');
  }

  let target = parent;

  if (Text.isText(node)) {
    if (node.href && /^(https?:|mailto:|tel:)/i.test(node.href)) {
      const link = document.createElement('a');

      link.href = node.href;
      target.append(link);
      target = link;
    }

    for (const [mark, tag] of CELL_MARK_TAGS) {
      if (!node[mark]) continue;
      const wrapper = document.createElement(tag);

      target.append(wrapper);
      target = wrapper;
    }
  }

  const text = CustomEditor.getBlockTextContent(node);

  text.split('\n').forEach((line, i) => {
    if (i) target.append(document.createElement('br'));
    target.append(line);
  });
  return text;
}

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
  let pendingCut: Range | null = null;

  function targetsSelection(at?: Location) {
    return !at || (Range.isRange(at) && !!editor.selection && Range.equals(editor.selection, at));
  }

  function replace(text = '', mode?: 'cut') {
    const rows = tableRange(editor);

    if (!rows) return false;
    if (e.readOnly) return true;
    const cells = mode === 'cut' ? selectedTableContent(editor, rows) : visibleTableCells(editor, rows);
    const first = cells[0];

    if (!first) return true;
    replaceTableCells(
      e,
      cells.map(({ node }) => node.blockId as string),
      text,
      mode
    );
    if (Node.has(editor, first.path)) Transforms.select(editor, Editor.end(editor, first.path));
    return true;
  }

  editor.deleteFragment = (options) => {
    const cut = pendingCut && pendingCut === editor.selection;

    pendingCut = null;
    if (!replace('', cut ? 'cut' : undefined)) deleteFragment(options);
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
      for (const { path } of selectedTableContent(editor, rows)) {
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
    const source = Node.get(editor, rows[0][0].path.slice(0, -2));

    if (Element.isElement(source) && source.type === BlockType.SimpleTableBlock) {
      const allRows = source.children.filter(isSimpleTableRowNode);

      // Only attach the source block when every cell was selected. A Slate
      // fragment derived from the linear DOM range can leak unselected cells.
      if (allRows.length === rows.length && allRows.every((row, i) =>
        row.children.filter(isSimpleTableCellNode).length === rows[i].length
      )) {
        const encoded = window.btoa(encodeURIComponent(JSON.stringify(stripInlineCommentIds([source]))));

        data.setData(APPFLOWY_FRAGMENT_MIME, encoded);
        table.setAttribute(APPFLOWY_HTML_FRAGMENT_ATTR, encoded);
      }
    }

    const spans = mergedTableCells(source as SimpleTableNode);
    const selected = new Map(rows.flat().map(({ node }) => [node.blockId, node]));
    const included = new Set<string>();
    const text = rows
      .map((row, r) => {
        const tr = table.insertRow();

        return row
          .map(({ node }, c) => {
            const span = node.blockId ? spans.get(node.blockId) : undefined;

            if (span && included.has(span.anchor)) return '';
            const cell = tr.insertCell();

            // A clipped merge contributes empty slots, never the anchor's marks or URL.
            if (span && node.blockId !== span.anchor) return '';

            if (span && !table.hasAttribute(APPFLOWY_HTML_FRAGMENT_ATTR)) {
              table.setAttribute('data-appflowy-table-range', '');
            }

            if (span && r + span.rows <= rows.length && c + span.columns <= row.length) {
              included.add(span.anchor);
              cell.rowSpan = span.rows;
              cell.colSpan = span.columns;
            }

            // Only the native whole-table fragment retains physical ownership.
            // Never read a paragraph outside the selected rectangle.
            const children = span?.visibleMembers
              ? span.visibleMembers.flatMap(id => selected.get(id)?.children ?? [])
              : node.children;
            const blocks = children.filter((child) => !Text.isText(child) && child.type !== 'text');

            return blocks.map((block, index) => {
              if (index) cell.append(document.createElement('br'));
              return appendCellContent(cell, block);
            }).join('\n');
          })
          .join('\t');
      })
      .join('\n');

    data.setData('text/plain', text);
    data.setData('text/html', table.outerHTML);

    // Slate calls deleteFragment synchronously after a cut. Clear only the
    // physical cells represented in the clipboard, never a clipped member
    // of a merge whose anchor was outside the selection.
    if (origin === 'cut' && editor.selection) {
      pendingCut = editor.selection;
      queueMicrotask(() => { pendingCut = null; });
    }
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
