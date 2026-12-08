import EventEmitter from 'events';

import { Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import * as Y from 'yjs';

import { DatabaseContext, type DatabaseContextState } from '@/application/database-yjs/context';
import type { CloudRowCreationIntent } from '@/application/database-yjs/creation/create-row';
import { TextFilterCondition } from '@/application/database-yjs/fields';
import { FieldType, FilterType, SortCondition } from '@/application/database-yjs/database.type';
import { initialDatabaseRow } from '@/application/database-yjs/row';
import { DatabaseViewLayout, type YDatabase, type YDatabaseView, type YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import Grid from '@/components/database/grid/Grid';
import { GridGroupingProvider } from '@/components/database/grid/GridGroupingContext';
import { AFConfigContext } from '@/components/main/app.hooks';
import AppTheme from '@/components/main/AppTheme';

import '@/i18n/config';
import '@/styles/global.css';

const params = new URLSearchParams(location.search);
const embedded = params.has('embedded');
const viewId = 'grid-focus-view';
const databaseId = 'grid-focus-database';
const storageKey = 'grid-new-row-focus';
const saved = sessionStorage.getItem(storageKey);
const doc = new Y.Doc({ guid: databaseId }) as YDoc;
const rowMap: Record<string, YDoc> = {};
const database = new Y.Map() as YDatabase;
const view = new Y.Map() as YDatabaseView;
const fields = new Y.Map();
const orders = new Y.Array<{ id: string; height: number }>();
const events = new EventEmitter();
const nameField = new Y.Map<unknown>([
  ['id', 'name'],
  ['name', 'Name'],
  ['ty', FieldType.RichText],
  ['is_primary', true],
]);

if (!saved) {
  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  database.set('id', databaseId);
  database.set('fields', fields as never);
  database.set('views', new Y.Map([[viewId, view]]) as never);
  fields.set('name', nameField);
  view.set('id', viewId);
  view.set('layout', DatabaseViewLayout.Grid);
  view.set('row_orders', orders);
  view.set('field_orders', Y.Array.from([{ id: 'name' }]));
  view.set(
    'field_settings',
    new Y.Map([
      [
        'name',
        new Y.Map<unknown>([
          ['width', '350'],
          ['visibility', 0],
        ]),
      ],
    ]) as never
  );
  view.set('filters', new Y.Array() as never);
  view.set('sorts', new Y.Array() as never);
  view.set('groups', new Y.Array() as never);
  view.set('calculations', new Y.Array() as never);
  if (params.has('sorted'))
    view.get(YjsDatabaseKey.sorts).push([
      new Y.Map<unknown>([
        ['id', 'sort-name'],
        ['field_id', 'name'],
        ['condition', SortCondition.Descending],
      ]),
    ] as never);
  if (params.has('filtered'))
    view.get(YjsDatabaseKey.filters).push([
      new Y.Map<unknown>([
        ['id', 'nonempty-name'],
        ['field_id', 'name'],
        ['ty', FieldType.RichText],
        ['filter_type', FilterType.Data],
        ['condition', TextFilterCondition.TextIsNotEmpty],
        ['content', ''],
      ]),
    ] as never);
}

function save() {
  sessionStorage.setItem(
    storageKey,
    JSON.stringify({
      database: Array.from(Y.encodeStateAsUpdate(doc)),
      rows: Object.fromEntries(Object.entries(rowMap).map(([id, row]) => [id, Array.from(Y.encodeStateAsUpdate(row))])),
    })
  );
  events.emit('saved');
}

if (saved) {
  const state = JSON.parse(saved) as { database: number[]; rows: Record<string, number[]> };

  Y.applyUpdate(doc, Uint8Array.from(state.database));
  for (const [id, bytes] of Object.entries(state.rows)) {
    const row = new Y.Doc({ guid: id }) as YDoc;

    Y.applyUpdate(row, Uint8Array.from(bytes));
    rowMap[id] = row;
  }
} else {
  for (let index = 0; index < Number(params.get('rows') ?? 2); index++) {
    const id = crypto.randomUUID();
    const row = new Y.Doc({ guid: id }) as YDoc;

    initialDatabaseRow(id, databaseId, row);
    row
      .getMap(YjsEditorKey.data_section)
      .get(YjsEditorKey.database_row)
      .get('cells')
      .set(
        'name',
        new Y.Map<unknown>([
          ['data', `Existing ${index}`],
          ['field_type', FieldType.RichText],
        ])
      );
    rowMap[id] = row;
    orders.push([{ id, height: 36 }]);
  }
}

for (const row of Object.values(rowMap)) row.on('update', save);
doc.on('update', save);

declare global {
  interface Window {
    gridFocusFixture: { create: (intent: CloudRowCreationIntent) => Promise<string> };
  }
}

// Only the Cloud creation boundary is replaced by the browser test. Dispatch,
// grouping, virtualization, primary-cell editing and Yjs persistence are real.
window.gridFocusFixture = {
  async create(intent) {
    const response = await fetch('/__fixtures__/grid-focus/create');

    if (!response.ok) throw new Error('Creation refused');
    intent.assertCurrent();
    const row = await intent.registerRow();

    Y.applyUpdate(row, Y.encodeStateAsUpdate(intent.rowDoc));
    const activeDatabase = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const activeOrders = activeDatabase.get('views').get(viewId)!.get('row_orders');
    const position = intent.position;
    const anchor =
      'row_id' in position
        ? activeOrders.toArray().findIndex((item: { id: string }) => item.id === position.row_id)
        : -1;

    activeOrders.insert(anchor < 0 ? activeOrders.length : anchor + 1, [{ id: intent.rowId, height: 36 }]);
    save();
    events.emit('created', intent.rowId);
    return intent.rowId;
  },
};

function Fixture() {
  const [rows, setRows] = useState({ ...rowMap });
  const [created, setCreated] = useState('');
  const [revision, setRevision] = useState(0);
  const [peek, setPeek] = useState('');
  const context: DatabaseContextState = {
    databaseDoc: doc,
    databasePageId: viewId,
    activeViewId: viewId,
    workspaceId: 'focus-fixture-workspace',
    rowMap: rows,
    eventEmitter: events,
    readOnly: false,
    canWrite: true,
    isDocumentBlock: embedded,
    embeddedHeight: 350,
    blobPrefetchComplete: true,
    seedsReady: true,
    ensureRow: async (id) => rowMap[id],
    navigateToRow: (id) => setPeek(id),
    createRow: async (key) => {
      const id = key.split('_rows_').pop()!;
      const row = rowMap[id] ?? (new Y.Doc({ guid: id }) as YDoc);

      rowMap[id] = row;
      row.on('update', save);
      setRows({ ...rowMap });
      return row;
    },
  };

  useEffect(() => {
    const changed = () => setRevision((value) => value + 1);

    events.on('saved', changed);
    events.on('created', setCreated);
    return () => {
      events.off('saved', changed);
      events.off('created', setCreated);
    };
  }, []);

  return (
    <MemoryRouter>
      <AFConfigContext.Provider
        value={{ isAuthenticated: false, openLoginModal: () => undefined, updateCurrentUser: async () => undefined }}
      >
        <DatabaseContext.Provider value={context}>
          <main className='bg-surface-primary p-6 text-text-primary'>
            <input aria-label='Another input' className='mb-4 border border-border-primary' />
            <div className='appflowy-scroll-container h-[420px] overflow-auto' style={{ width: 800 }}>
              <Suspense fallback={<span>Loading grid</span>}>
                <GridGroupingProvider>
                  <Grid />
                </GridGroupingProvider>
              </Suspense>
            </div>
            <output data-testid='created-row'>{created}</output>
            <output data-testid='peek-row'>{peek}</output>
            <output data-testid='saved-rows' data-revision={revision}>
              {JSON.stringify(
                Object.fromEntries(
                  Object.entries(rowMap).map(([id, row]) => [id, row.getMap(YjsEditorKey.data_section).toJSON()])
                )
              )}
            </output>
          </main>
        </DatabaseContext.Provider>
      </AFConfigContext.Provider>
    </MemoryRouter>
  );
}

createRoot(document.getElementById('root')!).render(
  <AppTheme>
    <Fixture />
  </AppTheme>
);
