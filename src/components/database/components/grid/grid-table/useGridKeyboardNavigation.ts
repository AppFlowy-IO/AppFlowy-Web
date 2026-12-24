import { type KeyboardEvent, useLayoutEffect, useRef } from 'react';

import { FieldType } from '@/application/database-yjs';
import { type RenderColumn } from '@/components/database/components/grid/grid-column/useRenderFields';
import { getRenderRowKey, type RenderRow, RenderRowType } from '@/components/database/components/grid/grid-row';

type ScrollAxis = { scrollToIndex: (index: number) => void };
type Destination = {
  grid: HTMLElement;
  from: HTMLElement;
  row: number;
  column: number;
  rowKey: string;
  fieldId: string;
};

function focusCell({ grid, from, row, column, rowKey, fieldId }: Destination) {
  const target = grid.querySelector<HTMLElement>(`[data-grid-row="${row}"][data-grid-column="${column}"]`);

  if (!target) return false;
  // A virtualized row may be recycled or reordered before the scroll completes.
  if (target.dataset.rowKey !== rowKey || target.dataset.columnId !== fieldId) return true;
  if (document.activeElement !== from && (from.isConnected || document.activeElement !== document.body)) return true;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return true;
}

/** A focused cell is a keyboard selection. Only opening its editor changes the grid's active cell. */
export function useGridKeyboardNavigation(
  rows: RenderRow[],
  columns: RenderColumn[],
  vertical: ScrollAxis,
  horizontal: ScrollAxis
) {
  const pending = useRef<Destination>();

  useLayoutEffect(() => {
    if (pending.current && focusCell(pending.current)) pending.current = undefined;
  });

  return (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const grid = event.currentTarget;
    const target = event.target as HTMLElement;
    const from = target.closest<HTMLElement>('[data-grid-row]');

    if (!from || !grid.contains(from)) return;
    const row = Number(from.dataset.gridRow);
    const column = Number(from.dataset.gridColumn);

    if (event.key === 'Escape' && target.tagName === 'TEXTAREA' && columns[column]?.fieldType === FieldType.Number) {
      // Let the editor unmount first. Focusing its parent early would commit the cancelled draft on blur.
      requestAnimationFrame(() => {
        if (from.isConnected && !target.isConnected && document.activeElement === document.body) {
          from.focus({ preventScroll: true });
        }
      });
      return;
    }

    // Do not intercept an input's caret, a property menu, or a row action.
    if (target !== from) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      from.click();
      return;
    }

    const dy = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    const dx = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;

    if (!dy && !dx) return;
    event.preventDefault();
    event.stopPropagation();
    pending.current = undefined;
    let next = row + dy;

    while (dy && rows[next] && rows[next].type !== RenderRowType.Row) next += dy;
    const fieldId = columns[column + dx]?.fieldId;

    if (!fieldId || !rows[next]) return;
    const destination = { grid, from, row: next, column: column + dx, rowKey: getRenderRowKey(rows[next]), fieldId };

    if (focusCell(destination)) return;
    pending.current = destination;
    if (dx) horizontal.scrollToIndex(column + dx);
    if (dy) vertical.scrollToIndex(next);
  };
}
