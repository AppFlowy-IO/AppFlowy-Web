import { useCallback, useMemo, useSyncExternalStore } from 'react';

import { useDatabase } from '@/application/database-yjs/context';
import { YjsDatabaseKey } from '@/application/types';

import { hasTemplateRecords } from './storage';

import {
  DatabaseRowTemplateStore,
  getDatabaseRowTemplateSnapshot,
  readDatabaseRowTemplateState,
  subscribeDatabaseRowTemplates,
} from './store';

const DISABLED_TEMPLATE_SNAPSHOT = '["","",[]]';

export function useHasDatabaseRowTemplates(enabled: boolean) {
  const database = useDatabase();
  const subscribe = useCallback(
    (update: () => void) => (enabled ? subscribeDatabaseRowTemplates(database, update, true) : () => undefined),
    [database, enabled]
  );
  const read = () => enabled && hasTemplateRecords(database.get(YjsDatabaseKey.metas));

  return useSyncExternalStore(subscribe, read, read);
}

export function useDatabaseRowTemplates(enabled = true, viewId?: string) {
  const database = useDatabase();
  // The snapshot includes archived documents and embedded databases. Reuse it
  // while subscribed so typing in a page doesn't serialize every template.
  const { subscribe, getSnapshot } = useMemo(() => {
    const read = () => (enabled ? getDatabaseRowTemplateSnapshot(database, viewId) : DISABLED_TEMPLATE_SNAPSHOT);
    let cached: string | undefined;

    return {
      getSnapshot: () => cached ?? read(),
      subscribe(onChange: () => void) {
        if (!enabled) return () => undefined;
        const unsubscribe = subscribeDatabaseRowTemplates(database, () => {
          cached = read();
          onChange();
        });

        // React checks again after subscribing to catch a concurrent edit.
        cached = read();
        return () => {
          cached = undefined;
          unsubscribe();
        };
      },
    };
  }, [database, enabled, viewId]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const state = useMemo(
    () => readDatabaseRowTemplateState(enabled ? database : undefined, snapshot, viewId),
    [database, enabled, snapshot, viewId]
  );
  const store = useMemo(() => new DatabaseRowTemplateStore(database), [database]);

  return useMemo(() => ({ ...state, store }), [state, store]);
}
