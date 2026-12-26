import { type Editor, Element, Node } from 'slate';

import { tableRange } from '@/application/slate-yjs/utils/simple-table-range';
import { BlockType, YjsEditorKey } from '@/application/types';
import type { SimpleTableCellBlockNode, SimpleTableNode, SimpleTableRowNode } from '@/components/editor/editor.type';

import { isSimpleTableCellNode, isSimpleTableRowNode } from './simple-table.utils';

export type TableSpan = { anchor: string; anchorRow: number; anchorCol: number; rows: number; columns: number };

function blank(cell: SimpleTableCellBlockNode) {
  const blocks = cell.children.filter(child => Element.isElement(child) && child.type !== YjsEditorKey.text);

  return blocks.length === 1 && Element.isElement(blocks[0]) && blocks[0].type === BlockType.Paragraph &&
    blocks[0].children.every(child => Element.isElement(child) && child.type === YjsEditorKey.text) &&
    Node.string(blocks[0]) === '';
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

// A partial copy, reordered group or new content in a covered cell must
// remain visible. Never trust a span without checking its complete membership.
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
    const { row_span: rows, column_span: columns } = first.cell.data ?? {};

    if (!rows || !columns || !Number.isSafeInteger(rows) || !Number.isSafeInteger(columns) ||
        rows < 1 || columns < 1 || group.length < 2 || rows * columns !== group.length) continue;
    if (!group.every(({ cell, row, col }, i) =>
      row === first.row + Math.floor(i / columns) && col === first.col + i % columns &&
      (!i || (cell.data?.row_span === undefined && cell.data?.column_span === undefined && blank(cell))))) continue;
    const span = { anchor: first.cell.blockId, anchorRow: first.rawRow, anchorCol: first.rawCol, rows, columns };

    for (const { cell } of group) spans.set(cell.blockId, span);
  }

  tableSpans.set(table, spans);
  return spans;
}

export function selectedCellIds(editor: Editor, target: string) {
  const range = tableRange(editor);

  if (!range || (target && !range.some(line => line.some(entry => entry.node.blockId === target)))) return;
  if (!range.every(line => line.every(({ node }) => isSimpleTableCellNode(node)))) return;

  return range.map(line => line.map(entry => entry.node.blockId ?? ''));
}
