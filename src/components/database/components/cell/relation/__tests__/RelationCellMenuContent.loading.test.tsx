import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

import { FieldType } from '@/application/database-yjs';
import { createRowDoc } from '@/application/database-yjs/__tests__/test-helpers';
import { createCloudRow, CloudRowCreationIntent } from '@/application/database-yjs/creation/create-row';
import { View, YDatabase, YDatabaseRow, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import RelationCellMenuContent from '@/components/database/components/cell/relation/RelationCellMenuContent';

jest.mock('@/application/database-yjs/creation/create-row', () => ({ createCloudRow: jest.fn() }));

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));

const mockDatabaseContext = {
  navigateToView: jest.fn(),
  navigateToRow: jest.fn(),
  bindViewSync: jest.fn(),
  loadView: jest.fn(),
  loadViewMeta: jest.fn(),
  createRow: jest.fn(),
  workspaceId: 'workspace-1',
  databaseDoc: new Y.Doc(),
  templateEditingRowId: undefined as string | undefined,
};

jest.mock('@/application/database-yjs', () => ({
  ...jest.requireActual('@/application/database-yjs'),
  useDatabaseContext: () => mockDatabaseContext,
}));

jest.mock('@/components/main/app.hooks', () => ({
  useCurrentUserOptional: () => null,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const DATABASE_ID = 'db-1';
const VIEW_ID = 'view-1';
const PRIMARY_FIELD_ID = 'primary-field';

const UNTITLED = 'menuAppHeader.defaultNewPageName';
const DELETED = 'document.mention.deletedPage';
const NO_RESULT = 'findAndReplace.noResult';
const ROWS_LOADING = 'grid.row.loading';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, resolve, reject };
}

/** A target database doc shaped the way the picker reads it: primary field + view row orders. */
function createTargetDoc(rowIds: string[], viewId = VIEW_ID, databaseId = DATABASE_ID): YDoc {
  const doc = new Y.Doc() as YDoc;

  doc.guid = viewId;

  const database = new Y.Map() as YDatabase;
  const fields = new Y.Map();
  const primaryField = new Y.Map();

  primaryField.set(YjsDatabaseKey.id, PRIMARY_FIELD_ID);
  primaryField.set(YjsDatabaseKey.is_primary, true);
  primaryField.set(YjsDatabaseKey.type, FieldType.RichText);
  fields.set(PRIMARY_FIELD_ID, primaryField);

  const rowOrders = new Y.Array();

  rowOrders.push(rowIds.map((id) => ({ id })));

  const view = new Y.Map();

  view.set(YjsDatabaseKey.row_orders, rowOrders);

  const views = new Y.Map();

  views.set(viewId, view);

  database.set(YjsDatabaseKey.id, databaseId);
  database.set(YjsDatabaseKey.fields, fields);
  database.set(YjsDatabaseKey.views, views);
  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);

  return doc;
}

/** A doc handed back by `loadView` before its first server sync has landed. */
function createEmptyDoc(): YDoc {
  const doc = new Y.Doc() as YDoc;

  doc.guid = VIEW_ID;
  doc.getMap(YjsEditorKey.data_section);

  return doc;
}

/** Fills an empty doc in the way a late sync would: database map, primary field, row orders. */
function syncDatabaseInto(doc: YDoc, rowIds: string[]) {
  const target = createTargetDoc(rowIds);
  const source = target.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;

  doc.transact(() => {
    doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, source.clone() as YDatabase);
  });
}

function createTitledRowDoc(rowId: string, title: string, databaseId = DATABASE_ID): YDoc {
  return createRowDoc(rowId, databaseId, {
    [PRIMARY_FIELD_ID]: { fieldType: FieldType.RichText, data: title },
  });
}

/** `createRow` is handed `${guid}_rows_${rowId}`; tests only care about the row id. */
function rowIdFromKey(rowKey: string): string {
  return rowKey.split('_rows_')[1];
}

function renderPicker(relationRowIds: string[] = [], onAddRelationRowId = jest.fn()) {
  return render(
    <RelationCellMenuContent
      relationRowIds={relationRowIds}
      selectedView={{ view_id: VIEW_ID, name: 'Tasks' } as View}
      relatedDatabaseId={DATABASE_ID}
      onAddRelationRowId={onAddRelationRowId}
      onRemoveRelationRowId={jest.fn()}
    />
  );
}

function skeletons() {
  return screen.queryAllByTestId('relation-row-skeleton');
}

describe('RelationCellMenuContent loading states', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDatabaseContext.templateEditingRowId = undefined;
  });

  it('loads and selects existing related rows in an isolated editor without offering target creation', async () => {
    mockDatabaseContext.templateEditingRowId = 'calendar-draft';
    const target = createTargetDoc(['row-1', 'row-2']);
    const originalTarget = Y.encodeStateAsUpdate(target);
    const onAddRelationRowId = jest.fn();

    mockDatabaseContext.loadView.mockResolvedValue(target);
    mockDatabaseContext.createRow.mockImplementation(async (key: string) => {
      const id = rowIdFromKey(key);

      return createTitledRowDoc(id, id === 'row-1' ? 'Existing task' : 'Another task');
    });
    render(
      <RelationCellMenuContent
        relationRowIds={[]}
        selectedView={{ view_id: VIEW_ID, name: 'Tasks' } as View}
        relatedDatabaseId={DATABASE_ID}
        onAddRelationRowId={onAddRelationRowId}
        onRemoveRelationRowId={jest.fn()}
      />
    );

    fireEvent.click(await screen.findByText('Existing task'));
    expect(onAddRelationRowId).toHaveBeenCalledWith('row-1');
    await screen.findByText('Another task');
    expect(skeletons()).toHaveLength(0);

    const search = screen.getByPlaceholderText('searchLabel');

    fireEvent.change(search, { target: { value: 'New target row' } });
    await screen.findByText(NO_RESULT);
    expect(screen.queryByTestId('relation-create-and-link')).toBeNull();
    fireEvent.keyDown(search, { key: 'Enter', code: 'Enter' });
    expect(mockDatabaseContext.createRow.mock.calls.map(([key]) => key).sort()).toEqual([
      `${VIEW_ID}_rows_row-1`,
      `${VIEW_ID}_rows_row-2`,
    ]);
    expect(onAddRelationRowId).toHaveBeenCalledTimes(1);
    expect(Y.encodeStateAsUpdate(target)).toEqual(originalTarget);
  });

  it('links only the highlighted live search result, including after the filter changes', async () => {
    const onAdd = jest.fn();
    const names: Record<string, string> = { blue: 'Blue', first: 'Event 1', second: 'Event 10' };

    mockDatabaseContext.loadView.mockResolvedValue(createTargetDoc(Object.keys(names)));
    mockDatabaseContext.createRow.mockImplementation(async (key: string) => {
      const id = rowIdFromKey(key);

      return createTitledRowDoc(id, names[id]);
    });
    renderPicker(['deleted'], onAdd);
    await screen.findByText('Event 10');
    const input = screen.getByPlaceholderText('searchLabel');

    fireEvent.mouseEnter(screen.getByText('Blue'));
    fireEvent.change(input, { target: { value: 'Event 1' } });
    expect(screen.getByText('Event 1').parentElement?.classList.contains('bg-fill-content-hover')).toBe(true);
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(onAdd).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(screen.getByText('Event 10').parentElement?.classList.contains('bg-fill-content-hover')).toBe(true);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onAdd).toHaveBeenCalledWith('second');

    fireEvent.change(input, { target: { value: 'Blue' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onAdd).toHaveBeenLastCalledWith('blue');
    fireEvent.change(input, { target: { value: 'No matches' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onAdd).toHaveBeenCalledTimes(2);

    fireEvent.change(input, { target: { value: DELETED } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mockDatabaseContext.navigateToRow).not.toHaveBeenCalled();
    expect(onAdd).toHaveBeenCalledTimes(2);
  });

  it('holds a placeholder per row until its title arrives, rather than reading "Untitled"', async () => {
    mockDatabaseContext.loadView.mockResolvedValue(createTargetDoc(['row-1', 'row-2']));

    const first = deferred<YDoc>();
    const second = deferred<YDoc>();

    mockDatabaseContext.createRow.mockImplementation((rowKey: string) =>
      rowIdFromKey(rowKey) === 'row-1' ? first.promise : second.promise
    );

    renderPicker();

    await waitFor(() => {
      expect(mockDatabaseContext.loadView).toHaveBeenCalledWith(VIEW_ID, false, false, {
        databaseId: DATABASE_ID,
        databaseMetadataOnly: true,
      });
    });

    // Both rows are known the moment the row list lands; neither title has been fetched.
    await waitFor(() => expect(skeletons()).toHaveLength(2));
    expect(screen.queryByText(UNTITLED)).toBeNull();

    first.resolve(createTitledRowDoc('row-1', 'TSK-001'));

    await waitFor(() => expect(screen.getByText('TSK-001')).toBeTruthy());
    expect(skeletons()).toHaveLength(1);

    second.resolve(createTitledRowDoc('row-2', 'TSK-002'));

    await waitFor(() => expect(screen.getByText('TSK-002')).toBeTruthy());
    expect(skeletons()).toHaveLength(0);
  });

  it('loads row documents in bounded parallel batches', async () => {
    const rowIds = Array.from({ length: 10 }, (_, index) => `row-${index + 1}`);
    const rowLoads = new Map(rowIds.map((rowId) => [rowId, deferred<YDoc>()]));

    mockDatabaseContext.loadView.mockResolvedValue(createTargetDoc(rowIds));
    mockDatabaseContext.createRow.mockImplementation((rowKey: string) => {
      const rowId = rowIdFromKey(rowKey);

      return rowLoads.get(rowId)!.promise;
    });

    const rendered = renderPicker();

    await waitFor(() => expect(mockDatabaseContext.createRow).toHaveBeenCalledTimes(8));

    await act(async () => {
      rowLoads.get('row-1')?.resolve(createTitledRowDoc('row-1', 'TSK-001'));
      await rowLoads.get('row-1')?.promise;
    });

    await waitFor(() => expect(mockDatabaseContext.createRow).toHaveBeenCalledTimes(9));
    rendered.unmount();
  });

  it('never renders delayed rows from the previous keyed target', async () => {
    const delayedARow = deferred<YDoc>();
    const databaseADoc = createTargetDoc(['row-1'], 'view-a', 'database-a');
    const databaseBDoc = createTargetDoc(['row-1'], 'view-b', 'database-b');
    const rowADoc = createTitledRowDoc('row-1', 'Database A row', 'database-a');
    const rowBDoc = createTitledRowDoc('row-1', 'Database B row', 'database-b');

    mockDatabaseContext.loadView.mockImplementation((viewId: string) =>
      Promise.resolve(viewId === 'view-a' ? databaseADoc : databaseBDoc)
    );
    mockDatabaseContext.createRow.mockImplementation((rowKey: string) =>
      rowKey.startsWith('view-a_rows_') ? delayedARow.promise : Promise.resolve(rowBDoc)
    );

    const callbacks = {
      onAddRelationRowId: jest.fn(),
      onRemoveRelationRowId: jest.fn(),
    };
    const rendered = render(
      <RelationCellMenuContent
        {...callbacks}
        relatedDatabaseId='database-a'
        selectedView={{ view_id: 'view-a', name: 'Database A' } as View}
      />
    );

    await waitFor(() => expect(mockDatabaseContext.createRow).toHaveBeenCalledWith('view-a_rows_row-1'));

    rendered.rerender(
      <RelationCellMenuContent
        {...callbacks}
        relatedDatabaseId='database-b'
        selectedView={{ view_id: 'view-b', name: 'Database B' } as View}
      />
    );

    await waitFor(() => expect(screen.getByText('Database B row')).toBeTruthy());

    await act(async () => {
      delayedARow.resolve(rowADoc);
      await delayedARow.promise;
    });

    expect(screen.queryByText('Database A row')).toBeNull();
    expect(screen.getByText('Database B row')).toBeTruthy();
  });

  it('preserves the query when catalog metadata resolves another view of the same database', async () => {
    mockDatabaseContext.loadView.mockImplementation(async (viewId: string) =>
      createTargetDoc([], viewId, viewId === 'another-view' ? 'another-database' : DATABASE_ID)
    );
    const callbacks = {
      onAddRelationRowId: jest.fn(),
      onRemoveRelationRowId: jest.fn(),
    };
    const rendered = render(
      <RelationCellMenuContent
        {...callbacks}
        relatedDatabaseId={DATABASE_ID}
        selectedView={{ view_id: VIEW_ID, name: 'Tasks' } as View}
      />
    );

    fireEvent.change(screen.getByPlaceholderText('searchLabel'), { target: { value: 'Mango' } });
    await screen.findByTestId('relation-create-and-link');

    rendered.rerender(
      <RelationCellMenuContent
        {...callbacks}
        relatedDatabaseId={DATABASE_ID}
        selectedView={{ view_id: 'container-view', name: 'Tasks' } as View}
      />
    );

    expect(screen.getByPlaceholderText<HTMLInputElement>('searchLabel').value).toBe('Mango');
    await screen.findByTestId('relation-create-and-link');

    rendered.rerender(
      <RelationCellMenuContent
        {...callbacks}
        relatedDatabaseId='another-database'
        selectedView={{ view_id: 'another-view', name: 'Other tasks' } as View}
      />
    );

    await screen.findByText(NO_RESULT);
    expect(screen.getByPlaceholderText<HTMLInputElement>('searchLabel').value).toBe('');
    expect(screen.queryByTestId('relation-create-and-link')).toBeNull();
  });

  it('settles an unreadable row on the empty-name wording instead of pulsing forever', async () => {
    mockDatabaseContext.loadView.mockResolvedValue(createTargetDoc(['row-1', 'row-2']));
    mockDatabaseContext.createRow.mockImplementation((rowKey: string) =>
      rowIdFromKey(rowKey) === 'row-1'
        ? Promise.reject(new Error('row unavailable'))
        : Promise.resolve(createTitledRowDoc('row-2', 'TSK-002'))
    );

    renderPicker();

    // The failure must not strand the rows queued behind it either.
    await waitFor(() => expect(screen.getByText('TSK-002')).toBeTruthy());
    expect(screen.getByText(UNTITLED)).toBeTruthy();
    expect(skeletons()).toHaveLength(0);
  });

  it('places an already-linked row under a placeholder too, until its title arrives', async () => {
    mockDatabaseContext.loadView.mockResolvedValue(createTargetDoc(['row-1']));

    const linked = deferred<YDoc>();

    mockDatabaseContext.createRow.mockReturnValue(linked.promise);

    renderPicker(['row-1']);

    await waitFor(() => expect(skeletons()).toHaveLength(1));

    linked.resolve(createTitledRowDoc('row-1', 'TSK-001'));

    await waitFor(() => expect(screen.getByText('TSK-001')).toBeTruthy());
    expect(skeletons()).toHaveLength(0);
  });

  it('never places a deleted row under a placeholder — its wording is already final', async () => {
    // row-1 is linked by the cell but gone from the target database, so no doc will ever arrive.
    mockDatabaseContext.loadView.mockResolvedValue(createTargetDoc(['row-2']));
    mockDatabaseContext.createRow.mockImplementation((rowKey: string) =>
      Promise.resolve(createTitledRowDoc(rowIdFromKey(rowKey), 'TSK-002'))
    );

    renderPicker(['row-1']);

    await waitFor(() => expect(screen.getByText(DELETED)).toBeTruthy());
    expect(skeletons()).toHaveLength(0);
  });

  it('picks up the row list when the target database syncs in after loadView resolves', async () => {
    // `loadView` hands back the doc as soon as it exists locally — reading it once left the
    // picker stuck on "no result" until it was closed and reopened.
    const doc = createEmptyDoc();

    mockDatabaseContext.loadView.mockResolvedValue(doc);
    mockDatabaseContext.createRow.mockImplementation((rowKey: string) =>
      Promise.resolve(createTitledRowDoc(rowIdFromKey(rowKey), 'TSK-001'))
    );

    renderPicker();

    await waitFor(() => expect(mockDatabaseContext.loadView).toHaveBeenCalled());
    // Nothing has synced yet, so the picker may not conclude the database is empty.
    expect(screen.queryByText(NO_RESULT)).toBeNull();

    act(() => {
      syncDatabaseInto(doc, ['row-1']);
    });

    await waitFor(() => expect(screen.getByText('TSK-001')).toBeTruthy());
    expect(screen.queryByText(NO_RESULT)).toBeNull();
  });

  it('refreshes a row title that syncs in after its row doc resolves', async () => {
    mockDatabaseContext.loadView.mockResolvedValue(createTargetDoc(['row-1']));

    const rowDoc = createTitledRowDoc('row-1', '');

    mockDatabaseContext.createRow.mockResolvedValue(rowDoc);

    renderPicker();

    await waitFor(() => expect(screen.getByText(UNTITLED)).toBeTruthy());

    const row = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;

    act(() => {
      rowDoc.transact(() => {
        row.get(YjsDatabaseKey.cells)?.get(PRIMARY_FIELD_ID)?.set(YjsDatabaseKey.data, 'TSK-001');
      });
    });

    await waitFor(() => expect(screen.getByText('TSK-001')).toBeTruthy());
  });

  it('lists the database rows when the relation points at a view the database does not register', async () => {
    // A relation can name the database's container page rather than one of its inner views. Rows
    // belong to the database, so keying strictly off the named view rendered an empty panel with
    // no explanation.
    mockDatabaseContext.loadView.mockResolvedValue(createTargetDoc(['row-1']));
    mockDatabaseContext.createRow.mockImplementation((rowKey: string) =>
      Promise.resolve(createTitledRowDoc(rowIdFromKey(rowKey), 'TSK-001'))
    );

    render(
      <RelationCellMenuContent
        relationRowIds={[]}
        selectedView={{ view_id: 'container-view', name: 'Tasks' } as View}
        relatedDatabaseId={DATABASE_ID}
        onAddRelationRowId={jest.fn()}
        onRemoveRelationRowId={jest.fn()}
      />
    );

    await waitFor(() => expect(screen.getByText('TSK-001')).toBeTruthy());
  });

  it('creates through the container child, shows progress, and links only after atomic publication', async () => {
    const target = createTargetDoc([]);
    const commit = deferred<string>();
    const onAddRelationRowId = jest.fn();
    let intent!: CloudRowCreationIntent;

    mockDatabaseContext.loadView.mockResolvedValue(target);
    mockDatabaseContext.loadViewMeta.mockResolvedValue({
      view_id: 'container-view',
      extra: { is_database_container: true, database_id: DATABASE_ID },
      children: [{ view_id: VIEW_ID }],
    });
    mockDatabaseContext.createRow.mockImplementation(async (key: string) =>
      createTitledRowDoc(rowIdFromKey(key), 'Mango')
    );
    jest.mocked(createCloudRow).mockImplementation(async (request) => {
      intent = request;
      await commit.promise;
      return request.rowId;
    });
    render(
      <RelationCellMenuContent
        relationRowIds={[]}
        selectedView={{ view_id: 'container-view', name: 'Tasks' } as View}
        relatedDatabaseId={DATABASE_ID}
        onAddRelationRowId={onAddRelationRowId}
        onRemoveRelationRowId={jest.fn()}
      />
    );
    await screen.findByText(NO_RESULT);
    const search = screen.getByPlaceholderText('searchLabel');

    fireEvent.change(search, { target: { value: 'Mango' } });
    const create = await screen.findByTestId('relation-create-and-link');

    fireEvent.click(create);
    fireEvent.click(create);
    await waitFor(() => expect(createCloudRow).toHaveBeenCalledTimes(1));
    expect(create.getAttribute('aria-busy')).toBe('true');
    expect(create.hasAttribute('disabled')).toBe(true);
    expect(onAddRelationRowId).not.toHaveBeenCalled();
    expect(mockDatabaseContext.createRow).not.toHaveBeenCalled();
    expect(intent.sourceViewId).toBe(VIEW_ID);
    await act(async () => {
      commit.resolve(intent.rowId);
    });
    await waitFor(() => expect(onAddRelationRowId).toHaveBeenCalledWith(intent.rowId));
    expect((search as HTMLInputElement).value).toBe('');
  });

  it('keeps the relation search text after an atomic creation refusal and permits retry', async () => {
    mockDatabaseContext.loadView.mockResolvedValue(createTargetDoc([]));
    jest.mocked(createCloudRow).mockRejectedValueOnce(new Error('offline'));
    const onAddRelationRowId = jest.fn();

    render(
      <RelationCellMenuContent
        relationRowIds={[]}
        selectedView={{ view_id: VIEW_ID, name: 'Tasks' } as View}
        relatedDatabaseId={DATABASE_ID}
        onAddRelationRowId={onAddRelationRowId}
        onRemoveRelationRowId={jest.fn()}
      />
    );
    await screen.findByText(NO_RESULT);
    const search = screen.getByPlaceholderText('searchLabel');

    fireEvent.change(search, { target: { value: 'Mango' } });
    const create = await screen.findByTestId('relation-create-and-link');

    fireEvent.click(create);
    await waitFor(() => expect(create.getAttribute('aria-busy')).toBe('false'));
    expect(create.hasAttribute('disabled')).toBe(false);
    expect((search as HTMLInputElement).value).toBe('Mango');
    expect(onAddRelationRowId).not.toHaveBeenCalled();
    expect(createCloudRow).toHaveBeenCalledTimes(1);
  });

  it('does not claim "no result" while the row list is still in flight', async () => {
    const view = deferred<YDoc>();

    mockDatabaseContext.loadView.mockReturnValue(view.promise);
    mockDatabaseContext.createRow.mockImplementation(() => new Promise<YDoc>(() => undefined));

    renderPicker();

    // An empty picker mid-load is "nothing yet", not "nothing matched".
    await waitFor(() => expect(mockDatabaseContext.loadView).toHaveBeenCalled());
    expect(screen.queryByText(NO_RESULT)).toBeNull();

    view.resolve(createTargetDoc([]));

    await waitFor(() => expect(screen.getByText(NO_RESULT)).toBeTruthy());
  });

  it('shows a centered loading indicator while the relation row list is in flight', async () => {
    const view = deferred<YDoc>();

    mockDatabaseContext.loadView.mockReturnValue(view.promise);

    renderPicker();

    await waitFor(() => expect(mockDatabaseContext.loadView).toHaveBeenCalled());

    expect(screen.getByRole('status', { name: ROWS_LOADING })).toBeTruthy();

    view.resolve(createTargetDoc([]));

    await waitFor(() => expect(screen.queryByRole('status', { name: ROWS_LOADING })).toBeNull());
    expect(screen.getByText(NO_RESULT)).toBeTruthy();
  });
});
