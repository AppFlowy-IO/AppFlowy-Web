import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { attachClosestEdge, extractClosestEdge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge';
import { VirtualItem } from '@tanstack/react-virtual';
import { uniqBy } from 'lodash-es';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useReadOnly, useSortsSelector } from '@/application/database-yjs';
import { cellTint, rowTint } from '@/components/database/components/conditional-color/row-tint';
import { useRowColors } from '@/components/database/components/conditional-color/useRowColors';
import { DropRowIndicator } from '@/components/database/components/drag-and-drop/DropRowIndicator';
import { HOVER_CONTROLS_WIDTH, HoverControls } from '@/components/database/components/grid/controls/HoverControls';
import {
  GridDragState,
  ItemState,
  useGridDragContext,
} from '@/components/database/components/grid/drag-and-drop/GridDragContext';
import { RenderColumn } from '@/components/database/components/grid/grid-column';
import GridVirtualColumn from '@/components/database/components/grid/grid-column/GridVirtualColumn';
import { GridRowProvider } from '@/components/database/components/grid/grid-row/GridRowContext';
import { useGridRowDraggable } from '@/components/database/components/grid/grid-row/useGridRowDraggable';
import { getRenderRowKey, RenderRow, RenderRowType } from '@/components/database/components/grid/grid-row/useRenderRows';
import { GridRowFrame } from '@/components/database/components/grid/GridFrames';
import { ClearSortingConfirm } from '@/components/database/components/sorts/ClearSortingConfirm';
import {
  useGridContext,
  useGridInteractionActions,
  useGridOptions,
  useIsGridRowActive,
} from '@/components/database/grid/useGridContext';
import { cn } from '@/lib/utils';

const idleState: ItemState = { type: GridDragState.IDLE };

/**
 * One row of the grid. It takes its index and its own render row, not the
 * virtualizer's item or the whole stream: both are new whenever rows are
 * added, and a row that did not change keeps its render then.
 */
function GridVirtualRow({
  rowIndex,
  rowData,
  columns,
  columnItems,
  totalSize,
  onResizeColumnStart,
  isSticky,
}: {
  isSticky?: boolean;
  columnItems: VirtualItem[];
  rowIndex: number;
  rowData: RenderRow;
  totalSize: number;
  columns: RenderColumn[];
  onResizeColumnStart?: (fieldId: string, element: HTMLElement) => void;
}) {
  const { registerRow, rowInstanceId: instanceId } = useGridDragContext();
  const rowId = rowData.rowId as string;
  const rowKey = getRenderRowKey(rowData);
  const rowType = rowData.type;
  const { isGrouped } = useGridContext();
  const { rows } = useGridOptions();
  const canDrag = !isGrouped && rows?.reorder !== false;
  const { setHoverRowKey } = useGridInteractionActions();
  const hasActiveCell = useIsGridRowActive(rowKey);
  const readOnly = useReadOnly();
  const innerRef = useRef<HTMLDivElement>(null);
  const dragHandleRef = useRef<HTMLDivElement | null>(null);
  // A stable ref callback keeps the memoized hover controls from re-rendering with the row.
  const setDragHandle = useCallback((element: HTMLDivElement | null) => {
    dragHandleRef.current = element;
  }, []);
  const [state, setState] = useState<ItemState>(idleState);
  const sorts = useSortsSelector();

  const [openClearSortsConfirmed, setOpenClearSortsConfirmed] = useState(false);

  const hasSorted = sorts.length > 0;
  const [before, after] = useMemo(
    () =>
      columnItems.length > 0 ? [columnItems[0].start, totalSize - columnItems[columnItems.length - 1].end] : [0, 0],
    [columnItems, totalSize]
  );

  const isRegularRow = rowType === RenderRowType.Row;
  const colors = useRowColors(isRegularRow ? rowId : undefined);
  // Header cells read this context: a new value on each render of the row
  // would re-render every header cell, with its field menu and dialogs.
  const rowContextValue = useMemo(() => ({ isSticky }), [isSticky]);

  useEffect(() => {
    const element = innerRef.current;
    const dragHandle = dragHandleRef.current;

    // The handle mounts with the hover controls, which only an editable grid
    // renders: `readOnly` re-runs this effect when they mount or unmount.
    if (!element || !dragHandle || !isRegularRow || !canDrag || readOnly) return;

    const data = {
      instanceId,
      rowId,
      index: rowIndex,
    };

    return combine(
      registerRow({ rowId, element }),
      dropTargetForElements({
        element,
        canDrop: ({ source }) => {
          if (hasSorted) {
            setOpenClearSortsConfirmed(true);
            return false;
          }

          return source.data && source.data.instanceId === instanceId && source.data.rowId !== rowId;
        },
        getIsSticky: () => true,
        getData({ input }) {
          return attachClosestEdge(data, {
            element,
            input,
            allowedEdges: ['top', 'bottom'],
          });
        },
        onDrag({ self }) {
          const closestEdge = extractClosestEdge(self.data);

          setState((current) => {
            if (current.type === GridDragState.IS_OVER && current.closestEdge === closestEdge) {
              return current;
            }

            return { type: GridDragState.IS_OVER, closestEdge };
          });
        },
        onDragLeave() {
          setState(idleState);
        },
        onDrop() {
          setState(idleState);
        },
      })
    );
  }, [hasSorted, rowId, rowIndex, registerRow, instanceId, dragHandleRef, canDrag, isRegularRow, readOnly]);

  // Turning read-only mid-drag unregisters the row, and the adapter ends a drag (onDrop,
  // onDragLeave) only for entries still registered, so the row resets here: not in the
  // registrations' cleanups, which also run when a drag only re-registers (a new rowIndex), and
  // only when it shows a drag, as setting even an unchanged state here renders every row again.
  useEffect(() => {
    if (readOnly && state.type !== GridDragState.IDLE) setState(idleState);
  }, [readOnly, state.type]);

  useGridRowDraggable({
    elementRef: innerRef,
    dragHandleRef,
    // Only an editable row has a handle. Firefox prevents text selection
    // inside a native draggable ancestor.
    enabled: isRegularRow && !readOnly && !hasActiveCell && canDrag,
    instanceId,
    rowId,
    rowIndex,
    setState,
  });

  const children = useMemo(() => {
    return uniqBy(columnItems, 'key').map((column, index, items) => {
      // A focused draft can be separated from the visible columns by an unrendered range.
      const gap = index === 0 ? 0 : column.start - items[index - 1].end;
      const cellColor = colors?.cells?.[columns[column.index].fieldId ?? ''];

      return (
        <GridVirtualColumn
          key={column.key}
          columns={columns}
          rowIndex={rowIndex}
          rowData={rowData}
          column={column}
          gap={gap}
          onResizeColumnStart={onResizeColumnStart}
          tint={cellTint(cellColor, colors?.color)}
        />
      );
    });
  }, [columnItems, columns, rowIndex, rowData, onResizeColumnStart, colors]);

  return (
    <GridRowProvider value={rowContextValue}>
      <div
        onMouseMove={() => setHoverRowKey(rowKey)}
        onMouseLeave={() => setHoverRowKey(undefined)}
        ref={innerRef}
        className={cn('relative flex')}
      >
        <div style={{ width: `${before}px` }}>
          {isRegularRow && !readOnly && (
            <HoverControls
              compact={before < HOVER_CONTROLS_WIDTH}
              state={state}
              dragHandleRef={setDragHandle}
              rowId={rowId}
              rowKey={rowKey}
              groupFieldId={rowData.groupFieldId}
              groupFieldType={rowData.groupFieldType}
              groupId={rowData.groupId}
              canDrag={canDrag}
            />
          )}
        </div>
        <GridRowFrame
          data-testid={`grid-row-${rowId}`}
          data-row-key={rowKey}
          data-parity-id={
            rowType === RenderRowType.Header
              ? 'dash-widget-grid-header'
              : isRegularRow
              ? 'dash-widget-grid-row'
              : undefined
          }
          className={state.type === GridDragState.DRAGGING ? 'opacity-40' : undefined}
          {...rowTint(colors?.color)?.props}
        >
          {children}
          {state.type === GridDragState.IS_OVER && isRegularRow && state.closestEdge && (
            <DropRowIndicator edge={state.closestEdge} />
          )}
        </GridRowFrame>

        <div style={{ width: `${after}px` }} />
      </div>
      {openClearSortsConfirmed && (
        <ClearSortingConfirm onClose={() => setOpenClearSortsConfirmed(false)} open={openClearSortsConfirmed} />
      )}
    </GridRowProvider>
  );
}

export default memo(GridVirtualRow);
