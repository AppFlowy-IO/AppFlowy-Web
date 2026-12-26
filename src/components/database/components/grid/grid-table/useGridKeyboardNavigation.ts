import { type KeyboardEvent, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';

import { ATTRIBUTION_FIELD_TYPES, FieldType } from '@/application/database-yjs/database.type';
import { type RenderColumn } from '@/components/database/components/grid/grid-column/useRenderFields';
import { getRenderRowKey, type RenderRow, RenderRowType } from '@/components/database/components/grid/grid-row';

type ScrollAxis = { scrollToIndex: (index: number, options?: { align: 'center' }) => void };
type Destination = {
  grid: HTMLElement;
  from: HTMLElement;
  row: number;
  column: number;
  rowKey: string;
  fieldId: string;
  /** Tab continues typing in the next cell; arrows only select it. */
  edit?: boolean;
};

/** How long the selection follows a row whose value was just saved. A sorted grid moves it a frame later. */
const FOLLOW_MS = 1000;

/** Cells that take typing in place. Others open a menu, so Tab only selects them. */
const TYPING_FIELDS = [FieldType.RichText, FieldType.Number, FieldType.URL, FieldType.Time];
const COMPUTED_FIELDS = [
  ...ATTRIBUTION_FIELD_TYPES,
  FieldType.CreatedTime,
  FieldType.LastEditedTime,
  FieldType.Formula,
  FieldType.Rollup,
  FieldType.Summary,
  FieldType.Translate,
];

function focusCell({ grid, from, row, column, rowKey, fieldId, edit }: Destination) {
  const target = grid.querySelector<HTMLElement>(`[data-grid-row="${row}"][data-grid-column="${column}"]`);

  if (!target) return false;
  // A virtualized row may be recycled or reordered before the scroll completes.
  if (target.dataset.rowKey !== rowKey || target.dataset.columnId !== fieldId) return true;
  if (document.activeElement !== from && (from.isConnected || document.activeElement !== document.body)) return true;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (edit) target.click();
  return true;
}

function isTypingInCell(target: HTMLElement, column?: RenderColumn) {
  if (!TYPING_FIELDS.includes(column?.fieldType as FieldType)) return false;
  return target.tagName === 'TEXTAREA' || target.isContentEditable;
}

/** A focused cell is a keyboard selection. Only opening its editor changes the grid's active cell. */
export function useGridKeyboardNavigation(
  rows: RenderRow[],
  columns: RenderColumn[],
  vertical: ScrollAxis,
  horizontal: ScrollAxis
) {
  const pending = useRef<Destination>();
  const latestRows = useRef(rows);
  const saved = useRef<{ goToRow: () => void; until: number }>();

  useLayoutEffect(() => {
    const isReordered = latestRows.current !== rows;

    latestRows.current = rows;
    if (pending.current && focusCell(pending.current)) pending.current = undefined;
    // The selected cell can also be gone because the user scrolled away from it. Only follow a row that moved.
    const isCellGone = isReordered && document.activeElement === document.body;

    if (isCellGone && saved.current && performance.now() < saved.current.until) saved.current.goToRow();
  });

  return (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.shiftKey && event.key !== 'Tab') return;
    const grid = event.currentTarget;
    const target = event.target as HTMLElement;
    const from = target.closest<HTMLElement>('[data-grid-row]');

    if (!from || !grid.contains(from)) return;
    const row = Number(from.dataset.gridRow);
    const column = Number(from.dataset.gridColumn);
    /** Returns how to go to a cell of the edited row. The value just saved can move the row, now or a frame later. */
    const followRow = (next: number, edit = false) => {
      const goToRow = () => {
        const nextRow = latestRows.current.findIndex((item) =>
          from.isConnected ? getRenderRowKey(item) === from.dataset.rowKey : item.rowId === rows[row].rowId
        );

        if (nextRow < 0) return;
        const { fieldId = '' } = columns[next];
        const rowKey = getRenderRowKey(latestRows.current[nextRow]);
        const destination = { grid, from, row: nextRow, column: next, rowKey, fieldId, edit };

        if (focusCell(destination)) return;
        pending.current = destination;
        horizontal.scrollToIndex(next);
        if (!from.isConnected) vertical.scrollToIndex(nextRow, { align: 'center' });
      };

      saved.current = { goToRow, until: performance.now() + FOLLOW_MS };
      return goToRow;
    };

    if (event.key === 'Escape' && target.tagName === 'TEXTAREA' && columns[column]?.fieldType === FieldType.Number) {
      // Let the editor save and unmount first. Focusing its parent early would save the draft again on blur.
      requestAnimationFrame(() => {
        if (target.isConnected || document.activeElement !== document.body) return;
        const goToRow = followRow(column);

        if (from.isConnected) from.focus({ preventScroll: true });
        else goToRow();
      });
      return;
    }

    if (event.key === 'Tab') {
      const editing = target !== from;

      // A menu or a row action keeps its own Tab.
      if (event.defaultPrevented || (editing && !isTypingInCell(target, columns[column]))) return;
      const step = event.shiftKey ? -1 : 1;
      let next = column + step;

      while (columns[next]?.fieldId && COMPUTED_FIELDS.includes(columns[next].fieldType as FieldType)) next += step;
      const isEnd = !columns[next]?.fieldId;

      // Past the end of the row, a selected cell lets the browser move on.
      if (isEnd && !editing) return;
      // An edited one stays selected.
      if (isEnd) next = column;
      event.preventDefault();
      event.stopPropagation();
      pending.current = undefined;
      if (editing) {
        // Leaving the editor saves its draft, unless that is too long to be saved.
        flushSync(() => from.focus({ preventScroll: true }));
        if (target.isConnected && target.getAttribute('aria-invalid') === 'true') {
          target.focus();
          return;
        }
      }

      followRow(next, editing && !isEnd && TYPING_FIELDS.includes(columns[next].fieldType as FieldType))();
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
