import { expect } from '@jest/globals';
import * as Y from 'yjs';

import { ERROR_CODE } from '@/application/constants';
import { createDefaultDatabaseView } from '@/application/database-yjs/creation/create-default-view';
import { createOwnedDefaultDatabaseView, OwnedViewIntent } from '@/application/database-yjs/creation/create-owned-view';
import { DatabaseViewDocDeps } from '@/application/database-yjs/database-view-doc-ops';
import {
  DatabaseViewLayout,
  View,
  ViewLayout,
  YDatabaseView,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';

jest.mock('@/utils/runtime-config', () => ({ getConfigValue: (_key: string, fallback: string) => fallback }));
jest.mock('@/application/database-yjs/creation/create-default-view', () => ({ createDefaultDatabaseView: jest.fn() }));

const TASKS_DB = 'db:tasks';
const HOST_DB = 'db:host';
const createView = jest.mocked(createDefaultDatabaseView);
const container = (database_id: string, embedded = false) =>
  ({ is_database_container: true, database_id, embedded } as View['extra']);
const tab = { database_id: TASKS_DB } as View['extra'];
const linked = { database_id: TASKS_DB, embedded: true } as View['extra'];

/**
 * The database of `Tasks` has its views below the page `page:tasks`. The document `doc:notes` shows one more view
 * of it, `v:linked`. The dashboard `v:dash` is a tab of another database.
 */
function setup(viewIds = ['v:linked', 'v:tasks']) {
  const doc = new Y.Doc({ guid: TASKS_DB }) as unknown as YDoc;
  const database = new Y.Map<unknown>();
  const views = new Y.Map<YDatabaseView>();
  const folder = new Map<string, View>();
  const add = (view_id: string, parent_view_id: string, extra: View['extra'] = null, layout = ViewLayout.Grid) =>
    folder.set(view_id, { view_id, parent_view_id, name: view_id, icon: null, layout, extra, children: [] } as unknown as View);

  database.set(YjsDatabaseKey.id, TASKS_DB);
  database.set(YjsDatabaseKey.views, views);
  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  viewIds.forEach((viewId) => {
    const view = new Y.Map() as YDatabaseView;

    view.set(YjsDatabaseKey.embedded as never, viewId.startsWith('v:linked') as never);
    views.set(viewId, view);
  });
  add('space', 'workspace', { is_space: true }, ViewLayout.Document);
  add('page:tasks', 'space', container(TASKS_DB));
  add('v:tasks', 'page:tasks', tab);
  add('doc:notes', 'space', null, ViewLayout.Document);
  add('v:linked', 'doc:notes', linked);
  add('page:projects', 'space', container(HOST_DB));
  add('v:dash', 'page:projects', { database_id: HOST_DB } as View['extra'], ViewLayout.Dashboard);

  const loadViewMeta = jest.fn(async (viewId: string) => {
    const view = folder.get(viewId);

    if (!view) throw Object.assign(new Error('View not found'), { code: ERROR_CODE.RECORD_NOT_FOUND });
    return view;
  });
  const deps = { workspaceId: 'workspace', databaseDoc: doc, databasePageId: 'v:dash', loadViewMeta } as DatabaseViewDocDeps;
  const create = async (intent: Partial<OwnedViewIntent>) => {
    await createOwnedDefaultDatabaseView(deps, {
      anchorViewId: 'v:linked', databaseId: TASKS_DB, owner: 'v:dash', layout: DatabaseViewLayout.Grid, recoveryKey: 'key', ...intent,
    });
    const { parentViewId, embedded } = createView.mock.calls[0][0];

    return { parentViewId, embedded };
  };

  return { folder, add, loadViewMeta, create, copy: () => create({ sourceViewId: 'v:linked' }), addNew: () => create({}) };
}

/** The dashboard is shown in the document `doc:plan`. */
function linkDashboard({ add }: ReturnType<typeof setup>) {
  add('doc:plan', 'space', null, ViewLayout.Document);
  add('v:dash', 'doc:plan', { database_id: HOST_DB, embedded: true } as View['extra'], ViewLayout.Dashboard);
}

beforeEach(() => createView.mockReset().mockResolvedValue('v:new'));

describe('a view that is made from a view in a document', () => {
  const inPage = { parentViewId: 'page:tasks', embedded: false };

  it.each(['copy', 'addNew'] as const)('goes below the page of its database (%s)', async (how) => {
    expect(await setup()[how]()).toEqual(inPage);
  });

  it.each([false, true])('goes there too if an older app did not mark it (linked dashboard: %s)', async (isLinked) => {
    const fixture = setup();

    fixture.add('v:linked', 'doc:notes', tab);
    if (isLinked) linkDashboard(fixture);
    expect(await fixture.copy()).toEqual(inPage);
  });

  it('does not go below the page of another database, where one of its views lies', async () => {
    const { add, copy } = setup(['v:linked', 'v:misplaced', 'v:tasks']);

    add('v:misplaced', 'page:projects', tab);
    expect(await copy()).toEqual(inPage);
  });

  it('goes into the document of the dashboard if that one is linked as well', async () => {
    const fixture = setup();

    linkDashboard(fixture);
    expect(await fixture.copy()).toEqual({ parentViewId: 'doc:plan', embedded: true });
  });

  it('goes below the page of its database if it is new, also when the dashboard is linked', async () => {
    const fixture = setup();

    linkDashboard(fixture);
    expect(await fixture.addNew()).toEqual(inPage);
  });

  it('does not take the page of a database that was made in a document for a document', async () => {
    const { add, copy } = setup();

    add('page:projects', 'doc:notes', container(HOST_DB, true));
    add('v:dash', 'page:projects', { database_id: HOST_DB, embedded: true } as View['extra'], ViewLayout.Dashboard);
    expect(await copy()).toEqual(inPage);
  });

  it('goes below the page of its database if that page is in a document itself', async () => {
    const { add, copy } = setup();

    add('page:tasks', 'doc:home', container(TASKS_DB, true));
    add('v:tasks', 'page:tasks', linked);
    expect(await copy()).toEqual({ parentViewId: 'page:tasks', embedded: true });
  });

  it('goes below the first view of an older database, which has no other page', async () => {
    const { folder, add, copy } = setup();

    folder.delete('page:tasks');
    add('v:tasks', 'space', tab);
    expect(await copy()).toEqual({ parentViewId: 'v:tasks', embedded: false });
  });

  it('stays next to the view if nothing else of the database can be opened', async () => {
    const { folder, copy } = setup();

    folder.delete('v:tasks');
    expect(await copy()).toEqual({ parentViewId: 'doc:notes', embedded: true });
  });

  it('is not made while the page of its database cannot be looked up', async () => {
    const { loadViewMeta, copy } = setup();
    const load = loadViewMeta.getMockImplementation()!;

    loadViewMeta.mockImplementation(async (viewId) => {
      if (viewId === 'v:tasks') throw new Error('Network Error');
      return load(viewId);
    });
    await expect(copy()).rejects.toThrow('Network Error');
    expect(createView).not.toHaveBeenCalled();
  });

  it('asks the tabs of the database for the page, and not every document that shows it', async () => {
    const others = Array.from({ length: 20 }, (_, index) => `v:linked-${index}`);
    const { loadViewMeta, copy } = setup(['v:linked', ...others, 'v:tasks']);

    await copy();
    expect(loadViewMeta.mock.calls.length).toBeLessThan(10);
  });
});

it('puts the next view of a linked dashboard into its document', async () => {
  const fixture = setup(['v:dash', 'v:projects']);

  linkDashboard(fixture);
  fixture.add('v:projects', 'page:projects', { database_id: HOST_DB } as View['extra']);
  expect(await fixture.create({ anchorViewId: 'v:dash', databaseId: HOST_DB })).toEqual({
    parentViewId: 'doc:plan',
    embedded: true,
  });
});
