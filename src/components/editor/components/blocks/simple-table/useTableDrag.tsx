import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Node } from 'slate';
import { ReactEditor, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import {
  canReorderTable,
  isTableLayoutCurrent,
  resizeTableGrid,
} from '@/application/slate-yjs/utils/simple-table-operations';
import { BlockType } from '@/application/types';
import type { SimpleTableNode } from '@/components/editor/editor.type';

import { DEFAULT_COLUMN_WIDTH } from './const';
import { isSimpleTableCellNode, isSimpleTableRowNode } from './simple-table.utils';
import { useSimpleTableContext } from './SimpleTableContext';

type Drag = { axis: 'row' | 'column'; index: number } | { axis: 'row' | 'column' | 'both'; index?: undefined };
type Preview = { root: HTMLElement; left: number; top: number; width: number; height: number; label?: string };

function minimumSize(table: SimpleTableNode) {
  let height = 1;
  let width = 1;

  table.children.filter(isSimpleTableRowNode).forEach((row, r) => {
    row.children.filter(isSimpleTableCellNode).forEach((cell, c) => {
      const blocks = cell.children.filter((child) => 'type' in child && child.type !== 'text');

      if (
        blocks.length === 1 &&
        'type' in blocks[0] &&
        blocks[0].type === BlockType.Paragraph &&
        !Node.string(cell) &&
        !Array.from(Node.texts(cell)).some(([text]) => 'mention' in text)
      )
        return;
      height = Math.max(height, r + 1);
      width = Math.max(width, c + 1);
    });
  });
  return { height, width };
}

export function tableCommand(editor: YjsEditor, command: () => void, snapshot?: SimpleTableNode) {
  if (editor.readOnly) return;
  if (YjsEditor.isYjsEditor(editor)) editor.flushLocalChanges();
  if (snapshot && !isTableLayoutCurrent(editor, snapshot)) return;
  if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();

  command();
  if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
}

export function useTableDrag(onResize?: (rows: number, columns: number) => void) {
  const editor = useSlateStatic() as YjsEditor;
  const context = useSimpleTableContext();
  const node = context?.tableNode;
  const readOnly = context?.readOnly;
  const cancel = useRef<() => void>();
  const suppressClick = useRef(false);
  const [preview, setPreview] = useState<Preview>();

  useLayoutEffect(() => () => cancel.current?.(), [node, readOnly, editor]);

  function start(event: PointerEvent<HTMLElement>, drag: Drag) {
    if (cancel.current || !node || !context || readOnly || editor.readOnly || !event.isPrimary || event.button !== 0) return;
    if (drag.index !== undefined && !canReorderTable(editor)) return;
    const handle = event.currentTarget;
    const root = handle.closest<HTMLElement>('.simple-table-root-wrapper');
    const table = root?.querySelector('table');
    const scroller = root?.querySelector<HTMLElement>('.simple-table-scroll-container');

    if (!root || !table || !scroller) return;
    event.stopPropagation();
    event.preventDefault();
    suppressClick.current = false;
    let dragging = false;
    const { clientX: x, clientY: y, pointerId } = event;
    const { rowCount, columnCount } = context;
    const vertical = drag.axis === 'row';
    const limits = drag.index === undefined ? minimumSize(node) : null;
    let target = drag.index;
    let rows = rowCount;
    let columns = columnCount;
    let frame = 0;
    let lastX = x;
    let lastY = y;

    const update = () => {
      const bounds = root.getBoundingClientRect();
      const rect = table.getBoundingClientRect();
      const viewport = scroller.getBoundingClientRect();
      const left = viewport.left - bounds.left;
      const top = rect.top - bounds.top;
      const width = Math.min(rect.width, viewport.width);

      if (limits) {
        const step = table.rows[rowCount - 1].getBoundingClientRect().height || 36;
        const lastWidth = table.rows[0].cells[columnCount - 1].getBoundingClientRect().width || DEFAULT_COLUMN_WIDTH;

        if (drag.axis !== 'column') rows = Math.max(limits.height, rowCount + Math.round((lastY - y) / step));
        if (drag.axis !== 'row') columns = Math.max(limits.width, columnCount + Math.round((lastX - x) / lastWidth));
        setPreview({
          root,
          left,
          top,
          width: Math.max(lastWidth, width + (columns - columnCount) * lastWidth),
          height: Math.max(step, rect.height + (rows - rowCount) * step),
          label: columns + ' × ' + rows,
        });
        return;
      }

      const items = vertical ? Array.from(table.rows) : Array.from(table.rows[0].cells);
      const cursor = vertical ? lastY : lastX;
      const before = items.findIndex((item) => {
        const box = item.getBoundingClientRect();

        return cursor < (vertical ? box.top + box.height / 2 : box.left + box.width / 2);
      });
      const slot = before === -1 ? items.length : before;
      const box = items[Math.min(slot, items.length - 1)].getBoundingClientRect();

      if (drag.index === undefined) return;
      target = slot > drag.index ? slot - 1 : slot;
      const edge = slot === items.length;
      const line = vertical ? (edge ? box.bottom : box.top) - bounds.top : (edge ? box.right : box.left) - bounds.left;

      setPreview({
        root,
        left: vertical ? left : line,
        top: vertical ? line : top,
        width: vertical ? width : 2,
        height: vertical ? 2 : rect.height,
      });
    };

    const scroll = () => {
      const box = scroller.getBoundingClientRect();
      const delta = vertical
        ? lastY < 40
          ? -12
          : lastY > window.innerHeight - 40
          ? 12
          : 0
        : lastX < box.left + 24
        ? -12
        : lastX > box.right - 24
        ? 12
        : 0;

      if (delta) {
        if (vertical) {
          let parent = root.parentElement;

          while (parent && !/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
          (parent ?? window).scrollBy(0, delta);
        } else scroller.scrollLeft += delta;
        update();
      }

      frame = requestAnimationFrame(scroll);
    };

    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      lastX = e.clientX;
      lastY = e.clientY;
      if (!dragging) {
        if (Math.hypot(lastX - x, lastY - y) < 5) return;
        dragging = true;
        context.setInteraction('drag');
        if (!limits) frame = requestAnimationFrame(scroll);
      }

      update();
    };

    function abort() {
      cleanup();
      // A release over the handle can still dispatch click after Escape or blur.
      suppressClick.current = true;
    }

    function cleanup() {
      suppressClick.current = dragging;
      cancelAnimationFrame(frame);
      cancel.current = undefined;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', finish);
      handle.removeEventListener('lostpointercapture', abort);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', abort);
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      if (dragging) {
        setPreview(undefined);
        context?.setInteraction(null);
        context?.setHoveringCell(null);
      }
    }

    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') abort();
    }

    function finish(e: globalThis.PointerEvent) {
      if (e.pointerId !== pointerId) return;
      cleanup();
      if (!dragging || editor.readOnly || !node) return;
      const id = node.blockId;

      if (drag.index !== undefined && target !== undefined && target !== drag.index) {
        const reorder = vertical ? CustomEditor.reorderTableRow : CustomEditor.reorderTableColumn;
        const from = drag.index;
        const to = target;

        tableCommand(editor, () => reorder(editor, id, from, to), node);
      } else if (limits && (rows !== rowCount || columns !== columnCount)) {
        tableCommand(editor, () => {
          onResize?.(rows - rowCount, columns - columnCount);
          resizeTableGrid(editor, id, rows, columns);
        }, node);
      }

      ReactEditor.toDOMNode(editor, editor).focus({ preventScroll: true });
    }

    cancel.current = abort;
    handle.setPointerCapture(pointerId);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('lostpointercapture', abort);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', abort);
  }

  const indicator =
    preview &&
    createPortal(
      <div
        aria-hidden
        className={`simple-table-drag-preview ${preview.label ? 'resize' : 'move'}`}
        style={{ left: preview.left, top: preview.top, width: preview.width, height: preview.height }}
      >
        {preview.label && <span>{preview.label}</span>}
      </div>,
      preview.root
    );

  return { start, indicator, suppressClick };
}
