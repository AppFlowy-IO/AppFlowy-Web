import * as Y from 'yjs';

import { readChoices, writeChoices } from '@/application/database-yjs/fields/select-option/choices';
import { SelectOptionColor } from '@/application/database-yjs/fields/select-option/select_option.type';
import { YjsDatabaseKey } from '@/application/types';

const lake = { id: 'lake', name: '青湖', color: SelectOptionColor.OptionColor1 };
const leaf = { id: 'leaf', name: '紅葉', color: SelectOptionColor.OptionColor2 };

function read(doc: Y.Doc) {
  const map = doc.getMap('type_option');

  return readChoices(map, map.get(YjsDatabaseKey.content) as string);
}

function write(doc: Y.Doc, ...options: (typeof lake)[]) {
  doc.transact(() => writeChoices(doc.getMap('type_option'), { disable_color: true, options }));
}

function sync(from: Y.Doc, to: Y.Doc) {
  Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)));
}

test('two independent choice creations survive either delivery order, reopening and explicit removal', () => {
  const a = new Y.Doc();
  const b = new Y.Doc();

  write(a);
  sync(a, b);
  write(a, lake);
  write(b, leaf);
  const reopened = new Y.Doc();

  sync(b, reopened);
  sync(a, reopened);
  sync(a, b);
  sync(b, a);
  expect(read(a)).toEqual(read(b));
  expect(read(reopened)).toEqual(read(a));
  expect(read(a).disable_color).toBe(true);
  expect(read(a).options).toHaveLength(2);
  expect(read(a).options).toEqual(expect.arrayContaining([lake, leaf]));
  write(reopened, { ...lake, name: 'Blue Lake' });
  sync(reopened, a);
  expect(read(a).options).toEqual([{ ...lake, name: 'Blue Lake' }]);
});

test.each(['tracked', 'legacy'])('a concurrent rename of a %s option cannot hide a new choice', (state) => {
  const creator = new Y.Doc();
  const editor = new Y.Doc();

  // Force the rename to win the concurrent write to the shared JSON content.
  creator.clientID = 1;
  editor.clientID = 2;
  if (state === 'legacy') {
    creator.getMap('type_option').set(YjsDatabaseKey.content, JSON.stringify({ options: [lake] }));
  } else {
    write(creator, lake);
  }

  sync(creator, editor);
  const renamed = { ...lake, name: 'Blue Lake' };

  write(creator, lake, leaf);
  write(editor, renamed);
  sync(editor, creator);
  sync(creator, editor);
  expect(read(creator).options).toEqual([renamed, leaf]);
  expect(read(editor)).toEqual(read(creator));
});

test('a legacy deletion takes precedence over stored addition keys', () => {
  const doc = new Y.Doc();

  write(doc);
  write(doc, lake);
  doc.getMap('type_option').set(YjsDatabaseKey.content, JSON.stringify({ options: [] }));
  expect(read(doc).options).toEqual([]);
  write(doc, leaf);
  expect(read(doc).options).toEqual([leaf]);
});

test('incomplete or mismatched entries do not hide existing choices', () => {
  const doc = new Y.Doc();

  write(doc);
  write(doc, lake);
  const map = doc.getMap('type_option');

  map.set('select_choice:x', JSON.stringify({ id: 'x' }));
  map.set('select_choice:y', JSON.stringify({ id: 'z', name: 'invalid' }));
  map.set('select_choice:z', 'bad');
  expect(read(doc).options).toEqual([lake]);
});
