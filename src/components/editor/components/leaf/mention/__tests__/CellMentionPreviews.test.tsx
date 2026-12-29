import { fireEvent, render, screen } from '@testing-library/react';

import type { View } from '@/application/types';
import { AppOperationsContext } from '@/components/app/contexts/AppOperationsContext';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';

import { CellPagePreview } from '../CellMentionPreviews';
import { PageMentionPreview } from '../PageMentionPreview';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/editor/EditorContext', () => ({ useEditorContext: () => ({}) }));
jest.mock('@/components/_shared/view-icon/PageIcon', () => () => <span data-testid='page-icon' />);
jest.mock('../style.css', () => ({}));

it('shares the workspace trash list and removes stale titles and icons when it changes', () => {
  const item = { view_id: 'page', name: 'Archived brief' } as View;
  const loadTrashViews = jest.fn().mockResolvedValue([item]);
  const operations = { loadTrashViews, toView: jest.fn(), loadViewMeta: jest.fn(), loadView: jest.fn() };
  const previews = (trashList?: View[]) => (
    <AppOperationsContext.Provider value={operations}>
      <AppOutlineContext.Provider value={{ trashList }}>
        {['title', 'property'].map((key) => (
          <CellPagePreview key={key} pageId='page' view={null} error='in_trash' name='Saved name' />
        ))}
      </AppOutlineContext.Provider>
    </AppOperationsContext.Provider>
  );

  const { rerender } = render(previews());

  expect(screen.getAllByText('document.mention.pageInTrash')).toHaveLength(2);
  rerender(previews([item]));
  expect(screen.getAllByText('Archived brief')).toHaveLength(2);
  expect(screen.getAllByTestId('page-icon')).toHaveLength(2);
  rerender(previews([{ ...item, name: 'Renamed' }]));
  expect(screen.getAllByText('Renamed')).toHaveLength(2);
  rerender(previews([]));
  expect(screen.getAllByText('document.mention.pageInTrash')).toHaveLength(2);
  expect(screen.queryByText('Renamed')).toBeNull();
  expect(screen.queryByTestId('page-icon')).toBeNull();
  expect(loadTrashViews).not.toHaveBeenCalled();
});

it('shows where a page is without the hidden view of a dashboard widget', async () => {
  const page = { view_id: 'page', name: 'Notes', children: [] as View[] } as View;
  const widget = { view_id: 'widget', name: 'Widget view', extra: { dashboard_owner: 'dashboard' }, children: [page] };
  const outline = [{ view_id: 'tasks', name: 'Tasks', children: [widget] }] as unknown as View[];

  render(
    <AppOutlineContext.Provider value={{ outline }}>
      <PageMentionPreview view={page} parent={{ container: undefined, location: undefined, locationId: undefined }}>
        <span><CellPagePreview pageId='page' view={page} error={null} name='Notes' /></span>
      </PageMentionPreview>
    </AppOutlineContext.Provider>
  );
  fireEvent.focus(screen.getByText('Notes'));
  expect((await screen.findAllByText('Tasks')).length).toBeGreaterThan(0);
  expect(screen.queryByText(/Widget view/)).toBeNull();
});
