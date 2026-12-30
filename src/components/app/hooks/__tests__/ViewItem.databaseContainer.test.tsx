import { fireEvent, render, screen, within } from '@testing-library/react';

import { View, ViewLayout } from '@/application/types';
import ViewItem from '@/components/app/outline/ViewItem';

declare global {
  // eslint-disable-next-line no-var
  var __selectedViewId: string | undefined;
  // eslint-disable-next-line no-var
  var __highlightedViewIds: string[] | undefined;
}

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/components/app/app.hooks', () => ({
  useAIEnabled: () => true,
  useSidebarSelectedViewId: () => global.__selectedViewId,
  useSidebarHighlightedViewIds: () => global.__highlightedViewIds || [],
  useAppOperations: () => ({
    updatePage: jest.fn(),
    uploadFile: jest.fn(),
  }),
  useCurrentWorkspaceIdOptional: () => 'test-workspace',
  useRefreshOutline: () => jest.fn(),
}));

jest.mock('@/components/_shared/cutsom-icon', () => ({
  CustomIconPopover: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/components/_shared/view-icon/PageIcon', () => () => null);

describe('ViewItem database container', () => {
  beforeEach(() => {
    global.__selectedViewId = undefined;
    global.__highlightedViewIds = undefined;
  });

  it('clicking a container opens its first child', () => {
    const childView: View = {
      view_id: 'child-view-id',
      name: 'Grid',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false },
      children: [],
      is_published: false,
      is_private: false,
      parent_view_id: 'container-view-id',
    };

    const containerView: View = {
      view_id: 'container-view-id',
      name: 'New database',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false, is_database_container: true },
      children: [childView],
      is_published: false,
      is_private: false,
    };

    const onClickView = jest.fn();

    render(
      <ViewItem view={containerView} width={240} expandIds={[]} toggleExpand={jest.fn()} onClickView={onClickView} />
    );

    fireEvent.click(screen.getByTestId(`page-${containerView.view_id}`));
    expect(onClickView).toHaveBeenCalledWith(childView.view_id);
  });

  it('marks a container selected when a child is the active view', () => {
    const childView: View = {
      view_id: 'child-view-id',
      name: 'Grid',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false },
      children: [],
      is_published: false,
      is_private: false,
      parent_view_id: 'container-view-id',
    };

    const containerView: View = {
      view_id: 'container-view-id',
      name: 'New database',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false, is_database_container: true },
      children: [childView],
      is_published: false,
      is_private: false,
    };

    global.__selectedViewId = childView.view_id;

    render(
      <ViewItem view={containerView} width={240} expandIds={[]} toggleExpand={jest.fn()} onClickView={jest.fn()} />
    );

    const el = screen.getByTestId(`page-${containerView.view_id}`);

    expect(el.getAttribute('data-selected')).toBe('true');
  });

  it('marks both the database container and active child view as selected', () => {
    const childView: View = {
      view_id: 'child-view-id',
      name: 'Grid',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false },
      children: [],
      is_published: false,
      is_private: false,
      parent_view_id: 'container-view-id',
    };

    const containerView: View = {
      view_id: 'container-view-id',
      name: 'New database',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false, is_database_container: true },
      children: [childView],
      is_published: false,
      is_private: false,
    };

    global.__selectedViewId = childView.view_id;
    global.__highlightedViewIds = [childView.view_id, containerView.view_id];

    render(
      <ViewItem
        view={containerView}
        width={240}
        expandIds={[containerView.view_id]}
        toggleExpand={jest.fn()}
        onClickView={jest.fn()}
      />
    );

    expect(screen.getByTestId(`page-${containerView.view_id}`).getAttribute('data-selected')).toBe('true');
    expect(screen.getByTestId(`page-${childView.view_id}`).getAttribute('data-selected')).toBe('true');
  });

  it('hides page icons for database container child views', () => {
    const firstChildView: View = {
      view_id: 'first-child-view-id',
      name: 'Launch Review Log',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false },
      children: [],
      is_published: false,
      is_private: false,
      parent_view_id: 'container-view-id',
    };
    const secondChildView: View = {
      view_id: 'second-child-view-id',
      name: 'Grid',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false },
      children: [],
      is_published: false,
      is_private: false,
      parent_view_id: 'container-view-id',
    };

    const containerView: View = {
      view_id: 'container-view-id',
      name: 'Launch Review Log',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false, is_database_container: true },
      children: [firstChildView, secondChildView],
      is_published: false,
      is_private: false,
    };

    render(
      <ViewItem
        view={containerView}
        width={240}
        expandIds={[containerView.view_id]}
        toggleExpand={jest.fn()}
        onClickView={jest.fn()}
      />
    );

    expect(within(screen.getByTestId(`page-${containerView.view_id}`)).queryByTestId('page-icon')).not.toBeNull();
    expect(within(screen.getByTestId(`page-${firstChildView.view_id}`)).queryByTestId('page-icon')).toBeNull();
    expect(within(screen.getByTestId(`page-${secondChildView.view_id}`)).queryByTestId('page-icon')).toBeNull();
  });
});

describe('ViewItem with views that a dashboard keeps for its widgets', () => {
  const page = (name: string, overrides: Partial<View> = {}): View => ({
    view_id: name,
    name,
    icon: null,
    layout: ViewLayout.Grid,
    extra: { is_space: false },
    children: [],
    is_published: false,
    is_private: false,
    ...overrides,
  });
  const dashboard = (extra: Partial<View['extra']> = {}) =>
    page('Overview', { layout: ViewLayout.Dashboard, extra: { is_space: false, ...extra } });
  const widgetView = (name: string) =>
    page(name, { view_id: `widget view ${name}`, extra: { is_space: false, embedded: true, dashboard_owner: 'Overview' } });

  const renderExpanded = (view: View) => {
    render(<ViewItem view={view} width={240} expandIds={[view.view_id]} toggleExpand={jest.fn()} />);
    return screen.getAllByTestId('page-name').map((row) => row.textContent);
  };

  it.each<[string, View, string[]]>([
    [
      'a database with a page of its own around its views',
      page('Projects', {
        extra: { is_space: false, is_database_container: true },
        children: [page('Tasks'), dashboard(), widgetView('Tasks')],
      }),
      ['Projects', 'Tasks', 'Overview'],
    ],
    [
      'an older database, whose first view is the page',
      page('Tasks', { children: [dashboard(), widgetView('Tasks'), widgetView('Board')] }),
      ['Tasks', 'Overview'],
    ],
    [
      'a document that shows a dashboard',
      page('Notes', {
        layout: ViewLayout.Document,
        children: [dashboard({ embedded: true }), widgetView('Tasks'), page('Plan', { layout: ViewLayout.Document })],
      }),
      ['Notes', 'Overview', 'Plan'],
    ],
  ])('does not list them as pages below %s', (_, view, rows) => {
    expect(renderExpanded(view)).toEqual(rows);
  });

  it('shows an arrow only when there is a page to unfold', () => {
    const arrow = () => screen.queryByTestId('outline-toggle-expand');
    const row = (view: View) => <ViewItem view={view} width={240} expandIds={[]} toggleExpand={jest.fn()} />;
    const { rerender } = render(row(page('Tasks', { has_children: true, children: [dashboard(), widgetView('Tasks')] })));

    expect(arrow()).not.toBeNull();

    rerender(row(page('Tasks', { has_children: true, children: [widgetView('Tasks')] })));
    expect(arrow()).toBeNull();

    // Its pages are not loaded yet.
    rerender(row(page('Tasks', { has_children: true, children: [] })));
    expect(arrow()).not.toBeNull();
  });
});
