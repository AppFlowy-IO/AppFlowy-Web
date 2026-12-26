import * as Y from 'yjs';

import { getStoredCellFieldType, setCellStoredType } from '@/application/database-yjs/cell.field-type';
import { FieldType } from '@/application/database-yjs/database.type';
import { shouldSkipBulkRewrite } from '@/application/database-yjs/fields/text/rich-text-guard';
import { isDatabaseHistoryDocumentImmutable } from '@/application/database-yjs/immutable';
import { YDatabaseCell, YDatabaseRow, YDoc, YjsDatabaseKey } from '@/application/types';

// The row exists before either editor creates a cell. Concurrent creations of
// the cell map itself compete, so each option belongs directly to the row.
const PREFIX = 'ms1:';
const MIRROR = '_ms_data';
const BASE = '_ms_base';
const BOOTSTRAP = Symbol('multi-select-bootstrap');

function fieldPrefix(fieldId: string) {
  return PREFIX + '[' + JSON.stringify(fieldId) + ',';
}

function ids(csv: string) {
  return csv.split(',').filter(Boolean);
}

function compareUtf8(a: string, b: string) {
  // UTF-8 orders Unicode scalar values. JS's default UTF-16 sort differs for
  // some non-BMP ids, which would change their order on a Rust reader.
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const diff = a.codePointAt(i)! - b.codePointAt(i)!;

    if (diff) return diff;
  }

  return a.length - b.length;
}

function projection(cell: YDatabaseCell, raw = cell.get(YjsDatabaseKey.data)) {
  if (typeof raw === 'string' && raw === cell.get(MIRROR)) return raw;

  // Undoing a winning concurrent scalar write can remove data altogether.
  const base = raw === undefined ? cell.get(BASE) : undefined;

  return typeof base === 'string' ? base : undefined;
}

export function readCellData(cell: YDatabaseCell) {
  const raw = cell.get(YjsDatabaseKey.data);
  const csv = projection(cell, raw);

  if (csv === undefined || getStoredCellFieldType(cell) !== FieldType.MultiSelect) return raw;
  const fieldId = cell._item?.parentSub;
  const row = cell.parent?.parent;

  // An older client's scalar overwrite invalidates the markers.
  if (!fieldId || !(row instanceof Y.Map)) return raw;

  const prefix = fieldPrefix(fieldId);
  const selected = new Set(ids(csv));
  const extra: string[] = [];

  row.forEach((present, key) => {
    if (!key.startsWith(prefix) || typeof present !== 'boolean') return;
    let pair: unknown;

    try {
      pair = JSON.parse(key.slice(PREFIX.length));
    } catch {
      return;
    }

    if (!Array.isArray(pair) || pair.length !== 2 || pair[0] !== fieldId) return;
    const id: unknown = pair[1];

    if (typeof id !== 'string' || !id || id.includes(',')) return;
    if (!present) selected.delete(id);
    else if (!selected.has(id)) extra.push(id);
  });

  return [...selected, ...extra.sort(compareUtf8)].join(',');
}

export function multiSelectChanged(event: Y.YEvent, fieldId: string) {
  if (!(event instanceof Y.YMapEvent)) return false;

  for (const key of event.keysChanged) {
    if (key.startsWith(PREFIX) && key.startsWith(fieldPrefix(fieldId))) return true;
  }

  return false;
}

export function observeMultiSelect(row: YDatabaseRow, fieldId: string, refresh: () => void) {
  const changed = (event: Y.YMapEvent<unknown>) => {
    if (multiSelectChanged(event, fieldId)) refresh();
  };

  row.observe(changed);
  return () => row.unobserve(changed);
}

function clearFlags(row: YDatabaseRow, fieldId: string) {
  const prefix = fieldPrefix(fieldId);

  for (const key of row.keys()) {
    if (key.startsWith(prefix)) row.delete(key);
  }
}

export function clearMultiSelect(row: YDatabaseRow, fieldId: string, cell: YDatabaseCell | undefined) {
  if (!cell || (!cell.has(MIRROR) && !cell.has(BASE))) return;
  clearFlags(row, fieldId);
  cell.delete(MIRROR);
  cell.delete(BASE);
}

type SelectionChange = {
  csv: string;
  flags: Map<string, boolean>;
};

/**
 * Bootstrap outside history so undo restores the prior membership instead of
 * deleting a flag. Otherwise a peer's newer CSV containing a local addition
 * could bring that tag back after the user undoes it.
 */
export function prepareMultiSelect(
  row: YDatabaseRow,
  fieldId: string,
  next: string,
  displayedIds?: readonly string[]
): SelectionChange | 'noop' | undefined {
  const doc = row.doc as YDoc;
  const cells = row.get(YjsDatabaseKey.cells);
  let cell = cells.get(fieldId);

  if (isDatabaseHistoryDocumentImmutable(doc) || shouldSkipBulkRewrite(cell)) return;
  const native = !cell || getStoredCellFieldType(cell, FieldType.MultiSelect) === FieldType.MultiSelect;
  const live = cell && native ? readCellData(cell) : '';
  const before = typeof live === 'string' ? live : '';
  const current = new Set(ids(before));
  const wanted = new Set(ids(next));
  let selected = wanted;

  if (native && displayedIds) {
    // The menu may still display the previous render when a remote edit arrives.
    const displayed = new Set(displayedIds);

    selected = new Set(current);
    for (const id of displayed) if (!wanted.has(id)) selected.delete(id);
    for (const id of wanted) if (!displayed.has(id)) selected.add(id);
  }

  const csv = [...selected].join(',');

  if (native && before === csv) return 'noop';

  const flags = new Map<string, boolean>();

  for (const id of new Set([...current, ...selected])) {
    if (current.has(id) !== selected.has(id)) {
      flags.set(PREFIX + JSON.stringify([fieldId, id]), selected.has(id));
    }
  }

  const tracked = cell && native && projection(cell) !== undefined;
  const stored: unknown = cell?.get(YjsDatabaseKey.field_type);
  const normalizeType = native && (
    (stored !== FieldType.MultiSelect && stored !== BigInt(FieldType.MultiSelect)) ||
    cell?.has(YjsDatabaseKey.source_field_type)
  );

  if (tracked && cell.get(BASE) === before && !normalizeType && [...flags.keys()].every((key) => row.has(key))) {
    return { csv, flags };
  }

  doc.transact(() => {
    if (!tracked) clearFlags(row, fieldId);
    if (!cell) {
      cell = new Y.Map() as YDatabaseCell;
      cell.set(YjsDatabaseKey.created_at, String(Math.floor(Date.now() / 1000)));
      cell.set(YjsDatabaseKey.data, '');
      cells.set(fieldId, cell);
    }

    if (normalizeType) setCellStoredType(cell, FieldType.MultiSelect);
    // The winning CSV can disappear on undo. Preserve its pre-edit order and
    // let the independent flags decide which members still belong.
    if (cell.get(BASE) !== before) cell.set(BASE, before);
    if (!tracked) cell.set(MIRROR, before);
    for (const [key, present] of flags) {
      if (!row.has(key)) row.set(key, !present);
    }
  }, BOOTSTRAP);

  return { csv, flags };
}

/** Apply just the touched options in the guarded, undoable transaction. */
export function writeMultiSelect(row: YDatabaseRow, cell: YDatabaseCell, change: SelectionChange) {
  for (const [key, present] of change.flags) row.set(key, present);

  // Rewriting a native type on every edit lets undo of a winning write
  // delete the type needed to interpret the other editor’s surviving tags.
  if (getStoredCellFieldType(cell) !== FieldType.MultiSelect) setCellStoredType(cell, FieldType.MultiSelect);
  cell.set(YjsDatabaseKey.data, change.csv);
  cell.set(MIRROR, change.csv);
}
