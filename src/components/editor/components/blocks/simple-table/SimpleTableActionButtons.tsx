import { MoveDiagonal2 } from 'lucide-react';
import { type MouseEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ReactEditor, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

import { revealSimpleTableRow } from './SimpleTable.scroll';
import { useSimpleTableContext } from './SimpleTableContext';
import { tableCommand, useTableDrag } from './useTableDrag';

function PlusIcon({ className }: { className?: string }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className={className}>
      <path d="M6 2v8M2 6h8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

interface TableLayout {
  // Scroll container (visible area) position relative to root wrapper
  scrollLeft: number;
  scrollTop: number;
  scrollWidth: number;  // visible width
  scrollHeight: number; // visible height (= table height since overflow-y is visible)
  // Table actual dimensions
  tableHeight: number;
}

/**
 * Renders add row/column/corner buttons.
 * Positioned relative to the root-wrapper, using the scroll container's
 * visible area for horizontal positioning (so buttons stay visible).
 */
export function SimpleTableActionButtons() {
  const { t } = useTranslation();
  const context = useSimpleTableContext();
  const editor = useSlateStatic() as YjsEditor;
  const containerRef = useRef<HTMLDivElement>(null);
  const revealAddedRow = useRef(false);
  const horizontalScrollFrame = useRef<number | null>(null);
  const [showHint, setShowHint] = useState(false);
  const [layout, setLayout] = useState<TableLayout | null>(null);
  const tableBlockId = context?.tableNode.blockId;
  const readOnly = context?.readOnly ?? true;

  useLayoutEffect(() => {
    if (!revealAddedRow.current) return;
    revealAddedRow.current = false;
    const row = containerRef.current?.closest('.simple-table-root-wrapper')?.querySelector<HTMLElement>('tbody > tr:last-child');

    if (row) revealSimpleTableRow(row);
  }, [context?.rowCount]);

  useEffect(() => {
    if (readOnly || !tableBlockId) return;
    const container = containerRef.current;

    if (!container) return;

    const rootWrapper = container.closest('.simple-table-root-wrapper');

    if (!rootWrapper) return;
    let layoutFrame: number | null = null;

    const updateLayout = () => {
      const scrollContainer = rootWrapper.querySelector('.simple-table-scroll-container');
      const table = rootWrapper.querySelector('table');

      if (!scrollContainer || !table) return;

      const rootRect = rootWrapper.getBoundingClientRect();
      const scrollRect = scrollContainer.getBoundingClientRect();
      const tableRect = table.getBoundingClientRect();

      // Use the smaller of scroll container width and actual table width
      // so buttons stick to the table edge when the table is narrow
      const effectiveWidth = Math.min(scrollRect.width, tableRect.width);

      const next: TableLayout = {
        scrollLeft: scrollRect.left - rootRect.left,
        scrollTop: scrollRect.top - rootRect.top,
        scrollWidth: effectiveWidth,
        scrollHeight: scrollRect.height,
        tableHeight: tableRect.height,
      };

      setLayout((previous) => previous &&
        previous.scrollLeft === next.scrollLeft && previous.scrollTop === next.scrollTop &&
        previous.scrollWidth === next.scrollWidth && previous.scrollHeight === next.scrollHeight &&
        previous.tableHeight === next.tableHeight ? previous : next);
    };

    const scheduleLayout = () => {
      if (layoutFrame !== null) return;
      layoutFrame = requestAnimationFrame(() => {
        layoutFrame = null;
        updateLayout();
      });
    };

    updateLayout();
    const observer = new MutationObserver(scheduleLayout);

    observer.observe(rootWrapper, { childList: true, subtree: true, attributes: true });

    const resizeObserver = new ResizeObserver(scheduleLayout);

    resizeObserver.observe(rootWrapper);
    const scrollContainer = rootWrapper.querySelector('.simple-table-scroll-container');

    if (scrollContainer) resizeObserver.observe(scrollContainer);

    return () => {
      observer.disconnect();
      resizeObserver.disconnect();
      if (layoutFrame !== null) cancelAnimationFrame(layoutFrame);
      if (horizontalScrollFrame.current !== null) {
        cancelAnimationFrame(horizontalScrollFrame.current);
        horizontalScrollFrame.current = null;
      }
    };
  }, [tableBlockId, readOnly]);

  const handleAddRow = useCallback((e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!tableBlockId || editor.readOnly) return;
    revealAddedRow.current = true;
    CustomEditor.addTableRow(editor, tableBlockId);
  }, [editor, tableBlockId]);

  const scrollToRight = useCallback(() => {
    if (horizontalScrollFrame.current !== null) cancelAnimationFrame(horizontalScrollFrame.current);
    horizontalScrollFrame.current = requestAnimationFrame(() => {
      horizontalScrollFrame.current = null;
      const scrollContainer = containerRef.current?.closest('.simple-table-root-wrapper')?.querySelector('.simple-table-scroll-container');

      scrollContainer?.scrollTo({ left: scrollContainer.scrollWidth, behavior: 'smooth' });
    });
  }, []);

  const handleAddCol = useCallback((e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!tableBlockId || editor.readOnly) return;
    CustomEditor.addTableColumn(editor, tableBlockId);
    scrollToRight();
  }, [editor, tableBlockId, scrollToRight]);

  const handleAddBoth = useCallback((e: MouseEvent) => {
    e.stopPropagation();
    if (!tableBlockId || editor.readOnly) return;
    revealAddedRow.current = true;
    tableCommand(editor, () => CustomEditor.addTableRowAndColumn(editor, tableBlockId));
    ReactEditor.toDOMNode(editor, editor).focus({ preventScroll: true });
    scrollToRight();
  }, [editor, tableBlockId, scrollToRight]);

  const drag = useTableDrag((rows,columns) => {
    revealAddedRow.current = rows > 0;
    if (columns > 0) scrollToRight();
  });

  if (!context || context.readOnly) return null;

  return (
    <div
      ref={containerRef}
      className="simple-table-action-buttons-container"
      contentEditable={false}
      onMouseDown={(event) => event.preventDefault()}
    >
      {drag.indicator}
      {layout && (
        <>
          {/* Add Row — horizontal bar below table, spans visible width */}
          <div
            className="simple-table-add-row-btn"
            onPointerDown={event=>drag.start(event,{axis:'row'})}
            onClick={event=>{if (!drag.dragged.current || !event.detail) handleAddRow(event);}}
            title="Click to add a new row"
            style={{
              left: layout.scrollLeft,
              width: layout.scrollWidth - 8,
              top: layout.scrollTop + layout.tableHeight,
            }}
          >
            <PlusIcon className="text-text-caption" />
          </div>

          {/* Add Column — vertical bar at right of visible area */}
          <div
            className="simple-table-add-col-btn"
            onPointerDown={event=>drag.start(event,{axis:'column'})}
            onClick={event=>{if (!drag.dragged.current || !event.detail) handleAddCol(event);}}
            title="Click to add a new column"
            style={{
              left: layout.scrollLeft + layout.scrollWidth,
              top: layout.scrollTop,
              height: layout.tableHeight - 8,
            }}
          >
            <PlusIcon className="text-text-caption" />
          </div>

          <Tooltip open={showHint && context.interaction !== 'drag'} onOpenChange={setShowHint}>
            <TooltipTrigger asChild>
              <Button
                type='button'
                variant='ghost'
                size='icon-sm'
                aria-label={t('document.plugins.simpleTable.clickToAddNewRowAndColumn', 'Click to add a new row and column')}
                className='simple-table-add-corner-btn'
                onPointerDown={(event) => {
                  setShowHint(false);
                  drag.start(event, { axis: 'both' });
                }}
                onClick={(event) => {
                  if (!drag.dragged.current || !event.detail) handleAddBoth(event);
                }}
                style={{
                  left: layout.scrollLeft + layout.scrollWidth,
                  top: layout.scrollTop + layout.tableHeight,
                }}
              >
                <MoveDiagonal2 size={16} aria-hidden />
              </Button>
            </TooltipTrigger>
            <TooltipContent side='top' sideOffset={6}>
              {t(
                'document.plugins.simpleTable.resizeRowsAndColumns',
                'Drag to add or remove rows and columns together. Click to add one of each.'
              )}
            </TooltipContent>
          </Tooltip>
        </>
      )}
    </div>
  );
}
