import * as Y from 'yjs';

import {
  getInlineViewRowOrders,
  materializeVisibleRowOrders,
  readDeletedFlags,
} from '@/application/database-yjs/row-order-visibility';
import {
  YDatabase,
  YDatabaseMetas,
  YDatabaseRowOrders,
  YDatabaseView,
  YDatabaseViews,
  YjsDatabaseKey,
} from '@/application/types';

describe('materializeVisibleRowOrders', () => {
  it('uses inline tombstones without intersecting linked-view membership', () => {
    const linkedRows = [
      { id: 'shared-row', height: 36 },
      { id: 'linked-only-row', height: 36 },
    ];
    const inlineRows = [{ id: 'shared-row', height: 36, is_deleted: true }];

    expect(materializeVisibleRowOrders(linkedRows, inlineRows)).toEqual([{ id: 'linked-only-row', height: 36 }]);
  });

  it('uses an active inline row to override a stale linked-view tombstone', () => {
    const linkedRows = [{ id: 'row-id', height: 36, is_deleted: true }];
    const inlineRows = [{ id: 'row-id', height: 36 }];

    expect(materializeVisibleRowOrders(linkedRows, inlineRows)).toEqual([
      { id: 'row-id', height: 36, is_deleted: false },
    ]);
  });

  it('collapses duplicate visible IDs while preserving first position and last value', () => {
    const linkedRows = [
      { id: 'row-a', height: 36 },
      { id: 'row-b', height: 36 },
      { id: 'row-a', height: 72 },
    ];

    expect(materializeVisibleRowOrders(linkedRows)).toEqual([
      { id: 'row-a', height: 72 },
      { id: 'row-b', height: 36 },
    ]);
  });
});

describe('getInlineViewRowOrders', () => {
  it('prefers the inline view ID stored in database metadata', () => {
    const doc = new Y.Doc();
    const database = new Y.Map() as YDatabase;
    const views = new Y.Map() as YDatabaseViews;
    const metas = new Y.Map() as YDatabaseMetas;
    const metadataView = new Y.Map() as YDatabaseView;
    const metadataRows = new Y.Array() as YDatabaseRowOrders;
    const flaggedView = new Y.Map() as YDatabaseView;
    const flaggedRows = new Y.Array() as YDatabaseRowOrders;

    metadataView.set(YjsDatabaseKey.row_orders, metadataRows);
    flaggedView.set(YjsDatabaseKey.is_inline, true);
    flaggedView.set(YjsDatabaseKey.row_orders, flaggedRows);
    views.set('metadata-inline-view', metadataView);
    views.set('flagged-inline-view', flaggedView);
    metas.set(YjsDatabaseKey.iid, 'metadata-inline-view');
    database.set(YjsDatabaseKey.views, views);
    database.set(YjsDatabaseKey.metas, metas);
    doc.getMap('root').set('database', database);

    expect(getInlineViewRowOrders(database)).toBe(metadataRows);
  });

  it('falls back to the inline flag when metadata is unavailable', () => {
    const doc = new Y.Doc();
    const database = new Y.Map() as YDatabase;
    const views = new Y.Map() as YDatabaseViews;
    const inlineView = new Y.Map() as YDatabaseView;
    const inlineRows = new Y.Array() as YDatabaseRowOrders;

    inlineView.set(YjsDatabaseKey.is_inline, true);
    inlineView.set(YjsDatabaseKey.row_orders, inlineRows);
    views.set('inline-view', inlineView);
    database.set(YjsDatabaseKey.views, views);
    doc.getMap('root').set('database', database);

    expect(getInlineViewRowOrders(database)).toBe(inlineRows);
  });
});

describe('readDeletedFlags', () => {
  type Rows = { id: string; is_deleted?: boolean }[];

  function createDatabase(inlineRows: Rows | undefined, ...linkedRows: Rows[]) {
    const database = new Y.Doc().getMap('database') as YDatabase;
    const views = new Y.Map() as YDatabaseViews;

    database.set(YjsDatabaseKey.views, views);
    [inlineRows, ...linkedRows].forEach((rows, index) => {
      if (!rows) return;
      const view = new Y.Map() as YDatabaseView;

      view.set(YjsDatabaseKey.is_inline, index === 0);
      view.set(YjsDatabaseKey.row_orders, Y.Array.from(rows.map((row) => ({ height: 36, ...row }))));
      views.set(`view-${index}`, view);
    });
    return database;
  }

  const flags = (database: YDatabase, ...rowIds: string[]) => Object.fromEntries(readDeletedFlags(database, rowIds));

  it('follows the inline view for the rows it holds', () => {
    const database = createDatabase(
      [{ id: 'live' }, { id: 'deleted', is_deleted: true }],
      [{ id: 'live', is_deleted: true }, { id: 'deleted' }]
    );

    expect(flags(database, 'live', 'deleted')).toEqual({ live: false, deleted: true });
  });

  it('takes the last entry of a row that the inline view holds twice, as the views do', () => {
    // Two devices that change the flag of a row at the same time leave two entries.
    const rows = [{ id: 'live', is_deleted: true }, { id: 'live' }, { id: 'deleted' }, { id: 'deleted', is_deleted: true }];

    expect(flags(createDatabase(rows), 'live', 'deleted')).toEqual({ live: false, deleted: true });
    expect(materializeVisibleRowOrders(rows, rows)?.map(({ id }) => id)).toEqual(['live']);
  });

  it.each([
    ['there is no inline view', [undefined]],
    ['the inline view does not hold the row', [[{ id: 'other' }]]],
  ])('shows a row as long as one view shows it when %s', (_, [inlineRows]) => {
    const database = createDatabase(
      inlineRows,
      [
        { id: 'live', is_deleted: true },
        { id: 'deleted', is_deleted: true },
      ],
      [{ id: 'live' }],
      [{ id: 'live', is_deleted: true }]
    );

    expect(flags(database, 'live', 'deleted')).toEqual({ live: false, deleted: true });
  });

  it('leaves out the own rows of an anchored view, which shows the rows of the inline view', () => {
    const database = createDatabase([{ id: 'live' }], [{ id: 'live' }, { id: 'leftover' }]);

    database.get(YjsDatabaseKey.views).get('view-1').set(YjsDatabaseKey.row_placements, new Y.Map());
    expect(flags(database, 'live', 'leftover')).toEqual({ live: false });

    // Without an inline view it shows its own rows.
    database.get(YjsDatabaseKey.views).delete('view-0');
    expect(flags(database, 'live', 'leftover')).toEqual({ live: false, leftover: false });
  });

  it('has no entry for a row that no view holds, or without any view', () => {
    expect(flags(createDatabase([{ id: 'live' }]), 'live', 'gone')).toEqual({ live: false });
    expect(flags(new Y.Doc().getMap('database') as YDatabase, 'gone')).toEqual({});
  });
});
