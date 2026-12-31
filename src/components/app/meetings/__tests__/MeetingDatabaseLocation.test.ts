import { databaseCatalogViewToView } from '@/application/services/domains/view';
import { ViewLayout } from '@/application/types';

import { MeetingDatabaseLocation } from '../MeetingDatabaseLocation';

const owner = {
  view_id: 'owner', name: 'My meetings', layout: ViewLayout.Grid, icon: null, is_container: true,
  database_kind: 'meeting', embedded: false, parent_view_id: 'space',
};
const tab = {
  ...owner, view_id: 'tab', name: 'Grid', is_container: false, database_kind: undefined, parent_view_id: 'owner',
};
const container = databaseCatalogViewToView('db', owner);
const child = databaseCatalogViewToView('db', tab);
const catalog = [{ database_id: 'db', views: [owner, tab] }];

it('joins a collapsed tab to its exact container and keeps locks unresolved until the source mounts', () => {
  const location = new MeetingDatabaseLocation('workspace', [{ ...container, name: 'Renamed' }], catalog);
  const resolved = location.resolve('db', 'tab');

  expect(resolved).toMatchObject({ name: 'Renamed', viewId: 'tab', locked: undefined });
  expect(MeetingDatabaseLocation.forPeek('db', 'tab', resolved, false)).toBe(resolved);
  expect(location.resolve('db', 'other').display).toBeUndefined();
  expect(location.resolve('other', 'tab').display).toBeUndefined();
});

it('does not associate unrelated, deleted, or dashboard views with a meeting even if the catalog is stale', () => {
  for (const invalid of [
    { ...child, workspace_id: 'other' },
    { ...child, deleted_at: '2026-12-31' },
    { ...child, extra: { ...child.extra!, database_id: 'other' } },
    { ...child, extra: { ...child.extra!, dashboard_owner: 'dashboard' } },
    { ...child, extra: { ...child.extra!, linked_dashboard_source: true } },
    { ...child, parent_view_id: 'unrelated' },
  ]) {
    const location = new MeetingDatabaseLocation('workspace', [invalid, container], catalog);

    expect(location.resolve('db', 'tab').display).toBeUndefined();
  }

  const other = databaseCatalogViewToView('other', owner);

  expect(new MeetingDatabaseLocation('workspace', [child, other], catalog).resolve('db', 'tab').display).toBeUndefined();
});

it('only surfaces ordinary database links within the aggregate and rejects mismatched peeks', () => {
  const ordinary = databaseCatalogViewToView('db', { ...owner, database_kind: undefined });
  const source = new MeetingDatabaseLocation('workspace', [child, ordinary]).resolve('db', 'tab');

  expect(MeetingDatabaseLocation.forPeek('db', 'tab', source, false)).toBeUndefined();
  expect(MeetingDatabaseLocation.forPeek('db', 'tab', source, true)).toBe(source);
  expect(MeetingDatabaseLocation.forPeek('db', 'other', source, true)).toBeUndefined();
  expect(MeetingDatabaseLocation.forPeek('other', 'tab', source, true)).toBeUndefined();
});
