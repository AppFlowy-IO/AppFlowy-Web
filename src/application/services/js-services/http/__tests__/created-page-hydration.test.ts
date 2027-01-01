import { waitFor } from '@testing-library/react';
import i18next from 'i18next';
import * as Y from 'yjs';

import { atomicRead, AtomicCreationOwner } from '@/application/atomic-creation';
import { decodeCreatedRowCollab } from '@/application/database-yjs/creation/encoded-collab';
import { readDashboardLayoutSetting } from '@/application/database-yjs/dashboard-layout';
import { wasDashboardCreatedThisSession, resetDashboardSessionForTests } from '@/application/database-yjs/dashboard-session';
import { FieldType } from '@/application/database-yjs/database.type';
import { captureDatabaseStorageFence, getCachedProviderDoc, openCollabDBWithProvider, openRowCollabDBWithProvider, publishWithDatabaseStorageFence } from '@/application/db';
import { DatabaseViewLayout, Types, View, ViewLayout, YDatabase, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

import { collabFullSyncBatch, readCollabStates, CollabFullSyncBatchResult } from '../collab-api';
import { verifyCreatedPage } from '../created-page-hydration';
import { prepareDefaultPage } from '../page-default-creation';

// resetAllMocks clears the shared nanoid mock. The seed must have distinct field IDs.
jest.unmock('nanoid');
jest.mock('@/application/atomic-creation', () => ({ atomicRead: jest.fn() }));
jest.mock('../collab-api', () => ({ collabFullSyncBatch: jest.fn(), readCollabStates: jest.fn() }));
jest.mock('@/application/db', () => ({ captureDatabaseStorageFence: jest.fn(), getCachedProviderDoc: jest.fn(), openCollabDBWithProvider: jest.fn(),
  openRowCollabDBWithProvider: jest.fn(), publishWithDatabaseStorageFence: jest.fn() }));
jest.mock('@/application/services/js-services/cache', () => ({ getCachedRowDoc: jest.fn() }));

const owner: AtomicCreationOwner = { workspaceId: 'workspace', userId: 'user', serverUrl: 'https://test', assertCurrent: jest.fn() };
const parent = (extra: Partial<View> = {}): View => ({ view_id: 'parent', name: '', layout: ViewLayout.Document,
  is_space: true, extra: null, children: [], icon: null, is_private: false, is_published: false, ...extra });
const ids = () => { let id = 0; return () => `identity-${++id}`; };
const documents: Y.Doc[] = [];
function doc(id: string): YDoc { const value = new Y.Doc({ guid: id }) as YDoc; documents.push(value); return value; }
function result(value: YDoc, collabType: Types): CollabFullSyncBatchResult {
  return { objectId: value.guid, collabType, collabVersion: value.version,
    missingUpdate: Y.encodeStateAsUpdate(value), serverStateVector: Y.encodeStateVector(value) };
}
function databasePage(layout = ViewLayout.Grid) {
  const prepared = prepareDefaultPage('workspace', parent(), { layout, name: 'Database' }, ids(), 'Asia/Shanghai');

  if (prepared.kind !== 'database') throw new Error('Expected Database');
  const expected = prepared.request.database;
  const remote = doc(expected.database_id);
  const database = new Y.Map<unknown>();
  const views = new Y.Map<Y.Map<unknown>>();
  const mounted = [expected.view_id, ...(expected.responses_view_id ? [expected.responses_view_id] : [])];
  const orders = new Y.Array<unknown>();

  database.set('id', expected.database_id);
  database.set('fields', new Y.Map([['primary', new Y.Map([['is_primary', true]])]]));
  database.set('views', views);
  database.set('metas', new Y.Map([['iid', 'inline']]));
  views.set('inline', new Y.Map<unknown>([['id', 'inline'], ['database_id', expected.database_id], ['row_orders', orders]]));
  for (const [index, id] of mounted.entries()) views.set(id, new Y.Map<unknown>([
    ['id', id], ['database_id', expected.database_id], ['layout', index ? 0 : expected.layout], ['row_orders', new Y.Array()],
  ]));
  remote.getMap(YjsEditorKey.data_section).set('database', database);
  const folder = parent({ view_id: prepared.request.container_id,
    extra: { is_database_container: true, database_id: expected.database_id },
    children: mounted.map((view_id, index) => parent({ view_id, layout: index ? ViewLayout.Grid : layout,
      extra: { database_id: expected.database_id } })) });
  const rows: YDoc[] = [];
  const addRow = (id: string, deleted = false) => {
    orders.push([{ id, is_deleted: deleted }]);
    if (deleted) return;
    const row = doc(id);

    row.getMap(YjsEditorKey.data_section).set('data', new Y.Map<unknown>([
      ['id', id], ['database_id', expected.database_id], ['cells', new Y.Map()],
    ]));
    row.getMap(YjsEditorKey.data_section).set('meta', new Y.Map());
    rows.push(row);
    return row;
  };

  return { prepared, folder, remote, database, views, orders, rows, addRow };
}
function documentPage() {
  const prepared = prepareDefaultPage('workspace', parent(), { layout: ViewLayout.Document }, ids());

  if (prepared.kind !== 'document') throw new Error('Expected Document');
  const remote = doc(prepared.request.view_id);
  const blocks = new Y.Map<unknown>();
  const body = new Y.Map<unknown>([['page_id', 'server-root'], ['blocks', blocks]]);
  const children = new Y.Map<unknown>([['root-children', new Y.Array()], ['paragraph-children', new Y.Array()]]);
  const texts = new Y.Map<unknown>([['paragraph-text', new Y.Text()]]);

  body.set('meta', new Y.Map<unknown>([['children_map', children], ['text_map', texts]]));
  blocks.set('server-root', new Y.Map<unknown>([['id', 'server-root'], ['ty', 'page'], ['parent', ''], ['children', 'root-children']]));
  blocks.set('paragraph', new Y.Map<unknown>([['id', 'paragraph'], ['ty', 'paragraph'], ['parent', 'server-root'],
    ['children', 'paragraph-children'], ['external_type', 'text'], ['external_id', 'paragraph-text']]));
  remote.getMap(YjsEditorKey.data_section).set('document', body);
  (children.get('root-children') as Y.Array<unknown>).push(['paragraph']);
  return { prepared, folder: parent({ view_id: prepared.request.view_id }), remote, blocks, children, texts, rows: [] };
}
let providers: Map<string, { doc: YDoc; provider: { set: jest.Mock } }>;
function serve(fixture: { folder: View; remote: YDoc; rows: YDoc[] }) {
  jest.mocked(atomicRead).mockImplementation(async (_owner, url) =>
    url.endsWith('restore-state') ? { database_restore_id: null, version: null } as never : fixture.folder as never);
  jest.mocked(readCollabStates).mockImplementation(async (_workspace, items) => items.map((item) => {
    const current = item.collabType === Types.DatabaseRow ? fixture.rows.find((row) => row.guid === item.objectId) : fixture.remote;

    if (!current) throw new Error('Current row missing');
    return result(current, item.collabType);
  }));
}
beforeEach(() => {
  jest.resetAllMocks();
  localStorage.clear();
  providers = new Map();
  jest.mocked(getCachedProviderDoc).mockImplementation((id) => providers.get(id)?.doc);
  jest.mocked(captureDatabaseStorageFence).mockImplementation(async (databaseId) => ({ databaseId, epoch: null, cacheEpoch: null }));
  jest.mocked(publishWithDatabaseStorageFence).mockImplementation(async (_fence, publish) => { publish(); return true; });
  const open = async (id: string) => {
    if (!providers.has(id)) providers.set(id, { doc: doc(id), provider: { set: jest.fn(async () => {}) } });
    return providers.get(id) as never;
  };

  jest.mocked(openCollabDBWithProvider).mockImplementation(open);
  jest.mocked(openRowCollabDBWithProvider).mockImplementation(open);
});
afterEach(() => { documents.splice(0).forEach((document) => document.destroy()); });

it('publishes a meeting source only when the folder confirms its requested preset', async () => {
  const fixture = databasePage();
  const prepared = prepareDefaultPage('workspace', parent(), {
    layout: ViewLayout.Grid, database_kind: 'meeting', name: 'Database',
  }, ids());

  if (prepared.kind !== 'database') throw new Error('Expected Database');
  serve(fixture);
  await expect(verifyCreatedPage(owner, prepared)).rejects.toThrow('missing its meeting source marker');
  expect(providers.size).toBe(0);
  fixture.folder.extra = { ...fixture.folder.extra, database_kind: 'meeting' };
  await expect(verifyCreatedPage(owner, prepared)).resolves.toEqual({
    view_id: prepared.request.database.view_id, database_id: prepared.request.database.database_id,
  });
  expect(openRowCollabDBWithProvider).not.toHaveBeenCalled();
});

it('hydrates the canonical Document whose server block root differs from the collab ID', async () => {
  const fixture = documentPage();

  serve(fixture);
  await expect(verifyCreatedPage(owner, fixture.prepared)).resolves.toEqual({ view_id: fixture.remote.guid });
  expect(providers.get(fixture.remote.guid)!.doc.getMap(YjsEditorKey.data_section).toJSON()).toEqual(fixture.remote.getMap(YjsEditorKey.data_section).toJSON());
  expect(readCollabStates).toHaveBeenCalledTimes(1);
  expect(readCollabStates).toHaveBeenCalledWith('workspace', [expect.objectContaining({
    objectId: fixture.remote.guid, collabType: Types.Document,
  })], expect.objectContaining({ atomicCreationOwner: owner }));
});

it.each(['root', 'child', 'text'])('rejects an incomplete current Document %s before touching canonical caches', async (part) => {
  const fixture = documentPage();

  if (part === 'root') fixture.blocks.delete('server-root');
  if (part === 'child') fixture.blocks.delete('paragraph');
  if (part === 'text') fixture.texts.delete('paragraph-text');
  serve(fixture);
  await expect(verifyCreatedPage(owner, fixture.prepared)).rejects.toThrow();
  expect(openCollabDBWithProvider).not.toHaveBeenCalled();
});

describe('Dashboard page creation', () => {
  afterEach(resetDashboardSessionForTests);

  function dashboardPage(space: boolean, is_embedded?: boolean) {
    const prepared = prepareDefaultPage('workspace', parent({ is_space: space }), {
      layout: ViewLayout.Dashboard, name: 'Metrics', is_embedded,
    });

    if (prepared.kind !== 'database-page') throw new Error('Expected an authored page');
    const { database, database_id, views, container_id } = prepared.request;
    const decode = (id: string, seed: string) => {
      const remote = doc(id);

      Y.applyUpdate(remote, decodeCreatedRowCollab(seed).state);
      return remote;
    };
    const remote = decode(database_id, database);
    const rows = prepared.request.rows.map((row) => decode(row.row_id, row.collab));
    const folder = parent({
      view_id: container_id, layout: ViewLayout.Dashboard, extra: { is_database_container: true, database_id },
      children: views.map((view) => parent({ ...view, extra: { database_id } })),
    });

    serve({ folder, remote, rows });
    return { prepared, folder, database: remote.getMap('data').get('database') as YDatabase };
  }

  it.each([
    [true, undefined, false],
    [false, undefined, true],
    [false, false, false],
  ])('hydrates a Dashboard and Grid together (space %s, embedded override %s)', async (space, override, embedded) => {
    const { prepared, database } = dashboardPage(Boolean(space), override);
    const { request } = prepared;
    const [dashboard, grid] = request.views;
    const views = database.get(YjsDatabaseKey.views);

    expect(request).not.toHaveProperty('schema_version');
    expect(request.is_embedded).toBe(embedded);
    expect(request.views.map((v) => v.layout)).toEqual([ViewLayout.Dashboard, ViewLayout.Grid]);
    expect(request.primary_view_id).toBe(dashboard.view_id);
    expect(request.rows).toHaveLength(3);
    expect(views.size).toBe(3);
    for (const tab of [dashboard, grid]) {
      const view = views.get(tab.view_id)!;

      expect(view.get(YjsDatabaseKey.layout)).toBe(tab === grid ? DatabaseViewLayout.Grid : DatabaseViewLayout.Dashboard);
      expect(view.toJSON()).toMatchObject({ embedded, row_orders: request.rows.map(({ row_id }) => ({ id: row_id })) });
    }

    expect(readDashboardLayoutSetting(database, dashboard.view_id)).toMatchObject({ rows: [], globalFilters: [] });
    await expect(verifyCreatedPage(owner, prepared)).resolves.toEqual({
      view_id: dashboard.view_id, view_ids: [dashboard.view_id, grid.view_id],
      database_id: request.database_id, container_view_id: request.container_id,
    });
    expect(wasDashboardCreatedThisSession(dashboard.view_id)).toBe(true);
    expect(wasDashboardCreatedThisSession(grid.view_id)).toBe(false);
  });

  it('retains the creator’s language on both tabs and the editable Grid fields', async () => {
    const translation = {
      dashboard: { menuName: '仪表盘' },
      grid: { menuName: '表格', defaultFields: { name: '名称', type: '类型', done: '完成' } },
    };

    await i18next.init({ lng: 'zh', resources: { zh: { translation } } });
    try {
      const { prepared, database } = dashboardPage(true);

      expect(prepared.request.views.map((view) => view.name)).toEqual(['仪表盘', '表格']);
      expect([...database.get(YjsDatabaseKey.fields).values()].map((field) => field.get(YjsDatabaseKey.name)))
        .toEqual(expect.arrayContaining(['名称', '类型', '完成']));
    } finally {
      await i18next.changeLanguage('en');
    }
  });

  it('does not activate a Dashboard while the data tab is missing', async () => {
    const { folder, prepared } = dashboardPage(false);

    folder.children.pop();
    await expect(verifyCreatedPage(owner, prepared)).rejects.toThrow('missing');
    expect(openCollabDBWithProvider).not.toHaveBeenCalled();
    expect(wasDashboardCreatedThisSession(prepared.selectedViewId)).toBe(false);
  });
});

describe('localized blank Grids', () => {
  function blankGrid() {
    const fixture = databasePage();
    const fields = fixture.database.get('fields') as Y.Map<Y.Map<unknown>>;

    fixture.prepared.gridFieldNames = { name: '名前', type: '種類', done: '完了' };
    fixture.prepared.request.database.initial_row_ids.forEach((id) => fixture.addRow(id));
    fields.get('primary')!.set('name', 'Name');
    fields.get('primary')!.set('ty', FieldType.RichText);
    fields.set('type', new Y.Map<unknown>([['name', 'Type'], ['ty', FieldType.SingleSelect]]));
    fields.set('done', new Y.Map<unknown>([['name', 'Done'], ['ty', FieldType.Checkbox]]));
    serve(fixture);
    return { ...fixture, fields };
  }

  it('syncs the creator’s labels once and reuses them on recovery', async () => {
    const { prepared, remote, fields } = blankGrid();

    jest.mocked(collabFullSyncBatch).mockImplementation(async (_workspace, [item]) => {
      expect(providers.size).toBe(0);
      const before = result(remote, Types.Database);

      Y.applyUpdate(remote, item.docState);
      return [before];
    });
    await verifyCreatedPage(owner, prepared);
    expect(readCollabStates).toHaveBeenCalledTimes(3);
    expect(Array.from(fields.values(), (field) => field.get('name'))).toEqual(['名前', '種類', '完了']);
    await verifyCreatedPage(owner, prepared);
    expect(collabFullSyncBatch).toHaveBeenCalledTimes(1);
    expect(collabFullSyncBatch).toHaveBeenCalledWith('workspace', [expect.objectContaining({
      objectId: remote.guid, collabType: Types.Database, databaseRestoreId: '00000000-0000-0000-0000-000000000000',
    })], expect.objectContaining({ atomicCreationOwner: owner }));
  });

  it.each(['name', 'rows', 'type', 'writer'])('leaves a changed Grid alone on retry (%s)', async (change) => {
    const { prepared, fields, addRow, remote } = blankGrid();

    if (change === 'name') fields.get('primary')!.set('name', 'Project title');
    if (change === 'rows') addRow('extra-row');
    if (change === 'type') fields.get('type')!.set('ty', FieldType.Number);
    if (change === 'writer') {
      const other = doc(remote.guid);

      Y.applyUpdate(other, Y.encodeStateAsUpdate(remote));
      other.getMap(YjsEditorKey.data_section).set('custom', true);
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(other));
    }
    await verifyCreatedPage(owner, prepared);
    expect(collabFullSyncBatch).not.toHaveBeenCalled();
  });

  it('requires proof of the write before publishing a localized Grid', async () => {
    const { prepared, remote } = blankGrid();

    jest.mocked(collabFullSyncBatch).mockResolvedValue([{ ...result(remote, Types.Database), error: 'write denied' }]);
    await expect(verifyCreatedPage(owner, prepared)).rejects.toThrow('not acknowledged');
    expect(openCollabDBWithProvider).not.toHaveBeenCalled();
  });
});

it('requires the Form Responses companion in Folder and content', async () => {
  const fixture = databasePage(ViewLayout.Form);

  serve(fixture);
  await expect(verifyCreatedPage(owner, fixture.prepared)).resolves.toMatchObject({ database_id: fixture.remote.guid });
  fixture.folder.children.pop();
  await expect(verifyCreatedPage(owner, fixture.prepared)).rejects.toThrow('missing');
});

it('reads active canonical rows in one batch, excluding deleted original seeds and recovering new rows', async () => {
  const fixture = databasePage();

  fixture.addRow(fixture.prepared.request.database.initial_row_ids[0], true);
  fixture.addRow('new-current-row');
  fixture.addRow('another-current-row');
  serve(fixture);
  await expect(verifyCreatedPage(owner, fixture.prepared)).resolves.toMatchObject({ database_id: fixture.remote.guid });
  expect(readCollabStates).toHaveBeenCalledTimes(2);
  expect(providers.get(fixture.remote.guid)!.doc.databaseRestoreId).toBeUndefined();
  expect(jest.mocked(readCollabStates).mock.calls[1][1].map((item) => item.objectId)).toEqual(['new-current-row', 'another-current-row']);
  expect(openRowCollabDBWithProvider).toHaveBeenCalledTimes(2);
  expect(providers.get('new-current-row')!.doc.getMap(YjsEditorKey.data_section).toJSON()).toEqual(fixture.rows[0].getMap(YjsEditorKey.data_section).toJSON());
});

it('rejects a missing canonical active row even if the selected view happens to have no row orders', async () => {
  const fixture = databasePage();

  fixture.orders.push([{ id: 'missing' }]);
  serve(fixture);
  await expect(verifyCreatedPage(owner, fixture.prepared)).rejects.toThrow('row missing');
  expect(openCollabDBWithProvider).not.toHaveBeenCalled();
});

it('opens row caches while the database cache is still loading', async () => {
  const fixture = databasePage();

  fixture.addRow('row');
  serve(fixture);
  const open = jest.mocked(openCollabDBWithProvider).getMockImplementation()!;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });

  jest.mocked(openCollabDBWithProvider).mockImplementation(async (...args) => {
    await held;
    return open(...args);
  });
  const pending = verifyCreatedPage(owner, fixture.prepared);

  try {
    await waitFor(() => expect(openRowCollabDBWithProvider).toHaveBeenCalledWith('row', { awaitSync: true }));
    expect(providers.get('row')!.doc.getMap(YjsEditorKey.data_section).size).toBe(0);
  } finally {
    release();
    await pending;
  }

  expect(providers.get('row')!.doc.getMap(YjsEditorKey.data_section).toJSON()).toEqual(fixture.rows[0].getMap(YjsEditorKey.data_section).toJSON());
});

it('rejects a current row owned by a different database', async () => {
  const fixture = databasePage();
  const row = fixture.addRow('row')!;

  row.getMap(YjsEditorKey.data_section).get('data').set('database_id', 'different');
  serve(fixture);
  await expect(verifyCreatedPage(owner, fixture.prepared)).rejects.toThrow('different owner');
});

it('preserves same-version local Document edits while merging current server bytes', async () => {
  const fixture = documentPage();

  serve(fixture);
  await verifyCreatedPage(owner, fixture.prepared);
  const cached = providers.get(fixture.remote.guid)!.doc;
  const cachedText = cached.getMap(YjsEditorKey.data_section).get('document').get('meta').get('text_map').get('paragraph-text') as Y.Text;

  cachedText.insert(0, 'unsent edit');
  await verifyCreatedPage(owner, fixture.prepared);
  expect(cachedText.toString()).toBe('unsent edit');
  expect(providers.get(fixture.remote.guid)!.doc).toBe(cached);
});

it('refuses a stale cache version without resetting or merging its local edits', async () => {
  const fixture = documentPage();

  serve(fixture);
  await verifyCreatedPage(owner, fixture.prepared);
  const cached = providers.get(fixture.remote.guid)!.doc;

  cached.version = 'stale';
  const before = Y.encodeStateAsUpdate(cached);

  await expect(verifyCreatedPage(owner, fixture.prepared)).rejects.toThrow('cache version differs');
  expect(Y.encodeStateAsUpdate(cached)).toEqual(before);
});

it('refuses a restore change between current content and provider publication', async () => {
  const fixture = databasePage();

  serve(fixture);
  let reads = 0;

  jest.mocked(atomicRead).mockImplementation(async (_owner, url) => url.endsWith('restore-state')
    ? { database_restore_id: reads++ ? 'new-restore' : null, version: null } as never : fixture.folder as never);
  await expect(verifyCreatedPage(owner, fixture.prepared)).rejects.toThrow('restore changed');
  expect(providers.get(fixture.remote.guid)!.doc.getMap(YjsEditorKey.data_section).size).toBe(0);
});

it('refuses storage generation changes at publication without mutating canonical content', async () => {
  const fixture = databasePage();

  serve(fixture);
  jest.mocked(publishWithDatabaseStorageFence).mockResolvedValue(false);
  await expect(verifyCreatedPage(owner, fixture.prepared)).rejects.toThrow('storage changed');
  expect(providers.get(fixture.remote.guid)!.doc.getMap(YjsEditorKey.data_section).size).toBe(0);
});

it('propagates current permission failure rather than activating a cached substitute', async () => {
  const fixture = documentPage();

  serve(fixture);
  jest.mocked(atomicRead).mockRejectedValue(new Error('permission revoked'));
  await expect(verifyCreatedPage(owner, fixture.prepared)).rejects.toThrow('permission revoked');
  expect(openCollabDBWithProvider).not.toHaveBeenCalled();
});

it('opens a recovered Database in its current restore namespace without resetting local edits', async () => {
  const fixture = databasePage();

  fixture.remote.version = 'current-version';
  serve(fixture);
  localStorage.setItem(`af_database_blob_epoch:${fixture.remote.guid}`, 'current-restore');
  jest.mocked(captureDatabaseStorageFence).mockResolvedValue({ databaseId: fixture.remote.guid, epoch: 'current-restore', cacheEpoch: 'current-restore' });
  jest.mocked(atomicRead).mockImplementation(async (_owner, url) => url.endsWith('restore-state')
    ? { database_restore_id: 'current-restore', version: 'current-version' } as never : fixture.folder as never);
  await verifyCreatedPage(owner, fixture.prepared);
  expect(openCollabDBWithProvider).toHaveBeenCalledWith(fixture.remote.guid, { awaitSync: true, databaseRestoreId: 'current-restore' });
  expect(providers.get(fixture.remote.guid)!.provider.set).toHaveBeenCalledWith(`${fixture.remote.guid}/version`, 'current-version');
  expect(providers.get(fixture.remote.guid)!.doc.version).toBe('current-version');
});

it('does not publish if the owner changes while version persistence is pending', async () => {
  const fixture = documentPage();

  fixture.remote.version = 'version';
  serve(fixture);
  jest.mocked(openCollabDBWithProvider).mockImplementation(async (id) => {
    const entry = { doc: doc(id), provider: { set: jest.fn(async () => {
      jest.mocked(owner.assertCurrent).mockImplementation(() => { throw new Error('owner replaced'); });
    }) } };

    providers.set(id, entry);
    return entry as never;
  });
  await expect(verifyCreatedPage(owner, fixture.prepared)).rejects.toThrow('owner replaced');
  expect(providers.get(fixture.remote.guid)!.doc.getMap(YjsEditorKey.data_section).size).toBe(0);
});

it('does not publish if storage rotates while version persistence is pending', async () => {
  const fixture = databasePage();

  fixture.remote.version = 'version';
  serve(fixture);
  jest.mocked(atomicRead).mockImplementation(async (_owner, url) => url.endsWith('restore-state')
    ? { database_restore_id: null, version: 'version' } as never : fixture.folder as never);
  jest.mocked(openCollabDBWithProvider).mockImplementation(async (id) => {
    const entry = { doc: doc(id), provider: { set: jest.fn(async () => {
      localStorage.setItem(`af_database_blob_epoch:${id}`, 'new-restore');
    }) } };

    providers.set(id, entry);
    return entry as never;
  });
  await expect(verifyCreatedPage(owner, fixture.prepared)).rejects.toThrow('storage changed');
  expect(providers.get(fixture.remote.guid)!.doc.getMap(YjsEditorKey.data_section).size).toBe(0);
});

it('refuses an empty cache carrying stale durable version metadata', async () => {
  const fixture = documentPage();

  serve(fixture);
  jest.mocked(openCollabDBWithProvider).mockImplementation(async (id) => {
    const empty = doc(id);

    empty.version = 'old-version';
    const entry = { doc: empty, provider: { set: jest.fn() } };

    providers.set(id, entry);
    return entry as never;
  });
  await expect(verifyCreatedPage(owner, fixture.prepared)).rejects.toThrow('cache version differs');
  expect(providers.get(fixture.remote.guid)!.doc.version).toBe('old-version');
  expect(providers.get(fixture.remote.guid)!.doc.getMap(YjsEditorKey.data_section).size).toBe(0);
});

it('rejects a root retired while its Row providers are still opening', async () => {
  const fixture = databasePage();

  fixture.addRow('row');
  serve(fixture);
  let retired: YDoc | undefined;

  jest.mocked(openRowCollabDBWithProvider).mockImplementation(async (id) => {
    retired = providers.get(fixture.remote.guid)!.doc;
    retired.destroy();
    providers.delete(fixture.remote.guid);
    const entry = { doc: doc(id), provider: { set: jest.fn() } };

    providers.set(id, entry);
    return entry as never;
  });
  await expect(verifyCreatedPage(owner, fixture.prepared)).rejects.toThrow('provider retired');
  expect(retired!.getMap(YjsEditorKey.data_section).size).toBe(0);
});
