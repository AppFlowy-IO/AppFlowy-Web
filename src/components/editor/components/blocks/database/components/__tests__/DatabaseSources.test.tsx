import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { type ReactNode, useContext, useState } from 'react';

import { BlockType, DatabaseViewLayout, UIVariant } from '@/application/types';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { LinkDatabaseContext } from '@/components/database/components/tabs/LinkDatabaseContext';
import type { DatabaseNode } from '@/components/editor/editor.type';

import { DatabaseSources } from '../DatabaseSources';

const mockFindBlock = jest.fn();
const mockSetNodes = jest.fn();
const mockCatalog = jest.fn();
const mockRefresh = jest.fn();
const mockCreate = jest.fn();
const mockEntries = jest.fn();
let mockVariant = UIVariant.App;
let mockAllowed = true;
let mockSettled = true;

jest.mock('slate-react', () => ({ useSlateStatic: () => ({ isElementReadOnly: () => false }) }));
jest.mock('slate', () => ({ Transforms: { setNodes: (...args: unknown[]) => mockSetNodes(...args) } }));
jest.mock('@/application/slate-yjs/utils/editor', () => ({ findSlateEntryByBlockId: () => mockFindBlock() }));
jest.mock('@/components/app/contexts/AppOutlineContext', () => ({
  AppOutlineContext: jest.requireActual('react').createContext({
    ensureViewVisibleInOutline: () => Promise.resolve([{ view_id: 'launch' }]),
    outline: [
      {
        view_id: 'design',
        name: 'Design',
        children: [{ view_id: 'q3', name: '', children: [{ view_id: 'research', name: 'Research', children: [] }] }],
      },
      { view_id: 'widget-view', name: 'Board', extra: { dashboard_owner: 'dashboard' }, children: [] },
    ],
  }),
}));
jest.mock('@/application/database-yjs/creation/create-linked-default-view', () => ({
  createLinkedDefaultDatabaseView: (input: unknown) => mockCreate(input),
}));
jest.mock('@/application/services/domains/view', () => ({
  getWorkspaceDatabaseCatalog: () => mockCatalog(),
  refreshWorkspaceDatabaseCatalog: () => mockRefresh(),
  getDatabaseContainerEntries: (...args: unknown[]) => mockEntries(...args),
}));
jest.mock('@/components/editor/EditorContext', () => ({
  useEditorContext: () => ({
    workspaceId: 'team',
    viewId: 'launch',
    variant: mockVariant,
    navigateToView: jest.fn(),
    loadView: jest.fn(),
    bindViewSync: jest.fn(),
    scheduleDeferredCleanup: jest.fn(),
  }),
}));
jest.mock('@/components/editor/utils/block-creation-target', () => ({
  captureBlockCreationTarget: () => ({ assertCurrent: jest.fn() }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, text?: string) => text ?? key }) }));
jest.mock('../../hooks/useEmbeddedDatabasePermissions', () => ({
  EmbeddedDatabasePermissionsResolver: ({
    sourceDatabaseId,
    children,
  }: {
    sourceDatabaseId: string;
    children: (permissions: object, access: object) => JSX.Element;
  }) =>
    children(
      {},
      {
        settled: sourceDatabaseId !== 'bugs' || mockSettled,
        canRead: sourceDatabaseId !== 'bugs' || mockAllowed,
      }
    ),
}));

const node = {
  type: BlockType.GridBlock,
  blockId: 'block',
  data: {
    database_id: 'projects',
    view_ids: ['grid'],
    parent_id: 'launch',
    linked_sources: [
      { database_id: 'bugs', view_ids: ['triage'] },
      { database_id: 'tasks', view_ids: ['board'] },
    ],
  },
} as DatabaseNode;

function LinkAnother() {
  return <button onClick={useContext(LinkDatabaseContext)?.open}>Link another</button>;
}

function block(readOnly = true, value = node) {
  return (
    <DatabaseSources node={value} readOnly={readOnly}>
      {(source) => (
        <>
          <span>{source?.view_ids[0] ?? 'grid'}</span>
          <LinkAnother />
        </>
      )}
    </DatabaseSources>
  );
}

const candidates = [
  { databaseId: 'bugs', container: { name: 'Private tickets' } },
  {
    databaseId: 'notes',
    container: { name: 'Interview notes', parent_view_id: 'research' },
    primaryView: { view_id: 'n' },
  },
  { databaseId: 'blank', container: { name: '' }, primaryView: { view_id: 'b' } },
];

async function reopenLinkDialog() {
  fireEvent.click(screen.getByText('Link another'));
  return within(await screen.findByRole('dialog'));
}

async function openLinkDialog() {
  render(block(false));
  await screen.findByText('Tasks');
  return reopenLinkDialog();
}

beforeEach(() => {
  mockSetNodes.mockReset();
  mockFindBlock.mockReset().mockReturnValue([node, [0]]);
  mockAllowed = true;
  mockSettled = true;
  mockVariant = UIVariant.App;
  mockRefresh.mockReset().mockResolvedValue(candidates);
  mockCreate.mockReset().mockResolvedValue(undefined);
  mockEntries.mockReset().mockImplementation((items: unknown) => items);
  mockCatalog.mockReset().mockResolvedValue([
    { databaseId: 'bugs', container: { name: 'Private tickets' } },
    { databaseId: 'tasks', container: { name: 'Tasks' } },
  ]);
});

it('drops a revoked label and original link, keeping the other sources selectable', async () => {
  const result = render(block());

  fireEvent.click(await screen.findByText('Private tickets'));
  expect(screen.getByText('triage')).toBeTruthy();
  expect(screen.queryByText('document.inlineDatabase.removeSource')).toBeNull();
  expect(screen.getByText('Open original')).toBeTruthy();
  mockAllowed = false;
  result.rerender(block());
  expect(screen.queryByText('Private tickets')).toBeNull();
  expect(screen.queryByText('Open original')).toBeNull();
  fireEvent.click(screen.getByText('Tasks'));
  expect(screen.getByText('board')).toBeTruthy();
});

it('never requests a workspace catalog or renders extra sources for a published document', () => {
  mockVariant = UIVariant.Publish;
  render(block());
  expect(screen.getByText('grid')).toBeTruthy();
  expect(screen.queryByTestId('database-source-tabs')).toBeNull();
  expect(mockCatalog).not.toHaveBeenCalled();
});

it('lets a document editor detach an unavailable source without revealing or deleting its original', async () => {
  mockAllowed = false;
  render(block(false));
  const action = 'document.inlineDatabase.removeSource';

  await screen.findByText('Tasks');
  expect(screen.queryByText(action)).toBeNull();
  fireEvent.click(screen.getByText('Source 2'));
  fireEvent.click(screen.getByText(action));
  const dialog = within(screen.getByRole('dialog'));

  expect(screen.queryByText('Private tickets')).toBeNull();
  expect(mockSetNodes).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByText(action));
  expect(mockSetNodes).toHaveBeenCalledWith(
    expect.anything(),
    { data: { ...node.data, linked_sources: [{ database_id: 'tasks', view_ids: ['board'] }] } },
    { at: [0] }
  );
  expect(screen.getByText('grid')).toBeTruthy();
});

it('does not apply a stale confirmation to another link or a different document', async () => {
  render(block(false));
  const action = 'document.inlineDatabase.removeSource';

  fireEvent.click(await screen.findByText('Tasks'));
  fireEvent.click(screen.getByText(action));
  mockFindBlock.mockReturnValue([{ ...node, data: { ...node.data, parent_id: 'another-page' } }, [1]]);
  fireEvent.click(within(screen.getByRole('dialog')).getByText(action));
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(mockSetNodes).not.toHaveBeenCalled();
});

it('selects one source at a time and offers actions for that source only', async () => {
  render(block(false));
  await screen.findByText('Tasks');
  const pressed = () => screen.getAllByRole('button', { pressed: true }).map((tab) => tab.textContent);

  expect(pressed()).toEqual(['Source 1']);
  fireEvent.click(screen.getByRole('button', { name: 'Tasks' }));
  expect(pressed()).toEqual(['Tasks']);
  expect(screen.getAllByRole('button', { name: 'Open original' })).toHaveLength(1);
  expect(screen.getAllByRole('button', { name: 'document.inlineDatabase.removeSource' })).toHaveLength(1);
});

it('numbers a source until its access is confirmed', async () => {
  mockSettled = false;
  const result = render(block());

  await screen.findByText('Tasks');
  expect(screen.getByRole('button', { name: 'Source 2' })).toBeTruthy();
  expect(screen.queryByText('Private tickets')).toBeNull();
  mockSettled = true;
  result.rerender(block());
  expect(screen.getByRole('button', { name: 'Private tickets' })).toBeTruthy();
});

it('shows the full source name after 500 ms only when the tab cuts it off', async () => {
  render(block());
  const label = await screen.findByText('Private tickets');
  const tab = screen.getByRole('button', { name: 'Private tickets' });

  jest.useFakeTimers();
  try {
    act(() => tab.focus());
    act(() => void jest.advanceTimersByTime(500));
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => tab.blur());
    Object.defineProperties(label, { scrollWidth: { value: 320 }, clientWidth: { value: 140 } });
    act(() => tab.focus());
    act(() => void jest.advanceTimersByTime(499));
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => void jest.advanceTimersByTime(1));
    expect(screen.getByRole('tooltip').textContent).toBe('Private tickets');
  } finally {
    jest.useRealTimers();
  }
});

it('links the chosen database with the chosen layout and closes the dialog', async () => {
  mockCreate.mockImplementation(({ activate }) => activate('notes-board'));
  const dialog = await openLinkDialog();
  const layouts = within(dialog.getByRole('group', { name: 'grid.settings.layout' }));

  expect(layouts.getByRole('button', { pressed: true }).textContent).toBe('grid.menuName');
  fireEvent.click(layouts.getByRole('button', { name: 'board.menuName' }));
  expect(layouts.getByRole('button', { pressed: true }).textContent).toBe('board.menuName');
  const options = await dialog.findAllByTestId('link-source-option');

  // Linked sources are left out. A name repeated elsewhere is told apart by its location.
  expect(options.map((option) => option.textContent)).toEqual([
    'Interview notesDesign / menuAppHeader.defaultNewPageName / Research',
    'menuAppHeader.defaultNewPageName',
  ]);
  fireEvent.click(options[0]);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(mockCreate).toHaveBeenCalledTimes(1);
  expect(mockCreate).toHaveBeenCalledWith(
    expect.objectContaining({
      layout: DatabaseViewLayout.Board,
      sourceViewId: 'n',
      payload: expect.objectContaining({ database_id: 'notes', name: 'Interview notes', embedded: true }),
    })
  );
  expect(mockSetNodes.mock.calls[0][1].data.linked_sources).toEqual([
    ...node.data.linked_sources!,
    { database_id: 'notes', view_ids: ['notes-board'] },
  ]);
});

it('links a database through a tab, and not through the older view of a dashboard widget', async () => {
  const { getDatabaseContainerEntries } = jest.requireActual(
    '@/application/services/js-services/workspace-database-catalog'
  );
  const view = { layout: 0, embedded: false, is_container: false };
  const views = [
    { ...view, view_id: 'notes', name: 'Interview notes', is_container: true },
    { ...view, view_id: 'widget-view', name: 'Board' },
    { ...view, view_id: 'notes-grid', name: 'Grid' },
  ];

  mockEntries.mockImplementation(getDatabaseContainerEntries);
  mockCatalog.mockResolvedValue([]);
  mockRefresh.mockResolvedValue([{ database_id: 'notes', views }]);
  render(block(false));
  const dialog = await reopenLinkDialog();

  fireEvent.click(await dialog.findByTestId('link-source-option'));
  await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
  expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ sourceViewId: 'notes-grid' }));
});

it('shows the linked database as soon as the block contains it', async () => {
  mockCreate.mockImplementation(({ activate }) => activate('notes-grid'));
  const result = render(block(false));

  await screen.findByText('Tasks');
  const dialog = await reopenLinkDialog();

  mockCatalog.mockResolvedValue(candidates);
  fireEvent.click((await dialog.findAllByTestId('link-source-option'))[0]);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  result.rerender(block(false, { ...node, ...mockSetNodes.mock.calls[0][1] }));
  expect((await screen.findByRole('button', { name: 'Interview notes' })).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getAllByRole('button', { pressed: true })).toHaveLength(1);
  expect(screen.getByText('notes-grid')).toBeTruthy();
});

it('retries a list of databases that failed to load without offering an empty result', async () => {
  mockRefresh.mockReset().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(candidates);
  const dialog = await openLinkDialog();

  expect((await dialog.findByRole('alert')).textContent).toContain('Failed to load database');
  expect(dialog.queryByText('No matching databases')).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: 'Retry' }));
  expect(dialog.getByRole('status').textContent).toBe('Loading…');
  expect(await dialog.findAllByTestId('link-source-option')).toHaveLength(2);
  expect(dialog.queryByRole('alert')).toBeNull();
  expect(mockRefresh).toHaveBeenCalledTimes(2);
});

it('keeps the databases available to pick again after a failed link', async () => {
  let fail!: (error: Error) => void;
  let finish!: () => void;

  mockCreate
    .mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)))
    .mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
  const dialog = await openLinkDialog();
  const [option] = await dialog.findAllByTestId<HTMLButtonElement>('link-source-option');

  fireEvent.click(option);
  expect(option.disabled).toBe(true);
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'board.menuName' }).disabled).toBe(true);
  fireEvent.click(dialog.getByRole('button', { name: 'button.close' }));
  expect(screen.getByRole('dialog')).toBeTruthy();
  await act(async () => fail(new Error('denied')));
  expect(dialog.getByRole('alert').textContent).toContain('Could not link the database');
  expect(dialog.queryByRole('button', { name: 'Retry' })).toBeNull();
  fireEvent.click(option);
  expect(dialog.queryByRole('alert')).toBeNull();
  await act(async () => finish());
  expect(mockCreate).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('starts without the last search and error when it is opened again', async () => {
  mockCreate.mockRejectedValueOnce(new Error('denied'));
  let dialog = await openLinkDialog();

  await dialog.findAllByTestId('link-source-option');
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'interview' } });
  fireEvent.click(dialog.getByTestId('link-source-option'));
  expect(await dialog.findByRole('alert')).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: 'button.close' }));
  expect(screen.queryByRole('dialog')).toBeNull();

  dialog = await reopenLinkDialog();
  expect(dialog.getByRole<HTMLInputElement>('textbox').value).toBe('');
  expect(dialog.queryByRole('alert')).toBeNull();
  expect(await dialog.findAllByTestId('link-source-option')).toHaveLength(2);
});

it('says when no database matches the search and restores the list when it is cleared', async () => {
  const dialog = await openLinkDialog();
  const search = dialog.getByRole('textbox', { name: 'Search databases' });

  expect(document.activeElement).toBe(search);
  await dialog.findAllByTestId('link-source-option');
  fireEvent.change(search, { target: { value: 'invoices' } });
  expect(dialog.getByText('No matching databases')).toBeTruthy();
  expect(dialog.queryByTestId('link-source-option')).toBeNull();
  fireEvent.change(search, { target: { value: ' INTERVIEW ' } });
  expect(dialog.getAllByTestId('link-source-option')).toHaveLength(1);
  fireEvent.change(search, { target: { value: '' } });
  expect(dialog.getAllByTestId('link-source-option')).toHaveLength(2);
  // An unnamed database is found by the name that its row shows.
  fireEvent.change(search, { target: { value: 'defaultnewpage' } });
  expect(dialog.getByTestId('link-source-option').textContent).toBe('menuAppHeader.defaultNewPageName');
});

it('leaves the embedded database alone while a link is chosen or the sidebar changes', async () => {
  const rendered = jest.fn();
  let changeSidebar!: () => void;

  function Sidebar({ children }: { children: ReactNode }) {
    const [outline, setOutline] = useState([]);

    changeSidebar = () => setOutline([]);
    return (
      <AppOutlineContext.Provider value={{ outline, ensureViewVisibleInOutline: () => Promise.resolve(['launch']) }}>
        {children}
      </AppOutlineContext.Provider>
    );
  }

  function EmbeddedDatabase() {
    rendered();
    return <LinkAnother />;
  }

  render(
    <Sidebar>
      <DatabaseSources node={node} readOnly={false}>
        {() => <EmbeddedDatabase />}
      </DatabaseSources>
    </Sidebar>
  );
  await screen.findByText('Tasks');
  rendered.mockClear();
  act(() => changeSidebar());
  expect(rendered).not.toHaveBeenCalled();

  const dialog = await reopenLinkDialog();

  await dialog.findAllByTestId('link-source-option');
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'interview' } });
  fireEvent.click(dialog.getByRole('button', { name: 'board.menuName' }));
  expect(rendered).not.toHaveBeenCalled();
});

it('keeps the source names when the list of databases cannot be refreshed', async () => {
  mockRefresh.mockReset().mockRejectedValue(new Error('offline'));
  const dialog = await openLinkDialog();

  await dialog.findByRole('alert');
  expect(screen.getByText('Private tickets')).toBeTruthy();
  expect(screen.getByText('Tasks')).toBeTruthy();
});

it('can be used again when the page was locked while it linked a database', async () => {
  let fail!: (error: Error) => void;

  mockCreate.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
  const result = render(block(false));

  await screen.findByText('Tasks');
  let dialog = await reopenLinkDialog();

  fireEvent.click((await dialog.findAllByTestId('link-source-option'))[0]);
  result.rerender(block(true));
  expect(screen.queryByRole('dialog')).toBeNull();
  await act(async () => fail(new Error('locked')));

  // Unlocking the page does not bring the dialog back on its own.
  result.rerender(block(false));
  expect(screen.queryByRole('dialog')).toBeNull();
  dialog = await reopenLinkDialog();
  expect((await dialog.findAllByTestId<HTMLButtonElement>('link-source-option'))[0].disabled).toBe(false);
  fireEvent.click(dialog.getByRole('button', { name: 'button.close' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});
