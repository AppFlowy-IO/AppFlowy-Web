import { View, ViewLayout } from '@/application/types';

import { getMoveDestinations, getMoveSourceIds } from '../move-page-destinations';

const page = (id: string, name: string, children: View[] = []): View => ({
  view_id: id,
  name,
  children,
  layout: ViewLayout.Document,
  icon: null,
  extra: null,
  is_published: false,
  is_private: false,
});

const child = page('child', 'Archive');
const source = page('source', 'Minutes', [child]);
const first = page('first', 'Archive');
const second = page('second', 'Archive');
const general = page('general', 'General', [
  source,
  page('projects', 'Projects', [first]),
  { ...page('grid', 'Archive'), layout: ViewLayout.Grid },
]);
const shared = {
  ...page('shared', 'Shared with me', [first, child]),
  extra: { is_space: true, is_hidden_space: true },
};
const outline = [general, page('team', 'Team', [second]), shared];
const excluded = getMoveSourceIds(outline, 'source');

it('distinguishes equal page titles by path and excludes aliases of the source subtree', () => {
  const results = getMoveDestinations(outline, excluded, new Set(), 'archive', 'Untitled');

  expect(results.map(({ view, parentPath }) => [view.view_id, parentPath])).toEqual([
    ['first', 'General / Projects'],
    ['second', 'Team'],
  ]);
});

it('only offers visible browse rows and includes real spaces as destinations', () => {
  const browse = (expanded: string[]) =>
    getMoveDestinations([general], excluded, new Set(expanded), '', 'Untitled').map(({ view }) => view.view_id);

  expect(browse([])).toEqual(['general']);
  expect(browse(['general', 'general/projects'])).toEqual(['general', 'projects', 'first']);
  expect(browse(['general/projects'])).toEqual(['general']);
});

it('shows a shared page under both expanded branches while browsing', () => {
  const rows = getMoveDestinations(
    outline,
    excluded,
    new Set(['general', 'general/projects', 'shared']),
    '',
    'Untitled'
  );

  expect(rows.filter(({ view }) => view.view_id === 'first').map(({ parentPath }) => parentPath)).toEqual([
    'General / Projects',
    'Shared with me',
  ]);
});

it('offers expansion for a page whose children are deeper than the loaded outline', () => {
  const unloaded = { ...page('deep', 'Deep page'), has_children: true };
  const [row] = getMoveDestinations([unloaded], excluded, new Set(), '', 'Untitled');

  expect(row.canExpand).toBe(true);
});
