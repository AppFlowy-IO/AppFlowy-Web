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

describe('legacy scalar writers', () => {
  function replace(doc: YDoc, csv: string) {
    if (!cells(doc).has(fieldId)) {
      const cell = new Y.Map();

      cell.set(YjsDatabaseKey.field_type, multi);
      cell.set(YjsDatabaseKey.data, csv);
      cells(doc).set(fieldId, cell);
    } else {
      cells(doc).get(fieldId).set(YjsDatabaseKey.data, csv);
    }
  }

  function expectSelection(doc: YDoc, expected: string) {
    expect((selection(doc) as string).split(',').sort().join(',')).toBe(expected);
    expect(selection(fork(doc, 42))).toBe(selection(doc));
  }

  it.each([
    [undefined, 'a', 'b', 'a,b'],
    ['', 'a', 'b', 'a,b'],
    ['x', 'x,a', 'x,b', 'a,b,x'],
    ['x,a,b', 'x,b', 'x,a', 'x'],
    ['x,a', 'x', 'x,a,b', 'b,x'],
    ['x,a', 'x,a,b', 'x', 'b,x'],
  ] as const)('merges surviving concurrent legacy scalar on %s', (initial, currentCsv, legacyCsv, expected) => {
    const source = seed(initial);
    const current = fork(source, 1);
    const legacy = fork(source, 2);

    write(current, currentCsv);
    replace(legacy, legacyCsv);
    merge(current, legacy);
    expect(cells(current).get(fieldId).get(YjsDatabaseKey.data)).toBe(legacyCsv);
    expectSelection(current, expected);
    expectSelection(legacy, expected);
    cells(current).set('duplicate', cloneDatabaseCell(multi, cells(current).get(fieldId)));
    expect(cells(current).get('duplicate').get(YjsDatabaseKey.data)).toBe(selection(current));
  });

  it.each([
    ['x', 'x,a', 'x,b', 'x,b,c', 'a,b,c,x'],
    ['x,a,b', 'x,b', 'x,a', 'x,a,c', 'c,x'],
    ['x', 'x,a', 'x,b', '', ''],
  ])('applies a later legacy edit to the selection it displayed (%s)', (initial, left, right, edited, expected) => {
    const source = seed(initial);
    const a = fork(source, 1);
    const b = fork(source, 2);

    write(a, left);
    write(b, right);
    merge(a, b);
    const legacy = fork(a, 3);

    expect(cells(legacy).get(fieldId).get(YjsDatabaseKey.data)).toBe(right);
    replace(legacy, edited);
    merge(a, legacy);
    expectSelection(a, expected);
    write(a, 'z');
    expectSelection(a, 'z');
  });

  it.each([
    ['x', 'x,a', 'x,b', 'a,b,c,d,x', 'a,b,c,d,e,f,x'],
    ['x,a', 'x', 'x,a,b', 'b,c,d,x', 'b,c,d,e,f,x'],
  ])('preserves unseen changes in repeated legacy races (%s)', (initial, left, right, expected, final) => {
    const source = seed(initial);
    const a = fork(source, 1);
    const b = fork(source, 2);

    write(a, left);
    write(b, right);
    merge(a, b);

    const current = fork(a, 3);
    const legacy = fork(a, 4);

    expect(cells(legacy).get(fieldId).get(YjsDatabaseKey.data)).toBe(right);
    write(current, selection(current) + ',c');
    replace(legacy, right + ',d');
    merge(current, legacy);
    expect(cells(current).get(fieldId).get(YjsDatabaseKey.data)).toBe(right + ',d');
    expectSelection(current, expected);
    expectSelection(legacy, expected);

    // The next upgraded edit replaces legacy metadata. A second race must
    // preserve the same hidden additions or removals through that reset.
    const next = fork(current, 5);
    const older = fork(current, 6);

    write(next, selection(next) + ',e');
    replace(older, right + ',d,f');
    merge(next, older);
    expectSelection(next, final);
    expectSelection(older, final);
  });

  it.each([
    ['x', 'x,b', 'a,b,d,x', 'b,d,x'],
    ['x,b', 'x', 'a,d,x', 'd,x'],
  ])('keeps peer toggles through legacy writes after Undo or Redo (%s)', (initial, peerEdit, redone, undone) => {
    const source = seed(initial);
    const local = fork(source, 3);
    const peer = fork(source, 2);
    const history = getOrCreateDatabaseHistoryManager(new Y.Doc() as YDoc);

    history.registerRowDoc(rowId, local);
    write(local, initial + ',a');
    write(peer, peerEdit);
    merge(local, peer);

    const checkLegacy = (expected: string) => {
      const legacy = fork(local, 4);

      replace(legacy, cells(legacy).get(fieldId).get(YjsDatabaseKey.data) + ',d');
      expectSelection(legacy, expected);
    };

    history.undo();
    checkLegacy(undone);
    history.redo();
    checkLegacy(redone);
  });

  it.each([
    ['x', 'x,a', 'b,c,x'],
    ['x,a', 'x', 'a,b,c,x'],
  ])('lets upgraded peers toggle a hidden option after a legacy merge (%s)', (initial, edit, expected) => {
    const source = seed(initial);
    const current = fork(source, 1);
    const legacy = fork(source, 2);

    write(current, edit);
    replace(legacy, initial + ',b');
    merge(current, legacy);

    const toggle = fork(current, 3);
    const add = fork(current, 4);

    write(toggle, initial + ',b');
    write(add, selection(add) + ',c');
    merge(toggle, add);
    expectSelection(toggle, expected);
    expectSelection(add, expected);
  });

  it.each([
    [undefined, 'a', 'b'],
    ['x', 'x,a', 'x,b'],
    ['x,b', 'x,b,a', 'x'],
  ] as const)('honors a legacy toggle back to the original CSV after Undo (%s)', (initial, edit, peerEdit) => {
    const source = seed(initial);
    const local = fork(source, 3);
    const peer = fork(source, 2);
    const history = getOrCreateDatabaseHistoryManager(new Y.Doc() as YDoc);

    history.registerRowDoc(rowId, local);
    write(local, edit);
    write(peer, peerEdit);
    merge(local, peer);
    history.undo();
    expect(selection(local)).toBe(peerEdit);

    const legacy = fork(local, 5);
    const original = initial ?? '';

    expect(cells(legacy).get(fieldId).get(YjsDatabaseKey.data)).toBe(original);
    replace(legacy, peerEdit);
    replace(legacy, original);
    merge(local, legacy);
    expect(selection(local)).toBe(original);
    expect(selection(fork(legacy, 6))).toBe(original);
  });

  it.each(['cell', 'cells map'])('drops stale flags on legacy edits after replacing the %s', (target) => {
    const current = fork(seed(), 1);

    write(current, 'x');
    const older = fork(current, 2);

    if (target === 'cell') cells(older).delete(fieldId);
    else row(older).set(YjsDatabaseKey.cells, new Y.Map());
    replace(older, 'a');
    expectSelection(older, 'a');
    const reopened = fork(older, 3);

    replace(reopened, 'a,z');
    expectSelection(reopened, 'a,z');
  });

  it('preserves unseen options on a second legacy edit after concurrent creation', () => {
    const base = seed();
    const current = fork(base, 1);
    const older = fork(base, 2);

    write(current, 'x');
    replace(older, 'a');
    merge(current, older);
    expectSelection(older, 'a,x');
    const reopened = fork(older, 3);

    replace(reopened, 'a,z');
    expectSelection(reopened, 'a,x,z');
  });

  it('preserves both concurrent additions through a second edit on the legacy branch', () => {
    const base = seed('a');
    const left = fork(base, 1);
    const right = fork(base, 2);
    const legacy = fork(base, 3);

    write(left, 'a,x');
    write(right, 'a,y');
    replace(legacy, 'a,z');
    merge(left, right);
    merge(legacy, left);
    expectSelection(legacy, 'a,x,y,z');

    const reopened = fork(legacy, 4);

    replace(reopened, 'a,z,u');
    merge(right, reopened);
    expectSelection(right, 'a,u,x,y,z');
    expectSelection(reopened, 'a,u,x,y,z');

    const clear = fork(legacy, 5);

    replace(clear, '');
    expectSelection(clear, '');
  });

  it('ignores malformed version metadata without applying stale flags', () => {
    const current = seed('x');

    write(current, 'x,a');
    row(current).set('ms2:tags', '["not an ID","","42:1","a"]');
    replace(current, 'replacement');
    expectSelection(current, 'replacement');
    row(current).set('ms2:tags', '{');
    expectSelection(current, 'replacement');
  });

  it('does not revive an option after a legacy peer returns to an earlier CSV', () => {
    const source = seed('x');
    const a = fork(source, 1);
    const b = fork(source, 2);

    write(a, 'x,a');
    write(b, 'x,b');
    merge(a, b);
    const legacy = fork(a, 3);

    replace(legacy, 'x,b,a');
    replace(legacy, 'x,b');
    merge(a, legacy);
    expectSelection(a, 'b,x');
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
  expect(row(doc).has('ms2:tags')).toBe(false);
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

describe.each([1, 3])('first tag edits after field conversion on client %d', (client) => {
  it.each([
    { left: 'g', right: 'a', expected: '', displayed: ['a', 'g'] },
    { left: 'b,g', right: 'a,d', expected: 'b,d', displayed: undefined },
  ])('merges $left with $right through reload, Undo and Redo', ({ left, right, expected, displayed }) => {
    const field = createField(fieldId, multi, {
      options: [
        { id: 'a', name: 'Alpha' },
        { id: 'g', name: 'Gamma' },
        { id: 'b', name: 'Beta' },
        { id: 'd', name: 'Delta' },
      ],
    });
    const source = createRowDoc(rowId, 'database', { [fieldId]: createCell(FieldType.RichText, 'Alpha,Gamma') });
    const local = fork(source, client);
    const peer = fork(source, 2);
    const history = getOrCreateDatabaseHistoryManager(new Y.Doc() as YDoc);
    const edit = (doc: YDoc, data: string) => writeCellToRow({
      rowDoc: doc, row: row(doc), cells: cells(doc), fieldId, field, fieldType: multi, rowId, data,
      historyOptions: { displayedIds: displayed },
    });
    const verify = (value: string) => {
      merge(local, peer);
      for (const doc of [local, peer, fork(local, 4)]) {
        expect((selection(doc) as string).split(',').sort().join(',')).toBe(value);
      }
    };

    history.registerRowDoc(rowId, local);
    edit(local, left);
    edit(peer, right);
    verify(expected);
    history.undo();
    verify(right);
    history.redo();
    verify(expected);
  });
});

it('leaves the original text untouched when the converted selection did not change', () => {
  const doc = createRowDoc(rowId, 'database', { [fieldId]: createCell(FieldType.RichText, 'Alpha') });
  const before = Y.encodeStateAsUpdate(doc);

  expect(write(doc, 'a', ['a'])).toBe('noop');
  expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
});

it('turns a converted cell into a native selection without carrying old text into flags', () => {
  const doc = createRowDoc(rowId, 'database', { [fieldId]: createCell(FieldType.RichText, 'Alpha') });

  write(doc, 'alpha-id,beta-id', ['alpha-id']);
  expect(selection(doc)).toBe('alpha-id,beta-id');
  expect(cells(doc).get(fieldId).get('_ms_base')).toBe('alpha-id');
  expect(row(doc).toJSON()['ms1:["tags","alpha-id"]']).toBeUndefined();
  expect(row(doc).toJSON()['ms1:["tags","Alpha"]']).toBeUndefined();
  expect(JSON.parse(row(doc).toJSON()['ms2:tags'] as string)[1]).toBe('alpha-id');
});

describe.each([1, 3])('multi-select history on client %d with concurrent client 2', (client) => {
  it.each([
    ['x', 'x,b', 'a,b,c,x', 'a,c,x'],
    ['x,b', 'x', 'a,c,x', 'a,b,c,x'],
  ])('retains Undo crossing a peer edit on an unmarked cell (%s)', (initial, edit, redone, undone) => {
    // Legacy cells and fresh duplicates both start with a scalar but no per-option metadata.
    const source = seed(initial);
    const local = fork(source, client);
    const peer = fork(source, 2);
    const history = getOrCreateDatabaseHistoryManager(new Y.Doc() as YDoc);

    history.registerRowDoc(rowId, local);
    write(local, edit);
    write(peer, initial + ',a');
    merge(local, peer);

    const syncAndCheck = (expected: string) => {
      merge(local, peer);
      expect((selection(local) as string).split(',').sort().join(',')).toBe(expected);
      expect(selection(peer)).toBe(selection(local));
      expect(selection(fork(local, 4))).toBe(selection(local));
    };

    // The peer includes the pre-undo selection in its write.
    history.undo();
    write(peer, selection(peer) + ',c');
    syncAndCheck(undone);
    history.redo();
    syncAndCheck(redone);
    history.undo();
    syncAndCheck(undone);
  });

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
