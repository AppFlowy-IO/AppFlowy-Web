import { act, createEvent, fireEvent, render, screen, within } from '@testing-library/react';

import { WorkspaceDatabaseWithViews } from '@/application/services/services.type';
import { ViewIcon, ViewIconType, ViewLayout } from '@/application/types';

import { WidgetSourcePanel } from '../WidgetSourcePanel';

let mockCatalog: { databases: WorkspaceDatabaseWithViews[]; loading: boolean; error: string | null };
let mockLocations: Map<string, string[]>;
const mockSelectDatabase = jest.fn().mockResolvedValue(undefined);
const mockRequestSettings = jest.fn();
const mockPageIds = jest.fn();
const mockRows = [
  { id: 'r1', height: 360, widgets: [{ id: 'w1', viewId: 'crm-board', databaseId: 'crm-db', width: 12 }] },
];
const mockTexts: Record<string, string> = {
  untitled: 'Untitled',
  'databaseSearch.placeholder': 'Type to search...',
  'databaseSearch.noResults': 'No results',
};

jest.mock('../../DashboardContext', () => ({
  useDashboardContext: () => ({ hostDatabaseId: 'host-db', dashboardViewId: 'dash' }),
  useDashboardLayout: () => ({ rows: mockRows }),
}));
jest.mock('../../DashboardUiContext', () => ({
  useDashboardHost: () => ({ workspaceId: 'workspace' }),
  useDashboardUi: () => ({
    hostDatabaseId: 'host-db',
    ownedViews: { selectWidgetDatabase: mockSelectDatabase },
    addWidget: { requestWidgetSettings: mockRequestSettings },
  }),
}));
jest.mock('../../hooks/useWorkspaceDatabases', () => ({ useWorkspaceDatabases: () => mockCatalog }));
jest.mock('../../hooks/usePageLocations', () => ({
  usePageLocations: (pageIds: string[]) => {
    mockPageIds(pageIds);
    return mockLocations;
  },
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => mockTexts[key] ?? options?.defaultValue ?? key,
  }),
}));
jest.mock('@/components/_shared/view-icon', () => ({ ViewIcon: () => null }));
jest.mock('@/components/_shared/view-icon/PageIcon', () => ({
  __esModule: true,
  default: ({ view }: { view: { icon: ViewIcon } }) => <span data-testid='page-icon'>{view.icon.value}</span>,
}));

function databaseOf(id: string, name: string, parentId: string, icon: ViewIcon | null = null) {
  const view = { layout: ViewLayout.Grid, embedded: false, icon: null };

  return {
    database_id: `${id}-db`,
    views: [
      { ...view, view_id: `${id}-view`, name: 'Table', is_container: false, parent_view_id: `${id}-page` },
      { ...view, view_id: `${id}-page`, name, is_container: true, parent_view_id: parentId, icon },
    ],
  };
}

const CATALOG = [
  databaseOf('tasks', 'tasks', 'work'),
  databaseOf('nameless', '', 'work', { ty: ViewIconType.Emoji, value: '' }),
  databaseOf('crm', 'CRM', 'hr', { ty: ViewIconType.Emoji, value: '🚀' }),
  databaseOf('host', 'Projects', 'work'),
  databaseOf('cafe', 'Café menu', 'unknown'),
];

function renderPanel() {
  const onClose = jest.fn();
  const panel = () => <WidgetSourcePanel onClose={onClose} widgetId='w1' />;
  const view = render(panel());

  return { onClose, rerender: () => view.rerender(panel()) };
}

const rows = () => screen.queryAllByTestId('dashboard-widget-picker-database');
const row = (id: string) => rows().find((item) => item.getAttribute('data-database-id') === `${id}-db`)!;
const names = () => rows().map((item) => item.getAttribute('aria-label')?.split(', ')[0]);
const search = () => screen.getByTestId<HTMLInputElement>('dashboard-widget-picker-search');
const type = (value: string) => fireEvent.change(search(), { target: { value } });

function setOnline(online: boolean) {
  jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
  act(() => void window.dispatchEvent(new Event(online ? 'online' : 'offline')));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCatalog = { databases: CATALOG, loading: false, error: null };
  mockLocations = new Map([
    ['work', ['Work']],
    ['hr', ['People & Finance', 'Employees', 'Contracts', 'CRM & HR']],
  ]);
});

afterEach(() => jest.restoreAllMocks());

describe('WidgetSourcePanel: the list', () => {
  it('lists databases, not their views: the one of the widget first and checked, the others by name', () => {
    renderPanel();

    expect(names()).toEqual(['CRM', 'Café menu', 'Projects', 'tasks', 'Untitled']);
    expect(rows().map((item) => item.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
      'false',
      'false',
    ]);
    expect(rows().every((item) => item.getAttribute('role') === 'option')).toBe(true);
    expect(screen.queryByText('Table')).toBeNull();
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('shows where each database is, a long location shortened and all of it on hover and for a screen reader', () => {
    renderPanel();
    const path = 'People & Finance / Employees / Contracts / CRM & HR';

    expect(within(row('crm')).getByText('People & Finance / ... / CRM & HR')).toBeTruthy();
    expect(row('crm').getAttribute('aria-label')).toBe(`CRM, ${path}`);
    expect(within(row('crm')).getByTitle(`CRM ${path}`)).toBeTruthy();
    expect(within(row('tasks')).getByText('Work')).toBeTruthy();
    // It asks for the pages around the databases, in the order of the list.
    expect(mockPageIds.mock.calls[0][0]).toEqual(['hr', 'unknown', 'work', 'work', 'work']);
  });

  it('keeps the line for a location that is not known yet, so that no row moves when it comes', () => {
    const { rerender } = renderPanel();
    const lines = () => row('cafe').querySelectorAll('[title] > span');

    expect(row('cafe').getAttribute('aria-label')).toBe('Café menu');
    expect(lines()).toHaveLength(2);
    expect(lines()[1].textContent).toBe('');
    const className = lines()[1].className;

    mockLocations = new Map([['unknown', ['Kitchen']]]);
    rerender();
    expect(lines()).toHaveLength(2);
    expect(lines()[1].textContent).toBe('Kitchen');
    expect(lines()[1].className).toBe(className);
  });

  it('shows the icon of a database, or the common one if it has none or an emptied one', () => {
    renderPanel();
    expect(within(row('crm')).getByTestId('page-icon').textContent).toBe('🚀');
    expect(within(row('tasks')).queryByTestId('page-icon')).toBeNull();
    expect(within(row('nameless')).queryByTestId('page-icon')).toBeNull();
  });

  it('shows that it loads, that it failed, and that nothing matches', () => {
    mockCatalog = { databases: [], loading: true, error: null };
    const { rerender } = renderPanel();

    expect(screen.getByTestId('dashboard-widget-picker-loading')).toBeTruthy();
    expect(screen.queryByTestId('dashboard-widget-picker-empty')).toBeNull();
    mockCatalog = { databases: [], loading: false, error: 'refused' };
    rerender();
    expect(screen.getByTestId('dashboard-widget-picker-load-failed').textContent).toBe('Could not load databases');
    expect(screen.queryByTestId('dashboard-widget-picker-loading')).toBeNull();
    mockCatalog = { databases: CATALOG, loading: false, error: null };
    rerender();
    type('nothing like this');
    expect(screen.getByTestId('dashboard-widget-picker-empty').textContent).toBe('No results');
    expect(rows()).toEqual([]);
  });

  it('keeps the list and the focused row while the databases are loaded again', () => {
    const { rerender } = renderPanel();

    row('tasks').focus();
    mockCatalog = { databases: [], loading: true, error: null };
    rerender();
    expect(document.activeElement).toBe(row('tasks'));
    expect(screen.queryByTestId('dashboard-widget-picker-loading')).toBeNull();
    mockCatalog = { databases: [], loading: false, error: 'refused' };
    rerender();
    expect(document.activeElement).toBe(row('tasks'));
    expect(screen.queryByTestId('dashboard-widget-picker-load-failed')).toBeNull();
    mockCatalog = { databases: [databaseOf('tasks', 'My tasks', 'work')], loading: false, error: null };
    rerender();
    expect(names()).toEqual(['My tasks']);
    expect(document.activeElement).toBe(row('tasks'));
  });
});

describe('WidgetSourcePanel: a pick', () => {
  it('shows the picked database in the widget and closes', () => {
    const { onClose } = renderPanel();

    fireEvent.click(row('tasks'));
    expect(mockSelectDatabase.mock.calls).toEqual([
      [{ widgetId: 'w1', databaseId: 'tasks-db', viewId: 'tasks-view', containerViewId: 'tasks-page' }],
    ]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("leads back to the dashboard's own database", () => {
    renderPanel();
    fireEvent.click(row('host'));
    expect(mockSelectDatabase).toHaveBeenCalledWith({
      widgetId: 'w1',
      databaseId: 'host-db',
      viewId: 'dash',
      containerViewId: undefined,
    });
  });

  it('starts in the search, finds a name without regard to case and accents, and Enter picks the first match', () => {
    const { onClose } = renderPanel();

    expect(document.activeElement).toBe(search());
    expect(search().placeholder).toBe('Type to search...');
    type('CAFE');
    expect(names()).toEqual(['Café menu']);
    fireEvent.keyDown(search(), { key: 'Enter' });
    expect(mockSelectDatabase).toHaveBeenCalledWith(expect.objectContaining({ databaseId: 'cafe-db' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('picks nothing with Enter if nothing matches', () => {
    const { onClose } = renderPanel();

    type('nothing like this');
    fireEvent.keyDown(search(), { key: 'Enter' });
    expect(mockSelectDatabase).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(['Enter', 'ArrowDown'])('leaves %s to the input method while a word is being composed', (key) => {
    renderPanel();
    const composing = createEvent.keyDown(search(), { key });

    Object.defineProperty(composing, 'isComposing', { value: true });
    fireEvent(search(), composing);
    expect(composing.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(search());
    expect(mockSelectDatabase).not.toHaveBeenCalled();
  });

  it('moves with the arrow keys from the search into the list and around it', () => {
    renderPanel();
    const press = (key: string) => fireEvent.keyDown(document.activeElement as Element, { key });

    press('ArrowDown');
    expect(document.activeElement).toBe(row('crm'));
    press('ArrowDown');
    expect(document.activeElement).toBe(row('cafe'));
    press('ArrowUp');
    press('ArrowUp');
    expect(document.activeElement).toBe(row('nameless'));
    press('ArrowDown');
    expect(document.activeElement).toBe(row('crm'));
  });

  it('is refused offline with the reason, and possible again with a connection', () => {
    const { onClose } = renderPanel();

    expect(screen.queryByRole('status')).toBeNull();
    setOnline(false);
    expect(screen.getByRole('status').textContent).toBe('Connect to the internet to create dashboard widget views.');
    expect(rows().every((item) => (item as HTMLButtonElement).disabled)).toBe(true);
    fireEvent.click(row('tasks'));
    fireEvent.keyDown(search(), { key: 'Enter' });
    expect(mockSelectDatabase).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    setOnline(true);
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(row('tasks'));
    expect(mockSelectDatabase).toHaveBeenCalledTimes(1);
  });

  it('goes back to the settings of the widget, or closes', () => {
    const { onClose } = renderPanel();

    fireEvent.click(screen.getByTestId('dashboard-widget-picker-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockRequestSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('dashboard-widget-picker-back'));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(mockRequestSettings).toHaveBeenCalledWith('w1');
    expect(mockSelectDatabase).not.toHaveBeenCalled();
  });
});
