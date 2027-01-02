import { createContext, type ReactNode, useContext } from 'react';

import { useDatabaseContextOptional } from '@/application/database-yjs';

export type RowPeekActions = { previous?: () => void; next?: () => void };
type Projection = RowPeekActions & { property?: ReactNode };

// A list can combine rows from several databases. Related rows and nested
// databases keep their own properties and navigation.
export const RowPeekProjectionContext = createContext<
  ((viewId: string, rowId: string) => Projection | undefined) | null
>(null);

export function useRowPeekProjection(rowId: string) {
  const project = useContext(RowPeekProjectionContext);
  const viewId = useDatabaseContextOptional()?.activeViewId;

  return viewId ? project?.(viewId, rowId) : undefined;
}
