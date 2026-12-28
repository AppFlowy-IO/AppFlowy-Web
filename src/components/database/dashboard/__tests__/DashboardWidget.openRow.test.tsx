import { act, fireEvent, render, screen } from '@testing-library/react';

import { updateDashboardLayoutSetting } from '@/application/database-yjs/dashboard-layout';
import { DatabaseViewLayout, YjsDatabaseKey } from '@/application/types';

import { useDashboardLayout } from '../DashboardContext';
import { DashboardWidget } from '../DashboardWidget';

import {
  createDatabaseDoc,
  createWidgetHost,
  DashboardWidgetProviders,
  TEST_WIDGET,
  widgetBoxProps,
} from './dashboardTestHarness';

jest.mock('react-i18next', () => {
  const t = (key: string) => key;

  return { useTranslation: () => ({ t }) };
});
jest.mock('@atlaskit/pragmatic-drag-and-drop-react-drop-indicator/box', () => ({ DropIndicator: () => null }));
jest.mock('@/application/publish-snapshot/database-yjs-render-bridge', () => ({
  getPublishedDatabaseRenderRowMap: () => undefined,
}));
// The database holds the open row, with a comment that is not sent yet.
jest.mock('@/components/database', () => ({
  Database: ({ activeViewId, onRowOpenChange }: { activeViewId: string; onRowOpenChange: (open: boolean) => void }) => (
    <div data-testid='widget-surface' data-view-id={activeViewId}>
      <button onClick={() => onRowOpenChange(true)}>open</button>
      <button onClick={() => onRowOpenChange(false)}>close</button>
      <input aria-label='comment' />
    </div>
  ),
}));
jest.mock('@/components/editor/components/blocks/database/hooks/useViewMeta', () => ({
  useViewMeta: () => ({ viewMeta: null }),
}));
jest.mock('../hooks/useDashboardDnd', () => ({
  useDraggableWidget: () => undefined,
  useWidgetDropTarget: () => null,
  useRowGapDropTarget: () => false,
}));
jest.mock('../WidgetHeader', () => ({ WidgetHeaderFrame: () => null }));

const rowsWith = (viewId: string) => [{ id: 'r1', height: 360, widgets: [{ ...TEST_WIDGET, viewId }] }];

function StoredWidget({ isEditing }: { isEditing: boolean }) {
  const { rows } = useDashboardLayout();

  return <DashboardWidget {...widgetBoxProps({ isEditing, widget: rows[0].widgets[0] })} />;
}

function renderWidget(isEditing = false) {
  const { doc, database } = createDatabaseDoc({
    id: 'db',
    views: [
      { id: 'dashboard', rows: rowsWith('v1') },
      { id: 'v1', name: 'Tasks', layout: DatabaseViewLayout.Grid },
      { id: 'v2', name: 'Tasks', layout: DatabaseViewLayout.Grid },
    ],
  });
  const dashboard = database.get(YjsDatabaseKey.views).get('dashboard');

  render(
    <DashboardWidgetProviders editing={isEditing} host={{ ...createWidgetHost(), databaseDoc: doc }}>
      <StoredWidget isEditing={isEditing} />
    </DashboardWidgetProviders>
  );
  return { store: (viewId: string) => act(() => updateDashboardLayoutSetting(dashboard, { rows: rowsWith(viewId) })) };
}

const shownViewId = () => screen.getByTestId('widget-surface').getAttribute('data-view-id');
const comment = () => screen.getByLabelText<HTMLInputElement>('comment');

it('keeps an open row with its unsent comment, and shows another view of the widget when the row is closed', () => {
  const { store } = renderWidget();

  fireEvent.click(screen.getByText('open'));
  fireEvent.change(comment(), { target: { value: 'half a comment' } });
  store('v2');
  expect(shownViewId()).toBe('v1');
  expect(comment().value).toBe('half a comment');
  fireEvent.click(screen.getByText('close'));
  expect(shownViewId()).toBe('v2');
});

it.each([
  ['no row is open', false],
  ['it is chosen in Edit mode', true],
])('shows another view of the widget at once when %s', (_, isEditing) => {
  const { store } = renderWidget(isEditing);

  fireEvent.click(screen.getByText(isEditing ? 'open' : 'close'));
  store('v2');
  expect(shownViewId()).toBe('v2');
});
