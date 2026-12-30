import EventEmitter from 'events';

import { render, screen } from '@testing-library/react';
import { createEditor } from 'slate';

import { MentionType, View, ViewLayout } from '@/application/types';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';

import MentionPage from '../MentionPage';

const mockEditor = createEditor();
const mockContext = {
  viewId: 'current-page',
  loadViewMeta: async (pageId: string) => ({ view_id: pageId, name: 'Board' }),
  eventEmitter: new EventEmitter(),
};

jest.mock('slate-react', () => ({ useSlate: () => mockEditor }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/editor/EditorContext', () => ({ useEditorContext: () => mockContext }));
jest.mock('@/components/_shared/view-icon/PageIcon', () => () => null);
jest.mock('@/components/page-verification/VerificationMark', () => ({
  VerificationMark: ({ targetId }: { targetId?: string }) => <output>{targetId}</output>,
}));
jest.mock('../style.css', () => ({}));

const view = (view_id: string, layout: ViewLayout, extra: object, children: View[] = []) =>
  ({ view_id, layout, extra, children } as unknown as View);
const outline = [
  view('guide', ViewLayout.Document, {}),
  view('tasks', ViewLayout.Grid, { is_database_container: true }, [view('board', ViewLayout.Board, {})]),
];

it.each([
  ['a page shows the page', 'guide', 'guide'],
  ['the tab of a database shows the database', 'board', 'tasks'],
  ['a page outside the outline shows the page', 'other', 'other'],
])('the verification badge of the mention of %s', async (_name, pageId, target) => {
  render(
    <AppOutlineContext.Provider value={{ outline }}>
      <MentionPage pageId={pageId} text={{ text: '@' }} type={MentionType.PageRef} />
    </AppOutlineContext.Provider>
  );
  await screen.findByText('Board');
  expect(screen.getByRole('status').textContent).toBe(target);
});
