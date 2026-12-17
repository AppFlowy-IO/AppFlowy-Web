import { BlockData, SimpleTableData, TableAlignType } from '@/application/types';
import { SimpleTableNode } from '@/components/editor/editor.type';

import { isSimpleTableCellNode, isSimpleTableRowNode } from './simple-table.utils';

export type Target = { row?: number; column?: number };

// Flutter persists lowercase keys while Web uses the title-case radio values.
function alignment(value?: string) {
  switch (value?.toLowerCase()) {
    case 'left':
      return TableAlignType.Left;
    case 'center':
      return TableAlignType.Center;
    case 'right':
      return TableAlignType.Right;
  }
}

export function effectiveAlign(
  data: SimpleTableData,
  row: number,
  column: number,
  cell?: BlockData & { row_align_override?: string }
) {
  const override = alignment(cell?.align);

  if (override) return override;
  const horizontal = data.row_aligns?.[row];
  const vertical = data.column_aligns?.[column];

  // Native clients move the cell with its content. Ignore a stale tie-breaker
  // if either axis was subsequently changed by a client without this field.
  if (horizontal && vertical && cell?.row_align_override === horizontal + '/' + vertical) return alignment(horizontal);
  return alignment(vertical) ?? alignment(horizontal);
}

export function selectedAlignment(table: SimpleTableNode, target: Target = {}) {
  let current: TableAlignType | undefined;

  for (const [r, row] of table.children.filter(isSimpleTableRowNode).entries()) {
    if (target.row !== undefined && r !== target.row) continue;
    for (const [c, cell] of row.children.filter(isSimpleTableCellNode).entries()) {
      if (target.column !== undefined && c !== target.column) continue;
      const value = effectiveAlign(table.data, r, c, cell.data) ?? TableAlignType.Left;

      if (current && current !== value) {
        // A cell or column override does not clear the row's own setting.
        if (target.row !== undefined && target.column === undefined) return alignment(table.data.row_aligns?.[target.row]);
        return;
      }

      current = value;
    }
  }

  return current;
}
