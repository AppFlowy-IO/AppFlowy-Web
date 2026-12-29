import { useCallback, useSyncExternalStore } from 'react';

import { useDatabaseSelector } from '@/application/database-yjs/context';
import { subscribeExternalDatabaseFields } from '@/application/database-yjs/external-fields';
import { YDatabaseFields, YjsDatabaseKey } from '@/application/types';

type FieldsVersionStore = {
  getSnapshot: () => number;
  /** The version at the last change of the fields themselves. */
  getSchemaSnapshot: () => number;
  subscribe: (onStoreChange: () => void) => () => void;
};

const EMPTY_STORE: FieldsVersionStore = {
  getSnapshot: () => 0,
  getSchemaSnapshot: () => 0,
  subscribe: () => () => undefined,
};

const stores = new WeakMap<YDatabaseFields, FieldsVersionStore>();

function createFieldsVersionStore(fields: YDatabaseFields): FieldsVersionStore {
  const subscribers = new Set<() => void>();
  let version = 0;
  let schemaVersion = 0;
  let observing = false;
  let stopExternal: (() => void) | undefined;

  const publish = () => {
    version += 1;
    subscribers.forEach((subscriber) => subscriber());
  };

  const publishSchema = () => {
    schemaVersion = version + 1;
    publish();
  };

  return {
    getSnapshot: () => version,
    getSchemaSnapshot: () => schemaVersion,
    subscribe: (onStoreChange) => {
      subscribers.add(onStoreChange);
      if (!observing) {
        observing = true;
        fields.observeDeep(publishSchema);
        stopExternal = subscribeExternalDatabaseFields(fields, publish);
        // Close the render-to-subscribe gap and force the first subscriber to
        // reread the identity-stable Y.Map after the observer is attached.
        version += 1;
        schemaVersion = version;
      }

      return () => {
        subscribers.delete(onStoreChange);
        if (subscribers.size === 0 && observing) {
          observing = false;
          fields.unobserveDeep(publishSchema);
          stopExternal?.();
        }
      };
    },
  };
}

function getFieldsVersionStore(fields: YDatabaseFields | undefined): FieldsVersionStore {
  if (!fields) return EMPTY_STORE;
  let store = stores.get(fields);

  if (!store) {
    store = createFieldsVersionStore(fields);
    stores.set(fields, store);
  }

  return store;
}

/**
 * Returns a monotonically increasing version number that bumps every time
 * the database's `fields` map mutates (add, remove, rename, type change).
 *
 * The Y.Map returned by `useDatabaseFields` is identity-stable across
 * mutations, so memos keyed on `fields` alone never re-run. Include the
 * value of this hook in the dep array to opt in to invalidation.
 *
 * Pass `enabled = false` from hooks mounted for every cell that only need
 * the version in some cases (e.g. formula fields); they then neither
 * subscribe nor re-render on unrelated field edits and read 0.
 *
 * It also bumps when the values of Verification arrive or change on the Cloud
 * server. Pass `external: false` where only the fields themselves matter: the
 * values are published again by every poll.
 */
export function useDatabaseFieldsVersion(enabled = true, { external = true }: { external?: boolean } = {}): number {
  const fields = useDatabaseSelector(
    useCallback((database) => (enabled ? database?.get(YjsDatabaseKey.fields) : undefined), [enabled])
  );
  const store = enabled ? getFieldsVersionStore(fields) : EMPTY_STORE;
  const getSnapshot = external ? store.getSnapshot : store.getSchemaSnapshot;

  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}
