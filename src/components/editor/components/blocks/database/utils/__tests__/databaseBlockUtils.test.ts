import { View, ViewLayout } from '@/application/types';

import {
  addViewId,
  createDatabaseNodeData,
  getLegacyTabIds,
  hasLegacyTabMembership,
  removeViewId,
  replaceViewIds,
  serializeDatabaseNodeData,
} from '../databaseBlockUtils';

describe('database block view ID compatibility', () => {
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
