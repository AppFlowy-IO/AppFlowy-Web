/** Tags that people choose in the documents of rows, as the app writes them. */
import * as Y from 'yjs';

import { cellsIn, rowIn } from '@/application/database-yjs/__tests__/database-documents';
import { FieldType } from '@/application/database-yjs/database.type';
import { writeCellToRow } from '@/application/database-yjs/dispatch/cell';
import { YDatabaseCells, YDoc, YjsDatabaseKey } from '@/application/types';

export function chooseTags(doc: YDoc, fieldId: string, tags: string) {
  const row = rowIn(doc);

  writeCellToRow({
    rowDoc: doc,
    row,
    cells: cellsIn(doc) as unknown as YDatabaseCells,
    fieldId,
    fieldType: FieldType.MultiSelect,
    rowId: row.get(YjsDatabaseKey.id),
    data: tags,
  });
}

/**
 * Somebody else chooses `tags` for a row as it is now, without the changes that follow here. The returned
 * function brings that here. The cell stays the same then, and the row has what was chosen elsewhere.
 */
export function chooseTagsElsewhere(doc: YDoc, fieldId: string, tags: string): () => void {
  const other = new Y.Doc() as YDoc;

  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
  // Of two writes at the same time, the one with the higher number stays.
  other.clientID = 1;
  chooseTags(other, fieldId, tags);
  return () => Y.applyUpdate(doc, Y.encodeStateAsUpdate(other));
}
