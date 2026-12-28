import { Editor, Element, Node, NodeEntry, Path, Range } from 'slate';

import { BlockType } from '@/application/types';
import {
  displayedTableMembers,
  memberPath,
  mergedTableCells,
} from '@/components/editor/components/blocks/simple-table/SimpleTable.merge';
import type { SimpleTableNode } from '@/components/editor/editor.type';

export type TableCell = { node: Element; path: Path };

export const MAX_TABLE_PASTE_DIMENSION = 1000;

export function exceedsTablePasteLimit(width: number, height: number) {
  return width > MAX_TABLE_PASTE_DIMENSION || height > MAX_TABLE_PASTE_DIMENSION || width * height > 10000;
}

export function coversEntireTable(editor: Editor, table: Path, first: Range['anchor'], last: Range['focus']) {
  return Editor.isStart(editor, first, table) && Editor.isEnd(editor, last, table);
}

function cellAt(editor: Editor, at: Range['anchor']) {
  return Editor.above<Element>(editor, {
    at,
    match: (node) => Element.isElement(node) && node.type === BlockType.SimpleTableCellBlock,
  });
}

/** The part of a cell that is in a range, without the table around it. */
export function fragmentOfCell([cell, path]: NodeEntry<Element>, { anchor, focus }: Range) {
  return Node.fragment(cell, {
    anchor: { ...anchor, path: Path.relative(anchor.path, path) },
    focus: { ...focus, path: Path.relative(focus.path, path) },
  });
}

/** Whether a range leads from one cell into another one, or into or out of a table. */
export function crossesCells(editor: Editor, { anchor, focus }: Range) {
  return cellAt(editor, anchor)?.[0] !== cellAt(editor, focus)?.[0];
}

/**
 * The selected part of each line when some text of one merged cell is selected. The lines belong to different
 * cells, and other cells can lie between them in the document. All lines together are a range of cells instead.
 */
export function mergedTextRanges(editor: Editor, range = editor.selection): Range[] | undefined {
  if (!range || Range.isCollapsed(range)) return;
  const [first, last] = Range.edges(range);
  const a = cellAt(editor, first);
  const b = a && cellAt(editor, last);

  if (!b || Path.equals(a[1], b[1])) return;
  const table = a[1].slice(0, -2);
  const span = mergedTableCells(Node.get(editor, table) as SimpleTableNode).get(a[0].blockId ?? '');
  const from = span?.members?.indexOf(a[0].blockId ?? '') ?? -1;
  const to = span?.members?.indexOf(b[0].blockId ?? '') ?? -1;

  if (!span?.members || !span.visibleMembers || from < 0 || to < 0) return;
  let whole = true;
  const lines: Range[] = [];

  span.members.forEach((id, i) => {
    if (!span.visibleMembers?.includes(id)) return;
    const line = Editor.range(editor, memberPath(table, span, i));
    const anchor = i === from ? first : line.anchor;
    const focus = i === to ? last : line.focus;

    if (i < from || i > to || !Range.equals(line, { anchor, focus })) whole = false;
    if (i >= from && i <= to) lines.push({ anchor, focus });
  });
  return whole ? undefined : lines;
}

/** A drag spanning cells is rectangular, even though the browser's DOM Range is linear. */
export function tableRange(editor: Editor, range = editor.selection, includeSingle = false): TableCell[][] | undefined {
  if (!range || (!includeSingle && Range.isCollapsed(range))) return;

  const [first, last] = Range.edges(range);
  const a = cellAt(editor, first);

  if (!a) return;
  const b = cellAt(editor, last);

  if (!b) return;
  const single = Path.equals(a[1], b[1]) || !!mergedTextRanges(editor, range);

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

/**
 * The lines of a merged cell when the selected cells are exactly that one. It is copied and replaced like any other text.
 * In a table its covered cells would be blank values, which clear the cells next to the place where it is pasted.
 */
export function mergedCellLines(editor: Editor, rows: TableCell[][]): Range[] | undefined {
  const [{ node, path }] = rows[0];
  const table = path.slice(0, -2);
  const span = mergedTableCells(Node.get(editor, table) as SimpleTableNode).get(node.blockId ?? '');

  if (!span || span.anchor !== node.blockId || span.rows !== rows.length || span.columns !== rows[0].length) return;
  return displayedTableMembers(span).map((id) =>
    Editor.range(editor, memberPath(table, span, span.members?.indexOf(id) ?? 0))
  );
}

export function selectedCellIds(editor: Editor, target: string) {
  const range = tableRange(editor);

  if (!range || (target && !range.some(line => line.some(entry => entry.node.blockId === target)))) return;
  return range.map(line => line.map(entry => entry.node.blockId ?? ''));
}

// Copying, formatting and deleting use the same cells. A merged cell in which
// the selection starts or ends is selected as a whole. A rectangle that only
// passes through a merge takes the cells inside of it, and none of them when it
// clips only covered slots.
export function selectedTableContent(editor: Editor, rows: TableCell[][], range = editor.selection) {
  const table = rows[0][0].path.slice(0, -2);
  const spans = mergedTableCells(Node.get(editor, table) as SimpleTableNode);
  const cells = rows.flat();

  if (!spans.size) return cells;
  const selected = new Set(cells.map(({ node }) => node.blockId));
  const content = cells.filter(({ node }) => {
    const span = node.blockId && spans.get(node.blockId);

    return !span || selected.has(span.anchor);
  });

  for (const point of range ? Range.edges(range) : []) {
    const span = spans.get(cellAt(editor, point)?.[0].blockId ?? '');

    span?.members?.forEach((id, i) => {
      if (selected.has(id)) return;
      const path = memberPath(table, span, i);

      selected.add(id);
      content.push({ node: Node.get(editor, path) as Element, path });
    });
  }

  return content;
}
