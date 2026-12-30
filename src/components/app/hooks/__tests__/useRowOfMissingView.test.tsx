import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';

import { ERROR_CODE } from '@/application/constants';
import { serverError } from '@/application/database-yjs/__tests__/database-documents';
import { rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import { View } from '@/application/types';

import { useRowOfMissingView } from '../useRowOfMissingView';

const mockLoadView = jest.fn();

jest.mock('@/application/services/domains', () => ({
  PageService: {},
  ViewService: { refresh: (...args: unknown[]) => mockLoadView(...args) },
}));

const ROW_ID = '7bfad25e-2ba1-4d61-8ee2-4c61099df01a';
const LINK = `/app/workspace/widget?v=widget&r=${ROW_ID}&theme=dark`;
const getViewIdFromDatabaseId = jest.fn();
const rowPage = {
  view_id: rowDocumentIdFromRowId(ROW_ID),
  extra: { row_document: { source: { database_id: 'tasks', database_view_id: 'widget', row_id: ROW_ID } } },
};

const trashed = (extra: View['extra']) => ({ view_id: 'widget', extra } as View);

interface LinkedView {
  viewNotFound?: boolean;
  trashList?: View[];
}

function Page({ viewNotFound = false, trashList }: LinkedView) {
  const { viewId } = useParams();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();

  useRowOfMissingView({
    workspaceId: 'workspace',
    viewId,
    viewNotFound: viewNotFound && viewId === 'widget',
    trashList,
    getViewIdFromDatabaseId,
  });

  return (
    <>
      <span data-testid='location'>{pathname + search}</span>
      <button onClick={() => navigate(-1)}>back</button>
      <button onClick={() => navigate('/app/workspace/elsewhere')}>leave</button>
    </>
  );
}

const app = (linkedView: LinkedView, link = LINK) => (
  <StrictMode>
    <MemoryRouter initialEntries={['/app/workspace/start', link]}>
      <Routes>
        <Route path='/app/workspace/:viewId' element={<Page {...linkedView} />} />
      </Routes>
    </MemoryRouter>
  </StrictMode>
);

const location = () => screen.getByTestId('location').textContent;
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

describe('a link to a row whose view is gone', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    getViewIdFromDatabaseId.mockResolvedValue('grid');
    mockLoadView.mockImplementation(async (_workspaceId: string, viewId: string): Promise<Partial<View>> => {
      if (viewId === rowPage.view_id) return rowPage as Partial<View>;
      if (viewId === 'grid') return { view_id: 'grid' };
      throw serverError(ERROR_CODE.RECORD_NOT_FOUND);
    });
  });

  it.each<[string, LinkedView]>([
    ['nobody knows it', { viewNotFound: true }],
    ['it is a widget view in the trash', { trashList: [trashed({ is_space: false, dashboard_owner: 'dashboard' })] }],
  ])('opens the row through another view and replaces the link in the history when %s', async (_state, linkedView) => {
    render(app(linkedView));
    await waitFor(() => expect(location()).toBe(`/app/workspace/grid?r=${ROW_ID}&theme=dark`));
    expect(getViewIdFromDatabaseId).toHaveBeenCalledWith('tasks', 'widget');

    fireEvent.click(screen.getByText('back'));
    expect(location()).toBe('/app/workspace/start');
  });

  it.each<[string, LinkedView, string]>([
    ['the view exists', {}, LINK],
    ['the page in the trash can be restored', { trashList: [trashed({ is_space: false })] }, LINK],
    ['the link names no row', { viewNotFound: true }, '/app/workspace/widget?v=widget'],
  ])('asks nothing while %s', async (_state, linkedView, link) => {
    render(app(linkedView, link));
    await settle();
    expect(mockLoadView).not.toHaveBeenCalled();
    expect(location()).toBe(link);
  });

  it('stays where it is when nothing else opens the row', async () => {
    getViewIdFromDatabaseId.mockResolvedValue('widget');
    render(app({ viewNotFound: true }));
    await settle();
    expect(getViewIdFromDatabaseId).toHaveBeenCalled();
    expect(location()).toBe(LINK);
  });

  it('does not pull a person back who left before the answer', async () => {
    let answer: (viewId: string) => void = () => undefined;

    getViewIdFromDatabaseId.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    render(app({ viewNotFound: true }));
    await settle();
    expect(getViewIdFromDatabaseId).toHaveBeenCalled();

    fireEvent.click(screen.getByText('leave'));
    await act(async () => {
      answer('grid');
    });
    await settle();
    expect(location()).toBe('/app/workspace/elsewhere');
  });
});
