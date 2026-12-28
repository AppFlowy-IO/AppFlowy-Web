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
// What people have open in the content of a widget, and what they wrote there, goes away when it is mounted again.
jest.mock('@/components/database', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  const { useHoldWidgetView } = jest.requireActual<typeof import('../WidgetContext')>('../WidgetContext');
  const { Dialog, DialogTitle, DialogTrigger } =
    jest.requireActual<typeof import('@/components/ui/dialog')>('@/components/ui/dialog');
  const { AutomationDialogContent } = jest.requireActual<
    typeof import('@/components/database/automation/AutomationDialogContent')
  >('@/components/database/automation/AutomationDialogContent');

  return {
    Database: ({ activeViewId }: { activeViewId: string }) => {
      const [comment, setComment] = useState('');
      const [isRowOpen, setRowOpen] = useState(false);

      useHoldWidgetView(isRowOpen);
      useHoldWidgetView(comment !== '');
      return (
        <div data-testid='widget-surface' data-view-id={activeViewId}>
          <button onClick={() => setRowOpen(!isRowOpen)}>{isRowOpen ? 'close' : 'open'}</button>
          <input aria-label='comment' onChange={(event) => setComment(event.target.value)} value={comment} />
          <Dialog>
            <DialogTrigger>automations</DialogTrigger>
            <AutomationDialogContent aria-describedby={undefined}>
              <DialogTitle>Automations</DialogTitle>
              <input />
            </AutomationDialogContent>
          </Dialog>
        </div>
      );
    },
  };
});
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
const write = (value: string) => fireEvent.change(comment(), { target: { value } });

it('keeps an open row and an unsent comment, and shows another view of the widget when both are gone', () => {
  const { store } = renderWidget();

  fireEvent.click(screen.getByText('open'));
  write('half a comment');
  store('v2');
  expect(shownViewId()).toBe('v1');
  fireEvent.click(screen.getByText('close'));
  expect(shownViewId()).toBe('v1');
  expect(comment().value).toBe('half a comment');
  write('');
  expect(shownViewId()).toBe('v2');
});

it('keeps an open dialog of the automations, and shows another view of the widget when it is closed', () => {
  const { store } = renderWidget();

  fireEvent.click(screen.getByText('automations'));
  store('v2');
  expect(screen.queryByRole('dialog', { name: 'Automations' })).not.toBeNull();
  expect(shownViewId()).toBe('v1');
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(shownViewId()).toBe('v2');
});

it.each([
  ['nothing is open', false],
  ['it is chosen in Edit mode', true],
])('shows another view of the widget at once when %s', (_, isEditing) => {
  const { store } = renderWidget(isEditing);

  if (isEditing) fireEvent.click(screen.getByText('open'));
  store('v2');
  expect(shownViewId()).toBe('v2');
});
