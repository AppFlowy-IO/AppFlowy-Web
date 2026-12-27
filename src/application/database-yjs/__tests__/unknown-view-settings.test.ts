import * as Y from 'yjs';

import { setYMapBigInt } from '@/application/database-yjs/yjs-bigint';
import { YDatabaseView, YjsDatabaseKey } from '@/application/types';

import { replaceIds, settingsToPassOn, unknownViewSettings } from '../unknown-view-settings';

describe('the settings of a view that this version does not know', () => {
  const view = new Y.Doc().getMap('view');

  Object.values(YjsDatabaseKey)
    .filter((key) => ['name', 'filters', 'layout', 'row_placements', 'open_pages_in', 'dashboard_owner'].includes(key))
    .forEach((key) => view.set(key, 'known'));
  view.set('map', new Y.Map(Object.entries({ list: Y.Array.from([1, 'two']), text: 'three' })));
  view.set('empty', null);
  view.set('off', false);
  setYMapBigInt(view, 'integer', 7n);

  it('are plain values', () => {
    expect(unknownViewSettings(view as unknown as YDatabaseView)).toEqual({
      map: { list: [1, 'two'], text: 'three' },
      empty: null,
      off: false,
      integer: 7n,
    });
  });

  it('are what a copy of the view gets, except for those without a value', () => {
    expect(settingsToPassOn(view.entries()).map(([key]) => key)).toEqual(['map', 'off', 'integer']);
    expect(settingsToPassOn(Object.entries({ group_settings: [], id: 'view', text: '' }))).toEqual([['text', '']]);
  });
});

describe('the ids in a value', () => {
  const ids = new Map([
    ['row-a', 'copy-a'],
    ['row-b', 'copy-b'],
  ]);

  it('are replaced in all texts', () => {
    expect(
      replaceIds(
        { text: 'row-a', quoted: '"row-a" and "row-c"', list: ['row-b', 1, null, { deep: 'row-a,row-b' }] },
        ids
      )
    ).toEqual({
      text: 'copy-a',
      quoted: '"copy-a" and "row-c"',
      list: ['copy-b', 1, null, { deep: 'copy-a,copy-b' }],
    });
  });

  it('are not replaced in a longer word, and not in keys', () => {
    const value = { 'row-a': 'row-a1 xrow-a row-a-1 my_row-a' };

    expect(replaceIds(value, ids)).toEqual(value);
  });
});
