import { ReactNode, useMemo } from 'react';

import type { RowColorStore } from '@/application/database-yjs/conditional-color/row-color-store';

import { RowColorStoreContext } from '../useRowColors';

/** Gives every row below it this color, and its cells those of `cells`, as the server would. */
export function ColoredRows({
  color,
  cells,
  children,
}: {
  color: string | null;
  cells?: Record<string, string | null>;
  children: ReactNode;
}) {
  const store = useMemo(() => {
    const colors = { color, cells: cells ?? {} };

    return { subscribe: () => () => undefined, getColors: () => colors } as unknown as RowColorStore;
  }, [color, cells]);

  return <RowColorStoreContext.Provider value={store}>{children}</RowColorStoreContext.Provider>;
}
