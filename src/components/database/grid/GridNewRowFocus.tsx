import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useDatabaseContext, useIsRowLoaded } from '@/application/database-yjs';
import type { RenderColumn } from '@/components/database/components/grid/grid-column';
import {
  getRenderRowKey,
  type RenderRow,
  RenderRowType,
} from '@/components/database/components/grid/grid-row/useRenderRows';
import { useGridInteractionActions } from '@/components/database/grid/useGridContext';

import type { Virtualizer } from '@tanstack/react-virtual';

type FocusRequest = {
  rowId: string;
  groupId?: string;
  isCurrent: () => boolean;
  release: () => void;
};

export const GridNewRowFocusContext = createContext<ReturnType<typeof useGridNewRowFocus> | undefined>(undefined);

/** A focus intent belongs to this grid and this gesture, not every arriving row. */
export function useGridNewRowFocus() {
  const { activeViewId, databaseDoc, readOnly, canWrite } = useDatabaseContext();
  const [request, setRequest] = useState<FocusRequest>();
  const cancelRef = useRef<() => void>();

  useLayoutEffect(() => {
    return () => cancelRef.current?.();
  }, [activeViewId, databaseDoc, readOnly, canWrite]);

  const begin = useCallback(
    (groupId?: string) => {
      cancelRef.current?.();
      let current = !readOnly && canWrite !== false;
      const release = () => {
        current = false;
        document.removeEventListener('pointerdown', release, true);
        document.removeEventListener('keydown', release, true);
        document.removeEventListener('focusin', release, true);
        document.removeEventListener('wheel', release, true);
        window.removeEventListener('blur', release);
        if (cancelRef.current === release) {
          cancelRef.current = undefined;
          setRequest(undefined);
        }
      };

      cancelRef.current = release;
      // If creation or hydration takes time, a newer user interaction wins.
      document.addEventListener('pointerdown', release, true);
      document.addEventListener('keydown', release, true);
      document.addEventListener('focusin', release, true);
      document.addEventListener('wheel', release, { capture: true, passive: true });
      window.addEventListener('blur', release);

      return (rowId?: string | null) => {
        if (!current || !rowId) {
          release();
          return;
        }

        setRequest({ rowId, groupId, isCurrent: () => current, release });
      };
    },
    [readOnly, canWrite]
  );

  return useMemo(() => ({ begin, request }), [begin, request]);
}

export function GridCreatedRowFocus(props: {
  rows: RenderRow[];
  columns: RenderColumn[];
  virtualizer: Virtualizer<Element, Element>;
  columnVirtualizer: Virtualizer<HTMLDivElement, Element>;
  isReady: boolean;
}) {
  const request = useContext(GridNewRowFocusContext)?.request;

  return request ? <FocusCreatedRow {...props} request={request} /> : null;
}

function FocusCreatedRow({
  rows,
  columns,
  virtualizer,
  columnVirtualizer,
  isReady,
  request,
}: Parameters<typeof GridCreatedRowFocus>[0] & { request: FocusRequest }) {
  const loaded = useIsRowLoaded(request.rowId);
  const { setActiveCell } = useGridInteractionActions();
  const rowIndex = rows.findIndex(
    (row) =>
      row.type === RenderRowType.Row &&
      row.rowId === request.rowId &&
      (request.groupId === undefined || row.groupId === request.groupId)
  );
  const columnIndex = columns.findIndex((column) => column.isPrimary);
  const rowMounted = virtualizer.getVirtualItems().some((row) => row.index === rowIndex);
  const columnMounted = columnVirtualizer.getVirtualItems().some((column) => column.index === columnIndex);

  useEffect(() => {
    if (!request.isCurrent() || !isReady || !loaded || rowIndex < 0) return;
    const fieldId = columns[columnIndex]?.fieldId;

    if (!fieldId) {
      request.release();
      return;
    }

    virtualizer.scrollToIndex(rowIndex, { align: 'auto' });
    columnVirtualizer.scrollToIndex(columnIndex, { align: 'auto' });
    if (!rowMounted || !columnMounted) return;

    // Stop observing focus before the cell editor takes it in the next commit.
    request.release();
    setActiveCell({ rowId: request.rowId, rowKey: getRenderRowKey(rows[rowIndex]), fieldId });
  }, [
    request,
    isReady,
    loaded,
    rowIndex,
    columnIndex,
    rowMounted,
    columnMounted,
    rows,
    columns,
    virtualizer,
    columnVirtualizer,
    setActiveCell,
  ]);

  return null;
}
