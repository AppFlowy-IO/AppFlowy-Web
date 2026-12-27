import { Editor, Element, Location, Node, NodeEntry, Path, Range, Text, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { removeMergedText, replaceTableCells } from '@/application/slate-yjs/utils/simple-table-operations';
import { mergedTextRanges, selectedTableContent, tableRange } from '@/application/slate-yjs/utils/simple-table-range';
import { BlockType, YjsEditorKey } from '@/application/types';
import { APPFLOWY_FRAGMENT_MIME, APPFLOWY_HTML_FRAGMENT_ATTR } from '@/components/editor/clipboard/appflowy-fragment';
import { stripInlineCommentIds } from '@/components/editor/clipboard/inline-comment-metadata';
import { isSimpleTableCellNode, isSimpleTableRowNode } from '@/components/editor/components/blocks/simple-table/simple-table.utils';
import { mergedTableCells } from '@/components/editor/components/blocks/simple-table/SimpleTable.merge';
import type { SimpleTableNode } from '@/components/editor/editor.type';

const CELL_MARK_TAGS = [
  ['bold', 'strong'], ['italic', 'em'], ['underline', 'u'], ['strikethrough', 's'], ['code', 'code'],
] as const;

// Other applications and pastes into existing grids consume the HTML fallback.
// Serialize the selected leaves only, without toolbar DOM or comment metadata.
function appendCellContent(parent: HTMLElement, node: Node): string {
  if (Element.isElement(node) && node.type !== BlockType.EquationBlock) {
    return node.children.map((child, i) => {
      if (!i || !Element.isElement(child)) return appendCellContent(parent, child);
      // Every block starts a new line, also a nested one.
      parent.append(document.createElement('br'));
      return '\n' + appendCellContent(parent, child);
    }).join('');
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

// Slate keeps the parents of a selected nested block. Leave out the ones whose own text is not selected.
function selectedBlocks(nodes: Node[]): Node[] {
  return nodes.flatMap((node) => {
    if (!Element.isElement(node)) return node;
    const [first] = node.children;
    const children = selectedBlocks(node.children) as Element['children'];

    return Text.isText(first) || first?.type === YjsEditorKey.text ? { ...node, children } : children;
  });
}

function copyMergedText(editor: Editor, lines: Range[], data: DataTransfer) {
  const blocks = lines.flatMap(({ anchor, focus }) => {
    const [cell, path] = Editor.above(editor, { at: anchor, match: isSimpleTableCellNode }) as NodeEntry<Element>;

    return selectedBlocks(Node.fragment(cell, {
      anchor: { ...anchor, path: Path.relative(anchor.path, path) },
      focus: { ...focus, path: Path.relative(focus.path, path) },
    }));
  });
  const html = document.createElement('div');
  const text = Array.from(Node.elements({ children: blocks } as Element))
    .filter(([node]) => node.type === YjsEditorKey.text || node.type === BlockType.EquationBlock)
    .map(([node]) => appendCellContent(html.appendChild(document.createElement('p')), node))
    .join('\n');
  const fragment = window.btoa(encodeURIComponent(JSON.stringify(stripInlineCommentIds(blocks))));

  html.firstElementChild?.setAttribute(APPFLOWY_HTML_FRAGMENT_ATTR, fragment);
  data.setData(APPFLOWY_FRAGMENT_MIME, fragment);
  data.setData('text/plain', text);
  data.setData('text/html', html.innerHTML);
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

  function targetsSelection(at?: Location) {
    return !at || (Range.isRange(at) && !!editor.selection && Range.equals(editor.selection, at));
  }

  /** Removes the selected text of a merged cell and puts the caret where that text started. */
  function removeLines(range = editor.selection) {
    const lines = mergedTextRanges(editor, range);

    if (!range || !lines) return false;
    if (e.readOnly) return true;
    // There is no line left when somebody else has emptied the selected ones.
    const start = lines[0]?.anchor ?? Range.start(range);
    const cell = Editor.above(editor, { at: start, match: isSimpleTableCellNode })?.[1] ?? [];
    const caret = Editor.pointRef(editor, start, { affinity: 'backward' });

    removeMergedText(e, lines);
    // Without its block, the caret stays in the same line.
    Transforms.select(editor, caret.unref() ?? Editor.start(editor, cell));
    return true;
  }

  function replace(text = '', range = editor.selection) {
    if (removeLines(range)) {
      if (text && !e.readOnly) insertText(text);
      return true;
    }

    const rows = tableRange(editor, range);

    if (!rows) return false;
    if (e.readOnly) return true;
    const cells = selectedTableContent(editor, rows, range);
    const first = cells[0];

    if (!first) return true;
    replaceTableCells(
      e,
      cells.map(({ node }) => node.blockId as string),
      text,
      true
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

  // A paste of plain text collapses the selection first and passes the range that was selected.
  editor.delete = (options) => {
    const at = options?.at ?? editor.selection;

    if (!Range.isRange(at) || !replace('', at)) remove(options);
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
    const targets: Location[] | undefined = rows
      ? selectedTableContent(editor, rows).map(({ path }) => path)
      : mergedTextRanges(editor)?.filter(Range.isExpanded);

    if (!targets) return false;
    if (e.readOnly) return true;
    // Rapid toggles are separate commands, even inside the typing capture window.
    if (YHistoryEditor.isYHistoryEditor(e)) {
      e.flushLocalChanges();
      e.undoManager.stopCapturing();
    }

    // A mark on a part of a text splits that text. Keep the same characters selected.
    const selection = Editor.rangeRef(editor, editor.selection as Range, { affinity: 'inward' });

    Editor.withoutNormalizing(editor, () => {
      for (const at of targets) {
        const options = { at, match: Text.isText, split: Range.isRange(at) };

        if (value === undefined) Transforms.unsetNodes(editor, key, options);
        else Transforms.setNodes(editor, { [key]: value }, options);
      }
    });
    const range = selection.unref();

    if (range) Transforms.select(editor, range);
    return true;
  }

  editor.addMark = (key, value) => {
    if (!mark(key, value)) addMark(key, value);
  };

  editor.removeMark = (key) => {
    if (!mark(key)) removeMark(key);
  };

  editor.setFragmentData = (data, origin) => {
    const lines = mergedTextRanges(editor);

    if (lines) return copyMergedText(editor, lines, data);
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
    const selected = new Map(selectedTableContent(editor, rows).map(({ node }) => [node.blockId, node]));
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
            // Never read a paragraph that is not selected.
            const children = span?.visibleMembers
              ? span.visibleMembers.flatMap(id => selected.get(id)?.children ?? [])
              : node.children;
            const blocks = children.filter((child) => !Text.isText(child) && child.type !== 'text');

            return appendCellContent(cell, { children: blocks } as Element);
          })
          .join('\t');
      })
      .join('\n');

    data.setData('text/plain', text);
    data.setData('text/html', table.outerHTML);
  };

  editor.insertData = (data) => {
    // The clipboard goes to the caret, like in the text of any other cell.
    if (data.getData('text/plain') || data.getData('text/html')) removeLines();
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
