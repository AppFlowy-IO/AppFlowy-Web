import { Editor, Element, Node, Path, Range } from 'slate';

import { BlockType } from '@/application/types';

export type TableCell = { node: Element; path: Path };

export const MAX_TABLE_PASTE_DIMENSION = 1000;

export function exceedsTablePasteLimit(width: number, height: number) {
  return width > MAX_TABLE_PASTE_DIMENSION || height > MAX_TABLE_PASTE_DIMENSION || width * height > 10000;
}

/** A drag spanning cells is rectangular, even though the browser's DOM Range is linear. */
export function tableRange(editor: Editor, range = editor.selection, includeSingle = false): TableCell[][] | undefined {
  if (!range || (!includeSingle && Range.isCollapsed(range))) return;

  const cellAt = (at: Range['anchor']) =>
    Editor.above<Element>(editor, {
      at,
      match: (node) => Element.isElement(node) && node.type === BlockType.SimpleTableCellBlock,
    })?.[1];
  const a = cellAt(range.anchor);

  if (!a) return;
  const b = cellAt(range.focus);

  if (!b || (!includeSingle && Path.equals(a, b))) return;
  const table = a.slice(0, -2);

  if (!Path.equals(table, b.slice(0, -2))) return;
  const rows: TableCell[][] = [];
  const top = Math.min(a[table.length], b[table.length]);
  const bottom = Math.max(a[table.length], b[table.length]);
  const left = Math.min(a[table.length + 1], b[table.length + 1]);
  const right = Math.max(a[table.length + 1], b[table.length + 1]);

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
