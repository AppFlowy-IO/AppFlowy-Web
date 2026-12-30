import { VirtualItem } from '@tanstack/react-virtual';
import { memo, useMemo } from 'react';

import { FieldType, useFieldSelector, useReadOnly } from '@/application/database-yjs';
import { YjsDatabaseKey } from '@/application/types';
import type { CellTint } from '@/components/database/components/conditional-color/row-tint';
import OpenAction from '@/components/database/components/database-row/OpenAction';
import GridCell from '@/components/database/components/grid/grid-cell/GridCell';
import { GridColumnType, RenderColumn } from '@/components/database/components/grid/grid-column/useRenderFields';
import { getRenderRowKey, RenderRow, RenderRowType } from '@/components/database/components/grid/grid-row';
import {
  useGridInteractionActions,
  useGridOptions,
  useIsGridCellActive,
  useIsGridRowHovered,
} from '@/components/database/grid/useGridContext';
import { isFieldEditingDisabled } from '@/components/database/utils/field-editing';
import { cn } from '@/lib/utils';

/** One cell of a grid row; like the row, it takes the row's index and render row, not the whole stream. */
function GridVirtualColumn({
  rowIndex,
  rowData,
  columns,
  column,
  gap,
  onResizeColumnStart,
  tint,
}: {
  rowIndex: number;
  rowData: RenderRow;
  columns: RenderColumn[];
  column: VirtualItem;
  gap?: number;
  onResizeColumnStart?: (fieldId: string, element: HTMLElement) => void;
  /** Set if the cell has another color than its row. */
  tint?: CellTint;
}) {
  const rowKey = getRenderRowKey(rowData);
  const { setActiveCell } = useGridInteractionActions();
  const readOnly = useReadOnly();
  const columnData = useMemo(() => columns[column.index], [columns, column.index]);
  const { field } = useFieldSelector(columnData.fieldId || '');
  const fieldType = field ? (Number(field?.get(YjsDatabaseKey.type)) as FieldType) : undefined;
  const disableRelationRollupEdit = isFieldEditingDisabled(fieldType);
  const notNeedSelected = useMemo(
    () =>
      [
        FieldType.Checkbox,
        FieldType.Summary,
        FieldType.Translate,
        FieldType.CreatedTime,
        FieldType.LastEditedTime,
      ].includes(fieldType as FieldType) || disableRelationRollupEdit,
    [disableRelationRollupEdit, fieldType]
  );
  const active = useIsGridCellActive(rowKey, columnData.fieldId || '');
  const hovered = useIsGridRowHovered(rowKey, Boolean(columnData.isPrimary));
  const isActiveCell = !notNeedSelected && active && fieldType !== undefined && columnData.fieldId !== undefined;
  const isHoverRow = hovered && !isActiveCell;

  const primaryCell = Boolean(columnData.isPrimary && rowData.rowId);
  const openPrimary = useGridOptions().rows?.openPrimary;
  const showActions = primaryCell && isHoverRow;
  // Wrapped rows must keep their height as the pointer moves across the grid.
  const reserveActionSpace = primaryCell && (isHoverRow || columnData.wrap);
  const rowType = rowData.type;
  const navigable = rowType === RenderRowType.Row && columnData.type === GridColumnType.Field;

  return (
    <div
      tabIndex={navigable ? -1 : undefined}
      data-grid-row={navigable ? rowIndex : undefined}
      data-grid-column={navigable ? column.index : undefined}
      data-column-id={columnData.fieldId}
      data-row-key={rowKey}
      data-parity-id={
        rowType === RenderRowType.Header && column.index === 0 ? 'dash-widget-grid-first-column' : undefined
      }
      data-active-cell={isActiveCell || undefined}
      data-hover-row={isHoverRow || undefined}
      key={column.key}
      data-is-primary={columnData.isPrimary}
      onClick={(e) => {
        if (primaryCell && openPrimary) return;
        if (readOnly) return;
        if (disableRelationRollupEdit) return;
        if (
          rowData.type === RenderRowType.Row &&
          columnData.type === GridColumnType.Field &&
          rowData.rowId &&
          columnData.fieldId
        ) {
          e.stopPropagation();
          setActiveCell({
            rowId: rowData.rowId,
            rowKey,
            fieldId: columnData.fieldId,
          });
        }
      }}
      className={cn(
        'grid-row-cell relative min-h-fit',
        navigable && 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick',
        // The cell already has 8px of padding. Leave 1px on either side of the 26px opener.
        reserveActionSpace && 'pr-[20px]',
        readOnly ||
          [FieldType.CreatedTime, FieldType.LastEditedTime].includes(fieldType as FieldType) ||
          disableRelationRollupEdit
          ? 'cursor-text'
          : 'cursor-pointer',
        columnData.wrap ? 'whitespace-prewrap' : 'whitespace-nowrap',
        rowType === RenderRowType.Header && 'hover:bg-fill-content-hover',
        column.index === 0 || rowType === RenderRowType.CalculateRow ? '' : 'border-l border-border-primary',
        rowIndex === 0 || rowType === RenderRowType.CalculateRow ? '' : 'border-t border-border-primary',
        readOnly && rowType === RenderRowType.CalculateRow ? 'border-t border-border-primary' : ''
      )}
      {...tint}
      style={{
        width: column.size,
        marginInlineStart: gap || undefined,
        ...tint?.style,
      }}
    >
      <GridCell
        rowIndex={rowIndex}
        rowData={rowData}
        columnIndex={column.index}
        columns={columns}
        onResizeColumnStart={onResizeColumnStart}
      />

      {showActions && (
        <div className={'absolute right-px top-1/2 z-10 min-w-0 -translate-y-1/2'}>
          <OpenAction rowId={rowData.rowId!} />
        </div>
      )}
      {isActiveCell && (
        <div
          className={
            'pointer-events-none absolute bottom-[-1px] left-0 top-[-0.5px] z-10 w-[calc(100%+1px)] rounded-[2px] border-2 border-border-theme-thick'
          }
        />
      )}
    </div>
  );
}

export default memo(GridVirtualColumn);
