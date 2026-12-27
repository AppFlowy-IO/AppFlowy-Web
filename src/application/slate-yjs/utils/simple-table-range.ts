import { Editor, Element, Node, Path, Range } from 'slate';

import { BlockType } from '@/application/types';
import { mergedTableCells } from '@/components/editor/components/blocks/simple-table/SimpleTable.merge';
import type { SimpleTableNode } from '@/components/editor/editor.type';

export type TableCell = { node: Element; path: Path };

export const MAX_TABLE_PASTE_DIMENSION = 1000;

export function exceedsTablePasteLimit(width: number, height: number) {
  return width > MAX_TABLE_PASTE_DIMENSION || height > MAX_TABLE_PASTE_DIMENSION || width * height > 10000;
}

export function coversEntireTable(editor: Editor, table: Path, first: Range['anchor'], last: Range['focus']) {
  return Editor.isStart(editor, first, table) && Editor.isEnd(editor, last, table);
}

/** A drag spanning cells is rectangular, even though the browser's DOM Range is linear. */
export function tableRange(editor: Editor, range = editor.selection, includeSingle = false): TableCell[][] | undefined {
  if (!range || (!includeSingle && Range.isCollapsed(range))) return;

  const cellAt = (at: Range['anchor']) =>
    Editor.above<Element>(editor, {
      at,
      match: (node) => Element.isElement(node) && node.type === BlockType.SimpleTableCellBlock,
    });
  const [first, last] = Range.edges(range);
  const a = cellAt(first);

  if (!a) return;
  const b = cellAt(last);

  if (!b) return;
  const single = Path.equals(a[1], b[1]);

  if (!includeSingle && single) return;
  const table = a[1].slice(0, -2);

  if (!Path.equals(table, b[1].slice(0, -2))) return;
  const spans = mergedTableCells(Node.get(editor, table) as SimpleTableNode);
  const start = spans.get(a[0].blockId ?? '');
  // Select All ends in the last physical cell, even when its paragraph is
  // portalled into an earlier row. Keep the full rectangle in that case.
  const lastSpan = spans.get(b[0].blockId ?? '');
  const entireTable = !single && lastSpan && coversEntireTable(editor, table, first, last);
  const end = entireTable ? undefined : lastSpan;
  // Portalled paragraphs have physical paths in different rows. A selection
  // across them belongs to this rectangle, never the intervening Slate nodes.
  const whole = !single && start && start === end;
  const r1 = start?.anchorRow ?? a[1][table.length];
  const c1 = start?.anchorCol ?? a[1][table.length + 1];
  const r2 = whole ? r1 + start.rows - 1 : end?.anchorRow ?? b[1][table.length];
  const c2 = whole ? c1 + start.columns - 1 : end?.anchorCol ?? b[1][table.length + 1];
  const rows: TableCell[][] = [];
  const top = Math.min(r1, r2);
  const bottom = Math.max(r1, r2);
  const left = Math.min(c1, c2);
  const right = Math.max(c1, c2);

  for (let r = top; r <= bottom; r++) {
    const row: TableCell[] = [];

    for (let c = left; c <= right; c++) {
      const path = [...table, r, c];
      const node = Node.has(editor, path) ? Node.get(editor, path) : undefined;

      if (Element.isElement(node) && node.type === BlockType.SimpleTableCellBlock) row.push({ node, path });
    }

    if (row.length) rows.push(row);
  }

  return rows.length ? rows : undefined;
}

export function selectedCellIds(editor: Editor, target: string) {
  const range = tableRange(editor);

  if (!range || (target && !range.some(line => line.some(entry => entry.node.blockId === target)))) return;
  return range.map(line => line.map(entry => entry.node.blockId ?? ''));
}

// Formatting follows copied content. A rectangle that clips only covered
// slots must not read or modify a merged cell outside the selection.
export function selectedTableContent(editor: Editor, rows: TableCell[][]) {
  const table = Node.get(editor, rows[0][0].path.slice(0, -2)) as SimpleTableNode;
  const spans = mergedTableCells(table);
  const cells = rows.flat();

  if (!spans.size) return cells;
  const selected = new Set(cells.map(({ node }) => node.blockId));

  return cells.filter(({ node }) => {
    const span = node.blockId && spans.get(node.blockId);

    return !span || selected.has(span.anchor);
  });
}
