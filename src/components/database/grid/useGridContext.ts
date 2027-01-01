import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';

import type { Column, Row, RowOrdersHydration } from '@/application/database-yjs';
import type { OpenPagesIn } from '@/application/database-yjs/open-pages-in';
import type { DeleteRowConfirmation } from '@/components/database/components/database-row/DeleteRowConfirm';
import type { RenderRow } from '@/components/database/components/grid/grid-row';
import type { WidgetTool } from '@/components/database/dashboard/widget-tools';

export type GridActiveCell = {
  rowId: string;
  rowKey: string;
  fieldId: string;
};

type GridInteractionListener = () => void;

export type GridInteractionStore = {
  getActiveCell: () => GridActiveCell | undefined;
  getHoverRowKey: () => string | undefined;
  setActiveCell: (activeCell?: GridActiveCell) => void;
  setHoverRowKey: (hoverRowKey?: string) => void;
  subscribeActiveCell: (listener: GridInteractionListener) => () => void;
  subscribeHoverRowKey: (listener: GridInteractionListener) => () => void;
  subscribe: (listener: GridInteractionListener) => () => void;
};

export function createGridInteractionStore(initial?: {
  activeCell?: GridActiveCell;
  hoverRowKey?: string;
}): GridInteractionStore {
  let activeCell = initial?.activeCell;
  let hoverRowKey = initial?.hoverRowKey;
  const activeCellListeners = new Set<GridInteractionListener>();
  const hoverRowKeyListeners = new Set<GridInteractionListener>();
  const interactionListeners = new Set<GridInteractionListener>();
  const subscribe = (listeners: Set<GridInteractionListener>, listener: GridInteractionListener) => {
    listeners.add(listener);

    return () => {
      listeners.delete(listener);
    };
  };

  return {
    getActiveCell: () => activeCell,
    getHoverRowKey: () => hoverRowKey,
    setActiveCell: (nextActiveCell) => {
      if (
        activeCell?.rowId === nextActiveCell?.rowId &&
        activeCell?.rowKey === nextActiveCell?.rowKey &&
        activeCell?.fieldId === nextActiveCell?.fieldId
      ) {
        return;
      }

      activeCell = nextActiveCell;
      activeCellListeners.forEach((listener) => listener());
      interactionListeners.forEach((listener) => listener());
    },
    setHoverRowKey: (nextHoverRowKey) => {
      if (hoverRowKey === nextHoverRowKey) return;

      hoverRowKey = nextHoverRowKey;
      hoverRowKeyListeners.forEach((listener) => listener());
      interactionListeners.forEach((listener) => listener());
    },
    subscribeActiveCell: (listener) => subscribe(activeCellListeners, listener),
    subscribeHoverRowKey: (listener) => subscribe(hoverRowKeyListeners, listener),
    subscribe: (listener) => subscribe(interactionListeners, listener),
  };
}

const subscribeToNothing = () => () => undefined;

type GridInteractionContextType = {
  historyScopeId: string;
  restoreHistoryFocus: () => void;
  setActiveCell: GridInteractionStore['setActiveCell'];
  setHoverRowKey: GridInteractionStore['setHoverRowKey'];
  store: GridInteractionStore;
};

export const GridInteractionContext = createContext<GridInteractionContextType | undefined>(undefined);

function useGridInteractionContext() {
  const context = useContext(GridInteractionContext);

  if (!context) throw new Error('Grid interaction hooks must be used within GridProvider');

  return context;
}

export function useGridInteractionActions() {
  const { setActiveCell, setHoverRowKey, store } = useGridInteractionContext();
  // An editor may finish saving after another cell has become active, which must stay open.
  const clearActiveCell = useCallback(
    (rowKey: string, fieldId: string) => {
      const active = store.getActiveCell();

      if (active?.rowKey === rowKey && active.fieldId === fieldId) setActiveCell(undefined);
    },
    [setActiveCell, store]
  );

  return { setActiveCell, clearActiveCell, setHoverRowKey };
}

export function useGridHistoryScopeId() {
  return useContext(GridInteractionContext)?.historyScopeId;
}

export function useRestoreGridHistoryFocus() {
  return useContext(GridInteractionContext)?.restoreHistoryFocus;
}

export function useIsGridRowHovered(rowKey: string, enabled = true) {
  const { store } = useGridInteractionContext();
  const getSnapshot = useCallback(() => enabled && store.getHoverRowKey() === rowKey, [enabled, rowKey, store]);
  const subscribe = enabled ? store.subscribeHoverRowKey : subscribeToNothing;

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useIsGridRowActive(rowKey: string) {
  const { store } = useGridInteractionContext();
  const getSnapshot = useCallback(() => store.getActiveCell()?.rowKey === rowKey, [rowKey, store]);

  return useSyncExternalStore(store.subscribeActiveCell, getSnapshot, getSnapshot);
}

export function useIsGridCellActive(rowKey: string, fieldId: string) {
  const { store } = useGridInteractionContext();
  const getSnapshot = useCallback(() => {
    const activeCell = store.getActiveCell();

    return activeCell?.rowKey === rowKey && activeCell.fieldId === fieldId;
  }, [fieldId, rowKey, store]);

  return useSyncExternalStore(store.subscribeActiveCell, getSnapshot, getSnapshot);
}

export type GridContextType = {
  rowOrders?: Row[];
  rows: RenderRow[];
  setRows: (rows: RenderRow[]) => void;
  /** The field whose property editor is open. */
  activePropertyId?: string;
  /**
   * The header row of `rows` (its render key) that shows the open property
   * editor: a grouped grid repeats its header row once per group. While the
   * sticky header holds the field menus, it shows the editor instead.
   */
  activePropertyRowKey?: string;
  /** Opens the property editor of a field from the header row `rowKey`, or closes it. */
  setActivePropertyId: (activePropertyId?: string, rowKey?: string) => void;
  remainingRowCount: number;
  lastVisibleRowId?: string;
  loadMoreRows: () => void;
  revealCreatedRow: () => void;
  setShowStickyHeader: (show: boolean) => void;
  isGrouped: boolean;
};

export const GridContext = createContext<GridContextType | undefined>(undefined);

/**
 * Whether the page shows the grid's sticky header, the copy of the column
 * header pinned under the app bar. Kept out of `GridContext`: it flips each
 * time a page scroll takes the grid's own header under the app bar, only header
 * cells read it, and every row, its hover controls and the calculation cells
 * read `GridContext`.
 */
export const GridStickyHeaderContext = createContext(false);

export function useGridStickyHeaderShown() {
  return useContext(GridStickyHeaderContext);
}

/**
 * How far an ungrouped grid still reading its rows got. Kept out of
 * `GridContext` and the render rows: it changes as rows load, and only the
 * loading row shows it. A tick that only moves the progress re-renders `Grid`
 * and the provider (the grouping object is new), but `GridContext` keeps its
 * value and `GridVirtualizer` is memoized, so of the grid only the loading row
 * renders again.
 */
export const GridHydrationContext = createContext<RowOrdersHydration | undefined>(undefined);

export function useGridHydration() {
  return useContext(GridHydrationContext);
}

/**
 * What the host of a grid asks of it, so the rows and cells never ask who the
 * host is. `GridProvider` sets it once for the view it renders.
 */
export type GridOptions = {
  viewport: {
    scroll: 'page' | 'inner';
    height?: number;
    paddingStart?: number;
    paddingEnd?: number;
    /** Let a group toggle occupy the same gutter as the row handles. */
    groupPaddingStart?: number;
    pinColumnHeader?: boolean;
  };
  toolbar?: { tools: readonly WidgetTool[]; openAsPage: boolean };
  /** Project existing properties by ID without editing the shared view. */
  fields?: {
    select?: (fields: Column[]) => Column[];
    structure: 'fixed' | 'editable';
  };
  rows?: {
    showAddButtons?: boolean;
    reorder?: boolean;
    menu?: 'all' | 'deleteOnly';
    openPagesIn?: OpenPagesIn;
    openPrimary?: (rowId: string) => void;
    deleteConfirmation?: DeleteRowConfirmation;
  };
  showCalculations?: boolean;
  showGroupMenu?: boolean;
  /**
   * What a row's height is measured on: its cells (`cell`), or its cells with
   * their 1px divider (`row`), so the pitch is the height the row draws. A
   * dashboard widget uses `row` (addendum A5.2): its rows never overlap.
   */
  rowMeasure: 'cell' | 'row';
  /**
   * The field icons of the header: the field's own (`field`), or dashboard
   * chrome, 16px in the tool-icon colour like desktop (`dashboard`).
   */
  headerIcons: 'field' | 'dashboard';
  /** Rows mounted beyond each edge of the viewport; 10 when unset. */
  rowOverscan?: number;
  /** Columns mounted beyond each edge of the viewport; 5 when unset. */
  columnOverscan?: number;
};

export const DEFAULT_GRID_ROW_OVERSCAN = 10;
export const DEFAULT_GRID_COLUMN_OVERSCAN = 5;

export const DEFAULT_GRID_OPTIONS: GridOptions = Object.freeze<GridOptions>({
  viewport: { scroll: 'page' },
  rowMeasure: 'cell',
  headerIcons: 'field',
});

export const DOCUMENT_GRID_OPTIONS: GridOptions = Object.freeze<GridOptions>({
  ...DEFAULT_GRID_OPTIONS,
  viewport: { scroll: 'inner' },
});

/**
 * The grid of a dashboard widget: dashboard chrome, the divider-inclusive row
 * pitch, and a small overscan, since a widget shows 6 to 9 rows and a few
 * columns (W18: rows mounted are at most the visible rows plus 6, cells per
 * row at most the visible columns plus 4).
 */
export const DASHBOARD_WIDGET_GRID_OPTIONS: GridOptions = Object.freeze<GridOptions>({
  viewport: { scroll: 'inner', pinColumnHeader: true },
  rowMeasure: 'row',
  headerIcons: 'dashboard',
  rowOverscan: 3,
  columnOverscan: 2,
});

export const GridOptionsContext = createContext<GridOptions>(DEFAULT_GRID_OPTIONS);

export function useGridOptions() {
  return useContext(GridOptionsContext);
}

export function useGridContext() {
  const context = useContext(GridContext);

  if (!context) {
    throw new Error('useGridContext must be used within the context');
  }

  return context;
}
