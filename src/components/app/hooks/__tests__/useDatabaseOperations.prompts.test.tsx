import { renderHook } from '@testing-library/react';
import * as Y from 'yjs';

import { FieldType } from '@/application/database-yjs';
import { LoadViewMeta, View, ViewLayout, YDoc, YjsDatabaseKey as K, YjsEditorKey } from '@/application/types';
import { useDatabaseOperations } from '@/components/app/hooks/useDatabaseOperations';

jest.mock('@/application/services/domains', () => ({ AIService: {}, ViewService: {} }));
jest.mock('@/application/view-loader', () => ({ openRowSubDocument: jest.fn() }));
jest.mock('@/components/app/contexts/AuthInternalContext', () => ({
  useAuthInternal: () => ({ currentWorkspaceId: 'workspace', aiEnabled: true }),
}));

const config = {
  databaseViewId: 'folder',
  titleFieldId: 'name',
  contentFieldId: 'prompt',
  exampleFieldId: null,
  categoryFieldId: null,
};

function fixture() {
  const doc = new Y.Doc({ guid: 'db' }) as YDoc;
  const row = new Y.Doc() as YDoc;
  const fields = new Y.Map();
  const views = new Y.Map();
  const database = new Y.Map();

  for (const id of ['name', 'prompt']) {
    const field = new Y.Map();

    field.set(K.type, FieldType.RichText);
    field.set(K.name, id);
    field.set(K.is_primary, id === 'name');
    fields.set(id, field);
  }

  function view(id: string, ids: string[]) {
    const item = new Y.Map();
    const rows = new Y.Array();

    rows.push(ids.map((key) => ({ id: key, is_deleted: key === 'removed' })));
    item.set(K.row_orders, rows);
    views.set(id, item);
  }

  view('inline', ['first', 'removed']);
  view('empty', []);
  view('grid', ['removed', 'first']);
  database.set(K.metas, new Y.Map([[K.iid, 'inline']]));
  database.set(K.views, views);
  database.set(K.fields, fields);
  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);

  function hydrate() {
    const cells = new Y.Map();

    for (const [key, value] of [['name', 'Haiku'], ['prompt', 'Write a haiku']]) {
      const cell = new Y.Map();

      cell.set(K.data, value);
      cell.set(K.field_type, FieldType.RichText);
      cells.set(key, cell);
    }

    row.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database_row, new Y.Map([[K.cells, cells]]));
  }

  const metadata: LoadViewMeta = async (id) => ({ view_id: id, extra: { is_database_container: id === 'folder' } } as View);
  const loadMeta = jest.fn(metadata);
  const createRow = jest.fn(async (_key: string) => row);
  const { result } = renderHook(() => useDatabaseOperations(async () => doc, createRow, undefined, loadMeta));
  const load = async (databaseViewId = 'folder') =>
    (await result.current.loadDatabasePrompts({ ...config, databaseViewId })).rawDatabasePrompts;

  return { load, createRow, hydrate, loadMeta };
}

describe('custom prompts from a database', () => {
  it('uses the inline row order when the picker saves a database container', async () => {
    const { load, hydrate, createRow } = fixture();

    hydrate();
    await expect(load()).resolves.toMatchObject([{ id: 'first', name: 'Haiku', content: 'Write a haiku' }]);
    expect(createRow.mock.calls).toEqual([['db_rows_first']]);
  });

  it('keeps the selected tab’s membership and skips removed rows', async () => {
    const { load, hydrate, createRow, loadMeta } = fixture();

    hydrate();
    await expect(load('empty')).resolves.toEqual([]);
    await expect(load('grid')).resolves.toMatchObject([{ id: 'first' }]);
    expect(createRow.mock.calls).toEqual([['db_rows_first']]);
    expect(loadMeta).not.toHaveBeenCalled();
  });

  it('does not substitute all database rows for a missing tab', async () => {
    const { load, createRow } = fixture();

    await expect(load('missing')).resolves.toEqual([]);
    expect(createRow).not.toHaveBeenCalled();
  });

  it.each([false, true])('distinguishes a linked tab from an embedded container with has_children=%s', async (hasChildren) => {
    const { load, hydrate, loadMeta, createRow } = fixture();

    hydrate();
    loadMeta.mockResolvedValueOnce({
      view_id: 'embedded',
      layout: ViewLayout.Grid,
      extra: { is_database_container: true, embedded: true },
      has_children: hasChildren,
      children: [],
    } as View);

    await expect(load('embedded')).resolves.toHaveLength(hasChildren ? 1 : 0);
    expect(createRow).toHaveBeenCalledTimes(hasChildren ? 1 : 0);
  });

  it('waits for a row whose document arrives before its cells', async () => {
    const { load, hydrate, createRow } = fixture();

    setTimeout(hydrate, 20);
    await expect(load()).resolves.toMatchObject([{ id: 'first', name: 'Haiku' }]);
    await expect(load()).resolves.toHaveLength(1);
    expect(createRow).toHaveBeenCalledTimes(1);
  });
});
