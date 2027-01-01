import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import * as Y from 'yjs';

import { FieldType } from '@/application/database-yjs/database.type';
import { RowService } from '@/application/services/domains';
import { BlockType, UIVariant, View, ViewLayout, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import { AppNavigationContext } from '@/components/app/contexts/AppNavigationContext';
import { AppOperationsContext, AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { SyncInternalContext, SyncInternalContextType } from '@/components/app/contexts/SyncInternalContext';
import { BreadcrumbBlock } from '@/components/editor/components/blocks/breadcrumb/BreadcrumbBlock';
import { EditorContext, EditorContextState } from '@/components/editor/EditorContext';

import { Breadcrumb } from '../Breadcrumb';
import BreadcrumbItem from '../BreadcrumbItem';

const mockPublishContext = jest.fn();

jest.mock('@/application/publish/context', () => ({ usePublishContext: () => mockPublishContext() }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: () => 'Untitled' }),
}));
jest.mock('@/application/services/domains', () => ({ RowService: { create: jest.fn() } }));
jest.mock('@/components/_shared/view-icon/PageIcon', () => () => null);
jest.mock('@/components/_shared/view-icon/PublishIcon', () => () => null);
jest.mock('@/components/_shared/view-icon/SpaceIcon', () => () => null);
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn() } }));

function fixture(name = 'Stale view title') {
  const databaseDoc = new Y.Doc();
  const rowDoc = new Y.Doc();
  const primaryField = new Y.Map();

  primaryField.set(YjsDatabaseKey.id, 'title');
  primaryField.set(YjsDatabaseKey.type, FieldType.RichText);
  primaryField.set(YjsDatabaseKey.is_primary, true);
  const fields = new Y.Map([['title', primaryField]]);
  const database = new Y.Map([[YjsDatabaseKey.fields, fields]]);

  databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  const cell = new Y.Map<unknown>([
    [YjsDatabaseKey.data, 'Actual row title'],
    [YjsDatabaseKey.field_type, FieldType.RichText],
  ]);
  const cells = new Y.Map([['title', cell]]);

  rowDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database_row, new Y.Map([[YjsDatabaseKey.cells, cells]]));
  const loadView = jest.fn().mockResolvedValue(databaseDoc);
  const registerSyncContext = jest.fn().mockReturnValue({ doc: rowDoc });
  const scheduleDeferredCleanup = jest.fn();

  (RowService.create as jest.Mock).mockResolvedValue(rowDoc);
  const crumb: View = {
    view_id: 'row-document',
    parent_view_id: 'row-document',
    name,
    layout: ViewLayout.Document,
    extra: {
      is_space: false,
      row_document: { source: { database_id: 'database', database_view_id: 'database-view', row_id: 'row' } },
    },
    icon: null,
    children: [],
    is_published: false,
    is_private: false,
  };
  const operations = { loadView } as unknown as AppOperationsContextType;
  const sync = { registerSyncContext, scheduleDeferredCleanup } as unknown as SyncInternalContextType;
  const tree = (view = crumb, variant = UIVariant.App) => (
    <MemoryRouter>
      <AppOperationsContext.Provider value={operations}>
        <SyncInternalContext.Provider value={sync}>
          <BreadcrumbItem crumb={view} variant={variant} />
        </SyncInternalContext.Provider>
      </AppOperationsContext.Provider>
    </MemoryRouter>
  );

  const block = (
    trail: View[],
    current: View,
    trashList: View[] = [],
    options: Partial<EditorContextState> = {}
  ) => (
    <AppOperationsContext.Provider value={operations}>
      <SyncInternalContext.Provider value={sync}>
        <AppNavigationContext.Provider value={{ breadcrumbs: trail }}>
          <AppOutlineContext.Provider value={{ trashList }}>
            <EditorContext.Provider value={{ workspaceId: 'workspace', viewId: current.view_id, readOnly: true, ...options }}>
              <BreadcrumbBlock node={{ type: BlockType.BreadcrumbBlock, children: [{ text: '' }] }} />
            </EditorContext.Provider>
          </AppOutlineContext.Provider>
        </AppNavigationContext.Provider>
      </SyncInternalContext.Provider>
    </AppOperationsContext.Provider>
  );

  return { block, tree, cell, crumb, databaseDoc, rowDoc, loadView, registerSyncContext, scheduleDeferredCleanup };
}

describe('breadcrumb navigation with a selected database tab', () => {
  afterEach(() => mockPublishContext.mockReset());

  const page = (view_id: string, name: string, layout = ViewLayout.Document, extra: View['extra'] = null): View => ({
    view_id,
    name,
    layout,
    is_published: true,
    is_private: false,
    children: [],
    icon: null,
    extra,
  });

  it.each([
    [UIVariant.Publish, 'parent', 'parent'],
    [UIVariant.Publish, 'database', 'board'],
    [UIVariant.App, 'parent', 'parent'],
    [UIVariant.App, 'database', 'board'],
  ] as const)('opens the right target for the %s breadcrumb %s', (variant, viewId, target) => {
    const toView = jest.fn();
    const crumb = page(viewId, 'Destination', viewId === 'database' ? ViewLayout.Grid : ViewLayout.Document);
    const inApp = variant === UIVariant.App;

    if (!inApp) mockPublishContext.mockReturnValue({ viewMeta: { view_id: 'database' } });

    render(
      <MemoryRouter initialEntries={['/public/database?v=board&r=row']}>
        <AppNavigationContext.Provider value={inApp ? { viewId: 'database' } : null}>
          <BreadcrumbItem crumb={crumb} toView={toView} variant={variant} />
        </AppNavigationContext.Provider>
      </MemoryRouter>
    );

    fireEvent.click(screen.getByText('Destination'));
    expect(toView).toHaveBeenCalledWith(target);
  });

  describe('from the widget of a dashboard', () => {
    const space = page('space', 'General', ViewLayout.Document, { is_space: true });
    const database = page('container', 'Projects', ViewLayout.Grid, { is_space: false, is_database_container: true });
    const widget = page('widget', 'Widget view', ViewLayout.Grid, { is_space: false, dashboard_owner: 'dashboard' });
    const show = (crumbs: View[], variant = UIVariant.App) => {
      const toView = jest.fn();

      render(<Breadcrumb crumbs={crumbs} toView={toView} variant={variant} />, { wrapper: MemoryRouter });
      return { toView, path: within(screen.getByTestId('breadcrumb-navigation')) };
    };

    it.each([UIVariant.App, UIVariant.Publish])('leaves out its hidden view, and opens the database (%s)', (variant) => {
      const { toView, path } = show([space, database, widget], variant);

      expect(screen.queryByText('Widget view')).toBeNull();
      fireEvent.click(path.getByText('Projects'));
      expect(toView.mock.calls).toEqual([['container']]);
    });

    it('does not offer a path menu for a page with only a hidden space above it', () => {
      const hidden = page('hidden', 'Hidden', ViewLayout.Document, { is_space: true, is_hidden_space: true });
      const { path } = show([hidden, database, widget]);

      expect(path.queryByText('Hidden')).toBeNull();
      expect(path.queryByRole('button')).toBeNull();
      expect(path.getByText('Projects')).toBeTruthy();
    });

    it('lets the compact path open the first visible page without exposing a hidden space', async () => {
      const hidden = page('hidden', 'Hidden', ViewLayout.Document, { is_space: true, is_hidden_space: true });
      const { toView, path } = show([hidden, page('parent', 'Planning'), database, widget]);

      fireEvent.click(path.getByRole('button'));
      const list = within(screen.getByRole('dialog'));

      expect(list.queryByText('Hidden')).toBeNull();
      fireEvent.click(list.getByText('Planning'));
      expect(toView.mock.calls).toEqual([['parent']]);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('leaves the hidden view out of the path of a row, also in the list of all pages', () => {
      const { toView, path } = show([space, page('parent', 'Planning'), database, widget, page('row', 'Roadmap')]);

      expect(path.getByText('Projects')).toBeTruthy();
      fireEvent.click(path.getByRole('button'));
      const list = within(screen.getByRole('dialog'));

      expect(list.queryByText('Widget view')).toBeNull();
      fireEvent.click(list.getByText('Roadmap'));
      expect(toView).not.toHaveBeenCalled();
      fireEvent.click(list.getByText('Projects'));
      expect(toView.mock.calls).toEqual([['container']]);
    });

    it('opens the database from the list of all pages while the hidden view is the open page', () => {
      const { toView, path } = show([space, page('parent', 'Planning'), page('child', 'Quarter'), database, widget]);

      fireEvent.click(path.getByRole('button'));
      fireEvent.click(within(screen.getByRole('dialog')).getByText('Projects'));
      expect(toView.mock.calls).toEqual([['container']]);
    });
  });

  describe.each([
    ['a database tab', '?v=board', 'Board'],
    ['a row page', '?v=board&r=row', 'Roadmap'],
    ['a row peek', '?v=board&r-modal=row', 'Board'],
  ])('in the app with %s open', (_page, search, current) => {
    const openAllCrumbs = () => {
      const toView = jest.fn();
      const crumbs = [
        page('space', 'General', ViewLayout.Document, { is_space: true }),
        page('parent', 'Planning'),
        page('container', 'Projects', ViewLayout.Grid, { is_space: false, is_database_container: true }),
        page('board', 'Board', ViewLayout.Board),
        ...(current === 'Roadmap' ? [page('row', 'Roadmap')] : []),
      ];

      render(
        <MemoryRouter initialEntries={[`/app/workspace/grid${search}`]}>
          <AppNavigationContext.Provider value={{ viewId: 'grid' }}>
            <Breadcrumb crumbs={crumbs} toView={toView} variant={UIVariant.App} />
          </AppNavigationContext.Provider>
        </MemoryRouter>
      );
      fireEvent.click(within(screen.getByTestId('breadcrumb-navigation')).getByRole('button'));
      return { toView, list: within(screen.getByRole('dialog')) };
    };

    it.each([
      ['Planning', 'parent'],
      ['Projects', 'container'],
      ...(current === 'Roadmap' ? [['Board', 'board']] : []),
    ])('opens the parent page %s', async (name, target) => {
      const { toView, list } = openAllCrumbs();

      fireEvent.click(list.getByText(name));
      expect(toView.mock.calls).toEqual([[target]]);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('stays on the open page when its own breadcrumb is chosen from the list', async () => {
      const { toView, list } = openAllCrumbs();

      fireEvent.click(list.getByText(current));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(toView).not.toHaveBeenCalled();
    });
  });
});

describe('row ancestor breadcrumb', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each(['', 'Stale view title'])('reads and observes the primary cell when the view name is "%s"', async (name) => {
    const f = fixture(name);
    const { unmount, rerender } = render(f.tree());

    await waitFor(() => expect(screen.getByText('Actual row title')).toBeTruthy());
    expect(screen.queryByText('Stale view title')).toBeNull();
    expect(f.loadView).toHaveBeenCalledWith('database-view', false, false, {
      databaseId: 'database', databaseMetadataOnly: true,
    });
    expect(RowService.create).toHaveBeenCalledWith('database_rows_row');

    await act(async () => { f.cell.set(YjsDatabaseKey.data, 'Renamed row'); });
    expect(screen.getByText('Renamed row')).toBeTruthy();
    rerender(f.tree({ ...f.crumb, name: 'Another stale view title' }));
    expect(screen.getByText('Renamed row')).toBeTruthy();
    expect(f.registerSyncContext).toHaveBeenCalledTimes(1);

    await act(async () => { f.cell.set(YjsDatabaseKey.data, ''); });
    expect(screen.getByText('Untitled')).toBeTruthy();
    unmount();
    expect(f.scheduleDeferredCleanup).toHaveBeenCalledWith('row');
    f.databaseDoc.destroy();
    f.rowDoc.destroy();
  });

  it('keeps ordinary page titles on the view metadata path', () => {
    const f = fixture();
    const { unmount } = render(f.tree({ ...f.crumb, name: 'Child page', extra: null }));

    expect(screen.getByText('Child page')).toBeTruthy();
    expect(f.loadView).not.toHaveBeenCalled();
    expect(RowService.create).not.toHaveBeenCalled();
    unmount();
    f.databaseDoc.destroy();
    f.rowDoc.destroy();
  });

  it('uses the view implementation for published breadcrumb metadata', () => {
    const f = fixture('Published row title');
    const { unmount } = render(f.tree(f.crumb, UIVariant.Publish));

    expect(screen.getByText('Published row title')).toBeTruthy();
    expect(f.loadView).not.toHaveBeenCalled();
    expect(RowService.create).not.toHaveBeenCalled();
    unmount();
    f.databaseDoc.destroy();
    f.rowDoc.destroy();
  });

  it('observes the canonical row when a cold row hydrates after opening the subpage', async () => {
    const f = fixture();
    const coldRow = new Y.Doc();

    f.registerSyncContext.mockReturnValue({ doc: coldRow });
    const { unmount } = render(f.tree());

    await waitFor(() => expect(f.registerSyncContext).toHaveBeenCalledTimes(1));

    await act(async () => { Y.applyUpdate(coldRow, Y.encodeStateAsUpdate(f.rowDoc)); });
    expect(screen.getByText('Actual row title')).toBeTruthy();
    unmount();
    expect(f.scheduleDeferredCleanup).toHaveBeenCalledWith('row');
    coldRow.destroy();
    f.databaseDoc.destroy();
    f.rowDoc.destroy();
  });

  it('does not attach row synchronization after the breadcrumb is unmounted', async () => {
    const f = fixture();
    let resolveDatabase: (doc: Y.Doc) => void = () => undefined;

    f.loadView.mockReturnValue(new Promise<Y.Doc>((resolve) => { resolveDatabase = resolve; }));
    const { unmount } = render(f.tree());

    unmount();
    await act(async () => { resolveDatabase(f.databaseDoc); });
    expect(f.registerSyncContext).not.toHaveBeenCalled();
    expect(f.scheduleDeferredCleanup).not.toHaveBeenCalled();
    f.databaseDoc.destroy();
    f.rowDoc.destroy();
  });
});

describe('document breadcrumb block', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each(['', 'Stale folder title'])('tracks the row primary cell before its subpage, ignoring "%s"', async (name) => {
    const f = fixture(name);
    const page = { ...f.crumb, view_id: 'child', name: 'Row child subpage', extra: null };
    const database = { ...page, view_id: 'database-view', name: 'Roadmap grid' };
    const { rerender, unmount } = render(f.block([database, f.crumb, page], page));

    await waitFor(() =>
      expect(screen.getByRole('navigation').textContent).toBe('Roadmap gridActual row titleRow child subpage')
    );
    await act(async () => {
      f.cell.set(YjsDatabaseKey.data, 'Roadmap');
    });
    expect(screen.getByRole('navigation').textContent).toBe('Roadmap gridRoadmapRow child subpage');

    const other = { ...page, view_id: 'other', name: 'Other document' };

    rerender(f.block([other], other));
    expect(f.scheduleDeferredCleanup).toHaveBeenCalledWith('row');
    await act(async () => {
      f.cell.set(YjsDatabaseKey.data, 'Old row');
    });
    expect(screen.getByRole('navigation').textContent).toBe('Other document');
    rerender(f.block([{ ...other, name: 'Renamed' }], other));
    expect(screen.getByRole('navigation').textContent).toBe('Renamed');
    unmount();
    f.databaseDoc.destroy();
    f.rowDoc.destroy();
  });

  it('updates the path and navigation target when the open page moves to another parent', () => {
    const f = fixture();
    const first = { ...f.crumb, extra: null, view_id: 'first', parent_view_id: 'workspace', name: 'Planning' };
    const second = { ...first, view_id: 'second', name: 'Delivery' };
    const child = { ...first, view_id: 'child', parent_view_id: first.view_id, name: 'Milestones' };
    const navigateToView = jest.fn().mockResolvedValue(undefined);
    const { rerender, unmount } = render(f.block([first, child], child, [], { navigateToView }));

    expect(screen.getByRole('navigation').textContent).toBe('PlanningMilestones');
    fireEvent.click(screen.getByRole('button', { name: 'Planning' }));
    expect(navigateToView).toHaveBeenCalledWith('first');

    const moved = { ...child, parent_view_id: second.view_id };

    rerender(f.block([second, moved], moved, [], { navigateToView }));
    expect(screen.getByRole('navigation').textContent).toBe('DeliveryMilestones');
    expect(screen.queryByRole('button', { name: 'Planning' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delivery' }));
    expect(navigateToView).toHaveBeenLastCalledWith('second');
    unmount();
    f.databaseDoc.destroy();
    f.rowDoc.destroy();
  });

  it('drops stale ancestors on deletion, restoration, and navigation before the new path arrives', () => {
    const f = fixture();
    const parent = { ...f.crumb, view_id: 'parent', name: 'Parent', extra: null };
    const child = { ...parent, view_id: 'child', name: 'Child' };
    const trail = [parent, child];
    const { rerender, unmount } = render(f.block(trail, child));

    expect(screen.getByRole('navigation').textContent).toBe('ParentChild');
    rerender(f.block(trail, child, [child]));
    expect(screen.queryByText('Parent')).toBeNull();
    expect(screen.getByText('Child')).toBeTruthy();
    rerender(f.block(trail, child));
    expect(screen.getByRole('navigation').textContent).toBe('ParentChild');
    rerender(f.block(trail, { ...child, view_id: 'another' }));
    expect(screen.getByRole('navigation').textContent).toBe('');
    unmount();
    f.databaseDoc.destroy();
    f.rowDoc.destroy();
  });

  it('ignores a late drawer path and stops at an inaccessible parent', async () => {
    const f = fixture();
    const old = { ...f.crumb, view_id: 'old', name: 'Old document', extra: null };
    const next = { ...old, view_id: 'next', name: 'Next document', parent_view_id: 'private' };
    let complete!: (view: View) => void;
    const loadViewMeta = jest.fn()
      .mockReturnValueOnce(new Promise<View>((resolve) => { complete = resolve; }))
      .mockResolvedValueOnce(next)
      .mockRejectedValueOnce(new Error('Access denied'));
    const { rerender, unmount } = render(f.block([], old, [], { loadViewMeta }));

    rerender(f.block([], next, [], { loadViewMeta }));
    await waitFor(() => expect(screen.getByText('Next document')).toBeTruthy());
    await act(async () => { complete(old); });
    expect(screen.getByRole('navigation').textContent).toBe('Next document');
    expect(loadViewMeta.mock.calls).toEqual([['old'], ['next'], ['private']]);
    unmount();
    f.databaseDoc.destroy();
    f.rowDoc.destroy();
  });

  it('keeps the database view current while a row title changes', async () => {
    const f = fixture();
    const grid = { ...f.crumb, view_id: 'database-view', name: 'Grid', extra: null, layout: ViewLayout.Grid };
    const { unmount } = render(f.block([grid, f.crumb], f.crumb));

    await waitFor(() => expect(screen.getByText('Actual row title')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Grid' }).getAttribute('aria-current')).toBe('page');
    await act(async () => {
      f.cell.set(YjsDatabaseKey.data, 'Renamed row');
    });
    expect(screen.getByText('Renamed row').closest('button')).toBeNull();
    expect(screen.getByRole('button', { name: 'Grid' }).getAttribute('aria-current')).toBe('page');
    unmount();
    f.databaseDoc.destroy();
    f.rowDoc.destroy();
  });

  it('leaves out the hidden view of the dashboard widget that the row was opened from', async () => {
    const f = fixture();
    const page = { ...f.crumb, extra: null, layout: ViewLayout.Grid };
    const database = { ...page, view_id: 'container', name: 'Projects' };
    const widget = {
      ...page,
      view_id: 'database-view',
      name: 'Widget view',
      extra: { is_space: false, dashboard_owner: 'dashboard' },
    };
    const navigateToView = jest.fn().mockResolvedValue(undefined);
    const { unmount } = render(f.block([database, widget, f.crumb], f.crumb, [], { navigateToView }));

    await waitFor(() => expect(screen.getByRole('navigation').textContent).toBe('ProjectsActual row title'));
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    expect(navigateToView).toHaveBeenCalledWith('container');
    unmount();
    f.databaseDoc.destroy();
    f.rowDoc.destroy();
  });

  it('uses the primary cell for a new row without a folder entry', async () => {
    const f = fixture();
    const { unmount } = render(f.block([], f.crumb, [], {
      mentionContext: { database_id: 'database', database_view_id: 'database-view', row_id: 'row' },
    }));

    await waitFor(() => expect(screen.getByText('Actual row title')).toBeTruthy());
    expect(screen.queryByText('Stale view title')).toBeNull();
    unmount();
    f.databaseDoc.destroy();
    f.rowDoc.destroy();
  });
});
