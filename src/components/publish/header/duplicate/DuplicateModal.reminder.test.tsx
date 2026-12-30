import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { PublishContext } from '@/application/publish';
import { PublishService } from '@/application/services/domains';
import { View, ViewLayout } from '@/application/types';
import { FeaturePromptProvider } from '@/components/feature-prompts/FeaturePromptProvider';

import DuplicateModal from './DuplicateModal';

jest.mock('@/application/services/domains', () => ({ PublishService: { duplicate: jest.fn() } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }), Trans: () => null }));
jest.mock('./useDuplicate', () => ({
  useLoadWorkspaces: () => ({
    selectedWorkspaceId: 'workspace', selectedSpaceId: 'space', workspaceList: [], spaceList: [],
    loadWorkspaces: jest.fn(), loadSpaces: jest.fn(),
  }),
}));

function view(id: string, layout: ViewLayout, children: View[] = []): View {
  return { view_id: id, name: id, layout, children, extra: null, icon: null, is_private: false, is_published: true };
}

it.each(['database', 'document with a nested database', 'document without a database'] as const)('checks the selected published %s before duplicating', async (source) => {
  localStorage.clear();
  jest.clearAllMocks();
  const grid = view('grid', ViewLayout.Grid);
  const child = view('child', ViewLayout.Document, source === 'document with a nested database' ? [grid] : []);
  const root = view('template', source === 'database' ? ViewLayout.Grid : ViewLayout.Document, [child]);
  const meta = {
    view_id: root.view_id, name: root.name, layout: root.layout, extra: null, icon: null,
    created_at: '', created_by: '', last_edited_time: '', last_edited_by: '',
  };
  const onClose = jest.fn();

  render(
    <FeaturePromptProvider userId='reader'>
      <PublishContext.Provider value={{
        namespace: 'public', publishName: 'template', breadcrumbs: [], toView: jest.fn(), loadViewMeta: jest.fn(), loadView: jest.fn(),
        viewMeta: {
          ...meta, publish_name: 'template', child_views: [{ ...meta, view_id: child.view_id, name: child.name, child_views: null }],
          ancestor_views: [], visible_view_ids: [], database_relations: {},
        },
        outline: [root, view('other-template', ViewLayout.Grid)],
      }}>
        <DuplicateModal open onClose={onClose} />
      </PublishContext.Provider>
    </FeaturePromptProvider>
  );
  fireEvent.click(screen.getByTestId('modal-ok-button'));

  if (source !== 'document without a database') {
    const reminder = await screen.findByRole('dialog', { name: 'featurePrompts.anchoredViews.title' });

    expect(PublishService.duplicate).not.toHaveBeenCalled();
    fireEvent.click(within(reminder).getByText('button.cancel'));
    expect(onClose).not.toHaveBeenCalled();
    expect(PublishService.duplicate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('modal-ok-button'));
    const retry = await screen.findByRole('dialog', { name: 'featurePrompts.anchoredViews.title' });

    fireEvent.click(within(retry).getByText('web.continue'));
    await waitFor(() => expect(PublishService.duplicate).toHaveBeenCalledTimes(1));
  } else {
    await waitFor(() => expect(PublishService.duplicate).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('featurePrompts.anchoredViews.title')).toBeNull();
  }
});
