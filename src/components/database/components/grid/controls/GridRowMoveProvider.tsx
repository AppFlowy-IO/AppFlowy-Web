import { createContext, lazy, type ReactNode, Suspense, useContext, useEffect, useState } from 'react';

import { useDatabaseContext } from '@/application/database-yjs';
import { isDatabaseHistoryDocumentImmutable } from '@/application/database-yjs/immutable';
import { UIVariant } from '@/application/types';
import { useOnline } from '@/components/_shared/hooks/useOnline';
import { AuthInternalContext } from '@/components/app/contexts/AuthInternalContext';

const GridRowMoveDialog = lazy(() => import('./GridRowMoveDialog'));
const MoveContext = createContext<((rowId: string) => void) | undefined>(undefined);

export function useGridRowMove() {
  const open = useContext(MoveContext);
  const online = useOnline();

  return online ? open : undefined;
}

// A virtualized row can disappear during a move, including when the server
// publishes the membership change before returning the HTTP receipt.
export function GridRowMoveProvider({ children }: { children: ReactNode }) {
  const auth = useContext(AuthInternalContext);
  const {
    workspaceId,
    activeViewId,
    databaseDoc,
    loadViewMeta,
    readOnly,
    canWrite,
    dataSource,
    isDashboardWidget,
    templateEditingRowId,
    variant,
  } = useDatabaseContext();
  const [rowId, setRowId] = useState<string>();
  const enabled =
    auth?.isAuthenticated &&
    auth.currentWorkspaceId === workspaceId &&
    workspaceId &&
    activeViewId &&
    loadViewMeta &&
    canWrite &&
    !readOnly &&
    !dataSource &&
    !isDashboardWidget &&
    !templateEditingRowId &&
    variant !== UIVariant.Publish &&
    !isDatabaseHistoryDocumentImmutable(databaseDoc);

  useEffect(() => {
    setRowId(undefined);
  }, [workspaceId, activeViewId, databaseDoc, enabled]);

  return (
    <MoveContext.Provider value={enabled ? setRowId : undefined}>
      {children}
      {enabled && rowId && (
        <Suspense fallback={null}>
          <GridRowMoveDialog rowId={rowId} onClose={() => setRowId(undefined)} />
        </Suspense>
      )}
    </MoveContext.Provider>
  );
}
