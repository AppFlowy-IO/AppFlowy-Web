import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import * as Y from 'yjs';

import { AtomicCreationPendingError } from '@/application/atomic-creation/journal';
import { AtomicCreationRecord } from '@/application/atomic-creation/types';
import { DatabaseViewLayout, YDatabase, YDatabaseView, YDatabaseViews, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import { AddViewButton } from '@/components/database/components/tabs/AddViewButton';
import { LinkDatabaseContext } from '@/components/database/components/tabs/LinkDatabaseContext';
import { getConfigValue } from '@/utils/runtime-config';
import { updateServerInfo } from '@/utils/server-info';

import type { ButtonHTMLAttributes, ReactNode } from 'react';

const mockAddView = jest.fn();
let mockDatabaseDoc: YDoc | undefined;

jest.mock('@/components/app/hooks/useDatabaseViewCreation', () => ({
  useDatabaseViewCreation: () => ({
    getAction: () => ({ type: 'create' }),
    checkCreation: () => true,
  }),
}));

jest.mock('@/application/database-yjs/dispatch', () => ({
  useAddDatabaseView: () => mockAddView,
}));

jest.mock('@/application/database-yjs/context', () => ({
  useDatabaseContext: () => ({ workspaceId: 'workspace-id', databaseDoc: mockDatabaseDoc }),
}));

jest.mock('sonner', () => ({
  toast: { error: jest.fn(), info: jest.fn() },
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      key === 'form.builderName' ? 'Form builder' : options?.defaultValue ?? key,
  }),
}));

jest.mock('@/components/_shared/view-icon', () => ({
  ViewIcon: () => null,
}));

jest.mock('@/components/ui/button', () => ({
  Button: ({
    children,
    loading: _loading,
    ...props
  }: ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean }) => <button {...props}>{children}</button>,
}));

jest.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DropdownMenuContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DropdownMenuItem: ({ children, onSelect, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { onSelect?: () => void }) => (
    <button {...props} onClick={onSelect}>{children}</button>
  ),
  DropdownMenuSeparator: () => <hr />,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

jest.mock('@/components/ui/progress', () => ({
  Progress: () => null,
}));

jest.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

describe('AddViewButton', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    updateServerInfo(getConfigValue('APPFLOWY_BASE_URL', 'https://test.appflowy.cloud'), {
      status: 'available',
      info: { enable_page_history: true, self_hosted: false },
    });
    mockDatabaseDoc = undefined;
    mockAddView.mockResolvedValue('list-view-id');
    jest.spyOn(Date, 'now').mockReturnValueOnce(0).mockReturnValueOnce(300);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('allows view creation beyond the legacy dashboard presentation hint', async () => {
    mockDatabaseDoc = new Y.Doc() as YDoc;
    const database = new Y.Map() as YDatabase;
    const views = new Y.Map() as YDatabaseViews;

    mockDatabaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
    database.set(YjsDatabaseKey.views, views);
    views.set('primary', new Y.Map() as YDatabaseView);
    views.set('owned-hidden', new Y.Map() as YDatabaseView);
    updateServerInfo(getConfigValue('APPFLOWY_BASE_URL', 'https://test.appflowy.cloud'), {
      status: 'available', info: { enable_page_history: true, max_dashboard_widgets: 2 },
    });
    render(<MemoryRouter><AddViewButton databasePageId='database' onViewAdded={jest.fn()} /></MemoryRouter>);
    const grid = screen.getByRole('button', { name: 'grid.menuName' });

    expect(screen.getByRole('button', { name: 'board.menuName' }).hasAttribute('disabled')).toBe(false);
    expect(grid.hasAttribute('disabled')).toBe(false);
    fireEvent.click(grid);
    await waitFor(() => expect(mockAddView).toHaveBeenCalledTimes(1));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([
    ['a lost reply', 'pending', new Error('Network Error'), 'Creation is pending. Retry the original request to finish.'],
    ['a refusal', 'pending', { code: 1008, message: 'invalid view' }, "This request isn't valid."],
    ['a committed view', 'committed', { code: 1004, message: 'permission denied' },
      'Created, but it could not be opened. Retry to open it.'],
  ] as const)('distinguishes %s without weakening unknown-outcome errors', async (_outcome, state, cause, message) => {
    const onViewAdded = jest.fn();
    const error = new AtomicCreationPendingError({ id: 'journal', requestId: 'request', state } as AtomicCreationRecord, cause);

    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockAddView.mockRejectedValueOnce(error);
    render(<MemoryRouter><AddViewButton databasePageId='database-page-id' onViewAdded={onViewAdded} /></MemoryRouter>);
    fireEvent.click(screen.getByTestId('add-list-view-button'));

    const notify = state === 'committed' ? toast.info : toast.error;

    await waitFor(() => expect(notify).toHaveBeenCalledWith(message));
    expect(state === 'committed' ? toast.error : toast.info).not.toHaveBeenCalled();
    expect(onViewAdded).not.toHaveBeenCalled();
  });

  it.each(['form', 'chart'])('shows one Pro upgrade message when %s creation is rejected', async (layout) => {
    const onViewAdded = jest.fn();
    const onAfterAddView = jest.fn();

    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockAddView.mockRejectedValueOnce({ code: 1076, message: 'Workspace limit reached' });
    render(
      <MemoryRouter>
        <AddViewButton databasePageId='database-page-id' onAfterAddView={onAfterAddView} onViewAdded={onViewAdded} />
      </MemoryRouter>
    );

    fireEvent.click(layout === 'form' ? screen.getByTestId('add-form-view-option') : screen.getByText('chart.menuName'));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      "This subscription plan isn't valid for this action. Upgrade this workspace to Pro to use this feature or increase its limits."
    ));
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(onViewAdded).not.toHaveBeenCalled();
    expect(onAfterAddView).toHaveBeenCalledTimes(1);
  });

  it('shows the server plan error and finishes loading without selecting a new view', async () => {
    const onViewAdded = jest.fn();
    const onAfterAddView = jest.fn();
    const message = 'Creating a Timeline view requires an active Pro plan for this workspace.';

    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockAddView.mockRejectedValueOnce({ code: 1090, message });
    render(
      <MemoryRouter>
        <AddViewButton databasePageId='database-page-id' onAfterAddView={onAfterAddView} onViewAdded={onViewAdded} />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByTestId('add-timeline-view-button'));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('An upgrade is required for this action.'));
    expect(onViewAdded).not.toHaveBeenCalled();
    expect(onAfterAddView).toHaveBeenCalledTimes(1);
  });

  it('creates an enabled List view and selects it', async () => {
    const onViewAdded = jest.fn();

    render(
      <MemoryRouter>
        <AddViewButton databasePageId='database-page-id' onViewAdded={onViewAdded} />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByTestId('add-list-view-button'));

    expect(mockAddView).toHaveBeenCalledWith(DatabaseViewLayout.List, 'list.menuName');
    await waitFor(() => expect(onViewAdded).toHaveBeenCalledWith('list-view-id'));
  });

  it('creates an enabled Gallery view and selects it', async () => {
    const onViewAdded = jest.fn();

    mockAddView.mockResolvedValue('gallery-view-id');
    render(
      <MemoryRouter>
        <AddViewButton databasePageId='database-page-id' onViewAdded={onViewAdded} />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByTestId('add-gallery-view-button'));

    expect(mockAddView).toHaveBeenCalledWith(DatabaseViewLayout.Gallery, 'gallery.menuName');
    await waitFor(() => expect(onViewAdded).toHaveBeenCalledWith('gallery-view-id'));
  });

  it('creates a Feed view and selects it', async () => {
    const onViewAdded = jest.fn();

    mockAddView.mockResolvedValue('feed-view-id');
    render(
      <MemoryRouter>
        <AddViewButton databasePageId='database-page-id' onViewAdded={onViewAdded} />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByTestId('add-feed-view-button'));

    expect(mockAddView).toHaveBeenCalledWith(DatabaseViewLayout.Feed, 'feed.menuName');
    await waitFor(() => expect(onViewAdded).toHaveBeenCalledWith('feed-view-id'));
  });

  it('creates a Dashboard view and selects it', async () => {
    const onViewAdded = jest.fn();

    mockAddView.mockResolvedValue('dashboard-view-id');
    render(
      <MemoryRouter>
        <AddViewButton databasePageId='database-page-id' onViewAdded={onViewAdded} />
      </MemoryRouter>
    );

    const option = screen.getByTestId('add-dashboard-view-button');

    expect(option.textContent).toBe('Dashboard');
    fireEvent.click(option);

    expect(mockAddView).toHaveBeenCalledWith(DatabaseViewLayout.Dashboard, 'Dashboard');
    await waitFor(() => expect(onViewAdded).toHaveBeenCalledWith('dashboard-view-id'));
  });

  it('completes with the latest same-database callbacks and preserves concurrently added view IDs', async () => {
    let resolveAdd!: (viewId: string) => void;
    const committedViewIds: string[][] = [];
    const initialViewIds = ['view-a'];
    const concurrentViewIds = ['view-a', 'concurrent-view'];
    const initialOnViewAdded = jest.fn((viewId: string) => committedViewIds.push([...initialViewIds, viewId]));
    const latestOnViewAdded = jest.fn((viewId: string) => committedViewIds.push([...concurrentViewIds, viewId]));
    const initialOnAfterAddView = jest.fn();
    const latestOnAfterAddView = jest.fn();
    const createPending = new Promise<string>((resolve) => {
      resolveAdd = resolve;
    });
    const rendered = render(
      <MemoryRouter>
        <AddViewButton
          databasePageId='database-page-id'
          onAfterAddView={initialOnAfterAddView}
          onViewAdded={initialOnViewAdded}
        />
      </MemoryRouter>
    );

    mockAddView.mockReturnValue(createPending);
    fireEvent.click(screen.getByTestId('add-list-view-button'));

    rendered.rerender(
      <MemoryRouter>
        <AddViewButton
          databasePageId='database-page-id'
          onAfterAddView={latestOnAfterAddView}
          onViewAdded={latestOnViewAdded}
        />
      </MemoryRouter>
    );

    await act(async () => resolveAdd('list-view-id'));

    await waitFor(() => expect(latestOnViewAdded).toHaveBeenCalledWith('list-view-id'));
    expect(initialOnViewAdded).not.toHaveBeenCalled();
    expect(committedViewIds).toEqual([['view-a', 'concurrent-view', 'list-view-id']]);
    expect(latestOnAfterAddView).toHaveBeenCalledTimes(1);
    expect(initialOnAfterAddView).not.toHaveBeenCalled();
    expect(screen.getByTestId('add-view-button').hasAttribute('disabled')).toBe(false);
  });

  it('cancels completion callbacks when the database page changes', async () => {
    let resolveAdd!: (viewId: string) => void;
    const createPending = new Promise<string>((resolve) => {
      resolveAdd = resolve;
    });
    const initialOnViewAdded = jest.fn();
    const initialOnAfterAddView = jest.fn();
    const nextOnViewAdded = jest.fn();
    const nextOnAfterAddView = jest.fn();
    const rendered = render(
      <MemoryRouter>
        <AddViewButton
          databasePageId='database-page-a'
          onAfterAddView={initialOnAfterAddView}
          onViewAdded={initialOnViewAdded}
        />
      </MemoryRouter>
    );

    mockAddView.mockReturnValue(createPending);
    fireEvent.click(screen.getByTestId('add-list-view-button'));

    rendered.rerender(
      <MemoryRouter>
        <AddViewButton
          databasePageId='database-page-b'
          onAfterAddView={nextOnAfterAddView}
          onViewAdded={nextOnViewAdded}
        />
      </MemoryRouter>
    );

    await act(async () => resolveAdd('stale-list-view-id'));

    expect(initialOnViewAdded).not.toHaveBeenCalled();
    expect(initialOnAfterAddView).not.toHaveBeenCalled();
    expect(nextOnViewAdded).not.toHaveBeenCalled();
    expect(nextOnAfterAddView).not.toHaveBeenCalled();
  });

  it('offers linking another database last, below a divider, only on the block that owns the sources', () => {
    const open = jest.fn();
    const menu = (viewId: string) => (
      <MemoryRouter>
        <LinkDatabaseContext.Provider value={{ viewId, open }}>
          <AddViewButton databasePageId='database-page-id' onViewAdded={jest.fn()} />
        </LinkDatabaseContext.Provider>
      </MemoryRouter>
    );
    const { rerender } = render(menu('database-page-id'));
    const link = screen.getByRole('button', { name: 'document.inlineDatabase.linkAnother' });

    expect(link).toBe(screen.getAllByRole('button').at(-1));
    expect(link.previousElementSibling).toBe(screen.getByRole('separator'));
    expect(link.querySelector('svg')).toBeTruthy();
    fireEvent.click(link);
    expect(open).toHaveBeenCalledTimes(1);
    expect(mockAddView).not.toHaveBeenCalled();

    // A database nested in a row of this block sees the same provider.
    rerender(menu('another-page'));
    expect(screen.queryByRole('button', { name: 'document.inlineDatabase.linkAnother' })).toBeNull();
    expect(screen.queryByRole('separator')).toBeNull();
  });

  it('offers Dashboard, Form and Timeline creation by default', () => {
    render(
      <MemoryRouter>
        <AddViewButton databasePageId='database-page-id' onViewAdded={jest.fn()} />
      </MemoryRouter>
    );

    expect(screen.getByTestId('add-form-view-option')).toBeTruthy();
    expect(screen.getByTestId('add-timeline-view-button')).toBeTruthy();
    expect(screen.getByTestId('add-dashboard-view-button')).toBeTruthy();
    expect(screen.getByTestId('add-list-view-button')).toBeTruthy();
    expect(mockAddView).not.toHaveBeenCalled();
  });

  it('creates a Form view and selects it', async () => {
    const onViewAdded = jest.fn();

    mockAddView.mockResolvedValue('form-view-id');
    render(
      <MemoryRouter>
        <AddViewButton databasePageId='database-page-id' onViewAdded={onViewAdded} />
      </MemoryRouter>
    );

    const formOption = screen.getByTestId('add-form-view-option');

    expect(formOption.hasAttribute('disabled')).toBe(false);
    expect(formOption.textContent).toBe('Form builder');
    fireEvent.click(formOption);

    await waitFor(() => {
      expect(mockAddView).toHaveBeenCalledWith(DatabaseViewLayout.Form, 'Form builder');
      expect(onViewAdded).toHaveBeenCalledWith('form-view-id');
    });
  });

  it('offers no Dashboard in a mobile context (a 390px window)', () => {
    const initialWidth = window.innerWidth;

    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 });

    try {
      render(
        <MemoryRouter>
          <AddViewButton databasePageId='database-page-id' onViewAdded={jest.fn()} />
        </MemoryRouter>
      );

      expect(screen.queryByTestId('add-dashboard-view-button')).toBeNull();
      // Every other layout can still be created there.
      expect(screen.getByTestId('add-timeline-view-button')).toBeTruthy();
      expect(screen.getByTestId('add-form-view-option')).toBeTruthy();
      expect(screen.getByTestId('add-list-view-button')).toBeTruthy();
      expect(mockAddView).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: initialWidth });
    }
  });
});
