import { useCallback, useEffect, useRef } from 'react';

import { useDatabaseContext } from '@/application/database-yjs/context';
import { waitForRelatedDatabase } from '@/application/database-yjs/related-databases';

/**
 * Waits for related databases that somebody lacked, until `neededFor` changes. `onOpenRef` holds what to do
 * when one of them can be opened.
 */
export function useMissingDatabases(neededFor: string) {
  const { loadView, createRow, getViewIdFromDatabaseId } = useDatabaseContext();
  const onOpenRef = useRef<() => void>(() => undefined);
  const waitsRef = useRef(new Map<string, () => void>());
  const waitFor = useCallback(
    (databaseId: string) => {
      if (waitsRef.current.has(databaseId)) return;
      const onOpen = () => {
        waitsRef.current.delete(databaseId);
        onOpenRef.current();
      };

      waitsRef.current.set(
        databaseId,
        waitForRelatedDatabase(databaseId, { loadView, createRow, getViewIdFromDatabaseId }, onOpen)
      );
    },
    [loadView, createRow, getViewIdFromDatabaseId]
  );

  useEffect(() => {
    const waits = waitsRef.current;

    return () => {
      waits.forEach((stopWaiting) => stopWaiting());
      waits.clear();
    };
  }, [neededFor, waitFor]);

  return { waitFor, onOpenRef };
}
