import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { Doc } from 'yjs';

import { markDatabaseHistoryDocumentImmutable } from '@/application/database-yjs/immutable';
import { databaseCatalogViewToView, getWorkspaceDatabaseCatalog } from '@/application/services/domains/view';
import { ViewLayout } from '@/application/types';
import { AuthInternalContext } from '@/components/app/contexts/AuthInternalContext';
import { useWorkspaceDatabases } from '@/components/database/dashboard/hooks/useWorkspaceDatabases';
import { DEFAULT_GRID_OPTIONS, GridOptionsContext } from '@/components/database/grid/useGridContext';
import { DropdownMenu, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

import { GridRowMoveProvider } from '../GridRowMoveProvider';
import { HoverControlsProvider } from '../HoverControlsContext';
import RowMenu from '../RowMenu';

const mockLoadViewMeta = jest.fn();
const mockSubmit = jest.fn();
const mockDatabaseContext = jest.fn();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../grid-row-move', () => ({
  GridRowMove: jest.fn(() => ({ submit: mockSubmit, isCurrent: () => true })),
}));
jest.mock('@/application/database-yjs', () => ({
  useDatabaseContext: () => mockDatabaseContext(),
  useDatabase: () => ({ get: () => 'source' }),
}));
jest.mock('@/components/_shared/notify', () => ({
  notify: { success: jest.fn(), warning: jest.fn(), error: jest.fn() },
}));
jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({ loadViewMeta: mockLoadViewMeta }),
  useCurrentWorkspaceId: () => 'workspace',
  useAppOutline: () => [],
}));
jest.mock('@/application/db', () => ({}));
jest.mock('@/application/services/js-services/http/view-api', () => ({}));
jest.mock('@/application/services/domains/view', () => ({
  ...jest.requireActual('@/application/services/js-services/workspace-database-catalog'),
  getWorkspaceDatabaseCatalog: jest.fn(),
}));
jest.mock('@/components/database/dashboard/hooks/useWorkspaceDatabases', () => ({
  useWorkspaceDatabases: jest.fn(),
}));

const base = { icon: null, embedded: false, layout: ViewLayout.Grid, is_container: false, parent_view_id: 'folder' };
const catalog = [
  {
    database_id: 'target',
    views: [
      { ...base, view_id: 'folder', parent_view_id: 'space', name: 'Trip inbox', is_container: true },
      { ...base, view_id: 'row-tab', name: 'Grid' },
    ],
  },
];
const [folder, tab] = catalog[0].views.map((view) => databaseCatalogViewToView('target', view));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getWorkspaceDatabaseCatalog).mockResolvedValue(catalog);
  jest.mocked(useWorkspaceDatabases).mockReturnValue({ databases: catalog, loading: false, error: null });
  mockLoadViewMeta.mockImplementation(async (id: string) => (id === 'folder' ? { ...folder, children: [tab] } : tab));
  mockSubmit.mockResolvedValue('moved');
});

function OpenRowMenu() {
  const [open, setOpen] = useState(true);
  const actions = {
    canInsert: true,
    addAboveLoading: false,
    addBelowLoading: false,
    duplicateLoading: false,
    onAddRowAbove: jest.fn(),
    onAddRowBelow: jest.fn(),
    onDuplicateRow: jest.fn(),
  };

  return (
    <HoverControlsProvider value={{ showPreventDialog: (proceed) => proceed() }}>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger>row menu</DropdownMenuTrigger>
        {open && <RowMenu rowId='row-a' actions={actions} onClose={() => setOpen(false)} onDelete={jest.fn()} />}
      </DropdownMenu>
    </HoverControlsProvider>
  );
}

function renderMenu(mode = 'editable') {
  const databaseDoc = new Doc({ guid: 'source' });

  if (mode === 'history') markDatabaseHistoryDocumentImmutable(databaseDoc);
  mockDatabaseContext.mockReturnValue({
    workspaceId: 'workspace',
    activeViewId: 'tab-a',
    databaseDoc,
    loadViewMeta: mockLoadViewMeta,
    canWrite: true,
    readOnly: mode === 'read-only',
  });
  const auth = {
    currentWorkspaceId: 'workspace',
    isAuthenticated: mode !== 'unauthenticated',
    onChangeWorkspace: jest.fn(),
  };

  render(
    <AuthInternalContext.Provider value={auth}>
      <GridOptionsContext.Provider
        value={{ ...DEFAULT_GRID_OPTIONS, rows: { menu: mode === 'delete-only' ? 'deleteOnly' : 'all' } }}
      >
        <GridRowMoveProvider>
          <OpenRowMenu />
        </GridRowMoveProvider>
      </GridOptionsContext.Provider>
    </AuthInternalContext.Provider>
  );
}

it.each(['read-only', 'history', 'unauthenticated', 'delete-only'])('omits Move to in %s mode', async (mode) => {
  renderMenu(mode);
  await screen.findByTestId('row-menu-delete');
  expect(screen.queryByTestId('row-menu-move-to')).toBeNull();
  expect(useWorkspaceDatabases).not.toHaveBeenCalled();
});

it('offers a move only when back online', async () => {
  const online = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

  try {
    renderMenu();
    await screen.findByTestId('row-menu-delete');
    expect(screen.queryByTestId('row-menu-move-to')).toBeNull();
    online.mockReturnValue(true);
    fireEvent(window, new Event('online'));
    expect(await screen.findByTestId('row-menu-move-to')).toBeTruthy();
  } finally {
    online.mockRestore();
  }
});

async function openMoveDialog() {
  const move = await screen.findByTestId('row-menu-move-to');

  expect(useWorkspaceDatabases).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(move);
  });
  await screen.findByTestId('grid-row-move-dialog');
  expect(screen.queryByTestId('row-menu-move-to')).toBeNull();
}

it('places Move to after Duplicate, loads destinations on demand and cancels without submitting', async () => {
  renderMenu();
  const items = await screen.findAllByRole('menuitem');

  expect(items.map((item) => item.dataset.testid)).toEqual([
    'row-menu-insert-above',
    'row-menu-insert-below',
    'row-menu-duplicate',
    'row-menu-move-to',
    'row-menu-delete',
  ]);
  await openMoveDialog();
  expect(screen.queryByText('grid.row.moveWarning')).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('textbox'));
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByTestId('grid-row-move-dialog')).toBeNull());
  expect(mockSubmit).not.toHaveBeenCalled();
});

it.each(['hover', 'focus'])('reveals the move warning on %s without moving the row', async (action) => {
  renderMenu();
  await openMoveDialog();
  const help = screen.getByRole('button', { name: 'grid.row.moveWarning' });

  if (action === 'hover') fireEvent.pointerMove(help, { pointerType: 'mouse' });
  else fireEvent.focus(help);
  expect((await screen.findByRole('tooltip')).textContent).toBe('grid.row.moveWarning');
  expect(mockSubmit).not.toHaveBeenCalled();
});

it('searches by container name after the menu unmounts and submits its row tab once', async () => {
  renderMenu();
  await openMoveDialog();
  const search = screen.getByRole('textbox');

  fireEvent.change(search, { target: { value: 'Grid' } });
  expect(screen.queryByRole('button', { name: 'Trip inbox' })).toBeNull();
  fireEvent.change(search, { target: { value: ' TRIP ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Trip inbox' }));

  await waitFor(() => expect(screen.queryByTestId('grid-row-move-dialog')).toBeNull());
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  expect(mockSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ workspaceId: 'workspace', databaseId: 'source', viewId: 'tab-a', rowId: 'row-a' }),
    { id: 'row-tab', name: 'Trip inbox', databaseId: 'target' },
    expect.any(AbortSignal),
    expect.any(Function)
  );
});
