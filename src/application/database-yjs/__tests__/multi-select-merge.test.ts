import * as Y from 'yjs';

import { cloneDatabaseCell } from '@/application/database-yjs/cell.clone';
import { parseYDatabaseCellToCell } from '@/application/database-yjs/cell.parse';
import { getConditionCellData, getRowConditionSnapshot } from '@/application/database-yjs/condition-value-cache';
import { FieldType } from '@/application/database-yjs/database.type';
import { writeCellToRow } from '@/application/database-yjs/dispatch/cell';
import { getOrCreateDatabaseHistoryManager } from '@/application/database-yjs/history';
import { markDatabaseHistoryDocumentImmutable } from '@/application/database-yjs/immutable';
import { YDatabaseRow, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

import { createCell, createField, createRowDoc } from './test-helpers';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));

const rowId = 'row';
const fieldId = 'tags';
const multi = FieldType.MultiSelect;

function seed(csv?: string) {
  return createRowDoc(rowId, 'database', csv === undefined ? {} : { [fieldId]: createCell(multi, csv) });
}

function fork(source: YDoc, client: number) {
  const doc = new Y.Doc() as YDoc;

  Y.applyUpdate(doc, Y.encodeStateAsUpdate(source));
  doc.clientID = client;
  return doc;
}

function merge(a: YDoc, b: YDoc) {
  const left = Y.encodeStateAsUpdate(a);
  const right = Y.encodeStateAsUpdate(b);

  Y.applyUpdate(a, right);
  Y.applyUpdate(b, left);
}

function row(doc: YDoc) {
  return doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;
}

function cells(doc: YDoc) {
  return row(doc).get(YjsDatabaseKey.cells);
}

function selection(doc: YDoc) {
  return parseYDatabaseCellToCell(cells(doc).get(fieldId)).data;
}

function write(doc: YDoc, data: string, displayedIds?: readonly string[], fieldType = multi) {
  return writeCellToRow({
    rowDoc: doc, row: row(doc), cells: cells(doc), fieldId, fieldType, rowId, data, historyOptions: { displayedIds },
  });
}

describe.each([1, 3])('concurrent multi-select writes with local client %d and peer 2', (client) => {
  it.each([
    [undefined, 'a', 'b', 'a,b'],
    ['', 'a', 'b', 'a,b'],
    ['x,y', 'x,y,a', 'x,y,b', 'a,b,x,y'],
    ['x,y,a,b', 'x,y,b', 'x,y,a', 'x,y'],
    ['x,y', 'x', 'x,y,b', 'b,x'],
    ['x,y', '', 'x,y,b', 'b'],
    ['x,y', 'x,y,a', 'x,y,a', 'a,x,y'],
  ] as const)('merges %s → %s and %s across sync, reopen and local history', (before, left, right, expected) => {
    const source = seed(before);
    const a = fork(source, client);
    const b = fork(source, 2);
    const history = getOrCreateDatabaseHistoryManager(new Y.Doc() as YDoc);

    history.registerRowDoc(rowId, a);
    write(a, left);
    write(b, right);
    merge(a, b);

    const merged = selection(a) as string;

    expect(merged.split(',').sort().join(',')).toBe(expected);
    expect(selection(b)).toBe(merged);
    expect(selection(fork(a, 4))).toBe(merged);

    // Same-option races are one register, with one winner.
    if (left === right) return;
    history.undo();
    merge(a, b);
    expect(selection(a)).toBe(right);
    expect(selection(b)).toBe(right);
    history.redo();
    merge(a, b);
    expect(selection(a)).toBe(merged);
    expect(selection(b)).toBe(merged);
  });
});

it('rebases toggle intent on the live value but honors an explicit set and clear', () => {
  const doc = seed('x');

  write(doc, 'x,b');
  write(doc, 'x,a', ['x']);
  expect(selection(doc)).toBe('x,b,a');
  write(doc, 'x', ['x', 'b']);
  expect(selection(doc)).toBe('x,a');
  write(doc, 'replacement');
  expect(selection(doc)).toBe('replacement');
  write(doc, '');
  expect(selection(doc)).toBe('');
});

it('resets markers on a legacy overwrite, type replacement and missing cell', () => {
  const doc = seed('old');

  write(doc, 'old,a');
  cells(doc).get(fieldId).set(YjsDatabaseKey.data, 'legacy');
  expect(selection(doc)).toBe('legacy');
  write(doc, 'legacy,b');
  expect(selection(doc)).toBe('legacy,b');
  write(doc, 'ordinary', undefined, FieldType.SingleSelect);
  expect(selection(doc)).toBe('ordinary');
  expect([...row(doc).keys()].some((key) => key.startsWith('ms1:'))).toBe(false);
  write(doc, 'fresh');
  cells(doc).delete(fieldId);
  write(doc, 'again');
  expect(selection(doc)).toBe('again');
});

it('invalidates cached conditions for marker-only changes and clones the merged data', () => {
  const doc = seed('z');
  const field = createField(fieldId, multi);
  const snapshot = getRowConditionSnapshot(doc)!;

  write(doc, 'z,a');
  expect(getConditionCellData(snapshot, fieldId, field)).toBe('z,a');
  row(doc).set('ms1:["tags","b"]', true);
  row(doc).set('ms1:["tags","z"]', false);
  row(doc).set('ms1:["other","a"]', false);
  expect(getConditionCellData(snapshot, fieldId, field)).toBe('a,b');
  cells(doc).set('copy', cloneDatabaseCell(multi, cells(doc).get(fieldId)));
  const copy = cells(doc).get('copy');

  expect(copy.get(YjsDatabaseKey.data)).toBe('a,b');
  expect(copy.has('_ms_data')).toBe(false);
  expect(copy.has('_ms_base')).toBe(false);
});

it('does not bootstrap a cell for immutable or cancelled writes', () => {
  const doc = seed();

  expect(writeCellToRow({
    rowDoc: doc, row: row(doc), cells: cells(doc), fieldId, fieldType: multi, rowId, data: 'a',
    historyOptions: { shouldWrite: () => false },
  })).toBe('cancelled');
  expect(cells(doc).size).toBe(0);
  markDatabaseHistoryDocumentImmutable(doc);
  write(doc, 'b');
  expect(cells(doc).size).toBe(0);
});

it('preserves an older tracked selection while adding the undo baseline', () => {
  const doc = seed('old');

  cells(doc).get(fieldId).set('_ms_data', 'old');
  row(doc).set('ms1:["tags","peer"]', true);
  write(doc, 'old,new', ['old']);
  expect(selection(doc)).toBe('old,peer,new');
  expect(cells(doc).get(fieldId).get('_ms_base')).toBe('old,peer');
});

it('orders additional UTF-8 ids consistently and ignores malformed flags', () => {
  const doc = seed('b');

  write(doc, 'b,a');
  row(doc).set('ms1:["tags","😀"]', true);
  row(doc).set('ms1:["tags","\ue000"]', true);
  row(doc).set('ms1:["tags","x,y"]', true);
  row(doc).set('ms1:["tags","wrong"]', 'false');
  row(doc).set('ms1:["tags",', true);
  expect(selection(doc)).toBe('b,a,\ue000,😀');
});

it('turns a converted cell into a native selection without carrying old text into flags', () => {
  const doc = createRowDoc(rowId, 'database', { [fieldId]: createCell(FieldType.RichText, 'Alpha') });

  write(doc, 'alpha-id,beta-id', ['alpha-id']);
  expect(selection(doc)).toBe('alpha-id,beta-id');
  expect(cells(doc).get(fieldId).get('_ms_base')).toBe('');
  expect(row(doc).toJSON()['ms1:["tags","alpha-id"]']).toBe(true);
  expect(row(doc).toJSON()['ms1:["tags","Alpha"]']).toBeUndefined();
});

describe.each([1, 3])('multi-select history on client %d with concurrent client 2', (client) => {
  it('restores a desktop-created selection in its original order', () => {
    const source = seed('x,y');
    const cell = cells(source).get(fieldId);

    cell.set('_ms_data', 'x,y');
    cell.set('_ms_base', '');
    row(source).set('ms1:["tags","x"]', true);
    row(source).set('ms1:["tags","y"]', true);

    const a = fork(source, client);
    const b = fork(source, 2);
    const history = getOrCreateDatabaseHistoryManager(new Y.Doc() as YDoc);

    history.registerRowDoc(rowId, a);
    write(a, 'x,y,a');
    write(b, 'x,y,b');
    merge(a, b);
    const merged = selection(a);

    history.undo();
    merge(a, b);
    expect(selection(a)).toBe('x,y,b');
    expect(selection(b)).toBe('x,y,b');
    history.redo();
    merge(a, b);
    expect(selection(a)).toBe(merged);
    expect(selection(b)).toBe(merged);
  });

  it('undoes earlier edits already included in the peer CSV without undoing the peer', () => {
    const source = seed('x,y');
    const a = fork(source, client);
    const b = fork(source, 2);
    const history = getOrCreateDatabaseHistoryManager(new Y.Doc() as YDoc);

    history.registerRowDoc(rowId, a);
    write(a, 'x,y,z');
    write(a, 'x,y,z,d');
    merge(a, b);
    write(a, 'x,y,z,d,a');
    write(b, 'x,y,z,d,b');
    merge(a, b);
    const merged = selection(a);

    for (let cycle = 0; cycle < 2; cycle++) {
      for (const expected of ['x,y,z,d,b', 'x,y,z,b', 'x,y,b']) {
        history.undo();
        merge(a, b);
        expect(selection(a)).toBe(expected);
        expect(selection(b)).toBe(expected);
      }

      for (const expected of ['x,y,z,b', 'x,y,z,d,b', merged]) {
        history.redo();
        merge(a, b);
        expect(selection(a)).toBe(expected);
        expect(selection(b)).toBe(expected);
      }
    }
  });

  it('restores a removed tag after a peer includes that removal in another edit', () => {
    const source = seed('x,y');
    const a = fork(source, client);
    const b = fork(source, 2);
    const history = getOrCreateDatabaseHistoryManager(new Y.Doc() as YDoc);

    history.registerRowDoc(rowId, a);
    write(a, 'y');
    merge(a, b);
    write(b, 'y,b');
    merge(a, b);
    history.undo();
    merge(a, b);
    expect((selection(a) as string).split(',').sort()).toEqual(['b', 'x', 'y']);
    expect(selection(b)).toBe(selection(a));
    history.redo();
    merge(a, b);
    expect(selection(a)).toBe('y,b');
    expect(selection(b)).toBe('y,b');
  });
});

it('never exposes bootstrap markers as an edit and sends no update for a no-op', () => {
  const source = seed('x,y');
  const peer = fork(source, 2);
  const observed: unknown[] = [];

  source.on('update', (update: Uint8Array) => {
    Y.applyUpdate(peer, update);
    observed.push(selection(peer));
  });

  expect(write(source, 'x,y')).toBe('noop');
  expect(observed).toEqual([]);
  write(source, 'x,y,a');
  expect(observed).toEqual(['x,y', 'x,y,a']);
  expect([...row(source).keys()].filter((key) => key.startsWith('ms1:'))).toEqual(['ms1:["tags","a"]']);
  write(source, 'y,a');
  expect(observed).toEqual(['x,y', 'x,y,a', 'x,y,a', 'y,a']);
  expect(write(source, 'y,a')).toBe('noop');
  expect(observed).toHaveLength(4);
});
