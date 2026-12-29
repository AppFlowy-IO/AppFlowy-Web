import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as Y from 'yjs';

let mockDialogConfirm: () => void;
const mockLoadView = jest.fn();
const mockBindViewSync = jest.fn((doc: Y.Doc) => ({ doc }));
const mockScheduleDeferredCleanup = jest.fn();
const mockRestorePage = jest.fn();
const mockDeleteTrash = jest.fn();
const mockLoadTrash = jest.fn();
const mockNotifyError = jest.fn();
const mockNotifyDefault = jest.fn();
const firstRow = { view_id: 'row-page-id', name: 'Row page', created_at: 1, last_edited_time: 1 };
let mockTrashRows: (typeof firstRow & {
  access_level?: AccessLevel;
  database_id?: string;
  row_id?: string;
  isRowPage?: false;
  extra?: { dashboard_owner?: string };
})[] = [firstRow];
let mockRole: Role;
let mockWorkspaceId: string;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: 'ja-JP' } }),
}));

jest.mock('@/components/app/app.hooks', () => ({
  useCurrentWorkspaceId: () => mockWorkspaceId,
  useUserWorkspaceInfo: () => ({ selectedWorkspace: { id: mockWorkspaceId, role: mockRole } }),
  useScheduleDeferredCleanup: () => mockScheduleDeferredCleanup,
  useAppTrash: () => ({
    trashList: mockTrashRows,
    loadTrash: mockLoadTrash,
  }),
  useAppOperations: () => ({
    restorePage: mockRestorePage,
    deleteTrash: mockDeleteTrash,
    loadView: mockLoadView,
    bindViewSync: mockBindViewSync,
  }),
}));

jest.mock('@/application/row-document/lifecycle', () => ({
  getRowDocumentSourceFromView: (view: { view_id: string; database_id?: string; row_id?: string; isRowPage?: false }) =>
    view.isRowPage === false
      ? null
      : {
          database_id: view.database_id ?? 'database-id',
          database_view_id: 'database-view-id',
          row_id: view.row_id ?? view.view_id,
        },
}));

jest.mock('@/application/database-yjs/dispatch/row-lifecycle', () => ({
  removeRowsFromDatabase: jest.fn(),
  restoreSoftDeletedRowsInDatabase: jest.fn(),
}));

jest.mock('@/components/_shared/notify', () => ({
  notify: {
    default: mockNotifyDefault,
    error: mockNotifyError,
  },
}));

jest.mock('@/components/_shared/modal', () => ({
  NormalModal: ({ open, onOk, onClose, okLoading, closable, cancelButtonProps, title, children }: {
    open: boolean;
    onOk: () => void;
    onClose: () => void;
    okLoading?: boolean;
    closable?: boolean;
    cancelButtonProps?: { disabled?: boolean };
    title: React.ReactNode;
    children: React.ReactNode;
  }) => {
    mockDialogConfirm = onOk;
    return open ? (
      <div role='dialog'>
        {title}
        {children}
        {closable !== false && <button onClick={onClose}>close</button>}
        <button {...cancelButtonProps} onClick={onClose}>
          cancel
        </button>
        <button data-testid='confirm-permanent-delete' disabled={okLoading} onClick={onOk}>
          confirm
        </button>
      </div>
    ) : null;
  },
}));

jest.mock('@/components/_shared/skeleton/TableSkeleton', () => ({
  __esModule: true,
  default: () => null,
}));

import {
  removeRowsFromDatabase,
  restoreSoftDeletedRowsInDatabase,
} from '@/application/database-yjs/dispatch/row-lifecycle';
import { ERROR_CODE } from '@/application/constants';
import { getOrCreateDatabaseHistoryManager, runDatabaseAction } from '@/application/database-yjs/history';
import { setCurrentSession } from '@/application/sync-outbox';
import {
  AccessLevel,
  Role,
  YDatabase,
  YDatabaseView,
  YjsDatabaseKey,
  YjsEditorKey,
  YSharedRoot,
} from '@/application/types';
import TrashPage from '@/pages/TrashPage';

const capturedMarkerKey = 'captured-history-marker';
const trashMarkerKey = 'trash-lifecycle-marker';

function createDatabaseFixture() {
  const doc = new Y.Doc();
  const sharedRoot = doc.getMap(YjsEditorKey.data_section) as YSharedRoot;
  const database = new Y.Map() as YDatabase;

  sharedRoot.set(YjsEditorKey.database, database);
  return { database, doc, sharedRoot };
}

function setRows(database: YDatabase, rows: { id: string; is_deleted?: boolean }[]) {
  const views = new Y.Map<YDatabaseView>();
  const view = new Y.Map() as YDatabaseView;

  view.set(YjsDatabaseKey.is_inline, true);
  view.set(YjsDatabaseKey.row_orders, Y.Array.from(rows.map((row) => ({ height: 36, ...row }))));
  views.set('inline-view-id', view);
  database.set(YjsDatabaseKey.views, views);
}

function createRedoState(doc: Y.Doc, sharedRoot: YSharedRoot) {
  const history = getOrCreateDatabaseHistoryManager(doc);

  runDatabaseAction(doc, { type: 'database.test-marker' }, () => {
    sharedRoot.set(capturedMarkerKey, true);
  });
  history.undo();

  expect(sharedRoot.has(capturedMarkerKey)).toBe(false);
  expect(history.canUndo()).toBe(false);
  expect(history.canRedo()).toBe(true);
  return history;
}

function createTrackedLifecycleMutation(marker: string) {
  return (sharedRoot: YSharedRoot, database: YDatabase) => {
    const doc = sharedRoot.doc;

    if (!doc) throw new Error('database document not found');

    // Production row-lifecycle helpers use the same nested history wrapper.
    // The TrashPage's outer skip transaction must take precedence over it.
    runDatabaseAction(doc, { type: 'database.test-trash-row-lifecycle' }, () => {
      database.set(trashMarkerKey, marker);
    });
  };
}

describe('TrashPage row lifecycle ordering', () => {
  beforeEach(() => {
    mockWorkspaceId = 'workspace-id';
    mockRole = Role.Owner;
    mockTrashRows = [firstRow];
    jest.clearAllMocks();
    jest.mocked(removeRowsFromDatabase).mockReset();
    jest.mocked(restoreSoftDeletedRowsInDatabase).mockReset();
    mockLoadView.mockRejectedValue(new Error('database unavailable'));
    mockLoadTrash.mockReset().mockResolvedValue(undefined);
  });

  it.each([AccessLevel.ReadOnly, AccessLevel.ReadAndComment, AccessLevel.ReadAndWrite, undefined])(
    'keeps a shared entry visible without offering destructive actions at access level %s',
    (level) => {
      mockRole = Role.Member;
      mockTrashRows = [{ ...firstRow, access_level: level }];
      render(<TrashPage />);

      expect(screen.getByText(firstRow.name)).toBeTruthy();
      for (const id of ['trash-restore-button', 'trash-delete-button']) {
        const button = screen.getByTestId<HTMLButtonElement>(id);

        expect(button.disabled).toBe(true);
        fireEvent.click(button);
      }

      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'trash.restoreAll' }).disabled).toBe(true);
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'trash.deleteAll' }).disabled).toBe(true);
      expect(mockLoadView).not.toHaveBeenCalled();
      expect(mockRestorePage).not.toHaveBeenCalled();
      expect(screen.queryByTestId('confirm-permanent-delete')).toBeNull();
    }
  );

  it('keeps individual Full access actions available in a mixed list and limits bulk actions', async () => {
    const { doc } = createDatabaseFixture();

    mockLoadView.mockResolvedValue(doc);
    mockRole = Role.Member;
    mockTrashRows = [
      { ...firstRow, access_level: AccessLevel.FullAccess },
      { ...firstRow, view_id: 'shared-page', access_level: AccessLevel.ReadAndWrite },
    ];
    render(<TrashPage />);
    const [full, shared] = screen.getAllByTestId<HTMLButtonElement>('trash-restore-button');

    expect(shared.disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'trash.restoreAll' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'trash.deleteAll' }).disabled).toBe(true);
    fireEvent.click(full);
    await waitFor(() => expect(mockRestorePage).toHaveBeenCalledWith(firstRow.view_id));
    expect(jest.mocked(restoreSoftDeletedRowsInDatabase).mock.calls[0]?.[2]).toEqual([firstRow.view_id]);
  });

  it.each(['row', 'all'])('cancels a pending %s deletion even if Full access returns', (scope) => {
    mockRole = Role.Member;
    mockTrashRows = [{ ...firstRow, access_level: AccessLevel.FullAccess }];
    const { rerender } = render(<TrashPage />);

    fireEvent.click(scope === 'row' ? screen.getByTestId('trash-delete-button') : screen.getByText('trash.deleteAll'));
    expect(screen.getByTestId('confirm-permanent-delete')).toBeTruthy();
    mockTrashRows = [{ ...firstRow, access_level: AccessLevel.ReadAndWrite }];
    rerender(<TrashPage />);
    expect(screen.queryByTestId('confirm-permanent-delete')).toBeNull();
    mockDialogConfirm();
    mockTrashRows = [{ ...firstRow, access_level: AccessLevel.FullAccess }];
    rerender(<TrashPage />);
    expect(screen.queryByRole('dialog')).toBeNull();
    mockDialogConfirm();
    expect(mockLoadView).not.toHaveBeenCalled();
    expect(mockDeleteTrash).not.toHaveBeenCalled();
  });

  it.each(['row', 'all'])('does not carry a pending %s deletion across workspace changes', (scope) => {
    const { rerender } = render(<TrashPage />);

    fireEvent.click(scope === 'row' ? screen.getByTestId('trash-delete-button') : screen.getByText('trash.deleteAll'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    mockWorkspaceId = 'another-workspace';
    rerender(<TrashPage />);
    expect(screen.queryByRole('dialog')).toBeNull();
    mockWorkspaceId = 'workspace-id';
    rerender(<TrashPage />);
    expect(screen.queryByRole('dialog')).toBeNull();
    mockDialogConfirm();
    expect(mockLoadView).not.toHaveBeenCalled();
  });

  it.each([
    ['empty', []],
    ['added', [firstRow, { ...firstRow, view_id: 'added' }]],
    ['replaced', [{ ...firstRow, view_id: 'replacement' }]],
  ] as const)('cancels Delete All when the set of pages changes (%s)', (_, rows) => {
    const { rerender } = render(<TrashPage />);

    fireEvent.click(screen.getByText('trash.deleteAll'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    mockTrashRows = [...rows];
    rerender(<TrashPage />);
    expect(screen.queryByRole('dialog')).toBeNull();
    mockDialogConfirm();
    mockTrashRows = [{ ...firstRow, view_id: 'new' }];
    rerender(<TrashPage />);
    expect(screen.queryByRole('dialog')).toBeNull();
    mockTrashRows = [firstRow];
    rerender(<TrashPage />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockLoadView).not.toHaveBeenCalled();
    expect(mockDeleteTrash).not.toHaveBeenCalled();
  });

  it('keeps Delete All open when a refresh only reorders or renames the same pages', () => {
    const second = { ...firstRow, view_id: 'second' };

    mockTrashRows = [firstRow, second];
    const { rerender } = render(<TrashPage />);

    fireEvent.click(screen.getByText('trash.deleteAll'));
    mockTrashRows = [second, { ...firstRow, name: 'Renamed' }];
    rerender(<TrashPage />);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('keeps a single deletion on unrelated changes and cancels it when the selected page leaves Trash', () => {
    const second = { ...firstRow, view_id: 'second' };
    const { rerender } = render(<TrashPage />);

    fireEvent.click(screen.getByTestId('trash-delete-button'));
    mockTrashRows = [second, firstRow];
    rerender(<TrashPage />);
    expect(screen.getByRole('dialog')).toBeTruthy();
    mockTrashRows = [second];
    rerender(<TrashPage />);
    expect(screen.queryByRole('dialog')).toBeNull();
    mockTrashRows = [firstRow, second];
    rerender(<TrashPage />);
    expect(screen.queryByRole('dialog')).toBeNull();
    mockDialogConfirm();
    expect(mockLoadView).not.toHaveBeenCalled();
  });

  it('leaves a page in Trash that arrived after the Delete All dialog was opened', async () => {
    const inTrash = new Set(['row-page-id', 'other-row-page']);

    mockTrashRows = [firstRow, { ...firstRow, view_id: 'other-row-page' }];
    mockLoadView.mockResolvedValue(createDatabaseFixture().doc);
    mockDeleteTrash.mockImplementation(async (viewIds?: string[]) => {
      for (const id of viewIds ?? [...inTrash]) inTrash.delete(id);
    });
    render(<TrashPage />);
    fireEvent.click(screen.getByText('trash.deleteAll'));
    // This browser has not heard of it yet.
    inTrash.add('new-page');
    fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

    await waitFor(() => expect(mockDeleteTrash).toHaveBeenCalled());
    expect([...inTrash]).toEqual(['new-page']);
  });

  it('deletes the pages of rows first, because the access to them ends with their database', async () => {
    const otherPage = { ...firstRow, isRowPage: false } as const;

    mockTrashRows = [
      { ...otherPage, view_id: 'database-page' },
      firstRow,
      { ...otherPage, view_id: 'document-page' },
      { ...firstRow, view_id: 'other-row-page' },
    ];
    mockLoadView.mockResolvedValue(createDatabaseFixture().doc);
    render(<TrashPage />);
    fireEvent.click(screen.getByText('trash.deleteAll'));
    fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

    await waitFor(() =>
      expect(mockDeleteTrash.mock.calls).toEqual([
        [
          ['row-page-id', 'other-row-page'],
          ['database-page', 'document-page'],
        ],
      ])
    );
  });

  it('reads the list again after a deletion failed half-way', async () => {
    mockTrashRows = [firstRow, { ...firstRow, view_id: 'other-row-page' }];
    mockLoadView.mockResolvedValue(createDatabaseFixture().doc);
    mockDeleteTrash.mockRejectedValueOnce(new Error('offline'));
    render(<TrashPage />);
    fireEvent.click(screen.getByText('trash.deleteAll'));
    mockLoadTrash.mockClear();
    fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

    await waitFor(() => expect(mockNotifyError).toHaveBeenCalledWith('Failed to delete page: offline'));
    expect(mockLoadTrash.mock.calls).toEqual([['workspace-id', { ensureFreshAfterInFlight: true }]]);
  });

  describe('when a dashboard was deleted with the views of its widgets', () => {
    const page = (view_id: string, name: string, dashboard_owner?: string) =>
      ({ ...firstRow, view_id, name, isRowPage: false, extra: { dashboard_owner } } as const);
    const getRow = (name: string) => screen.getByText(name).closest<HTMLElement>('tr')!;
    const getNames = () => screen.getAllByTestId('trash-table-row').map((row) => within(row).getAllByRole('cell')[0].textContent);

    beforeEach(() => {
      mockTrashRows = [
        page('document', 'Document'),
        page('nested-board', 'Board (2)', 'nested-dashboard'),
        page('nested-dashboard', 'Dashboard (1)', 'dashboard'),
        page('board', 'Board (1)', 'dashboard'),
        page('dashboard', 'Dashboard'),
      ];
    });

    it('lists only the dashboard, because nobody knows these views as pages', () => {
      render(<TrashPage />);
      expect(getNames()).toEqual(['Document', 'Dashboard']);
    });

    it('restores the views before their dashboard, also when one of them cannot be restored', async () => {
      mockRestorePage.mockRejectedValueOnce(new Error('not found'));
      render(<TrashPage />);
      fireEvent.click(within(getRow('Dashboard')).getByTestId('trash-restore-button'));

      await waitFor(() => expect(mockLoadTrash).toHaveBeenCalledTimes(2));
      expect(mockRestorePage.mock.calls).toEqual([['nested-dashboard'], ['board'], ['nested-board'], ['dashboard']]);
      expect(mockNotifyError).not.toHaveBeenCalled();
    });

    it('deletes the views with their dashboard', async () => {
      render(<TrashPage />);
      fireEvent.click(within(getRow('Dashboard')).getByTestId('trash-delete-button'));
      fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

      await waitFor(() => expect(mockDeleteTrash).toHaveBeenCalled());
      expect(mockDeleteTrash.mock.calls).toEqual([[['nested-board', 'nested-dashboard', 'board', 'dashboard']]]);
    });

    it('deletes the views with all other pages', async () => {
      render(<TrashPage />);
      fireEvent.click(screen.getByText('trash.deleteAll'));
      fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

      await waitFor(() => expect(mockDeleteTrash).toHaveBeenCalled());
      expect(mockDeleteTrash.mock.calls).toEqual([[mockTrashRows.map((view) => view.view_id)]]);
    });

    it('lists a view that was deleted alone, because it can only be restored here', async () => {
      mockTrashRows = [page('board', 'Board (1)', 'dashboard')];
      render(<TrashPage />);
      fireEvent.click(within(getRow('Board (1)')).getByTestId('trash-restore-button'));

      await waitFor(() => expect(mockRestorePage.mock.calls).toEqual([['board']]));
    });

    it('lists a view without Full access, and deletes the dashboard without it', async () => {
      mockRole = Role.Member;
      mockTrashRows = [
        { ...page('board', 'Board (1)', 'dashboard'), access_level: AccessLevel.ReadAndWrite },
        { ...page('dashboard', 'Dashboard'), access_level: AccessLevel.FullAccess },
      ];
      render(<TrashPage />);
      expect(getNames()).toEqual(['Board (1)', 'Dashboard']);
      fireEvent.click(within(getRow('Dashboard')).getByTestId('trash-delete-button'));
      fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

      await waitFor(() => expect(mockDeleteTrash.mock.calls).toEqual([[['dashboard']]]));
    });
  });

  it('identifies all pages in the Delete All confirmation even for a single trash entry', () => {
    render(<TrashPage />);
    fireEvent.click(screen.getByText('trash.deleteAll'));

    expect(screen.getByText('trash.confirmDeleteAll.title')).toBeTruthy();
    expect(screen.getByText('trash.confirmDeleteAll.caption')).toBeTruthy();
    expect(mockDeleteTrash).not.toHaveBeenCalled();
  });

  it.each([
    ['Row page', 'Row page'],
    ['', 'menuAppHeader.defaultNewPageName'],
  ])('keeps the page title or fallback for a single deletion of "%s"', (name, expected) => {
    mockTrashRows = [{ ...firstRow, name }];
    render(<TrashPage />);
    fireEvent.click(screen.getByTestId('trash-delete-button'));

    expect(screen.getByText(`button.delete: ${expected}`)).toBeTruthy();
    expect(screen.getByText('trash.confirmDeleteTitle')).toBeTruthy();
  });

  it('formats creation and modification times in the app language and skips invalid dates', () => {
    mockTrashRows = [firstRow, { ...firstRow, view_id: 'invalid-dates', created_at: NaN, last_edited_time: NaN }];
    render(<TrashPage />);
    const expected = new Date(firstRow.created_at).toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' });

    expect(screen.getAllByText(expected)).toHaveLength(2);
    expect(screen.queryByText('Invalid Date')).toBeNull();
  });

  it.each(['restore', 'delete'] as const)('retains a single database binding through bulk %s', async (action) => {
    const { doc } = createDatabaseFixture();
    const folderAction = action === 'restore' ? mockRestorePage : mockDeleteTrash;
    const mutate = action === 'restore' ? restoreSoftDeletedRowsInDatabase : removeRowsFromDatabase;
    let finishFolder!: () => void;

    mockTrashRows = [firstRow, { ...firstRow, view_id: 'other-row-page' }];
    mockLoadView.mockResolvedValue(doc);
    folderAction.mockImplementationOnce(() => new Promise<void>((resolve) => { finishFolder = resolve; }));
    render(<TrashPage />);
    fireEvent.click(screen.getByText(action === 'restore' ? 'trash.restoreAll' : 'trash.deleteAll'));
    if (action === 'delete') fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

    await waitFor(() => expect(folderAction).toHaveBeenCalled());
    expect(folderAction.mock.calls).toEqual([[action === 'restore' ? undefined : ['row-page-id', 'other-row-page']]]);
    expect(mockLoadView).toHaveBeenCalledTimes(1);
    expect(mockBindViewSync).toHaveBeenCalledTimes(1);
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(jest.mocked(mutate).mock.calls[0]?.[2]).toEqual(['row-page-id', 'other-row-page']);
    expect(mockScheduleDeferredCleanup).not.toHaveBeenCalled();
    finishFolder();
    await waitFor(() => expect(mockScheduleDeferredCleanup).toHaveBeenCalledWith(doc.guid));
    expect(mockScheduleDeferredCleanup).toHaveBeenCalledTimes(1);
  });

  it.each(['row', 'all'])('keeps %s restore busy through the list refresh and prevents a second mutation', async (scope) => {
    const { doc } = createDatabaseFixture();
    let release!: () => void;

    mockLoadView.mockResolvedValue(doc);
    mockLoadTrash.mockResolvedValueOnce(undefined).mockImplementationOnce(
      () => new Promise<void>((resolve) => { release = resolve; })
    );
    render(<TrashPage />);
    const row = screen.getByTestId<HTMLButtonElement>('trash-restore-button');
    const all = screen.getByRole<HTMLButtonElement>('button', { name: 'trash.restoreAll' });
    const action = scope === 'all' ? all : row;

    fireEvent.click(action);
    fireEvent.click(action);
    await waitFor(() => expect(mockLoadTrash).toHaveBeenCalledTimes(2));
    expect(mockRestorePage).toHaveBeenCalledTimes(1);
    expect(action.querySelector('[role="progressbar"]')).toBeTruthy();
    expect(row.disabled).toBe(true);
    expect(all.disabled).toBe(true);
    expect(screen.getByTestId<HTMLButtonElement>('trash-delete-button').disabled).toBe(true);
    release();
    await waitFor(() => expect(action.disabled).toBe(false));
  });

  it('keeps the Trash entry when loading the database for restore fails', async () => {
    render(<TrashPage />);

    fireEvent.click(screen.getByTestId('trash-restore-button'));

    await waitFor(() => {
      expect(mockNotifyError).toHaveBeenCalledWith('Failed to restore page: database unavailable');
    });
    expect(mockRestorePage).not.toHaveBeenCalled();
    expect(screen.getByTestId<HTMLButtonElement>('trash-restore-button').disabled).toBe(false);
    expect(mockScheduleDeferredCleanup).not.toHaveBeenCalled();
  });

  it('keeps the Trash entry when the permanent-delete database mutation fails', async () => {
    const doc = new Y.Doc();

    doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, new Y.Map());
    mockLoadView.mockResolvedValue(doc);
    jest.mocked(removeRowsFromDatabase).mockImplementation(() => {
      throw new Error('database mutation failed');
    });

    render(<TrashPage />);

    fireEvent.click(screen.getByTestId('trash-delete-button'));
    fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

    await waitFor(() => {
      expect(mockNotifyError).toHaveBeenCalledWith('Failed to delete page: database mutation failed');
    });
    expect(mockDeleteTrash).not.toHaveBeenCalled();
    expect(mockScheduleDeferredCleanup).toHaveBeenCalledWith(doc.guid);
  });

  it('restores a row from global Trash without adding history or clearing redo', async () => {
    const { database, doc, sharedRoot } = createDatabaseFixture();
    const history = createRedoState(doc, sharedRoot);

    mockLoadView.mockResolvedValue(doc);
    jest.mocked(restoreSoftDeletedRowsInDatabase).mockImplementation(createTrackedLifecycleMutation('restored'));

    render(<TrashPage />);

    fireEvent.click(screen.getByTestId('trash-restore-button'));

    await waitFor(() => {
      expect(mockRestorePage).toHaveBeenCalledWith('row-page-id');
    });
    expect(database.get(trashMarkerKey)).toBe('restored');
    expect(mockBindViewSync).toHaveBeenCalledWith(doc, { retain: true });
    expect(mockScheduleDeferredCleanup).toHaveBeenCalledWith(doc.guid);
    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(true);
  });

  it('permanently deletes a row from global Trash without adding history or clearing redo', async () => {
    const { database, doc, sharedRoot } = createDatabaseFixture();
    const history = createRedoState(doc, sharedRoot);

    mockLoadView.mockResolvedValue(doc);
    jest.mocked(removeRowsFromDatabase).mockImplementation(createTrackedLifecycleMutation('permanently-deleted'));

    render(<TrashPage />);

    fireEvent.click(screen.getByTestId('trash-delete-button'));
    fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

    await waitFor(() => {
      expect(mockDeleteTrash).toHaveBeenCalledWith(['row-page-id']);
    });
    expect(database.get(trashMarkerKey)).toBe('permanently-deleted');
    expect(mockScheduleDeferredCleanup).toHaveBeenCalledWith(doc.guid);
    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(true);
  });

  it.each(['restore', 'delete'] as const)(
    'reads the current rows from the server before %s, without the view the row was deleted from',
    async (action) => {
      const { doc } = createDatabaseFixture();

      mockLoadView.mockResolvedValue(doc);
      render(<TrashPage />);
      fireEvent.click(screen.getByTestId(`trash-${action}-button`));
      if (action === 'delete') fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

      await waitFor(() => expect(action === 'restore' ? mockRestorePage : mockDeleteTrash).toHaveBeenCalled());
      expect(mockLoadView).toHaveBeenCalledWith('database-view-id', false, false, {
        databaseId: 'database-id',
        databaseMetadataOnly: true,
        forceFetch: true,
        ...(action === 'delete' && { signal: expect.any(AbortSignal) }),
      });
    }
  );

  describe('while the database is being read', () => {
    let rerender: ReturnType<typeof render>['rerender'];

    /** Starts the action and returns how to let the server answer it. */
    async function start(action: 'restore' | 'delete' | 'delete all', error?: unknown) {
      let answer!: () => void;

      mockLoadView.mockReturnValueOnce(
        new Promise((resolve, reject) => {
          answer = () => (error ? reject(error) : resolve(createDatabaseFixture().doc));
        })
      );
      fireEvent.click(action === 'delete all' ? screen.getByText('trash.deleteAll') : screen.getByTestId(`trash-${action}-button`));
      if (action !== 'restore') fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));
      return () => act(async () => answer());
    }

    /** Another workspace opens while the page stays on the screen. */
    function openWorkspace(workspaceId: string, rows = [{ ...firstRow, view_id: `${workspaceId}-page` }]) {
      setCurrentSession({ userId: 'user-id', workspaceId });
      mockWorkspaceId = workspaceId;
      mockTrashRows = rows;
      rerender(<TrashPage />);
    }

    function changeTrash(rows: typeof mockTrashRows, role = Role.Owner) {
      mockTrashRows = rows;
      mockRole = role;
      rerender(<TrashPage />);
    }

    const removedRows = () => jest.mocked(removeRowsFromDatabase).mock.calls.flatMap(([, , rowIds]) => rowIds);

    function expectNoChange() {
      expect(restoreSoftDeletedRowsInDatabase).not.toHaveBeenCalled();
      expect(removedRows()).toEqual([]);
      expect(mockRestorePage).not.toHaveBeenCalled();
      expect(mockDeleteTrash).not.toHaveBeenCalled();
    }

    beforeEach(() => {
      setCurrentSession({ userId: 'user-id', workspaceId: 'workspace-id' });
      ({ rerender } = render(<TrashPage />));
    });
    afterEach(() => setCurrentSession(null));

    it('deletes only the confirmed pages when another one arrives', async () => {
      const answer = await start('delete all');

      changeTrash([firstRow, { ...firstRow, view_id: 'unconfirmed-page' }]);
      await answer();
      expect(removedRows()).toEqual(['row-page-id']);
      expect(mockDeleteTrash.mock.calls).toEqual([[['row-page-id']]]);
      expect(mockNotifyError).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('leaves a page alone that somebody else takes out of Trash, and deletes the rest', async () => {
      const otherRow = { ...firstRow, view_id: 'other-row-page' };

      changeTrash([firstRow, otherRow]);
      const answer = await start('delete all');

      changeTrash([otherRow]);
      await answer();
      expect(removedRows()).toEqual(['other-row-page']);
      expect(mockDeleteTrash.mock.calls).toEqual([[['other-row-page']]]);
      expect(mockNotifyError).not.toHaveBeenCalled();
    });

    it('ends without a change when somebody else takes the only page out of Trash', async () => {
      const answer = await start('delete');

      changeTrash([]);
      expect(screen.getByRole('dialog').textContent).toContain('button.delete: Row page');
      await answer();
      expectNoChange();
      expect(mockNotifyError).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it.each(['delete', 'delete all'] as const)('changes nothing with %s and says so when the access is lost', async (action) => {
      const answer = await start(action);

      changeTrash([firstRow], Role.Member);
      await answer();
      expectNoChange();
      expect(mockNotifyError.mock.calls).toEqual([['Failed to delete page: userError.PERMISSION_REQUIRED']]);
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it.each(['restore', 'delete', 'delete all'] as const)(
      'says that %s has stopped when another workspace opens, and lets the person work there',
      async (action) => {
        const answer = await start(action);

        openWorkspace('other-workspace-id');
        expect(screen.queryByRole('dialog')).toBeNull();
        for (const id of ['trash-restore-button', 'trash-delete-button']) {
          expect(screen.getByTestId<HTMLButtonElement>(id).disabled).toBe(false);
        }

        await answer();
        expectNoChange();
        expect(mockBindViewSync).not.toHaveBeenCalled();
        expect(mockNotifyError.mock.calls).toEqual([
          [`Failed to ${action === 'restore' ? 'restore' : 'delete'} page: The workspace was switched or closed`],
        ]);
      }
    );

    it('still deletes a page without a database when another workspace opens', async () => {
      const answer = await start('delete', { code: ERROR_CODE.RECORD_NOT_FOUND, message: 'Record not found' });

      openWorkspace('other-workspace-id');
      await answer();
      expect(mockDeleteTrash.mock.calls).toEqual([[['row-page-id']]]);
      expect(mockNotifyError).not.toHaveBeenCalled();
    });

    it.each([
      ['restore', ['other-workspace-id']],
      ['delete', ['other-workspace-id']],
      // Also when the first workspace is open again.
      ['restore', ['other-workspace-id', 'workspace-id']],
    ] as const)('does not %s after a switch to %p, because the server would not get the row', async (action, opened) => {
      const answer = await start(action);

      for (const workspaceId of opened) setCurrentSession({ userId: 'user-id', workspaceId });
      await answer();
      expectNoChange();
      expect(mockNotifyError.mock.calls).toEqual([[`Failed to ${action} page: The workspace was switched or closed`]]);
    });

    it.each(['close', 'cancel'])('cancels the deletion with %s', async (button) => {
      const answer = await start('delete');

      fireEvent.click(screen.getByText(button));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(mockLoadView.mock.calls[0][3].signal.aborted).toBe(true);
      // The answer can already be on its way.
      await answer();
      expectNoChange();
      expect(mockNotifyError).not.toHaveBeenCalled();
    });

    it('deletes only once when it is confirmed again', async () => {
      const answer = await start('delete');

      // Enter confirms, too.
      mockDialogConfirm();
      expect(mockLoadView).toHaveBeenCalledTimes(1);
      await answer();
      expect(mockDeleteTrash.mock.calls).toEqual([[['row-page-id']]]);
    });

    it('does not cancel once the rows have changed, even before the next redraw', async () => {
      const answer = await start('delete');

      mockDeleteTrash.mockImplementationOnce(async () => {
        fireEvent.click(screen.getByText('cancel'));
        throw new Error('offline');
      });
      await answer();
      expect(removeRowsFromDatabase).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('dialog')).toBeTruthy();
      expect(mockNotifyError.mock.calls).toEqual([['Failed to delete page: offline']]);
    });

    it('goes on with a deletion that has begun when another workspace opens, and reports how it ends', async () => {
      let fail!: () => void;

      mockDeleteTrash.mockReturnValueOnce(new Promise((_, reject) => { fail = () => reject(new Error('offline')); }));
      const answer = await start('delete');

      await answer();
      expect(mockDeleteTrash).toHaveBeenCalledTimes(1);
      openWorkspace('other-workspace-id');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByTestId<HTMLButtonElement>('trash-delete-button').disabled).toBe(false);
      await act(async () => fail());
      expect(mockNotifyError.mock.calls).toEqual([['Failed to delete page: offline']]);
    });

    it('goes on with the next deletion when a cancelled one ends', async () => {
      const answerCancelled = await start('delete');

      fireEvent.click(screen.getByText('cancel'));
      const answer = await start('delete');

      await answerCancelled();
      expect(screen.getByTestId<HTMLButtonElement>('confirm-permanent-delete').disabled).toBe(true);
      expectNoChange();
      await answer();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mockDeleteTrash.mock.calls).toEqual([[['row-page-id']]]);
    });
  });

  it.each([
    ['the database is gone', { code: ERROR_CODE.RECORD_NOT_FOUND, message: 'Record not found' }],
    ['the user has lost access to it', { code: ERROR_CODE.NOT_HAS_PERMISSION, message: 'Not enough permissions' }],
  ])('deletes a page although %s, but does not restore it', async (_, error) => {
    mockLoadTrash.mockResolvedValue(undefined);
    mockLoadView.mockRejectedValue(error);
    render(<TrashPage />);
    fireEvent.click(screen.getByTestId('trash-restore-button'));
    await waitFor(() => expect(mockNotifyError).toHaveBeenCalledWith(`Failed to restore page: ${error.message}`));
    expect(mockRestorePage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('trash-delete-button'));
    fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));
    await waitFor(() => expect(mockDeleteTrash).toHaveBeenCalledWith(['row-page-id']));
    expect(mockNotifyError).toHaveBeenCalledTimes(1);
    expect(removeRowsFromDatabase).not.toHaveBeenCalled();
  });

  it('changes no row when one of the databases cannot be read', async () => {
    const { doc } = createDatabaseFixture();

    mockTrashRows = [firstRow, { ...firstRow, view_id: 'other-row-page', database_id: 'other-database-id' }];
    mockLoadView.mockResolvedValueOnce(doc).mockRejectedValueOnce(new Error('offline'));
    render(<TrashPage />);
    fireEvent.click(screen.getByText('trash.deleteAll'));
    fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

    await waitFor(() => expect(mockNotifyError).toHaveBeenCalledWith('Failed to delete page: offline'));
    expect(removeRowsFromDatabase).not.toHaveBeenCalled();
    expect(mockDeleteTrash).not.toHaveBeenCalled();
    expect(mockScheduleDeferredCleanup).toHaveBeenCalledWith(doc.guid);
  });

  describe('when a row is back in its database but its page is still in Trash', () => {
    const livePage = { ...firstRow, view_id: 'live-page', row_id: 'live-row', name: 'Live' };
    const deletedPage = { ...firstRow, view_id: 'deleted-page', row_id: 'deleted-row', name: 'Deleted' };

    beforeEach(() => {
      const { database, doc } = createDatabaseFixture();

      setRows(database, [{ id: 'live-row' }, { id: 'deleted-row', is_deleted: true }]);
      mockLoadView.mockResolvedValue(doc);
      mockRestorePage.mockResolvedValue(undefined);
      mockTrashRows = [livePage, deletedPage];
    });

    const removedRows = () => jest.mocked(removeRowsFromDatabase).mock.calls.flatMap(([, , rowIds]) => rowIds);

    it('takes the page out of Trash instead of deleting it with the row', async () => {
      render(<TrashPage />);
      fireEvent.click(screen.getAllByTestId('trash-delete-button')[0]);
      fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

      await waitFor(() => expect(mockRestorePage).toHaveBeenCalledWith('live-page'));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(removedRows()).toEqual([]);
      expect(mockDeleteTrash).not.toHaveBeenCalled();
      expect(mockNotifyDefault).toHaveBeenCalledWith('trash.keptRowsInUse');
    });

    it('still deletes a row that is deleted in its database', async () => {
      render(<TrashPage />);
      fireEvent.click(screen.getAllByTestId('trash-delete-button')[1]);
      fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

      await waitFor(() => expect(mockDeleteTrash).toHaveBeenCalledWith(['deleted-page']));
      expect(removedRows()).toEqual(['deleted-row']);
      expect(mockRestorePage).not.toHaveBeenCalled();
      expect(mockNotifyDefault).not.toHaveBeenCalled();
    });

    it('restores the row that the page belongs to', async () => {
      render(<TrashPage />);
      fireEvent.click(screen.getAllByTestId('trash-restore-button')[1]);

      await waitFor(() => expect(mockRestorePage).toHaveBeenCalledWith('deleted-page'));
      expect(jest.mocked(restoreSoftDeletedRowsInDatabase).mock.calls[0][2]).toEqual(['deleted-row']);
    });

    it('takes the page out of Trash before Delete All deletes the rest', async () => {
      render(<TrashPage />);
      fireEvent.click(screen.getByText('trash.deleteAll'));
      fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

      await waitFor(() => expect(mockDeleteTrash.mock.calls).toEqual([[['deleted-page']]]));
      expect(removedRows()).toEqual(['deleted-row']);
      expect(mockRestorePage.mock.calls).toEqual([['live-page']]);
      expect(mockRestorePage.mock.invocationCallOrder[0]).toBeLessThan(mockDeleteTrash.mock.invocationCallOrder[0]);
    });

    it('takes every such page out of Trash, from every database', async () => {
      mockTrashRows = [livePage, deletedPage, { ...livePage, view_id: 'live-page-2', database_id: 'database-2' }];
      render(<TrashPage />);
      fireEvent.click(screen.getByText('trash.deleteAll'));
      fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

      await waitFor(() => expect(mockDeleteTrash.mock.calls).toEqual([[['deleted-page']]]));
      expect(mockRestorePage.mock.calls).toEqual([['live-page'], ['live-page-2']]);
    });

    it('says that a row is in use although somebody else has taken its page out of Trash meanwhile', async () => {
      let answer!: () => void;
      const doc = await mockLoadView();

      mockLoadView.mockReturnValueOnce(new Promise((resolve) => { answer = () => resolve(doc); }));
      const { rerender } = render(<TrashPage />);

      fireEvent.click(screen.getByText('trash.deleteAll'));
      fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));
      mockTrashRows = [deletedPage];
      rerender(<TrashPage />);
      await act(async () => answer());
      expect(removedRows()).toEqual(['deleted-row']);
      expect(mockDeleteTrash.mock.calls).toEqual([[['deleted-page']]]);
      expect(mockRestorePage).not.toHaveBeenCalled();
      expect(mockNotifyDefault).toHaveBeenCalledWith('trash.keptRowsInUse');
    });

    it('sends no deletion when all the confirmed pages belong to live rows', async () => {
      mockTrashRows = [livePage];
      render(<TrashPage />);
      fireEvent.click(screen.getByText('trash.deleteAll'));
      fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mockRestorePage.mock.calls).toEqual([['live-page']]);
      expect(mockDeleteTrash).not.toHaveBeenCalled();
    });

    it('keeps the dialog open and only deletes confirmed pages when the list changes during restoration', async () => {
      let leaveTrash!: () => void;

      mockRestorePage.mockImplementationOnce(() => new Promise<void>((resolve) => { leaveTrash = resolve; }));
      const { rerender } = render(<TrashPage />);

      fireEvent.click(screen.getByText('trash.deleteAll'));
      fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));
      await waitFor(() => expect(mockRestorePage).toHaveBeenCalled());
      mockTrashRows = [deletedPage, { ...deletedPage, view_id: 'unconfirmed-page' }];
      rerender(<TrashPage />);
      expect(screen.getByRole('dialog').textContent).toContain('trash.confirmDeleteAll.title');
      expect(screen.queryByText('close')).toBeNull();
      expect(screen.getByText<HTMLButtonElement>('cancel').disabled).toBe(true);
      expect(screen.getByTestId<HTMLButtonElement>('confirm-permanent-delete').disabled).toBe(true);
      // Enter confirms, too.
      mockDialogConfirm();
      expect(mockLoadView).toHaveBeenCalledTimes(1);

      leaveTrash();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(mockDeleteTrash.mock.calls).toEqual([[['deleted-page']]]);
    });

    it('does not empty the Trash when the page cannot leave it', async () => {
      mockRestorePage.mockRejectedValue(new Error('offline'));
      render(<TrashPage />);
      fireEvent.click(screen.getByText('trash.deleteAll'));
      fireEvent.click(await screen.findByTestId('confirm-permanent-delete'));

      await waitFor(() => expect(mockNotifyError).toHaveBeenCalledWith('Failed to delete page: offline'));
      expect(mockDeleteTrash).not.toHaveBeenCalled();
    });
  });
});
