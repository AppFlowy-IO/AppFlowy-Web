import { View, ViewLayout } from '@/application/types';

import { findBreadcrumbPath, findNavigationPath } from '../findBreadcrumbPath';

const page = (viewId: string, extra: Partial<View['extra']> = {}, children: View[] = []): View => ({
  view_id: viewId,
  name: viewId,
  icon: null,
  layout: ViewLayout.Grid,
  extra: { is_space: false, ...extra },
  children,
  is_published: false,
  is_private: false,
});

// A page below a row that was opened from the widget of a dashboard.
const rowPage = page(
  'row',
  { row_document: { source: { database_id: 'db', database_view_id: 'widget', row_id: 'r' } } },
  [page('notes')]
);
const outline = [
  page('space', { is_space: true }, [
    page('tasks', { is_database_container: true }, [page('grid'), page('widget', { dashboard_owner: 'dashboard' })]),
  ]),
  page('shared', { is_space: true }, [rowPage]),
];
const ids = (path: View[] | null) => path?.map((view) => view.view_id);

it('shows a page without the view of a dashboard widget in its path', () => {
  expect(ids(findBreadcrumbPath(outline, 'notes'))).toEqual(['space', 'tasks', 'row', 'notes']);
  expect(ids(findBreadcrumbPath(outline, 'widget'))).toEqual(['space', 'tasks']);
  expect(ids(findBreadcrumbPath(outline, 'grid'))).toEqual(['space', 'tasks', 'grid']);
  expect(findBreadcrumbPath(outline, 'unknown')).toBeNull();
});

it('keeps the complete path for the app, which looks up the page around a view in it', () => {
  expect(ids(findNavigationPath(outline, 'widget'))).toEqual(['space', 'tasks', 'widget']);
  expect(ids(findNavigationPath(outline, 'notes'))).toEqual(['space', 'tasks', 'widget', 'row', 'notes']);
});
