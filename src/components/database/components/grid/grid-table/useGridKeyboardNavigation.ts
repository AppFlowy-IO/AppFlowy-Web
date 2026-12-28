import { type KeyboardEvent, useCallback, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';

import { ATTRIBUTION_FIELD_TYPES, FieldType } from '@/application/database-yjs/database.type';
import { type RenderColumn } from '@/components/database/components/grid/grid-column/useRenderFields';
import { getRenderRowKey, type RenderRow, RenderRowType } from '@/components/database/components/grid/grid-row';

type ScrollAxis = { scrollToIndex: (index: number) => void };
type RowAxis = ScrollAxis & { scrollElement: Element | null; measurementsCache: { start: number }[] };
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
/** The row whose value was just saved, and one of its cells to keep selected. */
type EditedRow = {
  isInPlace: () => boolean;
  goToRow: () => void;
  cleanup: () => void;
  until: number;
  hasMoved?: boolean;
};

/** How long the selection follows a row whose value was just saved. A sorted grid moves it a frame later. */
const FOLLOW_MS = 1000;
/** Keys that leave an open editor. Every other key types in it. */
const LEAVE_KEYS = ['Enter', 'Escape', 'Tab'];
/** Keys that do nothing until another one is pressed with them. */
const MODIFIER_KEYS = ['Alt', 'Control', 'Meta', 'Shift'];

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

/** Whether a cell shows its first line, or its last one while the user types in it. */
function isInSight(cell: Element) {
  const { left, top, bottom, width } = cell.getBoundingClientRect();
  const shows = (y: number) => cell.contains(document.elementFromPoint(left + width / 2, y));

  if (shows(top + 8) && shows(top + 30)) return true;
  return cell !== document.activeElement && shows(bottom - 30) && shows(bottom - 8);
}

/** Scrolls a cell to the middle of the window. At the top, the headers would cover it. */
function showCell(cell: Element, scrollElement: Element | null) {
  cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (!scrollElement) return;
  const middle = scrollElement.getBoundingClientRect().top + scrollElement.clientHeight / 2;

  scrollElement.scrollTop += cell.getBoundingClientRect().top - middle;
}

function isTypingInCell(target: HTMLElement, column?: RenderColumn) {
  if (!TYPING_FIELDS.includes(column?.fieldType as FieldType)) return false;
  return target.tagName === 'TEXTAREA' || target.isContentEditable;
}

/** A focused cell is a keyboard selection. Only opening its editor changes the grid's active cell. */
export function useGridKeyboardNavigation(
  rows: RenderRow[],
  columns: RenderColumn[],
  vertical: RowAxis,
  horizontal: ScrollAxis
) {
  const pending = useRef<Destination>();
  const latestRows = useRef(rows);
  const latestColumns = useRef(columns);
  const saved = useRef<EditedRow>();

  const stopFollowing = useCallback(() => {
    if (!saved.current) return;
    saved.current.cleanup();
    saved.current = undefined;
    pending.current = undefined;
  }, []);

  useLayoutEffect(() => stopFollowing, [stopFollowing]);

  /** Once the edited row has moved, keeps its cell selected and in sight. */
  const follow = () => {
    const { current } = saved;

    if (!current || performance.now() >= current.until) return;
    if (!current.isInPlace()) current.hasMoved = true;
    if (!current.hasMoved) return;
    // The cell is gone when the row is far away, or when the rows around it turn out to be higher than estimated.
    if (document.activeElement === document.body) current.goToRow();
    const cell = document.activeElement?.closest('[data-grid-row]');

    if (cell && !isInSight(cell)) showCell(cell, vertical.scrollElement);
  };

  useLayoutEffect(() => {
    latestRows.current = rows;
    latestColumns.current = columns;
    const destination = pending.current;

    if (destination) {
      const { row, column, rowKey, fieldId } = destination;
      const moved = !rows[row] || getRenderRowKey(rows[row]) !== rowKey || columns[column]?.fieldId !== fieldId;

      // Sorting or moving a column while scrolling changes the target's position, not its identity.
      if (moved && saved.current) {
        pending.current = undefined;
        saved.current.goToRow();
      } else if (focusCell(destination)) pending.current = undefined;
    }

    follow();
  });

  return (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    const grid = event.currentTarget;
    const target = event.target as HTMLElement;
    const from = target.closest<HTMLElement>('[data-grid-row]');

    if (!from || !grid.contains(from)) return;
    // Undo and other shortcuts stay at the row. Undo can even move it again.
    const isShortcut = (event.ctrlKey || event.metaKey) && event.key.length === 1;
    const staysAtCell =
      target === from ? isShortcut || MODIFIER_KEYS.includes(event.key) : !LEAVE_KEYS.includes(event.key);

    if (!staysAtCell) stopFollowing();
    if (event.altKey || event.ctrlKey || event.metaKey || (event.shiftKey && event.key !== 'Tab')) return;
    const row = Number(from.dataset.gridRow);
    const column = Number(from.dataset.gridColumn);
    // A Button cell has no editor. Enter presses its button, which then has the focus in place of the cell.
    const button = columns[column]?.fieldType === FieldType.Button ? from.querySelector('button') : null;
    const isSelected = target === from || target === button;
    /** Returns how to go to a cell of the edited row. The value just saved can move the row, now or a frame later. */
    const followRow = (next: number, edit = false) => {
      const isEdited = (item?: RenderRow) => item && getRenderRowKey(item) === from.dataset.rowKey;
      const goToRow = () => {
        let nextRow = isEdited(latestRows.current[row]) ? row : latestRows.current.findIndex(isEdited);

        // The key names the group, and the saved value can change that.
        if (nextRow < 0) nextRow = latestRows.current.findIndex((item) => item.rowId === rows[row].rowId);
        if (nextRow < 0) return;
        const { fieldId = '' } = columns[next];
        const nextColumn = latestColumns.current[next]?.fieldId === fieldId
          ? next
          : latestColumns.current.findIndex((item) => item.fieldId === fieldId);

        if (nextColumn < 0) return;
        const rowKey = getRenderRowKey(latestRows.current[nextRow]);
        const destination = { grid, from, row: nextRow, column: nextColumn, rowKey, fieldId, edit };

        if (focusCell(destination)) return;
        pending.current = destination;
        horizontal.scrollToIndex(nextColumn);
        const { scrollElement } = vertical;
        const item = vertical.measurementsCache[nextRow];

        if (from.isConnected || !scrollElement || !item) return;
        // To the middle of the window. The virtualizer's own scrollToIndex stops too early below a page cover.
        scrollElement.scrollTop = item.start - scrollElement.clientHeight / 2;
        // The browser reports this a frame later. Without the cell, a key pressed until then would be lost.
        queueMicrotask(() => scrollElement.dispatchEvent(new Event('scroll')));
      };

      // Only a grid following a row needs to watch for a click or scroll elsewhere.
      stopFollowing();
      const options = { capture: true, passive: true };
      const timer = window.setTimeout(stopFollowing, FOLLOW_MS);

      window.addEventListener('pointerdown', stopFollowing, options);
      window.addEventListener('wheel', stopFollowing, options);
      saved.current = {
        isInPlace: () => Boolean(isEdited(latestRows.current[row])),
        goToRow,
        until: performance.now() + FOLLOW_MS,
        cleanup: () => {
          window.clearTimeout(timer);
          window.removeEventListener('pointerdown', stopFollowing, options);
          window.removeEventListener('wheel', stopFollowing, options);
        },
      };

      return goToRow;
    };

    if (event.key === 'Escape' && target.tagName === 'TEXTAREA' && columns[column]?.fieldType === FieldType.Number) {
      // Let the editor save and unmount first. Focusing its parent early would save the draft again on blur.
      requestAnimationFrame(() => {
        if (!grid.isConnected || target.isConnected || document.activeElement !== document.body) return;
        const goToRow = followRow(column);

        if (from.isConnected) from.focus({ preventScroll: true });
        else goToRow();
        follow();
      });
      return;
    }

    if (event.key === 'Tab') {
      const editing = !isSelected;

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
      if (target !== from) {
        // Leaving the editor saves its draft, unless that is too long to be saved.
        flushSync(() => from.focus({ preventScroll: true }));
        if (target.isConnected && target.getAttribute('aria-invalid') === 'true') {
          target.focus();
          return;
        }
      }

      followRow(next, editing && !isEnd && TYPING_FIELDS.includes(columns[next].fieldType as FieldType))();
      follow();
      return;
    }

    // Do not intercept an input's caret, a property menu, or a row action.
    if (!isSelected) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      (button ?? from).click();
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
    const rowKey = getRenderRowKey(rows[next]);
    const destination = { grid, from: target, row: next, column: column + dx, rowKey, fieldId };

    if (focusCell(destination)) return;
    pending.current = destination;
    if (dx) horizontal.scrollToIndex(column + dx);
    if (dy) vertical.scrollToIndex(next);
  };
}
