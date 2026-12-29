import { ViewLayout } from '@/application/types';

import { MAX_PATH_CRUMBS, pageLayoutName, pathCrumbs } from '../page-card-details';

import { inEnglish } from './english';

describe('the path a page card shows', () => {
  it.each<[string[], string[]]>([
    [[], []],
    [['General'], ['General']],
    [
      ['General', 'Plans', '2026'],
      ['General', 'Plans', '2026'],
    ],
    [
      ['General', 'Plans', '2026', 'Q3'],
      ['General', '…', 'Q3'],
    ],
    [
      ['General', 'Plans', '2026', 'Q3', 'Drafts', 'Old'],
      ['General', '…', 'Old'],
    ],
  ])('names %j as %j', (names, crumbs) => {
    expect(pathCrumbs(names)).toEqual(crumbs);
    expect(pathCrumbs(names).length).toBeLessThanOrEqual(MAX_PATH_CRUMBS);
  });

  it('leaves the names it was given as they are', () => {
    const names = ['General', 'Plans'];

    expect(pathCrumbs(names)).not.toBe(names);
    expect(names).toEqual(['General', 'Plans']);
  });
});

describe('what kind of page a layout is', () => {
  it.each<[ViewLayout, string]>([
    [ViewLayout.Document, 'Document'],
    [ViewLayout.Grid, 'Grid'],
    [ViewLayout.Board, 'Board'],
    [ViewLayout.Calendar, 'Calendar'],
    [ViewLayout.AIChat, 'AI Chat'],
    [ViewLayout.Chart, 'Chart'],
    [ViewLayout.List, 'List'],
    [ViewLayout.Gallery, 'Gallery'],
    [ViewLayout.Feed, 'Feed'],
    [ViewLayout.Form, 'Form'],
    [ViewLayout.Timeline, 'Timeline'],
    [ViewLayout.Dashboard, 'Dashboard'],
  ])('reads layout %s as %s', (layout, name) => {
    expect(inEnglish(pageLayoutName(layout) ?? 'no name')).toBe(name);
  });

  it('has a name for every layout this client knows', () => {
    const layouts = Object.values(ViewLayout).filter((value): value is ViewLayout => typeof value === 'number');

    expect(layouts.length).toBeGreaterThan(0);
    for (const layout of layouts) expect(pageLayoutName(layout)).toEqual(expect.any(String));
  });

  it('has none for a layout that a newer client saved', () => {
    expect(pageLayoutName(99 as ViewLayout)).toBeUndefined();
  });
});
