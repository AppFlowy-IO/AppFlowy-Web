import * as Y from 'yjs';

import { FieldType } from '@/application/database-yjs/database.type';
import { YDatabaseRow, YjsDatabaseKey as Key, YjsEditorKey } from '@/application/types';

type Entry = Y.UndoManager['undoStack'][number];
type Scalar = string | number | boolean | bigint;
type Edit = {
  fieldId: string;
  created: boolean;
  value: Y.ID | null;
  cell: Y.ID | null;
  competing?: Map<Y.Item, { id: Y.ID; value: Scalar | undefined }>;
  // Null means a competing creation was observed but cannot be safely restored.
  competingCell?: Map<string, Scalar> | null;
};

const cellEdit = Symbol('database-cell-edit');

function rowOf(doc: Y.Doc) {
  return doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow | undefined;
}

export function recordCellEdit(doc: Y.Doc, entry: Entry, fieldId: string) {
  const cell = rowOf(doc)?.get(Key.cells)?.get(fieldId);
  const value = cell?._map.get(Key.data);

  entry.meta.set(cellEdit, {
    fieldId,
    created: !!cell?._item && Y.isDeleted(entry.insertions, cell._item.id),
    cell: cell?._item?.id ?? null,
    value: value && !value.deleted ? value.id : null,
  } satisfies Edit);
}

export function getCellEdit(entry: Entry): Edit | undefined {
  return entry.meta.get(cellEdit);
}

// Undoing a newer edit of our own restores the old value at a fresh clock.
// Follow only Yjs's local restoration links, never an equal-looking peer value.
function matches(doc: Y.Doc, expected: Y.ID | null, actual?: Y.Item | null) {
  if (!expected) return !actual || actual.deleted;
  if (!actual || actual.deleted) return false;

  let id = expected;

  while (!Y.compareIDs(id, actual.id)) {
    const item = Y.getItem(doc.store, id);

    if (!(item instanceof Y.Item) || !item.redone) return false;
    id = item.redone;
  }

  return true;
}

export function ownsCellEdit(doc: Y.Doc, edit: Edit) {
  const cell = rowOf(doc)?.get(Key.cells)?.get(edit.fieldId);

  if (edit.competingCell === null) return false;
  if (!matches(doc, edit.cell, cell?._item) || !matches(doc, edit.value, cell?._map.get(Key.data))) return false;
  // Removing a new map removes every nested property, including peer metadata.
  if (edit.created && cell) {
    for (const item of cell._map.values()) {
      if (!item.deleted && item.id.client !== doc.clientID) return false;
    }
  }

  return true;
}

const scalarKeys = new Set<string>([
  Key.data,
  Key.rich_text,
  Key.last_modified,
  Key.last_edited_by,
  Key.field_type,
  Key.include_time,
  Key.end_timestamp,
  Key.is_range,
  Key.reminder_id,
]);

function scalar(item: Y.Item) {
  const value: unknown = item.content.getContent()[0];

  if (
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    typeof value === 'number' ||
    typeof value === 'bigint'
  ) {
    return value;
  }
}

// Concurrent first writes compete at the parent map. Its child keys have
// already been deleted together, but their scalar payloads survive until GC.
// Never reconstruct a partial map or reinterpret rich text or a nested type.
function readCompetingCell(item: Y.Item, winner: Y.Item) {
  const map: unknown = item.content.getContent()[0];
  const active: unknown = winner.content.getContent()[0];

  if (!(map instanceof Y.Map) || !(active instanceof Y.Map)) return null;
  const snapshot = new Map<string, Scalar>();

  for (const [key, child] of map._map) {
    if (key === Key.rich_text || (key !== Key.created_at && !scalarKeys.has(key))) return null;
    const value = scalar(child);

    if (value === undefined) return null;
    snapshot.set(key, value);
  }

  const type = Number(snapshot.get(Key.field_type));

  if (![FieldType.SingleSelect, FieldType.Number, FieldType.DateTime, FieldType.Checkbox].includes(type)) return null;

  return snapshot.has(Key.data) && type === Number(active.get(Key.field_type)) ? snapshot : null;
}

function belongsToEdit(item: Y.Item, edit: Edit, doc: Y.Doc) {
  const row = rowOf(doc);

  if (item.parent === row) return item.parentSub === Key.last_modified || item.parentSub === Key.last_edited_by;

  return item.parent === row?.get(Key.cells)?.get(edit.fieldId);
}

// A concurrent losing map assignment is tombstoned on arrival. Copy just its
// scalar before Yjs GC, and only while the winning edit is in local history.
// Keeping the data on the stack item gives it the same lifetime as Undo.
export function captureCompetingValues(transaction: Y.Transaction, manager: Y.UndoManager) {
  if (!manager.undoStack.length && !manager.redoStack.length) return;

  const cells = rowOf(transaction.doc)?.get(Key.cells);

  Y.iterateDeletedStructs(transaction, transaction.deleteSet, (item) => {
    if (!(item instanceof Y.Item) || !item.parentSub) return;
    if (item.parent !== cells && !scalarKeys.has(item.parentSub)) return;
    const winner = item.right;
    const seen = transaction.beforeState.get(item.id.client) ?? 0;

    if (!winner || winner.id.client !== transaction.doc.clientID) return;
    if (item.id.client === winner.id.client || item.id.clock < seen) return;

    // A single peer update can include several edits to the same key. Keep
    // only the final value of the branch sharing our original predecessor.
    let first = item;

    while (
      first.left &&
      first.left.id.client === item.id.client &&
      first.left.id.clock >= seen &&
      Y.compareIDs(first.origin, first.left.lastId)
    ) {
      first = first.left;
    }

    for (const stack of [manager.undoStack, manager.redoStack]) {
      const entry = stack.find((candidate): boolean => Y.isDeleted(candidate.insertions, winner.id));
      const edit: Edit | undefined = entry && getCellEdit(entry);

      if (!edit) continue;

      // Later frames may extend the losing branch before the peer sees our
      // write. Follow its exact predecessor without rescanning old frames.
      const previous = edit.competing?.get(winner);

      if (!Y.compareIDs(first.origin, winner.origin) && !(previous && Y.compareIDs(first.origin, previous.id))) return;

      if (
        item.parent === cells &&
        edit.created &&
        edit.fieldId === item.parentSub &&
        Y.compareIDs(edit.cell, winner.id)
      ) {
        edit.competingCell = readCompetingCell(item, winner);
        return;
      }

      if (!belongsToEdit(winner, edit, transaction.doc)) continue;
      (edit.competing ??= new Map()).set(winner, { id: item.id, value: scalar(item) });
      return;
    }
  });
}

// The pinned UndoManager restores the previous assignment first. If a peer
// raced us it declines that restore, then tries to delete the live winner.
// Replace it in that same transaction so Redo tracks the inverse as usual.
export function restoreCompetingCellValue(item: Y.Item, entry: Entry) {
  const edit = getCellEdit(entry);
  const key = item.parentSub;

  if (!edit || item.deleted || !key || !(item.parent instanceof Y.Map)) return;
  const doc = item.parent.doc;

  if (!doc) return;
  const cells = rowOf(doc)?.get(Key.cells);

  if (edit.competingCell && cells && item.parent === cells && key === edit.fieldId) {
    cells.set(key, new Y.Map(edit.competingCell));
    return;
  }

  if (!scalarKeys.has(key) || !belongsToEdit(item, edit, doc)) return;
  // The cell map itself disappears on Undo of its creation.
  if (edit.created && item.parent !== rowOf(doc)) return;

  // In a group, undoing the later operation can have restored our
  // assignment under a new local clock. Find the edit's original item.
  let target = item;

  while (target.left && !Y.isDeleted(entry.insertions, target.id)) target = target.left;
  while (target.left && Y.isDeleted(entry.insertions, target.left.id)) target = target.left;
  let value = edit.competing?.get(target)?.value;

  // A relayed update can arrive with the losing payload already collected.
  // In that case the pre-edit value retained by Undo is the safe fallback.
  if (value === undefined && target.origin && Y.isDeleted(entry.deletions, target.origin)) {
    const before = Y.getItem(doc.store, target.origin);

    if (before instanceof Y.Item) value = scalar(before);
  }

  if (value !== undefined) item.parent.set(key, value);
}
