import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReactNode, StrictMode } from 'react';
import { createEditor, Editor } from 'slate';
import { toast } from 'sonner';

import { AtomicCreationPendingError } from '@/application/atomic-creation/journal';
import type { AtomicCreationRecord } from '@/application/atomic-creation/types';
import { ERROR_CODE } from '@/application/constants';
import { DashboardWidgetCopyError } from '@/application/database-yjs/dashboard-copy-error';
import type { WorkspaceDatabaseWithViews } from '@/application/services/services.type';
import { CustomEditor } from '@/application/slate-yjs/command';
import { BlockType, ViewLayout } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import { AppOutlineContext, type AppOutlineContextType } from '@/components/app/contexts/AppOutlineContext';
import { DatabaseViewCreationAction } from '@/components/app/hooks/useDatabaseViewCreation';
import { desktopReminderButton, FreshDesktopReminder } from '@/components/feature-prompts/__tests__/desktopReminder';

import { SlashPanel } from '../SlashPanel';

let mockAction: DatabaseViewCreationAction;
let mockSearch = '';
const mockRemoveContent = jest.fn();
const mockClosePanel = jest.fn();
const mockAddPage = jest.fn();
const mockCreateDatabaseView = jest.fn();
const mockCheckout = jest.fn();
const mockLoadCatalog = jest.fn();
const mockCreateLinkedView = jest.fn();
const mockCreateLinkedDefaultView = jest.fn();
/** The block the editor's selection is in (`getBlockEntry`); none unless a test sets it. */
let mockBlockEntry: unknown;
const mockCheckCreation = jest.fn();
const mockCreationOptions = jest.fn();
const mockTranslate = (key: string) => key;
const mockIsPanelOpen = () => true;
const mockEditorDom = document.createElement('div');
const mockEditor = Object.assign(createEditor(), { flushLocalChanges: jest.fn() });
const mockFocus = jest.fn();
const mockBlur = jest.fn();
const mockEditorContext = {
  workspaceId: 'workspace',
  viewId: 'document',
  addPage: mockAddPage,
  createDatabaseView: mockCreateDatabaseView,
};

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockTranslate }) }));
jest.mock('slate-react', () => ({
  ...jest.requireActual('slate-react'),
  useSlateStatic: () => mockEditor,
  ReactEditor: {
    toDOMNode: () => mockEditorDom,
    toDOMRange: () => ({ getBoundingClientRect: () => ({ bottom: 20, left: 10 }) }),
    focus: () => mockFocus(),
    blur: () => mockBlur(),
  },
}));
jest.mock('@/components/app/app.hooks', () => ({ useAIEnabled: () => false }));
jest.mock('@/components/chat', () => ({ useAIWriter: () => ({}) }));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn() } }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock('@/components/_shared/popover', () => ({
  Popover: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? <div>{children}</div> : null),
  calculateOptimalOrigins: () => ({ transformOrigin: { vertical: 'top', horizontal: 'left' } }),
}));
jest.mock('@/components/editor/EditorContext', () => ({ useEditorContext: () => mockEditorContext }));
jest.mock('@/components/editor/components/block-popover/BlockPopoverContext', () => ({ usePopoverContext: () => ({}) }));
jest.mock('@/components/editor/components/panels/Panels.hooks', () => ({
  usePanelContext: () => ({
    isPanelOpen: mockIsPanelOpen,
    searchText: mockSearch,
    removeContent: mockRemoveContent,
    closePanel: mockClosePanel,
  }),
}));
jest.mock('@/application/slate-yjs/utils/editor', () => ({
  getBlockEntry: () => mockBlockEntry,
  findSlateEntryByBlockId: () => mockBlockEntry,
}));
jest.mock('@/components/editor/utils/block-creation-target', () => ({
  captureBlockCreationTarget: (_editor: unknown, id: string) => ({
    assertCurrent: jest.fn(),
    replace: (insert: (id: string) => void) => insert(id),
  }),
  captureExistingDatabaseBlock: () => undefined,
}));
jest.mock('@/components/editor/components/toolbar/selection-toolbar/utils', () => ({
  getRangeRect: () => ({ top: 0, left: 0 }),
}));
// The real catalog projections over a mocked catalog request.
jest.mock('@/application/services/domains/view', () => {
  const catalog = jest.requireActual('@/application/services/js-services/workspace-database-catalog');

  return {
    getWorkspaceDatabaseCatalog: () => mockLoadCatalog(),
    getDatabaseContainerEntries: catalog.getDatabaseContainerEntries,
    databaseCatalogViewToView: catalog.databaseCatalogViewToView,
  };
});
jest.mock('@/application/database-yjs/linked-view-creation', () => ({
  createLinkedDatabaseViewForLayout: (...args: unknown[]) => mockCreateLinkedView(...args),
}));
jest.mock('@/application/database-yjs/creation/create-linked-default-view', () => ({
  createLinkedDefaultDatabaseView: (...args: unknown[]) => mockCreateLinkedDefaultView(...args),
}));
/** The loading block of a linked dashboard: its own tests cover what it does to the document. */
const mockInsertWithLoading = jest.fn();

jest.mock('@/components/editor/utils/loading-database-block', () => ({
  insertDatabaseBlockWithLoading: (...args: unknown[]) => mockInsertWithLoading(...args),
}));

/** A standalone Grid database with an existing dashboard tab. */
const SOURCE_DATABASE: WorkspaceDatabaseWithViews = {
  database_id: 'database',
  views: [
    {
      view_id: 'source',
      name: 'Source database',
      layout: ViewLayout.Grid,
      is_container: false,
      embedded: false,
      icon: null,
      parent_view_id: 'space',
    },
    {
      view_id: 'source-dashboard',
      name: 'Team dashboard',
      layout: ViewLayout.Dashboard,
      is_container: false,
      embedded: false,
      icon: null,
      parent_view_id: 'source',
    },
  ],
};

jest.mock('@/components/app/hooks/useDashboardCreationGate', () => ({
  useDashboardCreationGate: () => ({ available: true }),
}));
jest.mock('@/components/app/hooks/useDatabaseViewCreation', () => ({
  useDatabaseViewCreation: (options: unknown) => {
    mockCreationOptions(options);
    const action = mockAction;

    return {
      getAction: (layout?: ViewLayout) => (layout === undefined ? { type: 'create' } : action),
      checkCreation: (layout?: ViewLayout, close?: () => void) => {
        mockCheckCreation(layout);
        if (layout === undefined || action.type === 'create') return true;
        if (action.type === 'upgrade') {
          close?.();
          mockCheckout();
        }

        return false;
      },
    };
  },
}));

describe('slash database view admission', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSearch = '';
    mockEditor.selection = null;
    mockAction = { type: 'upgrade', requiresPro: true, reason: 'Requires Pro' };
    mockAddPage.mockResolvedValue({ view_id: 'created', database_id: 'database' });
    mockLoadCatalog.mockResolvedValue([SOURCE_DATABASE]);
  });

  it('does not request creation status for a search containing only ordinary blocks', () => {
    mockSearch = 'heading';
    render(<SlashPanel setEmojiPosition={jest.fn()} />);
    expect(mockCreationOptions).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));
  });

  it.each([
    'grid', 'linkedGrid', 'board', 'linkedKanban', 'calendar', 'linkedCalendar',
    'timeline', 'linkedTimeline', 'dashboard', 'fullPageDashboard', 'linkedDashboard', 'list', 'linkedList',
    'databaseGallery', 'linkedGallery', 'feed', 'linkedFeed', 'chart', 'linkedChart',
  ])('preserves the slash text and starts no creation or source picker when %s is cancelled', async (key) => {
    mockAction = { type: 'create' };
    render(<SlashPanel setEmojiPosition={jest.fn()} />, { wrapper: FreshDesktopReminder });
    fireEvent.click(screen.getByTestId(`slash-menu-${key}`));
    fireEvent.click(await desktopReminderButton('cancel'));
    expect(mockRemoveContent).not.toHaveBeenCalled();
    expect(mockEditor.flushLocalChanges).not.toHaveBeenCalled();
    expect(mockAddPage).not.toHaveBeenCalled();
    expect(mockCreateDatabaseView).not.toHaveBeenCalled();
    expect(mockLoadCatalog).not.toHaveBeenCalled();
  });

  it('keeps checking for the rest of the slash session after a limited option was shown', () => {
    mockSearch = 'chart';
    const { rerender } = render(<SlashPanel setEmojiPosition={jest.fn()} />);

    expect(mockCreationOptions).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: true }));
    mockSearch = 'heading';
    rerender(<SlashPanel setEmojiPosition={jest.fn()} />);
    expect(mockCreationOptions).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: true }));
  });

  it('returns Enter to the editor when the slash search has no matching command', () => {
    mockSearch = 'no-such-command';
    render(<SlashPanel setEmojiPosition={jest.fn()} />);

    expect(fireEvent.keyDown(mockEditorDom, { key: 'Enter' })).toBe(true);
    expect(mockClosePanel).toHaveBeenCalledTimes(1);
    expect(mockRemoveContent).not.toHaveBeenCalled();
    expect(mockAddPage).not.toHaveBeenCalled();
  });

  it('uses the latest admission decision on Enter without reattaching the keyboard listener', () => {
    mockSearch = 'chart';
    mockAction = { type: 'create' };
    const setEmojiPosition = jest.fn();
    const listener = jest.spyOn(mockEditorDom, 'addEventListener');
    const { rerender } = render(<SlashPanel setEmojiPosition={setEmojiPosition} />);
    const initialListeners = listener.mock.calls.filter(([event]) => event === 'keydown').length;

    mockAction = { type: 'upgrade', requiresPro: true };
    rerender(<SlashPanel setEmojiPosition={setEmojiPosition} />);
    expect(listener.mock.calls.filter(([event]) => event === 'keydown')).toHaveLength(initialListeners);
    fireEvent.keyDown(mockEditorDom, { key: 'Enter' });
    expect(mockCheckout).toHaveBeenCalledTimes(1);
    expect(mockRemoveContent).not.toHaveBeenCalled();
    expect(mockAddPage).not.toHaveBeenCalled();
    listener.mockRestore();
  });

  it.each(['timeline', 'linkedTimeline', 'dashboard', 'fullPageDashboard', 'linkedDashboard', 'chart', 'linkedChart'])(
    '%s shows a crown and opens checkout without touching the editor',
    (key) => {
      mockSearch = key;
      render(<SlashPanel setEmojiPosition={jest.fn()} />);
      const item = screen.getByTestId(`slash-menu-${key}`);

      expect(within(item).getByLabelText('Pro')).toBeTruthy();
      fireEvent.click(item);
      expect(mockCheckout).toHaveBeenCalledTimes(1);
      expect(mockClosePanel).toHaveBeenCalledTimes(1);
      expect(mockCheckCreation).toHaveBeenCalledWith(
        key.toLowerCase().includes('chart')
          ? ViewLayout.Chart
          : key.toLowerCase().includes('dashboard')
          ? ViewLayout.Dashboard
          : ViewLayout.Timeline
      );
      expect(mockRemoveContent).not.toHaveBeenCalled();
      expect(mockEditor.flushLocalChanges).not.toHaveBeenCalled();
      expect(mockAddPage).not.toHaveBeenCalled();
      expect(mockLoadCatalog).not.toHaveBeenCalled();
      expect(mockCreateDatabaseView).not.toHaveBeenCalled();
    }
  );

  it.each(['disabled', 'upgrade'] as const)(
    'keyboard Enter follows the same %s check without deleting slash text',
    (type) => {
      mockSearch = 'chart';
      mockAction = { type, requiresPro: type === 'upgrade', reason: 'Unavailable' };
      render(<SlashPanel setEmojiPosition={jest.fn()} />);
      fireEvent.keyDown(mockEditorDom, { key: 'Enter' });
      expect(mockCheckCreation).toHaveBeenCalledWith(ViewLayout.Chart);
      expect(mockCheckout).toHaveBeenCalledTimes(type === 'upgrade' ? 1 : 0);
      expect(mockRemoveContent).not.toHaveBeenCalled();
      expect(mockEditor.flushLocalChanges).not.toHaveBeenCalled();
      expect(mockAddPage).not.toHaveBeenCalled();
    }
  );

  it('inserts the new Dashboard and its Grid in a single inline block', async () => {
    mockSearch = 'dashboard';
    mockAction = { type: 'create' };
    mockBlockEntry = [{ blockId: 'slash-block' }, [0]];
    const text = jest.spyOn(CustomEditor, 'getBlockTextContent').mockReturnValue('');
    const insert = jest.spyOn(CustomEditor, 'turnToBlock').mockReturnValue('inserted');

    try {
      mockAddPage.mockResolvedValueOnce({
        view_id: 'dashboard', view_ids: ['dashboard', 'grid'], database_id: 'database', container_view_id: 'container',
      });
      render(<SlashPanel setEmojiPosition={jest.fn()} />);
      fireEvent.click(screen.getByTestId('slash-menu-dashboard'));
      await waitFor(() => expect(insert).toHaveBeenCalledWith(mockEditor, 'slash-block', BlockType.DashboardBlock, {
        parent_id: 'document', database_id: 'database', view_id: 'dashboard', view_ids: ['dashboard', 'grid'],
      }));
      expect(mockAddPage).toHaveBeenCalledTimes(1);
      expect(mockAddPage).toHaveBeenCalledWith('document', {
        layout: ViewLayout.Dashboard, name: 'document.plugins.database.newDatabase',
      });
      expect(mockCreateDatabaseView).not.toHaveBeenCalled();
    } finally {
      mockBlockEntry = undefined;
      insert.mockRestore();
      text.mockRestore();
    }
  });

  it('creates an allowed Chart once after removing the slash command', async () => {
    mockSearch = 'chart';
    mockAction = { type: 'create' };
    render(<SlashPanel setEmojiPosition={jest.fn()} />);
    const item = screen.getByTestId('slash-menu-chart');

    expect(within(item).queryByLabelText('Pro')).toBeNull();
    fireEvent.click(item);
    await waitFor(() =>
      expect(mockAddPage).toHaveBeenCalledWith('document', {
        layout: ViewLayout.Chart,
        name: 'document.plugins.database.newDatabase',
      })
    );
    expect(mockRemoveContent).toHaveBeenCalledTimes(1);
    expect(mockCheckout).not.toHaveBeenCalled();
  });

  it('rechecks linked Chart eligibility when a source is selected', async () => {
    mockSearch = 'linkedChart';
    mockAction = { type: 'create' };
    const { rerender } = render(<SlashPanel setEmojiPosition={jest.fn()} />);

    fireEvent.click(screen.getByTestId('slash-menu-linkedChart'));
    await screen.findByText('Source database');
    expect(mockRemoveContent).toHaveBeenCalledTimes(1);
    mockAction = { type: 'upgrade', requiresPro: true, reason: 'Requires Pro' };
    rerender(<SlashPanel setEmojiPosition={jest.fn()} />);
    fireEvent.click(screen.getByText('Source database'));
    expect(mockCheckout).toHaveBeenCalledTimes(1);
    expect(mockCreateDatabaseView).not.toHaveBeenCalled();
    expect(mockRemoveContent).toHaveBeenCalledTimes(1);
  });
});

describe('linking an existing dashboard from the slash menu', () => {
  const pageServices = {
    loadView: jest.fn(),
    loadViewMeta: jest.fn().mockResolvedValue(null),
    updatePage: jest.fn(),
    deletePage: jest.fn().mockResolvedValue(undefined),
    bindViewSync: jest.fn(),
    scheduleDeferredCleanup: jest.fn(),
  };
  const created = {
    response: { view_id: 'linked-dashboard', database_id: 'database' },
    databaseUpdatePending: false,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockSearch = 'linkedDashboard';
    mockAction = { type: 'create' };
    mockEditor.selection = null;
    // The paragraph `/` was typed in.
    mockBlockEntry = [{ blockId: 'slash-block' }, [0]];
    mockLoadCatalog.mockResolvedValue([SOURCE_DATABASE]);
    mockCreateLinkedView.mockResolvedValue(created);
    // The loading block is in the document from here until the dashboard is made.
    mockInsertWithLoading.mockImplementation((_editor: unknown, options: LoadingBlockOptions) => options.create());
    Object.assign(mockEditorContext, pageServices);
  });

  afterEach(() => {
    mockBlockEntry = undefined;
    Object.keys(pageServices).forEach((key) => delete (mockEditorContext as Record<string, unknown>)[key]);
  });

  type LoadingBlockOptions = {
    targetBlockId: string;
    create: () => Promise<{ data: unknown; discard: () => Promise<void> }>;
  };

  async function openPicker() {
    render(<SlashPanel setEmojiPosition={jest.fn()} />);
    await reopenPicker();
  }

  async function reopenPicker() {
    fireEvent.click(screen.getByTestId('slash-menu-linkedDashboard'));
    await screen.findByText('Source database');
  }

  /** What the latest pick made for its loading block. */
  function madeForLoadingBlock() {
    const results = mockInsertWithLoading.mock.results;

    return results[results.length - 1].value as ReturnType<LoadingBlockOptions['create']>;
  }

  it('lists the dashboards of a database beneath it without a click', async () => {
    await openPicker();
    const [database, dashboard] = screen.getAllByTestId('linked-database-option');

    expect(database.getAttribute('data-view-id')).toBe('source');
    expect(dashboard.getAttribute('data-view-id')).toBe('source-dashboard');
    expect(within(dashboard).getByText('Team dashboard')).toBeTruthy();
  });

  it('copies the widgets of a picked dashboard, with copies of the views they own', async () => {
    await openPicker();
    fireEvent.click(screen.getByText('Team dashboard'));

    await waitFor(() => expect(mockCreateLinkedView).toHaveBeenCalledTimes(1));
    expect(mockCreateLinkedView).toHaveBeenCalledWith(
      ViewLayout.Dashboard,
      expect.objectContaining({
        requestViewId: 'document',
        sourceViewId: 'source-dashboard',
        duplicate: true,
        payload: {
          parent_view_id: 'document',
          database_id: 'database',
          name: 'dashboard.referencedDashboardPrefix Source database',
          embedded: true,
        },
        loadView: pageServices.loadView,
        loadViewMeta: pageServices.loadViewMeta,
        updatePage: pageServices.updatePage,
        deletePage: pageServices.deletePage,
      })
    );
    // The block goes where `/` was typed: a loading block first, which gets this data.
    expect(mockInsertWithLoading).toHaveBeenCalledTimes(1);
    expect(mockInsertWithLoading).toHaveBeenCalledWith(mockEditor, expect.objectContaining({ targetBlockId: 'slash-block' }));
    await expect(madeForLoadingBlock()).resolves.toMatchObject({
      data: {
        parent_id: 'document',
        view_ids: ['linked-dashboard'],
        view_id: 'linked-dashboard',
        database_id: 'database',
      },
    });
    expect(notify.error).not.toHaveBeenCalled();
  });

  it('closes the picker at once for the loading block, while the dashboard is still being copied', async () => {
    mockCreateLinkedView.mockReturnValue(new Promise(() => undefined));
    await openPicker();
    fireEvent.click(screen.getByText('Team dashboard'));

    await waitFor(() => expect(screen.queryByText('Team dashboard')).toBeNull());
    expect(mockInsertWithLoading).toHaveBeenCalledTimes(1);
    expect(mockCreateLinkedView).toHaveBeenCalledTimes(1);
    expect(notify.error).not.toHaveBeenCalled();
  });

  it('keeps a picker that was opened again while a dashboard is still being copied', async () => {
    let finish: (value: typeof created) => void = () => undefined;

    mockCreateLinkedView.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    await openPicker();
    fireEvent.click(screen.getByText('Team dashboard'));
    await waitFor(() => expect(screen.queryByText('Team dashboard')).toBeNull());

    // Another link is started while the first dashboard is copied. The first one ends.
    await reopenPicker();
    await act(async () => {
      finish(created);
      await mockInsertWithLoading.mock.results[0].value;
      for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    });
    expect(screen.getByText('Team dashboard')).toBeTruthy();

    fireEvent.click(screen.getByText('Source database'));
    await waitFor(() => expect(mockInsertWithLoading).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(mockCreateLinkedView).toHaveBeenCalledTimes(2));
  });

  it('removes the new dashboard when the document has no place for its block', async () => {
    await openPicker();
    fireEvent.click(screen.getByText('Team dashboard'));
    await waitFor(() => expect(mockInsertWithLoading).toHaveBeenCalledTimes(1));
    const dashboard = await madeForLoadingBlock();

    await dashboard.discard();
    expect(pageServices.deletePage).toHaveBeenCalledWith('linked-dashboard');

    // A removal that fails is reported, and does not hide why there is no block.
    pageServices.deletePage.mockRejectedValueOnce(new Error('Offline'));
    await expect(dashboard.discard()).resolves.toBeUndefined();
  });

  it('reports why a dashboard could not be linked', async () => {
    mockInsertWithLoading.mockRejectedValue(new Error('Database creation target is no longer editable'));
    await openPicker();
    fireEvent.click(screen.getByText('Team dashboard'));

    await waitFor(() =>
      expect(notify.error).toHaveBeenCalledWith('Database creation target is no longer editable')
    );
  });

  it('reports which widget stopped a dashboard from being copied, with a way to see why', async () => {
    const refusal = { code: 1008, message: "This request isn't valid.", diagnosticMessage: 'A stable view_id is required' };

    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockCreateLinkedView.mockRejectedValue(new DashboardWidgetCopyError('Chart', refusal));
    await openPicker();
    fireEvent.click(screen.getByText('Team dashboard'));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'error.widgetCopyFailed',
        expect.objectContaining({
          description: 'error.requestRefused',
          action: expect.objectContaining({ label: 'error.copyDetails' }),
        })
      )
    );
    expect(notify.error).not.toHaveBeenCalled();
  });

  it.each(['linkedChart', 'linkedGrid'])('says why the server refused a view for /%s', async (command) => {
    const record = { id: 'record', requestId: 'request', state: 'pending' } as AtomicCreationRecord;

    mockSearch = command;
    mockCreateLinkedDefaultView.mockRejectedValue(
      new AtomicCreationPendingError(record, { code: ERROR_CODE.RECORD_DELETED, message: 'This content was deleted.' })
    );
    render(<SlashPanel setEmojiPosition={jest.fn()} />);
    fireEvent.click(screen.getByTestId(`slash-menu-${command}`));
    fireEvent.click(await screen.findByText('Source database'));

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('This content was deleted.'));
  });

  it('starts an empty dashboard when the database itself is picked', async () => {
    await openPicker();
    fireEvent.click(screen.getByText('Source database'));

    await waitFor(() => expect(mockCreateLinkedView).toHaveBeenCalledTimes(1));
    expect(mockCreateLinkedView).toHaveBeenCalledWith(
      ViewLayout.Dashboard,
      expect.objectContaining({ sourceViewId: 'source', duplicate: false })
    );
  });

  it('leaves out the view of a dashboard widget that the loaded pages know', async () => {
    const [grid] = SOURCE_DATABASE.views;
    const widget = { ...grid, view_id: 'widget-view', parent_view_id: 'source' };
    const page = { view_id: 'widget-view', extra: { is_space: false, dashboard_owner: 'dashboard' }, children: [] };
    const outline = { outline: [page] } as unknown as AppOutlineContextType;

    // The view of the widget is older than the database's own page.
    mockLoadCatalog.mockResolvedValue([{ ...SOURCE_DATABASE, views: [widget, ...SOURCE_DATABASE.views] }]);
    render(
      <AppOutlineContext.Provider value={outline}>
        <SlashPanel setEmojiPosition={jest.fn()} />
      </AppOutlineContext.Provider>
    );
    await reopenPicker();
    fireEvent.click(screen.getByText('Source database'));

    await waitFor(() => expect(mockCreateLinkedView).toHaveBeenCalledTimes(1));
    expect(mockCreateLinkedView).toHaveBeenCalledWith(
      ViewLayout.Dashboard,
      expect.objectContaining({ sourceViewId: 'source' })
    );
  });

  it('refuses a dashboard copy without the page services it needs', async () => {
    delete (mockEditorContext as Record<string, unknown>).updatePage;
    await openPicker();
    fireEvent.click(screen.getByText('Team dashboard'));

    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('document.slashMenu.linkedDatabase.actionUnavailable'));
    expect(mockCreateLinkedView).not.toHaveBeenCalled();
  });
});

describe('inline equation slash lifecycle in Strict Mode', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSearch = 'inline';
    mockAction = { type: 'create' };
    mockEditor.children = [{ type: 'paragraph', children: [{ text: 'Before' }] }];
    mockEditor.select({ path: [0, 0], offset: 6 });
  });

  it('cancels without changing text and restores the tracked selection once', () => {
    const originalSelection = mockEditor.selection;

    render(<StrictMode><SlashPanel setEmojiPosition={jest.fn()} /></StrictMode>);
    fireEvent.click(screen.getByTestId('slash-menu-inlineMath'));
    expect(Editor.rangeRefs(mockEditor).size).toBe(1);
    expect(mockBlur).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByRole('textbox', { name: 'document.plugins.mathEquation.inline' }), { target: { value: 'x^2' } });
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'document.plugins.mathEquation.inline' }), { key: 'Escape' });
    expect(screen.queryByTestId('inline-equation-editor')).toBeNull();
    expect(Editor.rangeRefs(mockEditor).size).toBe(0);
    expect(mockEditor.selection).toEqual(originalSelection);
    expect(mockEditor.string([0])).toBe('Before');
    expect(mockFocus).toHaveBeenCalledTimes(1);
  });

  it('releases the tracked selection if the slash panel unmounts while editing', () => {
    const { unmount } = render(<StrictMode><SlashPanel setEmojiPosition={jest.fn()} /></StrictMode>);

    fireEvent.click(screen.getByTestId('slash-menu-inlineMath'));
    expect(Editor.rangeRefs(mockEditor).size).toBe(1);
    unmount();
    expect(Editor.rangeRefs(mockEditor).size).toBe(0);
    expect(mockFocus).not.toHaveBeenCalled();
  });
});
