import { describe, expect, it } from '@jest/globals';

import { filterChatSourceViews, filterDatabaseViews } from '../lib/views';
import { View, ViewLayout } from '../types/request';

function view(viewId: string, layout: ViewLayout, extra: Partial<View['extra']> = {}, children: View[] = []): View {
  return {
    view_id: viewId,
    name: viewId,
    icon: null,
    layout,
    extra: { is_space: false, ...extra },
    children,
    is_private: false,
  } as View;
}

/** The ids of the tree, a page's children in brackets behind it. */
function ids(views: View[]): string {
  return views.map(({ view_id, children }) => view_id + (children.length ? `[${ids(children)}]` : '')).join(' ');
}

describe('page lists of the chat and the views of dashboard widgets', () => {
  const widget = (viewId: string, children: View[] = []) =>
    view(viewId, ViewLayout.Grid, { dashboard_owner: 'dashboard' }, children);
  const space = (...children: View[]) => [view('space', ViewLayout.Document, { is_space: true }, children)];
  const tasks = view('tasks', ViewLayout.Grid, { is_database_container: true }, [
    widget('widget'),
    view('board', ViewLayout.Board),
  ]);

  it('offers databases and documents as sources, without the views of widgets', () => {
    const plan = view('plan', ViewLayout.Document, {}, [
      widget('widget-in-document'),
      view('notes', ViewLayout.Document),
    ]);

    expect(ids(filterChatSourceViews(space(tasks, plan)))).toBe('space[tasks plan[notes]]');
  });

  it('offers the tabs of a database for prompts, without the views of widgets', () => {
    const documents = view('plan', ViewLayout.Document, {}, [widget('widget-in-document')]);

    expect(ids(filterDatabaseViews(space(tasks, documents, view('notes', ViewLayout.Document))))).toBe(
      'space[tasks[board]]'
    );
  });

  it('keeps a database that lies below the view of a widget in reach', () => {
    const people = view('people', ViewLayout.Grid, { is_database_container: true }, [view('grid', ViewLayout.Grid)]);
    const row = view('row', ViewLayout.Document, {}, [people]);
    const projects = view('projects', ViewLayout.Grid, { is_database_container: true }, [widget('widget', [row])]);

    expect(ids(filterDatabaseViews(space(projects)))).toBe('space[projects[row[people[grid]]]]');
  });
});
