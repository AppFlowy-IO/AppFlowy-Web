import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ERROR_CODE } from '@/application/constants';
import { CONNECTION_LOST, serverError } from '@/application/database-yjs/__tests__/database-documents';
import { ViewMetadataError } from '@/application/errors/view-metadata-error';
import { UIVariant, View, ViewLayout } from '@/application/types';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { type EditorContextState } from '@/components/editor/EditorContext';

import { CellMentionContext } from '../CellMentionContext';
import MentionDatabase from '../MentionDatabase';

const mockNotifyError = jest.fn();
let mockContext: Partial<EditorContextState>;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/services/domains', () => ({ PageService: {}, ViewService: {} }));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: (text: string) => mockNotifyError(text) } }));
jest.mock('@/components/editor/EditorContext', () => ({ useEditorContext: () => mockContext }));
jest.mock('@/components/page-verification/VerificationMark', () => ({
  VerificationMark: ({ targetId }: { targetId?: string }) => <output>{targetId}</output>,
}));

const navigateToView = jest.fn();
const loadViewMeta = jest.fn();
const getViewIdFromDatabaseId = jest.fn();

/** Every other view of the database can still be loaded. */
function widgetFailsWith(error: unknown) {
  loadViewMeta.mockImplementation(async (viewId: string) => {
    if (viewId === 'widget') throw error;
    return { view_id: viewId };
  });
}

async function clickMention() {
  render(<MentionDatabase databaseId='tasks' databaseViewId='widget' rowId='row' title='Write the report' />);
  fireEvent.click(screen.getByText('Write the report'));
  await waitFor(() => expect(navigateToView).toHaveBeenCalled());
}

describe('the mention of a row', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockContext = { workspaceId: 'workspace', navigateToView, loadViewMeta, getViewIdFromDatabaseId };
    loadViewMeta.mockImplementation(async (viewId: string) => ({ view_id: viewId }));
    getViewIdFromDatabaseId.mockResolvedValue('grid');
  });

  it('opens the row through the view of the mention while it exists', async () => {
    await clickMention();
    expect(navigateToView.mock.calls).toEqual([['widget', 'row']]);
    expect(getViewIdFromDatabaseId).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ['was deleted', serverError(ERROR_CODE.RECORD_NOT_FOUND)],
    ['is in the trash', new ViewMetadataError('in_trash')],
  ])('opens the row through another view of the database when the view of the mention %s', async (_state, error) => {
    widgetFailsWith(error);
    await clickMention();
    expect(getViewIdFromDatabaseId.mock.calls).toEqual([['tasks', 'widget']]);
    expect(navigateToView.mock.calls).toEqual([['grid', 'row']]);
  });

  it.each<[string, () => void]>([
    ['the connection is lost', () => widgetFailsWith(CONNECTION_LOST)],
    ['the database has no other view', () => getViewIdFromDatabaseId.mockResolvedValue(null)],
    ['the page is published', () => (mockContext.variant = UIVariant.Publish)],
    ['the page cannot look for views', () => (mockContext.getViewIdFromDatabaseId = undefined)],
  ])('keeps the view of the mention when %s', async (_reason, prepare) => {
    widgetFailsWith(serverError(ERROR_CODE.RECORD_NOT_FOUND));
    prepare();
    await clickMention();
    expect(navigateToView.mock.calls).toEqual([['widget', 'row']]);
  });

  it('says so when the row cannot be opened', async () => {
    navigateToView.mockRejectedValue(new Error('refused'));
    await clickMention();
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockNotifyError).toHaveBeenCalledWith('chat.openPagePreviewFailedToast');
  });
});

describe('the verification badge', () => {
  const view = (view_id: string, extra: object, children: View[] = []) =>
    ({ view_id, layout: ViewLayout.Grid, extra, children } as unknown as View);
  const outline = [view('tasks-container', { is_database_container: true }, [view('board', {})])];

  beforeEach(() => {
    mockContext = { workspaceId: 'workspace' };
  });

  it('keeps the container badge in a cell after the tab title loads', async () => {
    mockContext.loadViewMeta = jest.fn().mockResolvedValue({ ...view('board', {}), name: 'Board' });
    render(
      <AppOutlineContext.Provider value={{ outline }}>
        <CellMentionContext.Provider value={{}}>
          <MentionDatabase databaseViewId='board' title='Old title' />
        </CellMentionContext.Provider>
      </AppOutlineContext.Provider>
    );
    await screen.findByText('Board');
    expect(screen.getByRole('status').textContent).toBe('tasks-container');
  });

  it.each([
    ['a row shows the row', { databaseViewId: 'board', rowId: 'row' }, 'row'],
    ['a database shows its container', { databaseViewId: 'board' }, 'tasks-container'],
    ['a database outside the outline shows the view it names', { databaseViewId: 'other' }, 'other'],
  ])('of the mention of %s', (_name, mention, target) => {
    render(
      <AppOutlineContext.Provider value={{ outline }}>
        <MentionDatabase {...mention} title='Tasks' />
      </AppOutlineContext.Provider>
    );
    expect(screen.getByRole('status').textContent).toBe(target);
  });
});
