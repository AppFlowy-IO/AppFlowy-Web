import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { databaseCatalogViewToView, getWorkspaceDatabaseCatalog } from '@/application/services/domains/view';
import { AccessLevel, type View, ViewLayout } from '@/application/types';
import { useAppOutline } from '@/components/app/app.hooks';
import { useWorkspaceDatabases } from '@/components/database/dashboard/hooks/useWorkspaceDatabases';

import { DatabaseDestinationOptions } from '../DatabaseDestinationOptions';

const mockLoadViewMeta = jest.fn();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({ loadViewMeta: mockLoadViewMeta }),
  useCurrentWorkspaceId: () => 'workspace',
  useAppOutline: jest.fn(),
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
      { ...base, view_id: 'chart', name: 'Chart', layout: ViewLayout.Chart },
      { ...base, view_id: 'row-tab', name: 'Grid' },
    ],
  },
];
const [folder, chart, tab] = catalog[0].views.map((view) => databaseCatalogViewToView('target', view));
const container = { ...folder, children: [chart, tab] };

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getWorkspaceDatabaseCatalog).mockResolvedValue(catalog);
  jest.mocked(useWorkspaceDatabases).mockReturnValue({ databases: catalog, loading: false, error: null });
  jest.mocked(useAppOutline).mockReturnValue([container]);
  mockLoadViewMeta.mockImplementation(async (id: string) => (id === 'folder' ? container : tab));
});

it('shows each editable destination under its container name and filters the current database and its aliases', () => {
  const source = {
    ...tab,
    view_id: 'source-tab',
    name: 'Booking imports',
    extra: { ...tab.extra!, database_id: 'source' },
  };

  jest
    .mocked(useAppOutline)
    .mockReturnValue([source, { ...source, view_id: 'source-alias' }, { ...tab, view_id: 'alias' }, container]);
  render(<DatabaseDestinationOptions excluding='source' onSelect={jest.fn()} />);
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Trip inbox' })).toBeTruthy();
  const search = screen.getByRole('textbox');

  fireEvent.change(search, { target: { value: 'Grid' } });
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('databaseSearch.noResults');
  fireEvent.change(search, { target: { value: '  TRIP  ' } });
  expect(screen.getByRole('button', { name: 'Trip inbox' })).toBeTruthy();
});

it('verifies a loaded outline destination without waiting for the full catalog', async () => {
  jest.mocked(useWorkspaceDatabases).mockReturnValue({ databases: [], loading: true, error: null });
  const onSelect = jest.fn();

  render(<DatabaseDestinationOptions excluding='source' onSelect={onSelect} />);
  expect(mockLoadViewMeta).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Trip inbox' }));
  await waitFor(() => expect(onSelect).toHaveBeenCalledWith({ id: 'row-tab', name: 'Trip inbox', databaseId: 'target' }));
  expect(mockLoadViewMeta).toHaveBeenCalledTimes(2);
});

it('uses parent paths to disambiguate duplicate names without changing the submitted name', async () => {
  const space = { ...folder, view_id: 'space', layout: ViewLayout.Document, name: 'Travel', extra: { is_space: true } };
  const other = {
    ...container,
    view_id: 'other-folder',
    extra: { ...container.extra!, database_id: 'other' },
    children: [
      { ...tab, view_id: 'other-tab', parent_view_id: 'other-folder', extra: { ...tab.extra!, database_id: 'other' } },
    ],
  };
  const onSelect = jest.fn();

  jest.mocked(useAppOutline).mockReturnValue([space, { ...space, view_id: 'team', name: 'Team', children: [other] }]);
  render(<DatabaseDestinationOptions excluding='source' onSelect={onSelect} />);
  expect(screen.getByRole('button', { name: 'Team / Trip inbox' })).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Travel' } });
  fireEvent.click(screen.getByRole('button', { name: 'Travel / Trip inbox' }));
  await waitFor(() =>
    expect(onSelect).toHaveBeenCalledWith({ id: 'row-tab', name: 'Trip inbox', databaseId: 'target' })
  );
});

it('offers a writable blank container using the localized untitled label', async () => {
  const onSelect = jest.fn();

  jest.mocked(useAppOutline).mockReturnValue([{ ...container, name: '   ' }]);
  render(<DatabaseDestinationOptions excluding='source' onSelect={onSelect} />);
  fireEvent.click(screen.getByRole('button', { name: 'untitled' }));
  await waitFor(() => expect(onSelect).toHaveBeenCalledWith({ id: 'row-tab', name: 'untitled', databaseId: 'target' }));
});

it.each([
  ['loaded', [container]],
  ['shallow', [folder]],
  ['collapsed', []],
  ['shared tab in outline', [tab]],
] as const)('chooses a row tab after a chart and rechecks both permissions for a %s destination', async (_, outline) => {
  jest.mocked(useAppOutline).mockReturnValue([...outline]);
  const onSelect = jest.fn();

  render(<DatabaseDestinationOptions excluding='source' onSelect={onSelect} />);
  fireEvent.click(screen.getByRole('button', { name: 'Trip inbox' }));
  await waitFor(() =>
    expect(onSelect).toHaveBeenCalledWith({ id: 'row-tab', name: 'Trip inbox', databaseId: 'target' })
  );
  expect(mockLoadViewMeta).toHaveBeenCalledWith('folder', undefined, { authoritative: true });
  expect(mockLoadViewMeta).toHaveBeenCalledWith('row-tab', undefined, { authoritative: true });
});

it('verifies a chart-first database when legacy row metadata omits the database ID', async () => {
  const legacyTab = { ...tab, extra: null };
  const legacyFolder = { ...folder, children: [chart, legacyTab] };
  const onSelect = jest.fn();

  jest.mocked(useAppOutline).mockReturnValue([legacyFolder]);
  mockLoadViewMeta.mockImplementation(async (id: string) => (id === 'folder' ? legacyFolder : legacyTab));
  render(<DatabaseDestinationOptions excluding='source' onSelect={onSelect} />);
  fireEvent.click(screen.getByRole('button', { name: 'Trip inbox' }));
  await waitFor(() =>
    expect(onSelect).toHaveBeenCalledWith({ id: 'row-tab', name: 'Trip inbox', databaseId: 'target' })
  );
});

it.each([
  [{ ...folder, is_locked: true }],
  [{ ...folder, deleted_at: '2026-11-01' }],
  [{ ...container, access_level: AccessLevel.ReadOnly }],
  [{ ...folder, children: [{ ...tab, access_level: AccessLevel.ReadAndComment }] }],
  [{ ...tab, is_locked: true }],
  [{ ...folder, children: [chart] }],
])('does not reoffer a known ineligible destination from the catalog', (view) => {
  jest.mocked(useAppOutline).mockReturnValue([view]);
  render(<DatabaseDestinationOptions excluding='source' onSelect={jest.fn()} />);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('grid.row.moveNoDatabases');
});

it.each([
  [{ ...container, is_locked: true }, tab],
  [container, { ...tab, access_level: AccessLevel.ReadOnly }],
  [container, { ...tab, deleted_at: '2026-11-01' }],
  [container, { ...tab, parent_view_id: 'other' }],
  [container, { ...tab, workspace_id: 'other' }],
  [container, null],
])('rejects a destination that changed after opening the list', async (parent, child) => {
  mockLoadViewMeta.mockImplementation(async (id: string) => (id === 'folder' ? parent : child));
  const onSelect = jest.fn();

  render(<DatabaseDestinationOptions excluding='source' onSelect={onSelect} />);
  fireEvent.click(screen.getByRole('button', { name: 'Trip inbox' }));
  const alert = await screen.findByRole('alert');

  expect(alert.textContent).toBe('settings.meetingNotes.databaseUnavailable');
  expect(alert.closest('.appflowy-scroller')).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
});

it('brings a newly reported catalog error into view without moving focus out of search', () => {
  const original = HTMLElement.prototype.scrollIntoView;
  const scroll = jest.fn();

  HTMLElement.prototype.scrollIntoView = scroll;
  try {
    const onSelect = jest.fn();
    const { rerender } = render(<DatabaseDestinationOptions excluding='source' onSelect={onSelect} />);
    const search = screen.getByRole('textbox');

    search.focus();
    jest.mocked(useWorkspaceDatabases).mockReturnValue({ databases: catalog, loading: false, error: 'Offline' });
    rerender(<DatabaseDestinationOptions excluding='source' onSelect={onSelect} />);
    const alert = screen.getByRole('alert');

    expect(alert.textContent).toBe('settings.meetingNotes.loadFailed');
    expect(scroll.mock.contexts).toContain(alert);
    expect(document.activeElement).toBe(search);
  } finally {
    HTMLElement.prototype.scrollIntoView = original;
  }
});

it.each(['closed', 'disabled'])('cancels a pending selection when the picker is %s', async (state) => {
  let finish!: (view: View) => void;
  const pending = new Promise<View>((resolve) => {
    finish = resolve;
  });

  mockLoadViewMeta.mockReturnValueOnce(pending);
  const onSelect = jest.fn();
  const { rerender, unmount } = render(<DatabaseDestinationOptions excluding='source' onSelect={onSelect} />);

  fireEvent.click(screen.getByRole('button', { name: 'Trip inbox' }));
  expect(screen.getByRole('progressbar')).toBeTruthy();
  if (state === 'closed') unmount();
  else rerender(<DatabaseDestinationOptions excluding='source' onSelect={onSelect} disabled />);
  await act(async () => {
    finish(container);
    await pending;
  });
  expect(onSelect).not.toHaveBeenCalled();
});
