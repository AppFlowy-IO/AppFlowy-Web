import { render, screen } from '@testing-library/react';

import { View, ViewLayout } from '@/application/types';

import OutlineItem from '../OutlineItem';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/components/_shared/outline/OutlineIcon', () => () => <span data-testid='outline-arrow' />);
jest.mock('@/components/_shared/view-icon/PageIcon', () => () => null);
jest.mock('@/components/_shared/view-icon/PublishIcon', () => () => null);
jest.mock('@/components/_shared/view-icon/SpaceIcon', () => () => null);

const page: View = {
  view_id: 'tasks',
  name: 'Tasks',
  layout: ViewLayout.Grid,
  children: [],
  icon: null,
  extra: { database_id: 'tasks-database' },
  is_published: false,
  is_private: false,
};
const board: View = { ...page, view_id: 'board', name: 'Board', layout: ViewLayout.Board };
const widgetView: View = {
  ...page,
  view_id: 'widget-view',
  name: 'Tasks in the dashboard',
  extra: { database_id: 'tasks-database', dashboard_owner: 'dashboard' },
};

const names = () => screen.getAllByTestId('page-name').map((name) => name.textContent);

describe('the page list of a phone', () => {
  it('lists the views of a database without those that belong to a dashboard', () => {
    render(<OutlineItem view={{ ...page, children: [widgetView, board] }} />);

    expect(names()).toEqual(['Tasks', 'Board']);
    // One for the database. The board has nothing below it.
    expect(screen.getAllByTestId('outline-arrow')).toHaveLength(1);
  });

  it('shows no arrow when there is nothing else below a page', () => {
    const { container } = render(
      <>
        <OutlineItem view={{ ...page, children: [widgetView] }} />
        <OutlineItem view={{ ...page, children: [] }} />
      </>
    );

    expect(names()).toEqual(['Tasks', 'Tasks']);
    expect(screen.queryByTestId('outline-arrow')).toBeNull();
    // Both names start at the same place.
    const [withWidgetView, withoutViews] = Array.from(container.querySelectorAll<HTMLElement>('.pointer'));

    expect(withWidgetView.style.paddingLeft).toBe(withoutViews.style.paddingLeft);
  });
});
