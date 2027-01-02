import { renderHook } from '@testing-library/react';
import * as Y from 'yjs';

import { FieldType } from '@/application/database-yjs';
import { CreateRow, LoadViewMeta, View, ViewLayout, YDoc, YjsDatabaseKey as K, YjsEditorKey } from '@/application/types';
import { useDatabaseOperations } from '@/components/app/hooks/useDatabaseOperations';

jest.mock('@/application/services/domains', () => ({ AIService: {}, ViewService: {} }));
jest.mock('@/application/view-loader', () => ({ openRowSubDocument: jest.fn() }));
let mockWorkspaceId = 'workspace';

jest.mock('@/components/app/contexts/AuthInternalContext', () => ({
  useAuthInternal: () => ({ currentWorkspaceId: mockWorkspaceId, aiEnabled: true }),
}));

const config = {
  databaseViewId: 'folder',
  titleFieldId: 'name',
  contentFieldId: 'prompt',
  exampleFieldId: null,
  categoryFieldId: null,
};

function fixture(extraFields: [string, FieldType][] = []) {
  const doc = new Y.Doc({ guid: 'db' }) as YDoc;
  const row = new Y.Doc() as YDoc;
  const fields = new Y.Map<Y.Map<unknown>>();
  const views = new Y.Map();
  const database = new Y.Map();

  const schema: [string, FieldType][] = [
    ['name', FieldType.RichText],
    ['prompt', FieldType.RichText],
    ...extraFields,
  ];

  for (const [id, type] of schema) {
    const field = new Y.Map();

    field.set(K.type, type);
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
  const loadView = jest.fn(async () => doc);
  const initialProps: { lookup: LoadViewMeta; acquire: CreateRow } = { lookup: loadMeta, acquire: createRow };
  const { result, rerender } = renderHook(
    ({ lookup, acquire }) => useDatabaseOperations(loadView, acquire, undefined, lookup),
    { initialProps }
  );
  const load = async (databaseViewId = 'folder') =>
    (await result.current.loadDatabasePrompts({ ...config, databaseViewId })).rawDatabasePrompts;

  return { load, createRow, hydrate, loadMeta, row, loadView, result, rerender, fields };
}

describe('custom prompts from a database', () => {
  beforeEach(() => {
    mockWorkspaceId = 'workspace';
  });

  it.each([FieldType.SingleSelect, FieldType.MultiSelect, FieldType.RichText])(
    'maps the Category property of type %s in a prompt database',
    async (type) => {
      const { result } = fixture([['Category', type]]);
      const { config: mapping } = await result.current.testDatabasePromptConfig('folder');

      expect(mapping).toMatchObject({ titleFieldId: 'name', contentFieldId: 'prompt', categoryFieldId: 'Category' });
    }
  );

  it('prefers the named Content field and keeps the other mappings distinct', async () => {
    const { result } = fixture([['Content', FieldType.RichText], ['Example', FieldType.RichText]]);
    const { config: mapping } = await result.current.testDatabasePromptConfig('folder');

    expect(mapping).toMatchObject({ contentFieldId: 'Content', exampleFieldId: 'Example', categoryFieldId: null });
  });

  it('does not reuse the fallback content field for Category', async () => {
    const { result, fields } = fixture();

    fields.get('prompt')?.set(K.name, 'Category');
    const { config: mapping } = await result.current.testDatabasePromptConfig('folder');

    expect(mapping).toMatchObject({ contentFieldId: 'prompt', categoryFieldId: null });
  });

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

  it('shares one registration across overlapping loads and callback changes in the same workspace', async () => {
    const { load, createRow, hydrate, loadMeta, rerender } = fixture();

    hydrate();
    const first = load();

    rerender({ lookup: loadMeta, acquire: (key) => createRow(key) });
    const results = await Promise.all([first, load()]);

    expect(results).toMatchObject([[{ name: 'Haiku' }], [{ name: 'Haiku' }]]);
    expect(createRow).toHaveBeenCalledTimes(1);
  });

  it('retries a failed acquisition and replaces a destroyed row', async () => {
    const { load, createRow, hydrate, row } = fixture();

    hydrate();
    createRow.mockRejectedValueOnce(new Error('offline'));
    await expect(load()).rejects.toThrow('offline');
    await expect(load()).resolves.toHaveLength(1);

    const replacement = new Y.Doc() as YDoc;

    Y.applyUpdate(replacement, Y.encodeStateAsUpdate(row));
    row.destroy();
    createRow.mockResolvedValueOnce(replacement);
    await expect(load()).resolves.toHaveLength(1);
    expect(createRow).toHaveBeenCalledTimes(3);
  });

  it('does not register rows in a different workspace after a pending container lookup', async () => {
    const { load, hydrate, createRow, loadMeta, rerender } = fixture();

    hydrate();
    loadMeta.mockImplementationOnce(async (id) => {
      mockWorkspaceId = 'other-workspace';
      rerender({ lookup: loadMeta, acquire: createRow });
      return { view_id: id, extra: { is_database_container: true } } as View;
    });

    await expect(load()).resolves.toEqual([]);
    expect(createRow).not.toHaveBeenCalled();
    await expect(load()).resolves.toHaveLength(1);
    expect(createRow).toHaveBeenCalledTimes(1);
  });

  it('keeps the provider loader stable while using the latest metadata lookup', async () => {
    const { load, hydrate, loadMeta, loadView, result, rerender, createRow } = fixture();
    const initialLoader = result.current.loadDatabasePrompts;

    hydrate();
    await expect(load('grid')).resolves.toHaveLength(1);
    expect(loadView).toHaveBeenCalledTimes(1);
    expect(loadView).toHaveBeenCalledWith('grid', false, false, { preserveViewMetadata: true });

    const updatedLookup = jest.fn(async () => null);

    rerender({ lookup: updatedLookup, acquire: createRow });
    expect(result.current.loadDatabasePrompts).toBe(initialLoader);
    await expect(load()).resolves.toEqual([]);
    expect(updatedLookup).toHaveBeenCalledWith('folder');
    expect(loadMeta).not.toHaveBeenCalled();
  });
});
