import { BlockData, SimpleTableData, TableAlignType } from '@/application/types';
import { SimpleTableNode } from '@/components/editor/editor.type';

import { isSimpleTableCellNode, isSimpleTableRowNode } from './simple-table.utils';

export type Target = { row?: number; column?: number };

export function effectiveAlign(
  data: SimpleTableData,
  row: number,
  column: number,
  cell?: BlockData & { row_align_override?: string }
) {
  if (cell?.align) return Object.values(TableAlignType).find((value) => value.toLowerCase() === cell.align);
  const horizontal = data.row_aligns?.[row];
  const vertical = data.column_aligns?.[column];

  // Native clients move the cell with its content. Ignore a stale tie-breaker
  // if either axis was subsequently changed by a client without this field.
  if (horizontal && vertical && cell?.row_align_override === horizontal + '/' + vertical) return horizontal;
  return vertical ?? horizontal;
}

export function uniformAlignment(table: SimpleTableNode, target: Target = {}) {
  let current: TableAlignType | undefined;

  for (const [r, row] of table.children.filter(isSimpleTableRowNode).entries()) {
    if (target.row !== undefined && r !== target.row) continue;
    for (const [c, cell] of row.children.filter(isSimpleTableCellNode).entries()) {
      if (target.column !== undefined && c !== target.column) continue;
      const value = effectiveAlign(table.data, r, c, cell.data) ?? TableAlignType.Left;

      if (current && current !== value) return;
      current = value;
    }
  }

  return current;
}
