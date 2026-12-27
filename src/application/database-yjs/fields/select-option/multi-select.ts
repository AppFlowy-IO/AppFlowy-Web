import * as Y from 'yjs';

import { getStoredCellFieldType, setCellStoredType } from '@/application/database-yjs/cell.field-type';
import { FieldType } from '@/application/database-yjs/database.type';
import { shouldSkipBulkRewrite } from '@/application/database-yjs/fields/text/rich-text-guard';
import { isDatabaseHistoryDocumentImmutable } from '@/application/database-yjs/immutable';
import { YDatabaseCell, YDatabaseRow, YDoc, YjsDatabaseKey } from '@/application/types';

import { recordWrite, scalarSource, scalarVersion, versionKey } from './multi-select-version';

// The row exists before either editor creates a cell. Concurrent creations of
// the cell map itself compete, so each option belongs directly to the row.
const PREFIX = 'ms1:';
const MIRROR = '_ms_data';
const BASE = '_ms_base';
const BOOTSTRAP = Symbol('multi-select-bootstrap');

export function fieldPrefix(fieldId: string) {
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

function projection(row: YDatabaseRow, fieldId: string, cell: YDatabaseCell) {
  const raw = cell.get(YjsDatabaseKey.data);

  // Undo can remove the scalar altogether. The baseline preserves the order.
  if (raw === undefined) {
    const base = cell.get(BASE);

    return typeof base === 'string' ? { csv: base, native: true } : undefined;
  }

  if (typeof raw !== 'string') return;
  const source = scalarSource(row, fieldId, cell, MIRROR);

  if (!source) return;
  if (source === 'native') return { csv: raw, native: true };
  // A concurrent legacy write shares the original selection. Preserve only
  // changes since that selection. A subsequent legacy write saw the raw CSV,
  // so its explicit changes take precedence over the older flags.
  if ('concurrent' in source) return { csv: raw, native: false, concurrent: new Set(ids(source.concurrent)) };
  return { csv: raw, native: false, following: new Set(ids(source.following)) };
}

// One replay receipt per membership. Its clock must match the live flag.
export function restoredKey(key: string) {
  return 'msu:' + key.slice(PREFIX.length);
}

export function optionId(key: string, fieldId: string) {
  let pair: unknown;

  try {
    pair = JSON.parse(key.slice(PREFIX.length));
  } catch {
    return;
  }

  if (!Array.isArray(pair) || pair.length !== 2 || pair[0] !== fieldId) return;
  const id: unknown = pair[1];

  if (typeof id !== 'string' || !id || id.includes(',')) return;
  return id;
}

export function readCellData(cell: YDatabaseCell) {
  const raw = cell.get(YjsDatabaseKey.data);

  if (getStoredCellFieldType(cell) !== FieldType.MultiSelect) return raw;
  const fieldId = cell._item?.parentSub;
  const row = cell.parent?.parent;

  if (!fieldId || !(row instanceof Y.Map)) return raw;
  const state = projection(row as YDatabaseRow, fieldId, cell);

  if (!state) return raw;
  const prefix = fieldPrefix(fieldId);
  const selected = new Set(ids(state.csv));
  const extra: string[] = [];

  row.forEach((present, key) => {
    if (!key.startsWith(prefix) || typeof present !== 'boolean') return;
    const id = optionId(key, fieldId);

    if (!id) return;
    if (state.concurrent && state.concurrent.has(id) === present) return;
    if (state.following && state.following.has(id) !== selected.has(id)) return;
    if (!present) selected.delete(id);
    else if (!selected.has(id)) extra.push(id);
  });

  return [...selected, ...extra.sort(compareUtf8)].join(',');
}

// A peer's cell scalar can lose while its row-level option survives.
// Check only the displayed field or the fields contributing to a chart.
function isSelectionKey(key: string, fieldId: string) {
  return key === versionKey(fieldId) || (key.startsWith(PREFIX) && key.startsWith(fieldPrefix(fieldId)));
}

export function multiSelectKeysChanged(keys: Iterable<string>, fields: string | ReadonlySet<string>) {
  for (const key of keys) {
    if (typeof fields === 'string') {
      if (isSelectionKey(key, fields)) return true;
    } else {
      for (const field of fields) {
        if (isSelectionKey(key, field)) return true;
      }
    }
  }

  return false;
}

export function multiSelectChanged(event: Y.YEvent, fields: string | ReadonlySet<string>) {
  const keys = (event as { keysChanged?: Set<string> }).keysChanged;

  return keys ? multiSelectKeysChanged(keys, fields) : false;
}

export function observeMultiSelect(
  row: YDatabaseRow | undefined,
  fieldId: string,
  fieldType: FieldType,
  cell: YDatabaseCell | undefined,
  refresh: () => void
) {
  if (!row) return;
  if (fieldType !== FieldType.MultiSelect && (!cell || getStoredCellFieldType(cell) !== FieldType.MultiSelect)) return;

  const changed = (event: Y.YMapEvent<unknown>) => {
    if (multiSelectChanged(event, fieldId)) refresh();
  };

  row.observe(changed);
  return () => row.unobserve(changed);
}

function clearFlags(row: YDatabaseRow, fieldId: string, preserve?: ReadonlySet<string>) {
  const prefix = fieldPrefix(fieldId);

  row.delete(versionKey(fieldId));
  for (const key of row.keys()) {
    if (!key.startsWith(prefix)) continue;
    if (preserve) {
      const id = optionId(key, fieldId);

      if (id && preserve.has(id) === (row as Y.Map<unknown>).get(key)) continue;
    }

    row.delete(key);
    row.delete(restoredKey(key));
  }
}

export function clearMultiSelect(row: YDatabaseRow, fieldId: string, cell: YDatabaseCell | undefined) {
  if (!row.has(versionKey(fieldId)) && !cell?.has(MIRROR) && !cell?.has(BASE)) return;
  clearFlags(row, fieldId);
  cell?.delete(MIRROR);
  cell?.delete(BASE);
}

function optionChanges(fieldId: string, from: Set<string>, to: Set<string>) {
  const flags = new Map<string, boolean>();

  for (const id of new Set([...from, ...to])) {
    if (from.has(id) !== to.has(id)) {
      flags.set(PREFIX + JSON.stringify([fieldId, id]), to.has(id));
    }
  }

  return flags;
}

type SelectionChange = {
  csv: string;
  fieldId: string;
  previousRaw: string;
  previous: string | null;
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
  displayedIds: readonly string[] | undefined,
  readConverted: (cell: YDatabaseCell) => unknown
): SelectionChange | 'noop' | undefined {
  const doc = row.doc as YDoc;
  const cells = row.get(YjsDatabaseKey.cells);
  let cell = cells.get(fieldId);

  if (isDatabaseHistoryDocumentImmutable(doc) || shouldSkipBulkRewrite(cell)) return;
  const native = !cell || getStoredCellFieldType(cell, FieldType.MultiSelect) === FieldType.MultiSelect;
  // A field switch leaves the old payload in place. Diff the IDs that the
  // field projects, so retaining a tag never races a peer removing it.
  const live = !cell ? '' : native ? readCellData(cell) : readConverted(cell);
  const before = typeof live === 'string' ? live : '';
  const current = new Set(ids(before));
  const wanted = new Set(ids(next));
  let selected = wanted;

  if (displayedIds) {
    // The menu may still display the previous render when a remote edit arrives.
    const displayed = new Set(displayedIds);

    selected = new Set(current);
    for (const id of displayed) if (!wanted.has(id)) selected.delete(id);
    for (const id of wanted) if (!displayed.has(id)) selected.add(id);
  }

  const csv = [...selected].join(',');

  if (before === csv && (native || displayedIds)) return 'noop';

  const flags = optionChanges(fieldId, current, selected);
  // An older writer sees only the raw CSV. The projected selection can also
  // include changes from an earlier merge that the older writer never saw.
  const raw = cell?.get(YjsDatabaseKey.data);
  const previousRaw = native && typeof raw === 'string' ? raw : before;
  const state = cell && native ? projection(row, fieldId, cell) : undefined;
  const tracked = state?.native;
  const change = { csv, fieldId, previousRaw, previous: scalarVersion(cell), flags };
  const stored: unknown = cell?.get(YjsDatabaseKey.field_type);
  const normalizeType =
    (stored !== FieldType.MultiSelect && stored !== BigInt(FieldType.MultiSelect)) ||
    cell?.has(YjsDatabaseKey.source_field_type);

  if (cell && tracked && cell.get(BASE) === before && !normalizeType && [...flags.keys()].every((key) => row.has(key))) {
    return change;
  }

  doc.transact(() => {
    if (!tracked) {
      // Preserve the version of every still-valid membership, including
      // those the older CSV happens to agree with. Removing a peer's flag
      // here invalidates its Undo even though this writer never touched it.
      clearFlags(row, fieldId, state ? current : undefined);
    }

    if (!cell) {
      cell = new Y.Map() as YDatabaseCell;
      cell.set(YjsDatabaseKey.created_at, String(Math.floor(Date.now() / 1000)));
      cells.set(fieldId, cell);
    }

    // Materialize the shared pre-edit value outside Undo. Undoing one user's
    // first edit must not restore the old encoding over the peer's tags.
    if (normalizeType) setCellStoredType(cell, FieldType.MultiSelect);
    // The winning CSV can disappear on undo. Preserve its pre-edit order and
    // let the independent flags decide which members still belong.
    if (cell.get(BASE) !== before) cell.set(BASE, before);
    if (!tracked) {
      // Give a legacy scalar and its mirror the same untracked history.
      // Otherwise Undo can restore just the mirror over a peer's newer data.
      cell.set(YjsDatabaseKey.data, before);
      cell.set(MIRROR, before);
      // Undo restores this pair. Keep its version too, so an older client
      // returning to the same CSV cannot reactivate a stale option flag.
      recordWrite(row, fieldId, cell, change.previous, previousRaw, before);
    }

    for (const [key, present] of flags) {
      if (!row.has(key)) row.set(key, !present);
    }
  }, BOOTSTRAP);

  return change;
}

/** Apply just the touched options in the guarded, undoable transaction. */
export function writeMultiSelect(row: YDatabaseRow, cell: YDatabaseCell, change: SelectionChange) {
  for (const [key, present] of change.flags) row.set(key, present);

  // Rewriting a native type on every edit lets undo of a winning write
  // delete the type needed to interpret the other editor’s surviving tags.
  if (getStoredCellFieldType(cell) !== FieldType.MultiSelect) setCellStoredType(cell, FieldType.MultiSelect);
  cell.set(YjsDatabaseKey.data, change.csv);
  cell.set(MIRROR, change.csv);
  recordWrite(row, change.fieldId, cell, change.previous, change.previousRaw, change.csv);
}
