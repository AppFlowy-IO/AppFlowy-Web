import { performance } from 'perf_hooks';

import {
  MentionSearchResultItem,
  MentionSearchSection,
  MentionSearchSectionKind,
  MentionTargetKind,
  View,
  ViewExtra,
  ViewLayout,
} from '@/application/types';

import { mentionSearchItemToMention } from '../mentionUtils';
import { withoutWidgetViews } from '../mentionWidgetViews';

function view(viewId: string, layout: ViewLayout, extra: Partial<ViewExtra> = {}, children: View[] = []): View {
  return {
    view_id: viewId,
    name: viewId,
    icon: null,
    layout,
    extra: { is_space: false, ...extra },
    children,
    is_published: false,
    is_private: false,
  };
}

const board = view('board', ViewLayout.Board, { database_id: 'tasks-db' });
const hidden = view('hidden', ViewLayout.Timeline, { database_id: 'tasks-db', dashboard_owner: 'dashboard' });

function outlineWith(children: View[], ...pages: View[]) {
  const tasks = view('tasks', ViewLayout.Grid, { database_id: 'tasks-db', is_database_container: true }, children);

  return [view('space', ViewLayout.Document, { is_space: true }, [tasks, ...pages])];
}

function database(viewId: string, title = 'Tasks'): MentionSearchResultItem {
  return {
    kind: MentionTargetKind.Database,
    object_id: 'tasks-db',
    title,
    database_id: 'tasks-db',
    database_view_id: viewId,
    mention: { type: MentionTargetKind.Database, database_id: 'tasks-db', database_view_id: viewId },
  };
}

function page(pageId: string): MentionSearchResultItem {
  return {
    kind: MentionTargetKind.Page,
    object_id: pageId,
    title: pageId,
    mention: { type: MentionTargetKind.Page, page_id: pageId },
  };
}

function answer(...items: MentionSearchResultItem[]): MentionSearchSection[] {
  return [{ kind: MentionSearchSectionKind.Pages, title: 'Pages', items, has_more: false, status: 'ok' }];
}

/** The page that each item of the list writes into the document when it is picked. */
function picked(sections: MentionSearchSection[]) {
  return sections.flatMap(({ items }) => items.map((item) => mentionSearchItemToMention(item)?.page_id));
}

describe('the views of dashboard widgets in the answer of the mention search', () => {
  it('names a tab of the database, in the place of the hidden view', () => {
    const outline = outlineWith([hidden, board]);

    expect(picked(withoutWidgetViews(answer(database('hidden'), page('plan')), outline))).toEqual(['board', 'plan']);
  });

  it('lists the database once when the answer holds a tab too', () => {
    const outline = outlineWith([hidden, board]);
    const items = [database('hidden', 'Roadmap'), page('plan'), database('board')];

    expect(picked(withoutWidgetViews(answer(...items), outline))).toEqual(['board', 'plan']);
  });

  it('names the page of the database when no tab is loaded', () => {
    const [section] = withoutWidgetViews(answer(database('hidden')), outlineWith([hidden]));

    expect(picked([section])).toEqual(['tasks']);
    expect(section.items[0].database_view_id).toBeUndefined();
  });

  it('leaves out a hidden view that lies in another page', () => {
    const document = view('plan', ViewLayout.Document, {}, [hidden]);

    expect(picked(withoutWidgetViews(answer(database('hidden'), page('plan')), outlineWith([board], document)))).toEqual(
      ['plan']
    );
  });

  it('keeps an answer without hidden views as it is', () => {
    const sections = answer(page('hidden'), database('board'), database('not-loaded'));

    expect(withoutWidgetViews(sections, outlineWith([hidden, board]))).toBe(sections);
    // A published page and a cell in another host have no loaded pages.
    expect(withoutWidgetViews(sections, undefined)).toBe(sections);
  });

  it('costs next to nothing in a workspace with 10,000 pages', () => {
    const pages = Array.from({ length: 10_000 }, (_, index) => view(`page-${index}`, ViewLayout.Document));
    const sections = answer(...Array.from({ length: 19 }, (_, index) => page(`page-${index}`)), database('hidden'));
    const outline = outlineWith([hidden, board], ...pages);

    // The first answer after a change of the pages builds the index that the sidebar uses too.
    withoutWidgetViews(sections, outline);
    const startedAt = performance.now();

    for (let run = 0; run < 100; run += 1) withoutWidgetViews(sections, outline);
    expect((performance.now() - startedAt) / 100).toBeLessThan(2);
  });
});
