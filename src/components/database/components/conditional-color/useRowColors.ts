import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';

import type { RowColors, RowColorStore } from '@/application/database-yjs/conditional-color/row-color-store';
import { useDatabaseContextOptional } from '@/application/database-yjs/context';

import { RowTint, rowTint } from './row-tint';

/** The colors of the view around it. Without a provider, rows have none. */
export const RowColorStoreContext = createContext<RowColorStore | null>(null);

/** The colors of a row and its cells, as long as the component is on the screen. */
export function useRowColors(rowId: string | undefined): RowColors | undefined {
  const store = useContext(RowColorStoreContext);
  const doc = useDatabaseContextOptional()?.rowMap?.[rowId ?? ''];
  const subscribe = useCallback(
    (listener: () => void) => (store && rowId ? store.subscribe(rowId, doc, listener) : () => undefined),
    [store, rowId, doc]
  );
  const getColors = useCallback(() => (rowId ? store?.getColors(rowId) : undefined), [store, rowId]);

  return useSyncExternalStore(subscribe, getColors, getColors);
}

/** How a row paints, in a layout that shows it as a whole. */
export function useRowTint(rowId: string | undefined): RowTint | undefined {
  return rowTint(useRowColors(rowId)?.color);
}
