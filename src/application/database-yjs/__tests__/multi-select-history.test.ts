import * as Y from 'yjs';

import { FieldType } from '@/application/database-yjs/database.type';
import { writeCellToRow } from '@/application/database-yjs/dispatch/cell';
import { readCellData } from '@/application/database-yjs/fields/select-option/multi-select';
import {
  getOrCreateDatabaseHistoryManager,
  getOrCreateDatabaseRowHistoryController,
} from '@/application/database-yjs/history';
import { YDatabaseRow, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

import { createCell, createRowDoc } from './test-helpers';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));

const multi = FieldType.MultiSelect;
const fieldId = 'tags';

function seed(id = 'row') {
  return createRowDoc(id, 'database', { [fieldId]: createCell(multi, 'a') });
}

function client(initial: YDoc, clientID: number, history = getOrCreateDatabaseHistoryManager(new Y.Doc() as YDoc)) {
  const doc = new Y.Doc() as YDoc;

  Y.applyUpdate(doc, Y.encodeStateAsUpdate(initial));
  doc.clientID = clientID;
  const row = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;
  const rowId = row.get(YjsDatabaseKey.id);
  const cells = row.get(YjsDatabaseKey.cells);

  history.registerRowDoc(rowId, doc);
  const cell = cells.get(fieldId);

  return {
    doc,
    row,
    cell,
    history,
    write(data: string, historyGroup?: object) {
      writeCellToRow({
        rowDoc: doc,
        row,
        cells,
        fieldId,
        rowId,
        fieldType: multi,
        data,
        historyOptions: { historyGroup },
      });
    },
    read: () => readCellData(cell),
  };
}

function peers() {
  const start = seed();
  const a = client(start, 1);
  const b = client(start, 2);
  const c = client(start, 3);

  function sync(expected: string) {
    const docs = [a, b, c];
    const updates = docs.map(({ doc }) => Y.encodeStateAsUpdate(doc));

    for (const actor of docs) {
      for (const update of updates) Y.applyUpdate(actor.doc, update);
      expect(actor.read()).toBe(expected);
    }
    expect(client(a.doc, 4).read()).toBe(expected);
  }

  return { a, b, c, sync };
}

it('undoes a restored option without falling through to another row or replacing a third editor’s tag', () => {
  const { a, b, c, sync } = peers();
  const anchor = client(seed('anchor'), 1, a.history);

  anchor.write('a,earlier');
  a.write('a,x');
  sync('a,x');
  b.write('a');
  sync('a');
  c.write('a,z');
  sync('a,z');
  b.history.undo();
  sync('a,x,z');

  for (let i = 0; i < 2; i++) {
    a.history.undo();
    sync('a,z');
    expect(anchor.read()).toBe('a,earlier');
    expect(a.history.canRedo()).toBe(true);
    a.history.redo();
    sync('a,x,z');
  }

  b.history.redo();
  sync('a,z');
});

it('consumes a superseded action without reverting a deliberate re-selection or the earlier row', () => {
  const { a, b, sync } = peers();
  const anchor = client(seed('anchor'), 1, a.history);

  anchor.write('a,earlier');
  a.write('a,x');
  sync('a,x');
  b.write('a');
  b.history.undo();
  sync('a,x');
  b.write('a');
  b.write('a,x');
  sync('a,x');
  expect(a.history.undo()).toBeNull();
  sync('a,x');
  expect(a.history.canRedo()).toBe(false);
  expect(anchor.read()).toBe('a,earlier');
  a.history.undo();
  expect(anchor.read()).toBe('a');
});

it('replays only the surviving part of a group and preserves the same group for Redo', () => {
  const { a, b, sync } = peers();
  const other = client(seed('other'), 1, a.history);
  const group = {};

  a.write('a,x,y', group);
  other.write('a,z', group);
  sync('a,x,y');
  b.write('a,y');
  b.write('a,x,y');
  sync('a,x,y');
  expect(a.history.undoIfLatest(group)).toBe(true);
  sync('a,x');
  expect(other.read()).toBe('a');
  a.history.redo();
  sync('a,x,y');
  expect(other.read()).toBe('a,z');
  expect(a.history.latestUndoGroup()).toBe(group);
});

it('preserves a later deliberate removal when undoing the same removal through the row controller', () => {
  const { a, b, sync } = peers();
  const local = getOrCreateDatabaseRowHistoryController(a.doc, 'row');

  a.write('');
  sync('');
  b.write('a');
  b.write('');
  sync('');
  expect(local.undo()).toBeNull();
  sync('');
  expect(local.canRedo()).toBe(false);
});

it.each(['clear', 'malformed', 'replaced'])('declines stale history after %s', (kind) => {
  const { a, b, sync } = peers();

  a.write('a,x');
  sync('a,x');
  if (kind === 'clear') {
    b.cell.set(YjsDatabaseKey.data, '');
    sync('');
  } else if (kind === 'malformed') {
    b.write('a');
    b.history.undo();
    b.row.set('msu:["tags","x"]', 'broken');
    sync('a,x');
  } else {
    b.cell.set(YjsDatabaseKey.field_type, FieldType.RichText);
    b.cell.set(YjsDatabaseKey.data, 'replacement');
    sync('replacement');
  }
  const before = Y.encodeStateAsUpdate(a.doc);

  expect(a.history.undo()).toBeNull();
  expect(Y.encodeStateAsUpdate(a.doc)).toEqual(before);
  expect(a.history.canRedo()).toBe(false);
});

it.each(['option', 'field', 'type'])('does not restore a tag after a collaborator changes its %s', (kind) => {
  const a = client(seed(), 1);
  const database = new Y.Map();
  const fields = new Y.Map();
  const field = new Y.Map();
  const types = new Y.Map();
  const options = new Y.Map();

  a.history.databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  database.set(YjsDatabaseKey.id, 'database');
  database.set(YjsDatabaseKey.fields, fields);
  fields.set(fieldId, field);
  field.set(YjsDatabaseKey.type, multi);
  field.set(YjsDatabaseKey.type_option, types);
  types.set(String(multi), options);
  options.set(YjsDatabaseKey.content, JSON.stringify({ options: [{ id: 'a' }] }));
  a.write('');
  a.history.undo();
  expect(a.read()).toBe('a');
  a.history.redo();
  expect(a.read()).toBe('');

  if (kind === 'option') options.set(YjsDatabaseKey.content, JSON.stringify({ options: [] }));
  else if (kind === 'field') fields.delete(fieldId);
  else field.set(YjsDatabaseKey.type, FieldType.SingleSelect);

  expect(a.history.undo()).toBeNull();
  expect(a.read()).toBe('');
  expect(a.history.canRedo()).toBe(false);
});

it('keeps the peer’s order for untouched tags through Undo and Redo', () => {
  const { a, b, sync } = peers();

  b.write('a,b');
  sync('a,b');
  a.write('a,b,x');
  sync('a,b,x');
  b.write('b,a,x,z');
  sync('b,a,x,z');
  a.history.undo();
  sync('b,a,z');
  a.history.redo();
  sync('b,a,x,z');
});
