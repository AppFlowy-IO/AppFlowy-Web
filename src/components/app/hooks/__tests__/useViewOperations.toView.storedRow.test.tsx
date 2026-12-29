import EventEmitter from 'events';

import { act, renderHook } from '@testing-library/react';
import { type ReactNode } from 'react';

import { ERROR_CODE } from '@/application/constants';
import { serverError } from '@/application/database-yjs/__tests__/database-documents';
import { ViewMetadataError } from '@/application/errors/view-metadata-error';
import { rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import * as ViewService from '@/application/services/domains/view';
import { View, ViewLayout } from '@/application/types';
import { AuthInternalContext, AuthInternalContextType } from '@/components/app/contexts/AuthInternalContext';
import { SyncInternalContext, SyncInternalContextType } from '@/components/app/contexts/SyncInternalContext';
import { failureRuleSearch } from '@/components/database/automation/failure-link';

import { useViewOperations } from '../useViewOperations';

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));
jest.mock('@/application/services/domains/view', () => ({ get: jest.fn(), getViewIdFromWorkspaceCatalog: jest.fn() }));

const ROW_ID = '7bfad25e-2ba1-4d61-8ee2-4c61099df01a';
const ROW_PAGE_ID = rowDocumentIdFromRowId(ROW_ID);

const view = (viewId: string, overrides: Partial<View> = {}): View => ({
  view_id: viewId,
  name: viewId,
  icon: null,
  layout: ViewLayout.Grid,
  extra: null,
  children: [],
  is_published: false,
  is_private: false,
  ...overrides,
});

const rowPage = view(ROW_PAGE_ID, {
  layout: ViewLayout.Document,
  extra: { row_document: { source: { database_id: 'tasks', database_view_id: 'widget', row_id: ROW_ID } } },
});

function serverHas(views: View[], failure: unknown = serverError(ERROR_CODE.RECORD_NOT_FOUND)) {
  (ViewService.get as jest.Mock).mockImplementation(async (_workspaceId: string, viewId: string) => {
    const found = views.find(({ view_id }) => view_id === viewId);

    if (!found) throw failure;
    return found;
  });
}

const auth = { currentWorkspaceId: 'workspace', isAuthenticated: true } as unknown as AuthInternalContextType;
const sync = { eventEmitter: new EventEmitter(), awarenessMap: {} } as unknown as SyncInternalContextType;

/** The outline does not know the view. */
async function open(viewId: string, blockId?: string, search?: URLSearchParams) {
  const { result } = renderHook(() => useViewOperations(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <AuthInternalContext.Provider value={auth}>
        <SyncInternalContext.Provider value={sync}>{children}</SyncInternalContext.Provider>
      </AuthInternalContext.Provider>
    ),
  });

  await act(() =>
    result.current.toView(viewId, blockId, search, async () => {
      throw new ViewMetadataError('in_trash');
    })
  );
}

/** A notification, a search result or a source of a chat opens the row. */
const openRow = (viewId = 'widget', blockId = ROW_ID) => open(viewId, blockId);

describe('useViewOperations.toView with a row', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (ViewService.getViewIdFromWorkspaceCatalog as jest.Mock).mockResolvedValue('grid');
  });

  it('opens the row through the stored view while it exists', async () => {
    serverHas([view('widget'), view('grid'), rowPage]);
    await openRow();
    expect(mockNavigate.mock.calls).toEqual([[`/app/workspace/widget?r=${ROW_ID}`]]);
    expect(ViewService.getViewIdFromWorkspaceCatalog).not.toHaveBeenCalled();
  });

  it('opens the row through another view of its database when the stored view is gone', async () => {
    serverHas([view('grid'), rowPage]);
    await openRow();
    expect(ViewService.getViewIdFromWorkspaceCatalog).toHaveBeenCalledWith('workspace', 'tasks', 'widget');
    expect(mockNavigate.mock.calls).toEqual([[`/app/workspace/grid?r=${ROW_ID}`]]);
  });

  it('goes to the first tab when the database opens through its own page', async () => {
    (ViewService.getViewIdFromWorkspaceCatalog as jest.Mock).mockResolvedValue('database');
    serverHas([
      view('database', { extra: { is_space: false, is_database_container: true }, children: [view('grid')] }),
      rowPage,
    ]);
    await openRow();
    expect(mockNavigate.mock.calls).toEqual([[`/app/workspace/grid?r=${ROW_ID}`]]);
  });

  it('goes to the stored view when nothing names the database of the row', async () => {
    serverHas([view('grid')]);
    await openRow();
    expect(mockNavigate.mock.calls).toEqual([['/app/workspace/widget']]);
  });

  it('looks for no other view when the person has no access', async () => {
    serverHas([], serverError(ERROR_CODE.NOT_HAS_PERMISSION));
    await openRow();
    expect((ViewService.get as jest.Mock).mock.calls).toEqual([['workspace', 'widget']]);
    expect(mockNavigate.mock.calls).toEqual([['/app/workspace/widget']]);
  });

  it('opens the automation of a failed run through another view of its database when the named view is gone', async () => {
    const database = 'bcbbf78c-9f95-45a8-b79d-1573a789da37';
    const search = failureRuleSearch({ database_id: database, automation_id: 'bbdd71d4-01db-44d4-adb4-862f8ef55962' });

    serverHas([view('grid')]);
    await open('widget', undefined, search);
    expect(ViewService.getViewIdFromWorkspaceCatalog).toHaveBeenCalledWith('workspace', database, 'widget');
    expect(mockNavigate.mock.calls).toEqual([[`/app/workspace/grid?${search}`]]);
  });

  it('opens the block of a page as before', async () => {
    serverHas([view('page', { layout: ViewLayout.Document })]);
    await openRow('page', 'block');
    expect(mockNavigate.mock.calls).toEqual([['/app/workspace/page?blockId=block']]);
  });
});
