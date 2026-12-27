import { dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { Row, useReadOnly } from '@/application/database-yjs';
import { useBoardDragContext } from '@/components/database/components/board/drag-and-drop/board-context';
import { ColumnDragContextProps } from '@/components/database/components/board/drag-and-drop/column-context';

export enum StateType {
  IDLE = 'idle',
  IS_CARD_OVER = 'is-card-over',
}

/**
 * Note: not making `'is-dragging'` a `State` as it is
 * a _parallel_ state to `'is-column-over'`.
 *
 * Our board allows you to be over the column that is currently dragging
 */
type State = { type: StateType.IDLE } | { type: StateType.IS_CARD_OVER };

// preventing re-renders with stable state objects
const idle: State = { type: StateType.IDLE };
const isCardOver: State = { type: StateType.IS_CARD_OVER };

export function useCardDropTarget(columnId: string) {
  const { instanceId, registerColumn, sorted } = useBoardDragContext();
  const columnInnerRef = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<State>(idle);
  const readOnly = useReadOnly();
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!columnInnerRef.current || readOnly) {
      return;
    }

    cleanupRef.current?.();

    const teardown = dropTargetForElements({
      element: columnInnerRef.current,
      getData: () => ({ columnId }),
      canDrop: ({ source }) => {
        if (source.data.instanceId !== instanceId || source.data.type !== 'card') return false;
        // A sorted board places a card by its sort: its own column cannot take it back.
        return !(sorted && source.data.columnId === columnId);
      },
      getIsSticky: () => true,
      onDragEnter: () => setState(isCardOver),
      onDragLeave: () => setState(idle),
      onDragStart: () => setState(isCardOver),
      onDrop: () => setState(idle),
    });

    cleanupRef.current = teardown;

    return () => {
      teardown();
      cleanupRef.current = null;
    };
  }, [readOnly, columnId, instanceId, registerColumn, sorted]);

  return { columnInnerRef, state };
}

export function useCardsDrag(columnId: string, rows: Row[]) {
  const { columnInnerRef, state } = useCardDropTarget(columnId);
  const stableItems = useRef(rows);

  useEffect(() => {
    stableItems.current = rows;
  }, [rows]);

  const getCardIndex = useCallback((rowId: string) => {
    return stableItems.current.findIndex((item) => item.id === rowId);
  }, []);

  const getNumCards = useCallback(() => {
    return stableItems.current.length;
  }, []);

  const contextValue: ColumnDragContextProps = useMemo(() => {
    return { columnId, getCardIndex, getNumCards };
  }, [columnId, getCardIndex, getNumCards]);

  return {
    columnInnerRef,
    state,
    contextValue,
  };
}
