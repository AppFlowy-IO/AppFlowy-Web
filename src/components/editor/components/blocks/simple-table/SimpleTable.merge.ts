import { type Editor, Element, Node, type Path } from 'slate';

import type { TableCell } from '@/application/slate-yjs/utils/simple-table-range';
import { BlockType, YjsEditorKey } from '@/application/types';
import type { SimpleTableCellBlockNode, SimpleTableNode, SimpleTableRowNode } from '@/components/editor/editor.type';

import { isSimpleTableCellNode, isSimpleTableRowNode } from './simple-table.utils';

export type TableSpan = {
  anchor: string;
  anchorRow: number;
  anchorCol: number;
  rows: number;
  columns: number;
  // Only new in-place merges render paragraphs owned by other cells.
  members?: string[];
  visibleMembers?: string[];
};

// An edit creates a new table and row, but leaves unaffected cell objects intact.
const blankCells = new WeakMap<SimpleTableCellBlockNode, boolean>();

export function isBlankTableCell(cell: SimpleTableCellBlockNode) {
  const cached = blankCells.get(cell);

  if (cached !== undefined) return cached;
  const blocks = cell.children.filter(child => Element.isElement(child) && child.type !== YjsEditorKey.text);
  const empty = blocks.length === 1 && Element.isElement(blocks[0]) && blocks[0].type === BlockType.Paragraph &&
    blocks[0].children.every(child => !Element.isElement(child) || child.type === YjsEditorKey.text) &&
    Node.string(blocks[0]) === '';

  blankCells.set(cell, empty);
  return empty;
}

// Slate replaces edited nodes along the path to the root. Cache by immutable
// node identity so typing invalidates only the edited row's membership.
type Member = { cell: SimpleTableCellBlockNode; col: number; rawCol: number; id: string };
const rowMembers = new WeakMap<SimpleTableRowNode, Member[]>();
const tableSpans = new WeakMap<SimpleTableNode, ReadonlyMap<string, TableSpan>>();

function mergeMembers(row: SimpleTableRowNode) {
  const cached = rowMembers.get(row);

  if (cached) return cached;
  const members: Member[] = [];
  let col = 0;

  row.children.forEach((cell, rawCol) => {
    if (!isSimpleTableCellNode(cell)) return;
    const id = cell.data?.merge_id;

    if (typeof id === 'string' && id) members.push({ cell, col, rawCol, id });
    col++;
  });
  rowMembers.set(row, members);
  return members;
}

// Older groups are valid only while the covered cells are blank. New groups
// render every member. Malformed or unknown layouts stay unmerged.
export function mergedTableCells(table: SimpleTableNode) {
  const cached = tableSpans.get(table);

  if (cached) return cached;
  const groups = new Map<string, (Member & { row: number; rawRow: number })[]>();
  const spans = new Map<string, TableSpan>();
  let row = 0;

  table.children.forEach((line, rawRow) => {
    if (!isSimpleTableRowNode(line)) return;
    for (const member of mergeMembers(line)) {
      const group = groups.get(member.id) ?? [];

      group.push({ ...member, row, rawRow });
      groups.set(member.id, group);
    }

    row++;
  });
  for (const group of groups.values()) {
    const first = group[0];
    const { row_span: rows, column_span: columns, merge_content: content } = first.cell.data ?? {};
    const inPlace = content === 'members';

    if ((content !== undefined && !inPlace) || !rows || !columns ||
        !Number.isSafeInteger(rows) || !Number.isSafeInteger(columns) ||
        rows < 1 || columns < 1 || group.length < 2 || rows * columns !== group.length) continue;
    if (!group.every(({ cell, row, col }, i) =>
      row === first.row + Math.floor(i / columns) && col === first.col + i % columns &&
      (!i || (cell.data?.row_span === undefined && cell.data?.column_span === undefined &&
        cell.data?.merge_content === undefined && (inPlace || isBlankTableCell(cell)))))) continue;
    const span: TableSpan = { anchor: first.cell.blockId, anchorRow: first.rawRow, anchorCol: first.rawCol, rows, columns };

    if (inPlace) {
      span.members = group.map(({ cell }) => cell.blockId);
      span.visibleMembers = group.filter(({ cell }) => !isBlankTableCell(cell)).map(({ cell }) => cell.blockId);
    }

    for (const { cell } of group) spans.set(cell.blockId, span);
  }

  tableSpans.set(table, spans);
  return spans;
}

/**
 * The menu and the command must agree: the cells form a full rectangle and none of them is merged yet.
 * Their content does not matter, because a merge only changes the layout.
 */
export function canMergeTableCells(grid: string[][], merged: { has(id: string): boolean }, ids: string[][]) {
  const [first] = ids;
  const top = grid.findIndex(row => row.includes(first?.[0]));

  if (top < 0 || ids.length * first.length < 2) return false;
  const left = grid[top].indexOf(first[0]);

  return ids.every((row, r) => row.length === first.length &&
    row.every((id, c) => grid[top + r]?.[left + c] === id && !merged.has(id)));
}

/** Where the cell of a line lies in the document, counted in reading order. */
export function memberPath(table: Path, span: TableSpan, index: number): Path {
  return [...table, span.anchorRow + Math.floor(index / span.columns), span.anchorCol + (index % span.columns)];
}

// Keep the caret's paragraph visible after its last character is erased.
// Rendering and arrow navigation must agree on its position in reading order.
export function displayedTableMembers(span: TableSpan, active?: string) {
  const visible = span.visibleMembers ?? [];

  if (!active || visible.includes(active) || !span.members?.includes(active)) {
    return visible.length ? visible : [span.anchor];
  }

  const ids = new Set(visible);

  return span.members.filter(id => id === active || ids.has(id));
}

// A reverse drag can start its rectangle on a covered slot whose anchor is
// outside the selection. Never redirect an edit into that unselected anchor.
export function visibleTableCells(editor: Editor, rows: TableCell[][]) {
  const table = Node.get(editor, rows[0][0].path.slice(0, -2)) as SimpleTableNode;
  const spans = mergedTableCells(table);
  const cells = rows.flat();

  if (!spans.size) return cells;
  return cells.filter(({ node }) => {
    const span = node.blockId && spans.get(node.blockId);

    return !span || span.anchor === node.blockId;
  });
}
