import * as Y from 'yjs';

import { FieldType, RowMetaKey } from '@/application/database-yjs/database.type';
import { initialDatabaseRow } from '@/application/database-yjs/row';
import { getMetaIdMap } from '@/application/database-yjs/row_meta';
import { cacheCanonicalRowDoc } from '@/application/services/js-services/cache';
import { YDatabaseCell, YDatabaseRow, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

const databaseId = '00000000-0000-4000-8000-000000000003';
const rowId = '00000000-0000-4000-8000-000000000004';
const tabId = '00000000-0000-4000-8000-000000000005';

export const database = new Y.Doc({ guid: databaseId }) as YDoc;
const field = new Y.Map<unknown>([
  ['id', 'title'], ['name', 'Name'], ['type', FieldType.RichText], ['is_primary', true],
]);
const orders = Y.Array.from([{ id: rowId }]);
const view = new Y.Map<unknown>([['is_inline', true], ['row_orders', orders]]);

database.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, new Y.Map<unknown>([
  ['id', databaseId],
  ['fields', new Y.Map([['title', field]])],
  ['views', new Y.Map([[tabId, view]])],
  ['metas', new Y.Map([[YjsDatabaseKey.iid, tabId]])],
]));

const doc = new Y.Doc({ guid: rowId }) as YDoc;

initialDatabaseRow(rowId, databaseId, doc);
const row = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;
const cell = new Y.Map() as YDatabaseCell;

cell.set(YjsDatabaseKey.field_type, FieldType.RichText);
cell.set(YjsDatabaseKey.data, 'Launch plan');
row.get(YjsDatabaseKey.cells).set('title', cell);
const cover = new URLSearchParams(location.search).get('row-cover');

if (cover) {
  const meta = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.meta) as Y.Map<unknown>;

  meta.set(getMetaIdMap(rowId).get(RowMetaKey.CoverId)!, cover);
}

cacheCanonicalRowDoc(rowId, doc);

// Deliver real Yjs updates to the mounted preview without a Cloud account.
const replica = new Y.Doc();

Y.applyUpdate(replica, Y.encodeStateAsUpdate(doc));
const remote = replica.getMap(YjsEditorKey.data_section).get(YjsEditorKey.meta) as Y.Map<unknown>;
const key = getMetaIdMap(rowId).get(RowMetaKey.CoverId)!;

replica.on('update', (update: Uint8Array) => Y.applyUpdate(doc, update));
document.addEventListener('test-row-cover', event => {
  const value = (event as CustomEvent).detail;

  if (value) remote.set(key, JSON.stringify(value));
  else remote.delete(key);
});

export function acquireRow(rowKey: string) {
  if (rowKey !== databaseId + '_rows_' + rowId) throw Error('Wrong row');
  document.body.dataset.rowOwners = String(Number(document.body.dataset.rowOwners ?? 0) + 1);
  return doc;
}
