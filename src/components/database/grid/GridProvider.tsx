import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useDatabaseContext } from '@/application/database-yjs';
import type { GridGrouping } from '@/application/database-yjs';
import {
  EMBEDDED_GRID_INITIAL_ROW_LIMIT,
  EMBEDDED_GRID_LOAD_MORE_INCREMENT,
  getRenderRowKey,
  RenderRowType,
  useRenderRows,
} from '@/components/database/components/grid/grid-row';
import type { RenderRow } from '@/components/database/components/grid/grid-row';
import { useDatabaseHistoryScopeContext } from '@/components/database/DatabaseHistoryScope';
import { useDatabaseHistoryScope } from '@/components/database/databaseHistoryScopeCoordinator';
import {
  createGridInteractionStore,
  DASHBOARD_WIDGET_GRID_OPTIONS,
  DEFAULT_GRID_OPTIONS,
  DOCUMENT_GRID_OPTIONS,
  type GridOptions,
  GridOptionsContext,
  useGridOptions,
  GridContext,
  GridHydrationContext,
  GridInteractionContext,
  GridStickyHeaderContext,
} from '@/components/database/grid/useGridContext';

type GridProviderProps = {
  children: ReactNode;
  grouping: GridGrouping;
};

type GridProviderContentProps = GridProviderProps & {
  activateHistoryScope: () => void;
  clearHistoryScope?: () => void;
  historyScopeId: string;
  ownsHistoryScope: boolean;
};

/**
 * The header row of `rows` that shows the open property editor: the one it was
 * opened from (`openedFrom`) while the stream still has it, else the first. A
 * grouped stream repeats its header row once per expanded group; the sticky
 * header is not in the stream.
 */
function getPropertyEditorRowKey(rows: RenderRow[], openedFrom?: string) {
  let firstRowKey: string | undefined;

  for (const row of rows) {
    if (row.type !== RenderRowType.Header) continue;

    const rowKey = getRenderRowKey(row);

    if (rowKey === openedFrom) return rowKey;
    firstRowKey ??= rowKey;
  }

  return firstRowKey;
}

export const GridProvider = ({ options, ...props }: GridProviderProps & { options?: GridOptions }) => {
  const inheritedHistoryScope = useDatabaseHistoryScopeContext();
  const { isDashboardWidget, isDocumentBlock, embeddedHeight, paddingStart, paddingEnd } = useDatabaseContext();
  // Resolve legacy database host props once. Rows and cells only consume the resulting options.
  const config = useMemo(() => {
    if (options) return options;
    const preset = isDashboardWidget
      ? DASHBOARD_WIDGET_GRID_OPTIONS
      : isDocumentBlock
      ? DOCUMENT_GRID_OPTIONS
      : DEFAULT_GRID_OPTIONS;

    return { ...preset, viewport: { ...preset.viewport, height: embeddedHeight, paddingStart, paddingEnd } };
  }, [options, isDashboardWidget, isDocumentBlock, embeddedHeight, paddingStart, paddingEnd]);

  return (
    <GridOptionsContext.Provider value={config}>
      {inheritedHistoryScope ? (
        <GridProviderContent
          {...props}
          activateHistoryScope={inheritedHistoryScope.activateHistoryScope}
          historyScopeId={inheritedHistoryScope.historyScopeId}
          ownsHistoryScope={false}
        />
      ) : (
        <StandaloneGridProvider {...props} />
      )}
    </GridOptionsContext.Provider>
  );
};

function StandaloneGridProvider(props: GridProviderProps) {
  const { readOnly } = useDatabaseContext();
  const { activateHistoryScope, clearHistoryScope, historyScopeId } = useDatabaseHistoryScope({ enabled: !readOnly });

  return (
    <GridProviderContent
      {...props}
      activateHistoryScope={activateHistoryScope}
      clearHistoryScope={clearHistoryScope}
      historyScopeId={historyScopeId}
      ownsHistoryScope
    />
  );
}

function GridProviderContent({
  activateHistoryScope,
  children,
  clearHistoryScope,
  grouping,
  historyScopeId,
  ownsHistoryScope,
}: GridProviderContentProps) {
  const { rowOrders, hydrating } = grouping;
  // The field whose property editor is open, and the header row it was opened from.
  const [activeProperty, setActiveProperty] = useState<{ fieldId: string; rowKey?: string }>();
  const setActivePropertyId = useCallback((fieldId?: string, rowKey?: string) => {
    setActiveProperty(fieldId ? { fieldId, rowKey } : undefined);
  }, []);
  const { activeViewId } = useDatabaseContext();
  const isDocumentBlock = useGridOptions().viewport.scroll === 'inner';
  // Each database view owns independent transient interaction state.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const interactionStore = useMemo(() => createGridInteractionStore(), [activeViewId]);
  const [visibleRowLimit, setVisibleRowLimit] = useState(EMBEDDED_GRID_INITIAL_ROW_LIMIT);
  const embeddedVisibleRowLimit = isDocumentBlock ? visibleRowLimit : undefined;
  // The row in which the user opened a cell last. It outlasts the open cell, because Tab closes one before the next.
  const [editedRowId, setEditedRowId] = useState<string>();
  const {
    rows: initialRows,
    remainingRowCount,
    lastVisibleRowId,
  } = useRenderRows(rowOrders, {
    editedRowId,
    grouping,
    hydrating,
    visibleRowLimit: embeddedVisibleRowLimit,
  });
  const initialRowsRef = useRef(initialRows);

  // Publish the latest committed render rows for DnD callbacks. Updating this
  // ref during render would expose data from an interrupted concurrent render.
  useLayoutEffect(() => {
    initialRowsRef.current = initialRows;
  }, [initialRows]);
  const [optimisticRows, setOptimisticRows] = useState<{ base: RenderRow[]; value: RenderRow[] } | null>(null);
  const rows = grouping.isGrouped || optimisticRows?.base !== initialRows ? initialRows : optimisticRows.value;
  const setRows = useCallback((value: RenderRow[]) => {
    setOptimisticRows({ base: initialRowsRef.current, value });
  }, []);
  const activePropertyId = activeProperty?.fieldId;
  const activePropertyRowKey = useMemo(
    () => (activeProperty ? getPropertyEditorRowKey(rows, activeProperty.rowKey) : undefined),
    [activeProperty, rows]
  );
  const isWheelingRef = useRef(false);
  const ref = useRef<HTMLDivElement | null>(null);

  // The open cell can be off the screen, because its row has left the grid or is scrolled away. Once the user goes on
  // somewhere else, it is no longer open. Otherwise its editor would come back with the row and take the focus.
  useEffect(() => {
    const root = ref.current;

    if (!root) return;
    const owner = root.ownerDocument;
    const forgetUnseenCell = () => {
      if (!root.querySelector('[data-active-cell]')) interactionStore.setActiveCell(undefined);
    };

    // A document can embed many grids. Listen only while this grid has an
    // open cell, without rerendering all rows when the active cell changes.
    let listening = false;
    const updateListener = () => {
      const active = Boolean(interactionStore.getActiveCell());

      if (active === listening) return;
      listening = active;
      if (active) owner.addEventListener('focusin', forgetUnseenCell);
      else owner.removeEventListener('focusin', forgetUnseenCell);
    };

    const unsubscribe = interactionStore.subscribeActiveCell(updateListener);

    updateListener();
    return () => {
      unsubscribe();
      if (listening) owner.removeEventListener('focusin', forgetUnseenCell);
    };
  }, [interactionStore]);

  useEffect(() => {
    setVisibleRowLimit(EMBEDDED_GRID_INITIAL_ROW_LIMIT);
    setEditedRowId(undefined);
    clearHistoryScope?.();
  }, [activeViewId, clearHistoryScope, isDocumentBlock]);

  useEffect(() => {
    const element = ref.current;

    if (!element) return;

    let timeoutId: NodeJS.Timeout | null = null;

    const onWheel = () => {
      timeoutId && clearTimeout(timeoutId);
      isWheelingRef.current = true;
      interactionStore.setHoverRowKey(undefined);

      timeoutId = setTimeout(() => {
        isWheelingRef.current = false;
      }, 300);
    };

    const listenerOptions: AddEventListenerOptions = { passive: true };

    element.addEventListener('wheel', onWheel, listenerOptions);

    return () => {
      element.removeEventListener('wheel', onWheel, listenerOptions);
      if (timeoutId) clearTimeout(timeoutId);
      isWheelingRef.current = false;
    };
  }, [interactionStore]);

  const handleHoverRowStart = useCallback(
    (rowKey?: string) => {
      if (isWheelingRef.current) {
        return;
      }

      interactionStore.setHoverRowKey(rowKey);
    },
    [interactionStore]
  );

  const handleSetActiveCell = useCallback(
    (nextActiveCell: ReturnType<typeof interactionStore.getActiveCell>) => {
      interactionStore.setActiveCell(nextActiveCell);

      if (nextActiveCell) {
        setEditedRowId(nextActiveCell.rowId);
        activateHistoryScope();
      }
    },
    [activateHistoryScope, interactionStore]
  );
  const restoreHistoryFocus = activateHistoryScope;

  const loadMoreRows = useCallback(() => {
    setVisibleRowLimit((prev) => prev + EMBEDDED_GRID_LOAD_MORE_INCREMENT);
  }, []);

  const revealCreatedRow = useCallback(() => {
    if (!isDocumentBlock) return;

    setVisibleRowLimit((prev) => prev + 1);
  }, [isDocumentBlock]);

  const [showStickyHeader, setShowStickyHeader] = useState(false);
  const contextValue = useMemo(
    () => ({
      rowOrders,
      rows,
      setRows,
      activePropertyId,
      activePropertyRowKey,
      setActivePropertyId,
      remainingRowCount,
      lastVisibleRowId,
      loadMoreRows,
      revealCreatedRow,
      setShowStickyHeader,
      isGrouped: grouping.isGrouped,
    }),
    [
      rowOrders,
      rows,
      setRows,
      activePropertyId,
      activePropertyRowKey,
      setActivePropertyId,
      remainingRowCount,
      lastVisibleRowId,
      loadMoreRows,
      revealCreatedRow,
      grouping.isGrouped,
    ]
  );
  const interactionContextValue = useMemo(
    () => ({
      historyScopeId,
      restoreHistoryFocus,
      setActiveCell: handleSetActiveCell,
      setHoverRowKey: handleHoverRowStart,
      store: interactionStore,
    }),
    [handleHoverRowStart, handleSetActiveCell, historyScopeId, interactionStore, restoreHistoryFocus]
  );

  return (
    <GridContext.Provider value={contextValue}>
      <GridStickyHeaderContext.Provider value={showStickyHeader}>
        <GridHydrationContext.Provider value={hydrating}>
          <GridInteractionContext.Provider value={interactionContextValue}>
            <div
              ref={ref}
              data-database-history-scope={ownsHistoryScope ? historyScopeId : undefined}
              className={'flex min-h-0 flex-1 flex-col'}
            >
              {children}
            </div>
          </GridInteractionContext.Provider>
        </GridHydrationContext.Provider>
      </GridStickyHeaderContext.Provider>
    </GridContext.Provider>
  );
}
