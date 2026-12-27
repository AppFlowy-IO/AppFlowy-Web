import { defaultRangeExtractor, measureElement, type Range, useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { PADDING_END, useDatabaseContext } from '@/application/database-yjs';
import { RenderColumn } from '@/components/database/components/grid/grid-column';
import { GridColumnType } from '@/components/database/components/grid/grid-column/useRenderFields';
import { getRenderRowKey, RenderRow, RenderRowType } from '@/components/database/components/grid/grid-row';
import {
  DEFAULT_GRID_COLUMN_OVERSCAN,
  DEFAULT_GRID_ROW_OVERSCAN,
  useGridOptions,
} from '@/components/database/grid/useGridContext';
import { getScrollParent } from '@/components/global-comment/utils';
import { getPlatform } from '@/utils/platform';

const MIN_HEIGHT = 36;
/**
 * A data row measured with its 1px divider (`rowMeasure: 'row'`, a dashboard
 * widget): a one-line row is 37px, so its measurement matches the estimate and
 * changes nothing, instead of re-laying out the widget for every row it mounts.
 */
const ROW_PITCH_WITH_DIVIDER = MIN_HEIGHT + 1;

export const PADDING_INLINE = getPlatform().isMobile ? 21 : 96;

const logDebug = (..._args: Parameters<typeof console.debug>) => {
  // console.debug(..._args);
};

/** Locate the focused draft by row key and field id, even after sorting or resizing. */
function getUnsavedCell(grid: HTMLElement | null, composing: Node | null) {
  if (!grid) return undefined;
  const editor = document.activeElement;

  if (!editor || !grid.contains(editor)) return undefined;
  if (editor.getAttribute('data-unsaved') !== 'true' && !editor.contains(composing)) return undefined;
  return editor.closest<HTMLElement>('[data-row-key]')?.dataset;
}

export function useGridVirtualizer({ data, columns }: { columns: RenderColumn[]; data: RenderRow[] }) {
  const { isDocumentBlock, isDashboardWidget, paddingStart, paddingEnd } = useDatabaseContext();
  const {
    rowMeasure,
    rowOverscan = DEFAULT_GRID_ROW_OVERSCAN,
    columnOverscan = DEFAULT_GRID_COLUMN_OVERSCAN,
  } = useGridOptions();
  const parentRef = useRef<HTMLDivElement | null>(null);
  const parentOffsetRef = useRef<number | null>(null);
  const [parentOffset, setParentOffset] = useState(0);
  const rafIdRef = useRef<number>();
  const isInitialMountRef = useRef(true);
  const [isReady, setIsReady] = useState(false);
  // Where an input method composes text. An editor learns of this text only when the composition ends.
  const composingRef = useRef<Node | null>(null);

  useEffect(() => {
    const grid = parentRef.current;
    const onStart = (event: CompositionEvent) => {
      composingRef.current = event.target as Node;
    };

    const onEnd = () => {
      composingRef.current = null;
    };

    grid?.addEventListener('compositionstart', onStart);
    grid?.addEventListener('compositionend', onEnd);
    return () => {
      grid?.removeEventListener('compositionstart', onStart);
      grid?.removeEventListener('compositionend', onEnd);
    };
  }, []);

  const getScrollElement = useCallback(() => {
    if (!parentRef.current) return null;
    // Embedded databases have their own bounded scroll viewport (parentRef itself).
    // Using the outer page scroll container would let @tanstack/react-virtual call
    // scrollTo(0) on the document, jumping the user away on view switches.
    if (isDocumentBlock) return parentRef.current;
    return parentRef.current.closest('.appflowy-scroll-container') || getScrollParent(parentRef.current);
  }, [parentRef, isDocumentBlock]);

  const measureParentOffset = useCallback(() => {
    const scrollElement = getScrollElement();

    if (!parentRef.current || !scrollElement) return null;

    // An embedded grid starts at the origin of its own scrollable content.
    // Its scrollTop moves the viewport; it is not space before the first row.
    if (scrollElement === parentRef.current) return 0;

    const parentRect = parentRef.current.getBoundingClientRect();
    const scrollRect = scrollElement.getBoundingClientRect();

    // Position of parent within the scroll container's content coordinates
    // using scrollTop to normalize viewport changes.
    return scrollElement.scrollTop + (parentRect.top - scrollRect.top);
  }, [getScrollElement]);

  const updateParentOffset = useCallback(() => {
    if (rafIdRef.current !== undefined) {
      cancelAnimationFrame(rafIdRef.current);
    }

    if (!parentRef.current || !getScrollElement()) {
      logDebug('[GridVirtualizer] skip parent offset update; missing refs', {
        hasParent: !!parentRef.current,
        hasScrollElement: !!getScrollElement(),
      });
      return;
    }

    // Use multiple RAFs during initial mount to ensure layout is stable
    // This helps prevent scroll jumps during view transitions
    const rafCount = isInitialMountRef.current ? 3 : 1;
    let currentRaf = 0;

    const performUpdate = () => {
      currentRaf++;

      if (currentRaf < rafCount) {
        rafIdRef.current = requestAnimationFrame(performUpdate);
        return;
      }

      // Read after the pending render instead of forcing layout both in the
      // layout effect and again here. Detached grids no longer need an offset.
      const nextOffset = measureParentOffset();

      if (nextOffset === null) return;

      // If this is the first measurement, always accept it without threshold check
      // This prevents rejecting valid initial offsets (e.g., 955px) that would fail
      // the delta check if we started from 0.
      if (parentOffsetRef.current === null) {
        parentOffsetRef.current = nextOffset;
        setParentOffset(nextOffset);
        setIsReady(true);
        logDebug('[GridVirtualizer] initial parent offset set', {
          nextOffset,
          isInitialMount: isInitialMountRef.current,
        });
        isInitialMountRef.current = false;
        return;
      }

      const delta = Math.abs(nextOffset - parentOffsetRef.current);

      // Only update if change is significant (>10px for initial, >5px after)
      // Increased threshold for embedded databases to prevent flashing
      const threshold = isInitialMountRef.current ? 10 : 5;

      if (delta < threshold) {
        logDebug('[GridVirtualizer] parent offset stable', {
          current: parentOffsetRef.current,
          measured: nextOffset,
          delta,
          threshold,
          isInitialMount: isInitialMountRef.current,
        });
        isInitialMountRef.current = false;
        setIsReady(true);
        return;
      }

      parentOffsetRef.current = nextOffset;
      setParentOffset(nextOffset);
      setIsReady(true);
      logDebug('[GridVirtualizer] parent offset updated', {
        nextOffset,
        previous: parentOffset,
        delta,
        isInitialMount: isInitialMountRef.current,
      });
      isInitialMountRef.current = false;
    };

    rafIdRef.current = requestAnimationFrame(performUpdate);
  }, [measureParentOffset, getScrollElement, parentOffset]);

  useLayoutEffect(() => {
    // IMPORTANT: We don't reset isInitialMountRef here
    //
    // The Grid component now stays mounted during view switches (it's just hidden),
    // so isInitialMountRef stays false after the first mount. This prevents the
    // parentOffsetRef from being reset to null, which would cause scroll jumps.
    //
    // We watch data.length to detect when the view has changed and needs remeasurement.
    updateParentOffset();
  }, [updateParentOffset, data.length]); // Watch data.length for view changes

  // The virtualizer rebuilds every item when `getItemKey` is a new function, and
  // a new item re-renders its row: keep both key getters stable between renders.
  const getRowKey = useCallback((index: number) => getRenderRowKey(data[index]), [data]);
  // Keep one real header in the card's scrollable content so CSS can pin it.
  // Grouped streams begin with a group header and keep their existing layout.
  const pinColumnHeader = Boolean(isDashboardWidget && data[0]?.type === RenderRowType.Header);
  // A row with unsaved input stays rendered, also when it moves or the user scrolls away: its editor holds the only
  // copy of what was typed.
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      const draft = getUnsavedCell(parentRef.current, composingRef.current);

      if (pinColumnHeader && indexes[0] !== 0) indexes.unshift(0);
      if (!draft?.rowKey) return indexes;
      // Scrolling leaves the index unchanged. Search only when the row moved.
      let index = Number(draft.gridRow);

      if (!data[index] || getRenderRowKey(data[index]) !== draft.rowKey) {
        index = data.findIndex((row) => getRenderRowKey(row) === draft.rowKey);
      }

      if (index >= 0 && !indexes.includes(index)) {
        const after = indexes.findIndex((i) => i > index);

        indexes.splice(after === -1 ? indexes.length : after, 0, index);
      }

      return indexes;
    },
    [data, pinColumnHeader]
  );
  const virtualizer = useVirtualizer({
    count: data.length,
    estimateSize: (index) => {
      const type = data[index]?.type;

      if (type === RenderRowType.GroupHeader) return 44;
      if (type === RenderRowType.GroupSeparator) return 12;
      // Index 0 is the header or a group header: a data row always has its divider.
      if (rowMeasure === 'row' && type === RenderRowType.Row && index > 0) return ROW_PITCH_WITH_DIVIDER;
      return MIN_HEIGHT;
    },
    overscan: rowOverscan,
    scrollMargin: parentOffset,
    getScrollElement,
    getItemKey: getRowKey,
    rangeExtractor,
    measureElement: (element, entry, instance) => {
      // The ref runs while React is mutating the grid. Reading offsetHeight
      // here forces layout for each mounted row. Keep the cached size (or its
      // estimate) until ResizeObserver supplies the border box before paint.
      if (!entry) return instance.measurementsCache[instance.indexFromElement(element)]?.size ?? MIN_HEIGHT;

      return measureElement(element, entry, instance);
    },
    paddingStart: 0,
    paddingEnd: isDocumentBlock ? 0 : PADDING_END,
  });

  // Monitor scroll element changes to recalculate offset
  useLayoutEffect(() => {
    const scrollElement = getScrollElement();

    if (!scrollElement || !isDocumentBlock) {
      logDebug('[GridVirtualizer] skip observing resize', {
        hasScrollElement: !!scrollElement,
        isDocumentBlock,
      });
      return;
    }

    logDebug('[GridVirtualizer] observing scroll element for resize', {
      tagName: scrollElement.tagName,
      className: scrollElement.className,
    });

    const observer = new ResizeObserver((entries) => {
      updateParentOffset();
      logDebug('[GridVirtualizer] resize observed; recalculating offset', {
        entries: entries.map((entry) => ({
          target: entry.target instanceof HTMLElement ? entry.target.tagName : 'unknown',
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        })),
      });
    });

    observer.observe(scrollElement);
    updateParentOffset();

    return () => {
      observer.disconnect();
      logDebug('[GridVirtualizer] resize observer disconnected');
      if (rafIdRef.current !== undefined) {
        cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, [getScrollElement, updateParentOffset, isDocumentBlock]);

  const lastColumn = columns[columns.length - 1];
  const isLastColumnNewProperty = lastColumn?.type === GridColumnType.NewProperty;
  const [containerWidth, setContainerWidth] = useState(0);

  // Only the New property column's fill reads the grid's width; other grids
  // skip this forced layout. Whole pixels, so the fill never overflows the grid
  // by a fraction and a sub-pixel change re-renders nothing. The scroller has no
  // padding, border or visible scrollbar, so its bounding width is the content
  // box the observer reports and its first report matches the seed (unlike
  // `clientWidth`, which rounds); a scaled ancestor, e.g. a dialog zooming in,
  // skews the seed until that report.
  useLayoutEffect(() => {
    const el = parentRef.current;

    if (!el || !isLastColumnNewProperty) return;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];

      if (entry) {
        setContainerWidth(Math.floor(entry.contentRect.width));
      }
    });

    observer.observe(el);
    setContainerWidth(Math.floor(el.getBoundingClientRect().width));

    return () => observer.disconnect();
  }, [isLastColumnNewProperty]);

  const effectivePaddingStart = paddingStart || PADDING_INLINE;
  const effectivePaddingEnd = paddingEnd || PADDING_INLINE;

  const { shouldFill, fillWidth } = useMemo(() => {
    if (!isLastColumnNewProperty || containerWidth <= 0) {
      return { shouldFill: false, fillWidth: lastColumn?.width || 150 };
    }

    const sumOfOtherWidths = columns.reduce((sum, c, i) => (i < columns.length - 1 ? sum + c.width : sum), 0);
    const remainingWidth = containerWidth - effectivePaddingStart - sumOfOtherWidths - effectivePaddingEnd;

    if (remainingWidth > lastColumn.width) {
      return { shouldFill: true, fillWidth: remainingWidth };
    }

    return { shouldFill: false, fillWidth: lastColumn.width };
  }, [isLastColumnNewProperty, containerWidth, columns, effectivePaddingStart, effectivePaddingEnd, lastColumn]);

  const getColumn = useCallback((index: number) => columns[index], [columns]);
  const lastIndex = columns.length - 1;
  const getColumnWidth = useCallback(
    (index: number) => {
      if (shouldFill && index === lastIndex) {
        return fillWidth;
      }

      return getColumn(index).width;
    },
    [getColumn, shouldFill, fillWidth, lastIndex]
  );

  const getColumnKey = useCallback((index: number) => columns[index].fieldId || columns[index].type, [columns]);
  const columnVirtualizer = useVirtualizer({
    horizontal: true,
    count: columns.length,
    getScrollElement: () => parentRef.current,
    estimateSize: getColumnWidth,
    overscan: columnOverscan,
    paddingStart: effectivePaddingStart,
    paddingEnd: effectivePaddingEnd,
    getItemKey: getColumnKey,
  });

  return {
    parentRef,
    unsavedCell: getUnsavedCell(parentRef.current, composingRef.current),
    virtualizer,
    columnVirtualizer,
    // The columns' `estimateSize`: a new function whenever a column's width may change.
    getColumnWidth,
    scrollMarginTop: parentOffset,
    isReady,
    pinColumnHeader,
  };
}
