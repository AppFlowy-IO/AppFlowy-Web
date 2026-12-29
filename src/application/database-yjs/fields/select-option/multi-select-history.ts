import * as Y from 'yjs';

import { getStoredCellFieldType } from '@/application/database-yjs/cell.field-type';
import { FieldType } from '@/application/database-yjs/database.type';
import { YDatabase, YDatabaseRow, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

import { fieldPrefix, optionId, prepareMultiSelect, readCellData, restoredKey, writeMultiSelect } from './multi-select';
import { scalarSource } from './multi-select-version';
import { parseSelectOptionTypeOptions } from './parse';

type StackItem = Y.UndoManager['undoStack'][number];
type Toggle = { key: string; id: string; present: boolean; current: string; previous: string };
type Selection = { fieldId: string; order: string; toggles: Toggle[] };

const selection = Symbol('multi-select-history');

function version(id: Y.ID) {
  return id.client + ':' + id.clock;
}

// Yjs redone links are local. A peer only sees a new boolean, indistinguishable
// from explicitly clicking the tag again. Record one restoration per option,
// valid only for the precise flag version written in the same transaction.
function source(row: Y.Map<unknown>, key: string, id: Y.ID) {
  const actual = version(id);
  const receipt = row.get(restoredKey(key));

  if (typeof receipt !== 'string') return actual;
  const parts = receipt.split('/');

  return parts.length === 2 && parts[0] === actual && /^\d+:\d+$/.test(parts[1]) ? parts[1] : actual;
}

function getRow(doc: YDoc) {
  return doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow | undefined;
}

export function recordSelection(
  doc: YDoc,
  fieldId: string,
  entry: StackItem,
  changes: Y.Transaction['changedParentTypes']
) {
  const row = getRow(doc);
  const order = row?.get(YjsDatabaseKey.cells)?.get(fieldId)?.get('_ms_base');

  if (!row || typeof order !== 'string') return;
  const event = changes.get(row as unknown as Y.AbstractType<Y.YEvent>)?.find((change) => change.target === row);

  if (!(event instanceof Y.YMapEvent)) return;
  const prefix = fieldPrefix(fieldId);
  const toggles: Toggle[] = [];

  event.keysChanged.forEach((key: string) => {
    const present = (row as Y.Map<unknown>).get(key);

    if (!key.startsWith(prefix) || typeof present !== 'boolean') return;
    const item = row._map.get(key);

    if (!item?.origin || !Y.isDeleted(entry.insertions, item.id)) return;
    const id = optionId(key, fieldId);

    if (!id) return;
    toggles.push({ key, id, present, current: version(item.id), previous: source(row, key, item.origin) });
  });

  if (toggles.length) entry.meta.set(selection, { fieldId, order, toggles } satisfies Selection);
}

export function isSelection(entry: StackItem) {
  return entry.meta.has(selection);
}

// Row-only controllers have no field registry. Never consult a foreign
// database's options when a history group spans several documents.
function currentOptions(doc: YDoc | undefined, row: YDatabaseRow, fieldId: string) {
  const database = doc?.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase | undefined;

  if (!database || database.get(YjsDatabaseKey.id) !== row.get(YjsDatabaseKey.database_id)) return;
  const fields = database.get(YjsDatabaseKey.fields);

  if (!fields) return;
  const field = fields.get(fieldId);

  if (!field || Number(field.get(YjsDatabaseKey.type)) !== FieldType.MultiSelect) return new Set<string>();
  if (!field.has(YjsDatabaseKey.type_option)) return;
  const options = parseSelectOptionTypeOptions(field)?.options;

  return new Set(Array.isArray(options) ? options.map((option) => option?.id) : []);
}

// Reinsert a restored option after its closest surviving predecessor.
// Untouched options keep their current order, including peer reordering.
function applyToggles(csv: string, toggles: Toggle[], order: string) {
  const live = new Set(csv.split(',').filter(Boolean));
  const added = new Set<string>();

  for (const { id, present } of toggles) {
    if (!present) live.delete(id);
    else if (!live.has(id)) added.add(id);
  }

  if (!added.size) return [...live].join(',');
  const after = new Map<string, string[]>();
  let anchor = '';

  for (const id of order.split(',')) {
    if (live.has(id)) anchor = id;
    else if (added.delete(id)) {
      if (!after.has(anchor)) after.set(anchor, []);
      after.get(anchor)!.push(id);
    }
  }

  const result = after.get('') ?? [];

  for (const id of live) result.push(id, ...(after.get(id) ?? []));
  return [...result, ...added].join(',');
}

export function replaySelection(
  doc: YDoc,
  manager: Y.UndoManager,
  type: 'undo' | 'redo',
  entry: StackItem,
  databaseDoc?: YDoc
) {
  const { fieldId, order, toggles } = entry.meta.get(selection) as Selection;
  const row = getRow(doc);
  const cell = row?.get(YjsDatabaseKey.cells)?.get(fieldId);

  if (!row || !cell || getStoredCellFieldType(cell) !== FieldType.MultiSelect) return null;
  // A legacy clear, unknown scalar ancestry or a replaced cell can supersede
  // the old flags. Never infer ownership from the displayed value alone.
  const scalar = scalarSource(row, fieldId, cell, '_ms_data');

  if (!scalar) return null;
  const live = readCellData(cell);

  if (typeof live !== 'string') return null;
  const options = currentOptions(databaseDoc, row, fieldId);
  const selected = new Set(live.split(',').filter(Boolean));
  const inverse: Toggle[] = [];

  for (const { key, id, present, current, previous } of toggles) {
    const item = row._map.get(key);

    if (
      (options && !options.has(id)) ||
      !item ||
      (row as Y.Map<unknown>).get(key) !== present ||
      selected.has(id) !== present ||
      source(row, key, item.id) !== current
    ) {
      continue;
    }

    inverse.push({ key, id, present: !present, current: previous, previous: current });
  }

  if (!inverse.length) return null;

  const csv = applyToggles(live, inverse, order);
  const change = prepareMultiSelect(row, fieldId, csv, undefined, () => undefined);

  if (!change || change === 'noop') return null;
  // Native cells can have concurrent toggles that a scalar-only peer has
  // never seen. Apply only this delta to its CSV too. Otherwise its next
  // edit would silently take ownership of those unrelated toggles.
  if (scalar === 'native' && change.previousRaw !== live) {
    change.csv = applyToggles(change.previousRaw, inverse, order);
  }

  // Let the same UndoManager capture the inverse under its normal replay
  // origin. A raw map rollback would also roll back the compatibility scalar
  // and its provenance, potentially hiding a different peer's live tags.
  const direction = type === 'undo' ? 'undoing' : 'redoing';

  manager[direction] = true;
  try {
    doc.transact(() => {
      writeMultiSelect(row, cell, change);
      for (const { key, current } of inverse) {
        const id = row._map.get(key)!.id;

        row.set(restoredKey(key), version(id) + '/' + current);
      }
    }, manager);
  } finally {
    manager[direction] = false;
  }

  const stack = type === 'undo' ? manager.redoStack : manager.undoStack;

  stack[stack.length - 1].meta.set(selection, { fieldId, order: live, toggles: inverse } satisfies Selection);
  return entry;
}
