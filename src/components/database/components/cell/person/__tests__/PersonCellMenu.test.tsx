import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { WorkspaceService } from '@/application/services/domains';
import { DashboardWidgetContext, WIDGET_VIEW_ID } from '@/components/database/__tests__/DashboardWidgetContext';

import PersonCellMenu from '../PersonCellMenu';

let mockViewId = 'grid-view';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/database-yjs', () => ({
  useCellSelector: () => ({ data: 'Roadmap' }),
  useDatabaseViewId: () => mockViewId,
  useFieldSelector: () => ({ field: undefined }),
  usePrimaryFieldId: () => 'title',
}));
jest.mock('@/application/database-yjs/dispatch', () => ({ useUpdateCellDispatch: () => jest.fn() }));
jest.mock('@/application/services/domains', () => ({
  WorkspaceService: { updatePageMention: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('@/components/app/app.hooks', () => ({ useCurrentWorkspaceId: () => 'workspace' }));
jest.mock('@/components/database/components/template/TemplateProperty', () => ({
  TemplatePropertyOptions: () => null,
  useTemplateProperty: () => undefined,
}));
jest.mock('@/components/database/components/cell/person/useMentionableUsers', () => ({
  useMentionableUsersWithAutoFetch: () => ({
    loading: false,
    users: [{ person_id: 'alice', name: 'Alice', email: '', avatar_url: '' }],
  }),
}));

it.each([
  ['the current view', 'board-view', 'board-view'],
  ['a tab of the database instead of the view of a widget', WIDGET_VIEW_ID, 'grid-view'],
])('notifies a new assignee with %s', async (_, currentViewId, notifiedViewId) => {
  mockViewId = currentViewId;
  jest.mocked(WorkspaceService.updatePageMention).mockClear();
  render(
    <DashboardWidgetContext tabId='grid-view'>
      <PersonCellMenu open fieldId='people' rowId='row' selectedUserIds={[]} onOpenChange={jest.fn()} />
    </DashboardWidgetContext>
  );

  fireEvent.click(screen.getByTestId('person-option-alice'));
  await waitFor(() => expect(WorkspaceService.updatePageMention).toHaveBeenCalledTimes(1));
  expect(WorkspaceService.updatePageMention).toHaveBeenCalledWith(
    'workspace',
    notifiedViewId,
    expect.objectContaining({ person_id: 'alice', row_id: 'row', view_name: 'Roadmap' })
  );
});
