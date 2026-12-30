import * as Y from 'yjs';

import { FieldType } from '@/application/database-yjs/database.type';
import { writeCellToRow } from '@/application/database-yjs/dispatch/cell';
import { getOrCreateDatabaseHistoryManager } from '@/application/database-yjs/history';
import { YDatabaseRow, YDoc, YjsDatabaseKey as K, YjsEditorKey } from '@/application/types';

import { createCell, createRowDoc } from './test-helpers';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));

const select = FieldType.SingleSelect;
const rowId = 'row';

function seed(initial?: string) {
  const source = createRowDoc(rowId, 'database', {
    ...(initial === undefined ? {} : { status: createCell(select, initial) }),
    due: createCell(FieldType.DateTime, '1795900800'),
    checked: createCell(FieldType.Checkbox, 'No'),
  });

  row(source).set(K.last_edited_by, '303');
  return source;
}

function row(doc: YDoc) {
  return doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;
}

function client(source: YDoc, id: number) {
  const doc = new Y.Doc() as YDoc;

  Y.applyUpdate(doc, Y.encodeStateAsUpdate(source), 'peer');
  doc.clientID = id;
  const history = getOrCreateDatabaseHistoryManager(new Y.Doc() as YDoc);
  const data = row(doc);
  const cells = data.get(K.cells);

  history.registerRowDoc(rowId, doc);
  return {
    doc,
    history,
    data,
    cell: (key = 'status') => cells.get(key),
    write: (value: string, fieldId = 'status', historyGroup?: object, endTimestamp?: string) => {
      const fieldType = fieldId === 'checked' ? FieldType.Checkbox : fieldId === 'due' ? FieldType.DateTime : select;

      writeCellToRow({
        rowDoc: doc,
        row: data,
        cells,
        fieldId,
        rowId,
        fieldType,
        data: value,
        historyOptions: { historyGroup },
        dateOpts: endTimestamp ? { endTimestamp, isRange: true, includeTime: true } : undefined,
        actorUid: String(100 + id),
      });
    },
  };
}

type Peer = ReturnType<typeof client>;

function sync(from: Peer, to: Peer) {
  Y.applyUpdate(to.doc, Y.encodeStateAsUpdate(from.doc, Y.encodeStateVector(to.doc)), 'peer');
}

describe.each([1, 3])('client %d with peer 2', (id) => {
  it.each([undefined, '', 'Slate'])(
    'a newer response survives Undo of %s without reverting an earlier row',
    (initial) => {
      const source = seed(initial);
      const a = client(source, id);
      const b = client(source, 2);
      const earlier = createRowDoc('other', 'database', { note: createCell(FieldType.RichText, 'Old') });
      const cells = row(earlier).get(K.cells);

      a.history.registerRowDoc('other', earlier);
      writeCellToRow({
        rowDoc: earlier,
        row: row(earlier),
        cells,
        fieldId: 'note',
        rowId: 'other',
        fieldType: FieldType.RichText,
        data: 'New',
      });
      a.write('Amber');
      sync(a, b);
      b.write('Indigo');
      sync(b, a);
      const before = Y.encodeStateAsUpdate(a.doc);

      expect(a.history.undo()).toBeNull();
      expect(a.history.canRedo()).toBe(false);
      expect(a.cell().get(K.data)).toBe('Indigo');
      expect(Y.encodeStateAsUpdate(a.doc)).toEqual(before);
      expect(cells.get('note').get(K.data)).toBe('New');
      a.history.undo();
      expect(cells.get('note').get(K.data)).toBe('Old');
    }
  );

  it('keeps both dates of the competing range through repeated Undo and Redo', () => {
    const source = seed('Slate');
    const a = client(source, id);
    const b = client(source, 2);
    const [winner, other] = id > 2 ? [a, b] : [b, a];

    winner.write('1795987200', 'due', undefined, '1796073600');
    other.write('1796160000', 'due', undefined, '1796246400');
    sync(other, winner);
    sync(winner, other);
    for (let count = 0; count < 2; count++) {
      winner.history.undo();
      sync(winner, other);
      expect(other.cell('due').get(K.data)).toBe('1796160000');
      expect(other.cell('due').get(K.end_timestamp)).toBe('1796246400');
      expect(other.cell('due').get(K.include_time)).toBe(true);
      expect(other.cell('due').get(K.field_type)).toBe(FieldType.DateTime);
      winner.history.redo();
      sync(winner, other);
      expect(other.cell('due').get(K.data)).toBe('1795987200');
      expect(other.cell('due').get(K.end_timestamp)).toBe('1796073600');
    }
  });

  it('keeps the other editor and timestamp when undoing grouped changes', () => {
    const source = seed('Slate');
    const a = client(source, id);
    const b = client(source, 2);
    const [winner, other] = id > 2 ? [a, b] : [b, a];
    const group = {};

    winner.write('Amber', 'status', group);
    winner.write('1795987200', 'due', group);
    other.write('Yes', 'checked');
    const by = other.data.get(K.last_edited_by);
    const timestamp = other.data.get(K.last_modified);

    sync(other, winner);
    sync(winner, other);
    winner.history.undo();
    sync(winner, other);
    for (const peer of [winner, other, client(winner.doc, 4)]) {
      expect(peer.data.get(K.last_modified)).toBe(timestamp);
      expect(peer.data.get(K.last_edited_by)).toBe(by);
      expect(peer.cell().get(K.data)).toBe('Slate');
      expect(peer.cell('checked').get(K.data)).toBe('Yes');
    }
  });
});

it('falls back to the pre-edit value when the relay has already garbage-collected the loser', () => {
  const source = seed('Slate');
  const winner = client(source, 3);
  const other = client(source, 2);
  const relay = client(source, 4);

  winner.write('Amber');
  other.write('Indigo');
  sync(other, relay);
  sync(winner, relay);
  expect(relay.cell()._map.get(K.data)?.left?.content.getContent()).toEqual([]);
  sync(relay, winner);
  winner.history.undo();
  expect(winner.cell().get(K.data)).toBe('Slate');
  expect(winner.data.has(K.last_modified)).toBe(true);
  winner.history.redo();
  expect(winner.cell().get(K.data)).toBe('Amber');
});

it('keeps the original map lifecycle if its creator is still its sole writer', () => {
  const a = client(seed(), 1);

  a.write('Amber');
  a.write('Indigo');
  a.history.undo();
  expect(a.cell().get(K.data)).toBe('Amber');
  a.history.undo();
  expect(a.cell()).toBeUndefined();
  a.history.redo();
  expect(a.cell().get(K.data)).toBe('Amber');
  a.history.redo();
  expect(a.cell().get(K.data)).toBe('Indigo');
});

it('keeps peer attributes even if the first writer still owns the data', () => {
  const source = seed();
  const a = client(source, 1);
  const b = client(source, 2);

  a.write('Amber');
  sync(a, b);
  b.cell().set(K.last_modified, '1795987200');
  sync(b, a);
  expect(a.history.undo()).toBeNull();
  expect(a.cell().get(K.last_modified)).toBe('1795987200');
});

it('restores the latest peer selection in a batch and protects a newer selection on Redo', () => {
  const source = seed('Slate');
  const winner = client(source, 3);
  const other = client(source, 2);

  winner.write('Amber');
  other.write('Cherry');
  other.write('Indigo');
  sync(other, winner);
  sync(winner, other);
  winner.history.undo();
  sync(winner, other);
  expect(other.cell().get(K.data)).toBe('Indigo');
  other.write('Cherry');
  sync(other, winner);
  expect(winner.history.redo()).toBeNull();
  expect(winner.cell().get(K.data)).toBe('Cherry');
});

it('follows the peer selection across separate updates before the peer sees our write', () => {
  const source = seed('Slate');
  const winner = client(source, 3);
  const peer = client(source, 2);

  winner.write('Amber');
  peer.write('Cherry');
  sync(peer, winner);
  peer.write('Indigo');
  sync(peer, winner);
  expect(winner.cell().get(K.data)).toBe('Amber');
  sync(winner, peer);

  winner.history.undo();
  sync(winner, peer);
  expect(peer.cell().get(K.data)).toBe('Indigo');
  expect(client(peer.doc, 4).cell().get(K.data)).toBe('Indigo');
  winner.history.redo();
  sync(winner, peer);
  expect(peer.cell().get(K.data)).toBe('Amber');

  peer.write('Cherry');
  sync(peer, winner);
  expect(winner.history.undo()).toBeNull();
  expect(winner.cell().get(K.data)).toBe('Cherry');
});

it('restores a concurrently created first selection over two Undo and Redo cycles', () => {
  const source = seed();
  const winner = client(source, 3);
  const peer = client(source, 2);

  winner.write('Amber');
  peer.write('Indigo');
  const expected = peer.cell().toJSON();

  sync(peer, winner);
  sync(winner, peer);
  for (let count = 0; count < 2; count++) {
    winner.history.undo();
    sync(winner, peer);
    expect(peer.cell()?.toJSON()).toEqual(expected);
    expect(client(peer.doc, 4).cell()?.toJSON()).toEqual(expected);
    winner.history.redo();
    sync(winner, peer);
    expect(peer.cell()?.get(K.data)).toBe('Amber');
  }
});

it('keeps the visible first selection if a relay already collected the competing map', () => {
  const source = seed();
  const winner = client(source, 3);
  const peer = client(source, 2);
  const relay = client(source, 4);

  winner.write('Amber');
  peer.write('Indigo');
  sync(peer, relay);
  sync(winner, relay);
  sync(relay, winner);
  expect(winner.history.undo()).toBeNull();
  expect(winner.cell()?.get(K.data)).toBe('Amber');
  expect(winner.history.canRedo()).toBe(false);
});

it('leaves a first write intact when the competing map contains an unsupported nested value', () => {
  const source = seed();
  const winner = client(source, 3);
  const peer = client(source, 2);

  winner.write('Amber');
  peer.write('Indigo');
  peer.cell().set('extension', new Y.Map());
  sync(peer, winner);
  expect(winner.history.undo()).toBeNull();
  expect(winner.cell()?.get(K.data)).toBe('Amber');
});

it('protects a new peer edit on the restored map from Redo', () => {
  const source = seed();
  const winner = client(source, 3);
  const peer = client(source, 2);

  winner.write('Amber');
  peer.write('Indigo');
  sync(peer, winner);
  sync(winner, peer);
  winner.history.undo();
  sync(winner, peer);
  peer.write('Cherry');
  sync(peer, winner);
  expect(winner.history.redo()).toBeNull();
  expect(winner.cell()?.get(K.data)).toBe('Cherry');
});
