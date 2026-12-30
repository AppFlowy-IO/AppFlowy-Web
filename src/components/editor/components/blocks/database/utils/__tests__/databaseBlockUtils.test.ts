import { View, ViewLayout } from '@/application/types';

import {
  addViewId,
  createDatabaseNodeData,
  createLoadingDatabaseNodeData,
  detachLinkedSource,
  getLegacyTabIds,
  getLinkedSources,
  hasLegacyTabMembership,
  isLoadingDatabaseBlock,
  removeViewId,
  replaceViewIds,
  serializeDatabaseNodeData,
} from '../databaseBlockUtils';

describe('database block view ID compatibility', () => {
  it('ignores malformed, duplicate and cross-bound database references', () => {
    const tasks = { database_id: 'tasks', view_ids: ['board', 'list'] };

    expect(getLinkedSources({
      database_id: 'projects',
      view_ids: ['grid'],
      linked_sources: [
        { database_id: 'projects', view_ids: ['extra'] },
        { database_id: 'other', view_ids: ['grid'] },
        { database_id: 'other', view_ids: [] },
        tasks,
        { database_id: 'tasks', view_ids: ['calendar'] },
        { database_id: 'other', view_ids: ['board'] },
        { database_id: 'invalid', view_ids: [null as unknown as string] },
      ],
    })).toEqual([tasks]);
  });

  it('detaches only the confirmed source and restores the original single-source format', () => {
    const tasks = { database_id: 'tasks', view_ids: ['board', 'list'] };
    const bugs = { database_id: 'bugs', view_ids: ['triage'] };
    const primary = { database_id: 'projects', parent_id: 'page', view_id: 'legacy', view_ids: ['grid', 'calendar'] };
    const data = { ...primary, linked_sources: [bugs, tasks] };

    expect(detachLinkedSource(data, { ...tasks })).toEqual({ ...primary, linked_sources: [bugs] });
    expect(detachLinkedSource({ ...primary, linked_sources: [tasks] }, tasks)).toStrictEqual(primary);
    expect(data.linked_sources).toEqual([bugs, tasks]);
  });

  it('refuses a stale confirmation, primary source, or malformed sibling', () => {
    const tasks = { database_id: 'tasks', view_ids: ['board'] };
    const data = { database_id: 'projects', view_ids: ['grid'], linked_sources: [tasks] };

    expect(detachLinkedSource(data, { ...tasks, view_ids: ['other'] })).toBeNull();
    expect(detachLinkedSource(data, { ...tasks, view_ids: ['board', 'list'] })).toBeNull();
    expect(detachLinkedSource(data, { database_id: 'projects', view_ids: ['grid'] })).toBeNull();
    expect(detachLinkedSource({ ...data, linked_sources: [tasks, tasks] }, tasks)).toBeNull();
  });

  it('inherits tabs only when the block has a primary ID and no explicit list', () => {
    expect(hasLegacyTabMembership({ view_id: 'first' })).toBe(true);
    expect(hasLegacyTabMembership({})).toBe(false);
    expect(hasLegacyTabMembership({ view_id: 'first', view_ids: [] })).toBe(false);
    expect(hasLegacyTabMembership({ view_id: 'first', view_ids: ['first'] })).toBe(false);
  });

  it('keeps direct tabs of the same database in Folder order', () => {
    function view(viewId: string, overrides: Partial<View> = {}): View {
      return {
        view_id: viewId, parent_view_id: 'first', name: viewId, layout: ViewLayout.Grid,
        extra: null, children: [], icon: null, is_private: false, is_published: false, ...overrides,
      };
    }

    const primary = view('first', {
      children: [
        view('legacy-board', { layout: ViewLayout.Board }),
        view('other-database', { extra: { database_id: 'elsewhere' } }),
        view('document', { layout: ViewLayout.Document }),
        view('widget', { extra: { dashboard_owner: 'dashboard' } }),
        view('wrapper', { has_children: true, extra: { is_database_container: true, embedded: true } }),
        view('outside', { parent_view_id: 'another-parent' }),
        view('embedded-grid', { extra: { database_id: 'database', embedded: true, is_database_container: true } }),
        view('legacy-board'),
      ],
    });

    expect(getLegacyTabIds(primary, 'database')).toEqual(['first', 'legacy-board', 'embedded-grid']);
  });

  it('creates the canonical cross-client payload with both ID representations', () => {
    expect(
      createDatabaseNodeData({
        parentId: 'document-id',
        viewIds: ['list-view', 'list-view', 'board-view'],
        databaseId: 'database-id',
      })
    ).toEqual({
      parent_id: 'document-id',
      view_ids: ['list-view', 'board-view'],
      view_id: 'list-view',
      database_id: 'database-id',
    });
  });

  it('keeps the legacy primary view ID synchronized while adding and removing views', () => {
    const initial = createDatabaseNodeData({ parentId: 'document-id', viewIds: ['list-view'] });
    const added = addViewId(initial, 'board-view');

    expect(added).toMatchObject({
      view_ids: ['list-view', 'board-view'],
      view_id: 'list-view',
    });

    const promoted = removeViewId(added, 'list-view');

    expect(promoted).toMatchObject({
      view_ids: ['board-view'],
      view_id: 'board-view',
    });

    const empty = removeViewId(promoted, 'board-view');

    expect(empty.view_ids).toEqual([]);
    expect(empty.view_id).toBeUndefined();
    expect(serializeDatabaseNodeData(empty)).not.toContain('"view_id":');
  });

  it('persists the exact callback order when a duplicate is inserted before its source', () => {
    const initial = createDatabaseNodeData({
      parentId: 'document-id',
      viewIds: ['source-view', 'board-view'],
    });

    expect(replaceViewIds(initial, ['duplicated-view', 'source-view', 'board-view', 'source-view'])).toMatchObject({
      view_ids: ['duplicated-view', 'source-view', 'board-view'],
      view_id: 'duplicated-view',
    });
  });

  it('does not erase durable view IDs when the runtime tab projection is temporarily empty', () => {
    const initial = createDatabaseNodeData({
      parentId: 'document-id',
      viewIds: ['linked-view'],
      databaseId: 'database-id',
    });

    expect(replaceViewIds(initial, [])).toBe(initial);
  });

  it('can backfill a recovered view ID into a previously empty block', () => {
    expect(
      replaceViewIds(
        {
          parent_id: 'document-id',
          database_id: 'database-id',
          view_ids: [],
        },
        ['linked-view']
      )
    ).toMatchObject({
      view_ids: ['linked-view'],
      view_id: 'linked-view',
    });
  });
});

describe('a database block whose view is still being made', () => {
  it('is saved as desktop saves its own loading block', () => {
    const loading = createLoadingDatabaseNodeData('document-id');

    // Desktop reads `is_loading`; a view or a database id would make either client look for a view.
    expect(loading).toEqual({ parent_id: 'document-id', is_loading: true });
    expect(serializeDatabaseNodeData(loading)).toBe('{"parent_id":"document-id","is_loading":true}');
    expect(hasLegacyTabMembership(loading)).toBe(false);
  });

  it('is loading only while it says so', () => {
    expect(isLoadingDatabaseBlock(createLoadingDatabaseNodeData('document-id'))).toBe(true);
    // Desktop ends the loading with `false`; the web replaces the data.
    expect(isLoadingDatabaseBlock({ parent_id: 'document-id', is_loading: false, view_ids: ['view'] })).toBe(false);
    expect(isLoadingDatabaseBlock(createDatabaseNodeData({ parentId: 'document-id', viewIds: ['view'] }))).toBe(false);
  });
});
