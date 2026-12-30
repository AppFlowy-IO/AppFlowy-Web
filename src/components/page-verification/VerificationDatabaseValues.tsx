import { useEffect, useRef, useState } from 'react';

import { useDatabase, useDatabaseContext, useDatabaseFields, useDatabaseView } from '@/application/database-yjs/context';
import {
  publishExternalDatabaseFields,
  registerExternalDatabaseFields,
} from '@/application/database-yjs/external-fields';
import type { VerificationSnapshot } from '@/application/database-yjs/fields/verification';
import { getInlineViewRowOrders } from '@/application/database-yjs/row-order-visibility';
import { observeViewRowOrders, viewMembershipRowOrders } from '@/application/database-yjs/row-placements-doc';
import { useDatabaseVerification } from '@/application/page-verification/database';
import { findBoundVerificationFields, isVerificationField } from '@/application/page-verification/native';
import { verificationFieldSnapshot, verificationSnapshotText } from '@/application/page-verification/snapshot';
import { isNewPage, VerificationStore, verificationStore } from '@/application/page-verification/store';
import { YDatabaseField, YjsDatabaseKey } from '@/application/types';

const NEW_PAGE: VerificationSnapshot = { status: 'unverified', expiresAtMicros: null };

/** Lets formulas, filters, sorts and calculations read the records through one column. */
function VerificationColumnValues({
  field,
  databaseId,
  propertyId,
  store,
}: {
  field: YDatabaseField;
  databaseId: string;
  propertyId: string;
  store: VerificationStore;
}) {
  const fields = useDatabaseFields();

  useEffect(() => {
    if (!fields) return;
    const fieldId = field.get(YjsDatabaseKey.id);
    const readSnapshot = (rowId: string) => {
      if (fields.get(fieldId) !== field) return undefined;
      const { data } = store.snapshot(rowId);

      if (!data && isNewPage(rowId)) return NEW_PAGE;
      return verificationFieldSnapshot(field, databaseId, propertyId, data);
    };

    return registerExternalDatabaseFields(fields, [
      {
        field,
        readValue: (rowId) => verificationSnapshotText(readSnapshot(rowId)),
        readVerificationSnapshot: readSnapshot,
        isPending: (rowId) => {
          const { data, loading, error } = store.snapshot(rowId);

          return !data && !isNewPage(rowId) && (loading || error !== undefined);
        },
      },
    ]);
  }, [fields, field, databaseId, propertyId, store]);

  return null;
}

/** Exposes server-owned values to the existing formula and calculation readers without CRDT writes. */
export function VerificationDatabaseValues() {
  const { nativeField, property, loading, store: propertyStore } = useDatabaseVerification();
  const fields = useDatabaseFields();
  const database = useDatabase();
  const view = useDatabaseView();
  const inlineRows = getInlineViewRowOrders(database);
  const { rowMap } = useDatabaseContext();
  const store = propertyStore ? verificationStore(propertyStore.workspaceId, propertyStore.userId) : undefined;
  const propertyId = property?.id;
  const [rowIds, setRowIds] = useState<string[]>([]);

  useEffect(() => {
    if (!propertyId || !view) return;
    const refresh = () =>
      setRowIds(
        [...new Set([
          ...(viewMembershipRowOrders(database, view)?.toArray() ?? []),
          ...(inlineRows?.toArray() ?? []),
        ].map((row) => row.id))]
      );

    refresh();
    const stopRows = observeViewRowOrders(database, view, refresh);

    inlineRows?.observeDeep(refresh);
    return () => {
      stopRows();
      inlineRows?.unobserveDeep(refresh);
    };
  }, [propertyId, database, view, inlineRows]);

  // Views that wait for the statuses must know from the start that they will come.
  useEffect(() => {
    if (!fields || !nativeField || !loading) return;
    return registerExternalDatabaseFields(
      fields,
      Array.from(fields.values())
        .filter(isVerificationField)
        .map((field) => ({ field, readValue: () => undefined, isPending: () => true }))
    );
  }, [fields, nativeField, loading]);

  const idsKey = JSON.stringify([...new Set([...rowIds, ...Object.keys(rowMap ?? {})])].sort());
  const subscriptions = useRef(new Map<string, () => void>());

  useEffect(() => {
    const active = subscriptions.current;

    return () => {
      active.forEach((stop) => stop());
      active.clear();
    };
  }, [fields, propertyId, store]);

  useEffect(() => {
    if (!fields || !propertyId || !store) return;
    const ids = new Set<string>(JSON.parse(idsKey));

    // Membership changes must not revoke authorization for rows still present.
    // Only scope changes and unmounting tear down all subscriptions above.
    subscriptions.current.forEach((stop, id) => {
      if (ids.has(id)) return;
      stop();
      subscriptions.current.delete(id);
    });
    ids.forEach((id) => {
      if (!subscriptions.current.has(id)) {
        subscriptions.current.set(id, store.subscribe(id, () => publishExternalDatabaseFields(fields)));
      }
    });
  }, [fields, propertyId, store, idsKey]);

  if (!property || !store) return null;
  return (
    <>
      {/* Usually one. Two people who add the property at the same moment get two that show the same records. */}
      {findBoundVerificationFields(database, property.id).map((field) => (
        <VerificationColumnValues
          key={field.get(YjsDatabaseKey.id)}
          field={field}
          databaseId={property.database_id}
          propertyId={property.id}
          store={store}
        />
      ))}
    </>
  );
}
