/**
 * Row lifecycle operations for the row-page trash flow.
 *
 * A row whose document has content is not hard-deleted: its row orders are
 * tombstoned (`is_deleted: true`, mirroring collab-database's RowOrder flag)
 * so the row disappears from every view but stays restorable from trash.
 * Restoring clears the tombstone; permanent deletion removes the row orders
 * entirely. Plain functions (not hooks) so the trash page can call them on an
 * imperatively opened database collab.
 */

import { isDatabaseHistoryDocumentImmutable } from '@/application/database-yjs/immutable';
import { viewMembershipRowOrders } from '@/application/database-yjs/row-placements-doc';
import { deleteCollabDB } from '@/application/db';
import { deleteOutboxByObjectId } from '@/application/sync-outbox';
import { YDatabase, YDoc, YjsDatabaseKey, YSharedRoot } from '@/application/types';

import { executeOperationWithAllViews, withAnchoredViewRepair } from './utils';

interface RowOrderEntry {
  id: string;
  height?: number;
  is_deleted?: boolean;
}

const DEFAULT_ROW_HEIGHT = 36;

function setRowOrdersDeleted(
  sharedRoot: YSharedRoot,
  database: YDatabase,
  rowIds: string[],
  isDeleted: boolean,
  operationName: string
) {
  const ids = new Set(rowIds);

  executeOperationWithAllViews(
    sharedRoot,
    database,
    (view) => {
      const rows = view.get(YjsDatabaseKey.row_orders);

      if (!rows) {
        throw new Error('Row orders not found');
      }

      const rowArray = rows.toJSON() as RowOrderEntry[];

      rowArray.forEach((entry, index) => {
        if (!ids.has(entry.id)) return;
        if (Boolean(entry.is_deleted) === isDeleted) return;

        // Row orders hold plain JSON values, so updating a field means
        // replacing the entry in place (delete + insert keeps the index).
        const next: { id: string; height: number; is_deleted?: boolean } = {
          id: entry.id,
          height: entry.height ?? DEFAULT_ROW_HEIGHT,
        };

        if (isDeleted) {
          next.is_deleted = true;
        }

        rows.delete(index);
        rows.insert(index, [next]);
      });
    },
    operationName
  );
}

export function softDeleteRowsInDatabase(sharedRoot: YSharedRoot, database: YDatabase, rowIds: string[]) {
  setRowOrdersDeleted(sharedRoot, database, rowIds, true, 'softDeleteRows');
}

export function restoreSoftDeletedRowsInDatabase(sharedRoot: YSharedRoot, database: YDatabase, rowIds: string[]) {
  setRowOrdersDeleted(sharedRoot, database, rowIds, false, 'restoreSoftDeletedRows');
}

export function removeRowsFromDatabase(
  sharedRoot: YSharedRoot,
  database: YDatabase,
  rowIds: string[],
  options: {
    cleanupLocalCollab?: boolean;
    operationName?: 'deleteRowDispatch' | 'bulkDeleteRowDispatch';
    historyGroup?: object;
  } = {}
) {
  if (sharedRoot.doc && isDatabaseHistoryDocumentImmutable(sharedRoot.doc as YDoc)) return;

  const { cleanupLocalCollab = true, operationName = 'removeRowsFromDatabase', historyGroup } = options;
  const ids = new Set(rowIds);

  executeOperationWithAllViews(
    sharedRoot,
    database,
    withAnchoredViewRepair(database, rowIds, (view) => {
      const rows = view.get(YjsDatabaseKey.row_orders);

      if (!rows) {
        throw new Error('Row orders not found');
      }

      // Concurrent moves can leave several placements for one visible row.
      // Delete matching runs backwards so earlier indices stay valid.
      const entries = rows.toArray();

      for (let end = entries.length; end > 0; ) {
        if (!ids.has(entries[end - 1].id)) {
          end--;
          continue;
        }

        let start = end - 1;

        while (start > 0 && ids.has(entries[start - 1].id)) start--;
        rows.delete(start, end - start);
        end = start;
      }
    }),
    operationName,
    historyGroup
  );

  if (cleanupLocalCollab) {
    ids.forEach((rowId) => {
      void deleteOutboxByObjectId(rowId);
      void deleteCollabDB(rowId, { destroyDoc: false });
    });
  }
}

export function isRowOrderTombstoned(database: YDatabase, viewId: string, rowId: string): boolean {
  const view = database.get(YjsDatabaseKey.views)?.get(viewId);
  // An anchored view takes the flag from the storage view's rows.
  const rowArray = viewMembershipRowOrders(database, view)?.toJSON() as RowOrderEntry[] | undefined;

  return Boolean(rowArray?.find((entry) => entry.id === rowId)?.is_deleted);
}
