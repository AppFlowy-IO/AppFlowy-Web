import { type UIEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import {
  FieldType,
  GroupColumn,
  PADDING_END,
  Row,
  useBoardLayoutSettings,
  useDatabaseContext,
  useDatabaseSearchQuery,
  useFieldType,
  useReadOnly,
  useRowsByGroup,
  useSortsSelector,
} from '@/application/database-yjs';
import { RowId, YDoc } from '@/application/types';
import { registerSharedAutoScroll } from '@/components/_shared/reorder/sharedAutoScroll';
import KanbanSkeleton from '@/components/_shared/skeleton/KanbanSkeleton';
import { useBoardActions } from '@/components/database/board/BoardProvider';
import { useBoardGroupCalculations } from '@/components/database/board/useBoardGroupCalculations';
import { BoardDragContext } from '@/components/database/components/board/drag-and-drop/board-context';
import { useColumnsDrag } from '@/components/database/components/board/drag-and-drop/useColumnsDrag';
import {
  BoardColumnCalculationsContext,
  BoardColumnDisplayContext,
} from '@/components/database/components/board/group/board-display-context';
import { BoardNoGroup } from '@/components/database/components/board/group/BoardNoGroup';
import Columns from '@/components/database/components/board/group/Columns';
import GroupStickyHeader from '@/components/database/components/board/group/GroupStickyHeader';
import { DatabaseSearchEmptyState } from '@/components/database/components/conditions/DatabaseSearchEmptyState';
import { DeleteRowConfirm } from '@/components/database/components/database-row/DeleteRowConfirm';
import DatabaseStickyBottomOverlay from '@/components/database/components/sticky-overlay/DatabaseStickyBottomOverlay';
import DatabaseStickyHorizontalScrollbar from '@/components/database/components/sticky-overlay/DatabaseStickyHorizontalScrollbar';
import DatabaseStickyTopOverlay from '@/components/database/components/sticky-overlay/DatabaseStickyTopOverlay';
import { getScrollParent } from '@/components/global-comment/utils';
import { VerificationGroupsUnavailable } from '@/components/page-verification/VerificationGroupsUnavailable';
import { TooltipGroupProvider } from '@/components/ui/tooltip';

import { useNavigationKey } from './useNavigationKey';

export interface GroupProps {
  groupId: string;
}

export const Group = ({ groupId }: GroupProps) => {
  const { columns, allColumns, groupResult, fieldId, groupRowsReady, notFound, unavailable, groupingRows } =
    useRowsByGroup(groupId);
  const searchQuery = useDatabaseSearchQuery();

  if (notFound) return <BoardNoGroup fieldId={fieldId} />;
  if (unavailable) return <VerificationGroupsUnavailable />;

  // The grouping field initializes in an effect before the rows can hydrate.
  // Keep the loading state throughout both stages, including that first render.
  if (!fieldId || !groupRowsReady) {
    return <KanbanSkeleton includeTitle={false} includeTabs={false} />;
  }

  // A settled search that matches no card in any column, hidden ones included (WP09 §1.2).
  if (searchQuery !== '' && countGroupRows(groupResult) === 0) {
    return <DatabaseSearchEmptyState />;
  }

  return (
    <HydratedGroup
      groupId={groupId}
      columns={columns}
      allColumns={allColumns}
      groupResult={groupResult}
      groupingRows={groupingRows}
      fieldId={fieldId}
      groupRowsReady={groupRowsReady}
    />
  );
};

function countGroupRows(groupResult: Map<string, Row[]>) {
  let count = 0;

  groupResult.forEach((rows) => {
    count += rows.length;
  });
  return count;
}

interface HydratedGroupProps extends GroupProps {
  columns: GroupColumn[];
  allColumns: GroupColumn[];
  groupResult: Map<string, Row[]>;
  groupingRows: Record<RowId, YDoc>;
  fieldId: string;
  groupRowsReady: boolean;
}

const HydratedGroup = ({
  groupId,
  columns,
  allColumns,
  groupResult,
  groupingRows,
  fieldId,
  groupRowsReady,
}: HydratedGroupProps) => {
  const context = useDatabaseContext();
  const fieldType = useFieldType(fieldId);
  // Sorts order the cards inside each column (WP09 §1.4), so drag places by the sort.
  const sorted = useSortsSelector().length > 0;
  const { showColorColumns, groupCalculation } = useBoardLayoutSettings();
  const calculations = useBoardGroupCalculations({ groupResult, groupingRows, calculation: groupCalculation });
  const columnDisplay = useMemo(() => ({ sorted, showColorColumns }), [showColorColumns, sorted]);
  const { paddingStart, paddingEnd, navigateToRow } = context;

  const readOnly = useReadOnly();
  const getCards = useCallback(
    (columnId: string) => {
      return groupResult.get(columnId);
    },
    [groupResult]
  );
  const { createCard, setSelectedCardIds } = useBoardActions();
  const [element, setElement] = useState<HTMLElement | null>(null);
  // The board's horizontal scroller: its viewport decides which columns mount cards (W5).
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const deleteRowIdsRef = useRef<string[]>([]);
  const onDeleteCards = useCallback((ids: string[]) => {
    const rowIds = ids.map((id) => id.split('/')[1]);

    deleteRowIdsRef.current = rowIds;
    setDeleteConfirm(true);
  }, []);

  const onEnter = useCallback(
    (id: string) => {
      if (!navigateToRow) return;
      const rowId = id.split('/')[1];

      navigateToRow(rowId);
    },
    [navigateToRow]
  );

  useNavigationKey(element, {
    onDelete: onDeleteCards,
    onEnter,
  });

  const addCardBefore = useCallback(
    (columnId: string) => {
      // A new card is always unverified: adding one to another status would not put it there.
      if (fieldType === FieldType.Verification && columnId !== 'unverified') return;
      void createCard(columnId);
    },
    [createCard, fieldType]
  );

  const { contextValue, scrollableRef: ref } = useColumnsDrag(groupId, columns, getCards, fieldId, sorted, allColumns);

  const bottomScrollbarRef = useRef<HTMLDivElement>(null);
  const [isHover, setIsHover] = useState(false);
  const handleMouseEnter = useCallback(() => setIsHover(true), []);
  const handleMouseLeave = useCallback(() => setIsHover(false), []);
  const [verticalScrollContainer, setVerticalScrollContainer] = useState<HTMLElement | null>(null);
  const getVerticalScrollContainer = useCallback((el: HTMLDivElement) => {
    return (el.closest('.appflowy-scroll-container') || getScrollParent(el)) as HTMLElement;
  }, []);
  const [totalSize, setTotalSize] = useState<number>(0);
  const innerRef = useRef<HTMLDivElement | null>(null);
  // The portal can mount or replace its header after the board has already rendered.
  const [stickyHeader, setStickyHeader] = useState<HTMLDivElement | null>(null);

  const handleRefCallback = useCallback(
    (el: HTMLDivElement | null) => {
      ref.current = el;
      setScroller(el);
      if (!el) return;
      const container = getVerticalScrollContainer(el);

      if (!container) return;
      setVerticalScrollContainer(container);
      setElement(el);
    },
    [getVerticalScrollContainer, ref]
  );

  const handleScroll = useCallback((e: UIEvent<HTMLDivElement>) => {
    const scrollLeft = e.currentTarget.scrollLeft;

    const bottomScrollbar = bottomScrollbarRef.current;

    setTotalSize(e.currentTarget.scrollWidth);
    stickyHeader?.scroll({
      left: scrollLeft,
      behavior: 'auto',
    });

    if (!bottomScrollbar) return;

    bottomScrollbar.scroll({
      left: scrollLeft,
      behavior: 'auto',
    });
  }, [stickyHeader]);

  const handleScrollLeft = useCallback(
    (scrollLeft: number) => {
      ref.current?.scrollTo({
        left: scrollLeft,
        behavior: 'auto',
      });
    },
    [ref]
  );

  const handleCloseDeleteConfirm = useCallback(() => {
    setDeleteConfirm(false);
  }, []);

  const handleDeleted = useCallback(() => {
    setSelectedCardIds([]);
  }, [setSelectedCardIds]);

  // Auto-scroll for card dragging (registered once at Group level)
  useEffect(() => {
    if (!verticalScrollContainer || readOnly) return;

    const cleanup = registerSharedAutoScroll({
      element: verticalScrollContainer,
      canScroll: ({ source }) => source.data.instanceId === contextValue.instanceId && source.data.type === 'card',
    });

    return cleanup;
  }, [verticalScrollContainer, readOnly, contextValue.instanceId]);

  useLayoutEffect(() => {
    if (!stickyHeader) return;
    if (scroller) stickyHeader.scrollLeft = scroller.scrollLeft;

    const updateVisibility = () => {
      const inner = innerRef.current;
      const visible =
        inner &&
        scroller &&
        inner.getBoundingClientRect().top <= 48 &&
        scroller.getBoundingClientRect().bottom - PADDING_END >= 48;

      stickyHeader.style.opacity = visible ? '1' : '0';
      stickyHeader.style.pointerEvents = visible ? 'auto' : 'none';
    };

    updateVisibility();
    if (!verticalScrollContainer) return;

    verticalScrollContainer.addEventListener('scroll', updateVisibility, { passive: true });

    return () => verticalScrollContainer.removeEventListener('scroll', updateVisibility);
  }, [stickyHeader, scroller, verticalScrollContainer, fieldId]);

  if (readOnly && columns.length === 0) return null;

  return (
    <BoardColumnDisplayContext.Provider value={columnDisplay}>
      <BoardColumnCalculationsContext.Provider value={calculations}>
      <BoardDragContext.Provider value={contextValue}>
        {/* One tooltip provider for the board's cards, not one per tooltip (W8). */}
        <TooltipGroupProvider>
          <div
            onMouseEnter={handleMouseEnter}
            tabIndex={0}
            onMouseLeave={handleMouseLeave}
            ref={handleRefCallback}
            className={'appflowy-custom-scroller h-full min-h-0 overflow-x-auto px-24 focus:outline-none max-sm:!px-6'}
            style={{
              paddingLeft: paddingStart,
              paddingRight: paddingEnd,
              scrollBehavior: 'auto',
            }}
            onScroll={handleScroll}
          >
            <div className='flex h-full min-h-0 w-fit min-w-full flex-col'>
              <Columns
                groupId={groupId}
                fieldId={fieldId}
                groupResult={groupResult}
                groupRowsReady={groupRowsReady}
                columns={columns}
                ref={innerRef}
                addCardBefore={addCardBefore}
                scrollElement={scroller}
              />
            </div>
            <DatabaseStickyTopOverlay>
              <GroupStickyHeader
                groupId={groupId}
                addCardBefore={addCardBefore}
                ref={setStickyHeader}
                groupResult={groupResult}
                columns={columns}
                fieldId={fieldId}
                onScrollLeft={handleScrollLeft}
              />
            </DatabaseStickyTopOverlay>
            <DatabaseStickyBottomOverlay scrollElement={verticalScrollContainer}>
              <DatabaseStickyHorizontalScrollbar
                onScrollLeft={handleScrollLeft}
                ref={bottomScrollbarRef}
                totalSize={totalSize}
                visible={isHover}
              />
            </DatabaseStickyBottomOverlay>
          </div>
        </TooltipGroupProvider>
        {deleteConfirm && (
          <DeleteRowConfirm
            open={deleteConfirm}
            onClose={handleCloseDeleteConfirm}
            rowIds={deleteRowIdsRef.current || []}
            onDeleted={handleDeleted}
          />
        )}
      </BoardDragContext.Provider>
      </BoardColumnCalculationsContext.Provider>
    </BoardColumnDisplayContext.Provider>
  );
};

export default Group;
