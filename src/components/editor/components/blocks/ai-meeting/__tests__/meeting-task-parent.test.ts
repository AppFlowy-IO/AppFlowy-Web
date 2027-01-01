import type { WorkspaceDatabaseViewItem, WorkspaceDatabaseWithViews } from '@/application/services/services.type';
import { AccessLevel, SpacePermission, type View, ViewLayout } from '@/application/types';

import { type MeetingTaskHome, suggestTaskParent } from '../meeting-task-parent';

const owner = '626259007224418305';
const view = (id: string, parent: string, patch: Partial<View> = {}): View => ({
  view_id: id, name: id, parent_view_id: parent, workspace_id: 'ws', layout: ViewLayout.Document,
  children: [], icon: null, extra: null, is_private: true, is_published: false, ...patch,
});
const space = view('home', 'ws', { is_space: true, created_by: owner });
const page = view('project', 'home');
const root = view('ws', '', { children: [view('other', 'ws', { is_space: true, name: 'home', created_by: owner }), space] });
const tab: WorkspaceDatabaseViewItem = {
  view_id: 'tab', layout: ViewLayout.Grid, name: 'Grid', is_container: false, embedded: false,
  icon: null, parent_view_id: 'container',
};
const container = { ...tab, view_id: 'container', is_container: true, parent_view_id: 'home' };
const catalog: WorkspaceDatabaseWithViews[] = [{ database_id: 'db', views: [tab, container] }];
const row: MeetingTaskHome = { userUid: owner, rowId: 'row', databaseId: 'db', databaseViewId: 'tab' };
const path = [{ id: 'home', name: 'home' }];
const nested = [...path, { id: 'project', name: 'project' }];

describe('Default meeting follow-up parent', () => {
  it('uses the exact row home in the current private root without a second read or an outline', () => {
    expect(suggestTaskParent('ws', 'row', row, root, catalog)).toEqual(path);
  });

  it('keeps a standalone meeting inside its containing document', () => {
    const outline = [{ ...space, children: [page] }];

    expect(suggestTaskParent('ws', 'project', { userUid: owner, outline }, root, [])).toEqual(nested);
    expect(suggestTaskParent('ws', 'home', { userUid: owner, outline }, root, [])).toEqual([]);
  });

  it('uses the entire writable parent path when a database is filed beneath a document', () => {
    const home = { ...row, outline: [{ ...space, children: [page] }] };
    const databases = [{ database_id: 'db', views: [tab, { ...container, parent_view_id: 'project' }] }];

    expect(suggestTaskParent('ws', 'row', home, root, databases)).toEqual(nested);
    expect(suggestTaskParent('ws', 'row', row, root, databases)).toEqual([]);
  });

  it.each<Partial<View>>([
    { is_private: false }, { is_space: false }, { is_published: true }, { workspace_id: 'foreign' },
    { is_locked: true }, { access_level: AccessLevel.ReadOnly }, { deleted_at: 'today' },
    { created_by: '626259007224418304' }, { created_by: Number(owner) }, { created_by: undefined },
    { extra: { is_space: true, is_hidden_space: true } },
    { extra: { is_space: true, space_permission: SpacePermission.Public } },
  ])('rejects an unsafe space even if the stale outline has an eligible one %j', (change) => {
    const freshRoot = { ...root, children: [{ ...space, ...change }] };

    expect(suggestTaskParent('ws', 'row', { ...row, outline: [space] }, freshRoot, catalog)).toEqual([]);
  });

  it.each<Partial<View>>([
    { is_locked: true }, { access_level: AccessLevel.ReadAndComment }, { is_published: true },
    { is_private: false }, { workspace_id: 'other' }, { layout: ViewLayout.Grid }, { parent_view_id: 'wrong' },
    { extra: { is_space: false, is_database_container: true } }, { extra: { is_space: false, embedded: true } },
  ])('never broadens a denied or ambiguous page to its writable space %j', (change) => {
    const outline = [{ ...space, children: [{ ...page, ...change }] }];

    expect(suggestTaskParent('ws', 'project', { userUid: owner, outline }, root, [])).toEqual([]);
  });

  it.each<Partial<MeetingTaskHome>>([
    { userUid: undefined }, { rowId: 'another' }, { databaseId: 'other' }, { databaseViewId: 'unknown' },
    { rowId: undefined }, { databaseViewId: undefined },
  ])('does not guess from an incomplete row identity %j', (patch) => {
    expect(suggestTaskParent('ws', 'row', { ...row, ...patch }, root, catalog)).toEqual([]);
  });

  it.each<[WorkspaceDatabaseViewItem[]]>([
    [[{ ...tab, layout: ViewLayout.Chart }, container]],
    [[tab]], [[container]], [[{ ...tab, embedded: true }, container]], [[{ ...tab, dashboard_owner: 'dash' }, container]],
    [[{ ...tab, parent_view_id: 'linked' }, container]], [[tab, { ...container, embedded: true }]],
    [[tab, container, { ...container, view_id: 'another' }]], [[tab, container, tab]],
  ])('declines linked, missing and ambiguous catalog paths %j', (views) => {
    expect(suggestTaskParent('ws', 'row', row, root, [{ database_id: 'db', views }])).toEqual([]);
  });

  it('declines missing, cross-workspace and duplicate roots', () => {
    expect(suggestTaskParent('ws', 'row', row, { ...root, children: [] }, catalog)).toEqual([]);
    expect(suggestTaskParent('another', 'row', row, root, catalog)).toEqual([]);
    expect(suggestTaskParent('ws', 'row', row, { ...root, children: [space, space] }, catalog)).toEqual([]);
    expect(suggestTaskParent('ws', 'row', row, root, [...catalog, ...catalog])).toEqual([]);
  });
});
