import { expect } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import * as Y from 'yjs';

import { APP_EVENTS, ERROR_CODE } from '@/application/constants';
import { useDatabasePageSelection } from '@/application/database-yjs/database-page-state';
import { LoadViewMeta, View, ViewLayout, ViewMetaProps, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import { getOutlineExpands, setOutlineExpands } from '@/components/_shared/outline/utils';
import DatabaseView from '@/components/app/DatabaseView';

declare global {
  // eslint-disable-next-line no-var
  var __databaseViewTestState:
    | {
        outline?: View[];
        breadcrumbs?: View[];
        capturedDatabaseProps?: unknown;
        renderedDatabaseProps?: unknown[];
        capturedViewMetaProps?: unknown;
        refreshOutline?: jest.Mock;
        ensureViewVisibleInOutline?: jest.Mock;
        getDatabaseContainerUpgradeStatus?: jest.Mock;
        upgradeDatabaseContainer?: jest.Mock;
        invalidateDatabaseCatalog?: jest.Mock;
        refreshWorkspaceDatabaseCatalog?: jest.Mock;
        emit?: jest.Mock;
      }
    | undefined;
}

jest.mock('@/components/app/app.hooks', () => ({
  useAppOutline: () => global.__databaseViewTestState?.outline,
  useBreadcrumb: () => global.__databaseViewTestState?.breadcrumbs,
  useCurrentWorkspaceIdOptional: () => 'test-workspace',
  useEnsureViewVisibleInOutline: () => global.__databaseViewTestState?.ensureViewVisibleInOutline,
  useEventEmitter: () => ({ emit: (...args: unknown[]) => global.__databaseViewTestState?.emit?.(...args) }),
  useRefreshOutline: () => global.__databaseViewTestState?.refreshOutline,
}));

jest.mock('@/application/services/domains', () => ({
  PageService: {
    moveTo: jest.fn(),
    getDatabaseContainerUpgradeStatus: (...args: unknown[]) =>
      global.__databaseViewTestState?.getDatabaseContainerUpgradeStatus?.(...args) ??
      Promise.resolve({ eligible: false, already_upgraded: false }),
    upgradeDatabaseContainer: (...args: unknown[]) =>
      global.__databaseViewTestState?.upgradeDatabaseContainer?.(...args),
  },
  ViewService: {
    invalidateDatabaseCatalog: (...args: unknown[]) =>
      global.__databaseViewTestState?.invalidateDatabaseCatalog?.(...args),
    refreshWorkspaceDatabaseCatalog: (...args: unknown[]) =>
      global.__databaseViewTestState?.refreshWorkspaceDatabaseCatalog?.(...args) ?? Promise.resolve([]),
  },
}));

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/utils/log', () => ({ Log: { warn: jest.fn() } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

jest.mock('@/components/database', () => ({
  Database: (props: unknown) => {
    global.__databaseViewTestState = {
      ...(global.__databaseViewTestState || {}),
      capturedDatabaseProps: props,
      renderedDatabaseProps: [...(global.__databaseViewTestState?.renderedDatabaseProps || []), props],
    };
    return null;
  },
}));

jest.mock('src/components/view-meta/ViewMetaPreview', () => (props: unknown) => {
  global.__databaseViewTestState = {
    ...(global.__databaseViewTestState || {}),
    capturedViewMetaProps: props,
  };
  return null;
});

function createDatabaseDoc(databaseId: string, viewIds: string[] = ['default-view'], inlineViewId = viewIds[0]): YDoc {
  const doc = new Y.Doc() as unknown as YDoc;
  const sharedRoot = doc.getMap(YjsEditorKey.data_section);
  const database = new Y.Map();

  database.set(YjsDatabaseKey.id, databaseId);

  // Add views map with at least one view so hasViews check passes
  const views = new Y.Map();

  viewIds.forEach((viewId) => {
    const view = new Y.Map();

    view.set(YjsDatabaseKey.id, viewId);
    views.set(viewId, view);
  });
  database.set(YjsDatabaseKey.views, views);
  const metas = new Y.Map();

  metas.set(YjsDatabaseKey.iid, inlineViewId);
  database.set(YjsDatabaseKey.metas, metas);

  sharedRoot.set(YjsEditorKey.database, database);
  return doc;
}

function createLegacyDatabaseView(viewId: string, embedded = false): View {
  return {
    view_id: viewId,
    name: 'Legacy database',
    icon: null,
    layout: ViewLayout.Grid,
    extra: { is_space: false, embedded },
    children: [],
    is_published: false,
    is_private: false,
    parent_view_id: 'general-space-id',
  };
}

function createParentView(child: View): View {
  return {
    view_id: 'general-space-id',
    name: 'General',
    icon: null,
    layout: ViewLayout.Document,
    extra: { is_space: true },
    children: [child],
    has_children: true,
    is_published: false,
    is_private: false,
  };
}

function HeaderSelection({ workspaceId, routeId }: { workspaceId: string; routeId: string }) {
  const tabViewId = new URLSearchParams(useLocation().search).get('v');
  const selected = useDatabasePageSelection(workspaceId, routeId, tabViewId);

  return <output data-testid='header-selection'>{selected}</output>;
}

function TabNavigationControls() {
  const navigate = useNavigate();
  const location = useLocation();
  const select = (viewId: string) => {
    const props = global.__databaseViewTestState?.capturedDatabaseProps as { onChangeView: (id: string) => void };

    props.onChangeView(viewId);
  };

  return <>
    <output data-testid='tab-navigation-location'>{location.search}</output>
    <button onClick={() => select('board')}>Select Board</button>
    <button onClick={() => { select('board'); select('grid'); }}>Select Board then Grid</button>
    <button onClick={() => navigate(-1)}>Back</button>
    <button onClick={() => navigate(1)}>Forward</button>
  </>;
}

function renderTabNavigation() {
  const grid = createLegacyDatabaseView('grid');
  const board = { ...createLegacyDatabaseView('board'), layout: ViewLayout.Board };
  const container: View = {
    ...createParentView(grid), view_id: 'container', layout: ViewLayout.Grid,
    extra: { is_space: false, is_database_container: true }, children: [grid, board],
  };

  grid.parent_view_id = 'container';
  board.parent_view_id = 'container';
  global.__databaseViewTestState = { outline: [container] };
  const doc = createDatabaseDoc('database', ['grid', 'board']);
  const viewMeta: ViewMetaProps = {
    viewId: 'grid', parentViewId: 'container', name: 'Grid', layout: ViewLayout.Grid,
    workspaceId: 'workspace', visibleViewIds: [],
  };
  const rendered = render(<MemoryRouter initialEntries={['/app/workspace/grid?v=grid&keep=1']}>
    <TabNavigationControls />
    <DatabaseView doc={doc} workspaceId='workspace' readOnly viewMeta={viewMeta}
      updatePage={jest.fn()} updatePageIcon={jest.fn()} updatePageName={jest.fn()} />
  </MemoryRouter>);

  return { ...rendered, doc };
}

function renderLegacyRowTabs(loadViewMeta: LoadViewMeta, canWrite = true, shallowGrid?: View) {
  const board: View = {
    ...createLegacyDatabaseView('board'),
    layout: ViewLayout.Board,
    extra: { is_space: false, database_id: 'db' },
  };
  const child = { ...board, view_id: 'child-board', parent_view_id: board.view_id };

  const children = shallowGrid ? [child, shallowGrid] : [child];

  global.__databaseViewTestState = { outline: [createParentView({ ...board, children })] };
  const doc = createDatabaseDoc('db', ['board', 'child-board', 'grid', 'other-grid']);
  const { unmount } = render(
    <MemoryRouter>
      <DatabaseView
        doc={doc}
        workspaceId='test-workspace'
        readOnly={!canWrite}
        canWrite={canWrite}
        loadViewMeta={loadViewMeta}
        viewMeta={{ viewId: board.view_id, parentViewId: board.parent_view_id, layout: board.layout, extra: board.extra }}
      />
    </MemoryRouter>
  );
  const props = () => global.__databaseViewTestState?.capturedDatabaseProps as
    { activeViewId: string; readOnly: boolean; canWrite: boolean; onChangeView: (id: string) => void };

  return {
    props,
    select: (id: string) => act(() => props().onChangeView(id)),
    close: () => {
      unmount();
      doc.destroy();
    },
  };
}

describe('DatabaseView database container', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    global.__databaseViewTestState = undefined;
  });

  it('keeps a legacy tab without a Folder mount readable and restores edits on a mounted Board', async () => {
    const loadViewMeta = jest.fn().mockResolvedValue(null);
    const page = renderLegacyRowTabs(loadViewMeta);

    try {
      expect(page.props()).toMatchObject({ activeViewId: 'board', readOnly: false, canWrite: true });
      page.select('grid');
      expect(page.props()).toMatchObject({ activeViewId: 'grid', readOnly: true, canWrite: false });
      await act(async () => { await Promise.resolve(); });
      expect(page.props()).toMatchObject({ activeViewId: 'grid', readOnly: true, canWrite: false });

      page.select('child-board');
      expect(page.props()).toMatchObject({ activeViewId: 'child-board', readOnly: false, canWrite: true });
      expect(loadViewMeta.mock.calls.map(([id]) => id)).toEqual(['grid']);
    } finally {
      page.close();
    }
  });

  it.each(['missing tab', 'missing mapping'])('enables a tab after checking an incomplete Folder outline (%s)', async (missing) => {
    let finish!: (view: View) => void;
    const loadViewMeta = jest.fn(() => new Promise<View>((resolve) => { finish = resolve; }));
    const shallowGrid = missing === 'missing mapping' ? { ...createLegacyDatabaseView('grid'), parent_view_id: 'board' } : undefined;
    const page = renderLegacyRowTabs(loadViewMeta, true, shallowGrid);

    try {
      page.select('grid');
      expect(page.props()).toMatchObject({ activeViewId: 'grid', readOnly: true, canWrite: false });
      expect(loadViewMeta).toHaveBeenCalledWith('grid', undefined, { metadataOnly: true, authoritative: true });
      await act(async () => {
        finish({ ...createLegacyDatabaseView('grid'), extra: { is_space: false, database_id: 'db' } });
      });
      expect(page.props()).toMatchObject({ activeViewId: 'grid', readOnly: false, canWrite: true });
    } finally {
      page.close();
    }
  });

  it('recovers from a failed Folder lookup when the same tab is opened again', async () => {
    const loadViewMeta = jest.fn().mockRejectedValueOnce(new Error('Folder unavailable'))
      .mockResolvedValue({ ...createLegacyDatabaseView('grid'), extra: { is_space: false, database_id: 'db' } });
    const page = renderLegacyRowTabs(loadViewMeta);

    try {
      await act(async () => { page.select('grid'); });
      expect(page.props()).toMatchObject({ activeViewId: 'grid', readOnly: true });
      page.select('board');
      await act(async () => { page.select('grid'); });
      expect(page.props()).toMatchObject({ activeViewId: 'grid', readOnly: false, canWrite: true });
    } finally {
      page.close();
    }
  });

  it.each([
    ['another database', { extra: { is_space: false, database_id: 'different-db' } }],
    ['another workspace', { workspace_id: 'different-workspace' }],
    ['another view', { view_id: 'another-grid' }],
    ['a trashed view', { deleted_at: '2026-01-01T00:00:00Z' }],
    ['a container', { extra: { is_space: false, database_id: 'db', is_database_container: true } }],
    ['a document', { layout: ViewLayout.Document }],
    ['no database mapping', { extra: null }],
  ] as const)('keeps the selected tab read-only when Folder returns %s', async (_case, change) => {
    const record = { ...createLegacyDatabaseView('grid'), extra: { is_space: false, database_id: 'db' }, ...change };
    const loadViewMeta = jest.fn().mockResolvedValue(record);
    const page = renderLegacyRowTabs(loadViewMeta);

    try {
      await act(async () => { page.select('grid'); });
      expect(loadViewMeta).toHaveBeenCalledTimes(1);
      expect(page.props()).toMatchObject({ activeViewId: 'grid', readOnly: true, canWrite: false });
    } finally {
      page.close();
    }
  });

  it('keeps read-only access when selecting a mounted or unlisted legacy tab', () => {
    const loadViewMeta = jest.fn();
    const page = renderLegacyRowTabs(loadViewMeta, false);

    try {
      for (const id of ['grid', 'child-board']) {
        page.select(id);
        expect(page.props()).toMatchObject({ activeViewId: id, readOnly: true, canWrite: false });
      }

      expect(loadViewMeta).not.toHaveBeenCalled();
    } finally {
      page.close();
    }
  });

  it('discards a late mount lookup after switching to another legacy tab', async () => {
    let finish!: (view: View) => void;
    const loadViewMeta = jest.fn().mockImplementationOnce(() => new Promise<View>((resolve) => { finish = resolve; }))
      .mockResolvedValue(null);
    const page = renderLegacyRowTabs(loadViewMeta);

    try {
      page.select('grid');
      page.select('other-grid');
      await act(async () => {
        finish({ ...createLegacyDatabaseView('grid'), extra: { is_space: false, database_id: 'db' } });
      });
      expect(page.props()).toMatchObject({ activeViewId: 'other-grid', readOnly: true, canWrite: false });
    } finally {
      page.close();
    }
  });

  it('uses the Router query when the browser URL already names the requested tab', () => {
    const browserUrl = window.location.href;
    const browserState = window.history.state;

    window.history.replaceState(null, '', '/external?v=board&browserOnly=1');
    const { unmount, doc } = renderTabNavigation();

    try {
      expect(screen.getByTestId('tab-navigation-location').textContent).toBe('?v=grid&keep=1');
      fireEvent.click(screen.getByRole('button', { name: /^Select Board$/ }));
      expect(screen.getByTestId('tab-navigation-location').textContent).toBe('?v=board&keep=1');
      fireEvent.click(screen.getByRole('button', { name: /^Back$/ }));
      expect(screen.getByTestId('tab-navigation-location').textContent).toBe('?v=grid&keep=1');
      fireEvent.click(screen.getByRole('button', { name: /^Forward$/ }));
      expect(screen.getByTestId('tab-navigation-location').textContent).toBe('?v=board&keep=1');
      fireEvent.click(screen.getByRole('button', { name: /^Back$/ }));
      expect(screen.getByTestId('tab-navigation-location').textContent).toBe('?v=grid&keep=1');
      expect(window.location.search).toBe('?v=board&browserOnly=1');
    } finally {
      unmount();
      doc.destroy();
      window.history.replaceState(browserState, '', browserUrl);
    }
  });

  it('preserves distinct tab navigation targets before the Router updates', () => {
    const { unmount, doc } = renderTabNavigation();

    try {
      fireEvent.click(screen.getByRole('button', { name: /^Select Board then Grid$/ }));
      expect(screen.getByTestId('tab-navigation-location').textContent).toBe('?v=grid&keep=1');
      fireEvent.click(screen.getByRole('button', { name: /^Back$/ }));
      expect(screen.getByTestId('tab-navigation-location').textContent).toBe('?v=board&keep=1');
      fireEvent.click(screen.getByRole('button', { name: /^Back$/ }));
      expect(screen.getByTestId('tab-navigation-location').textContent).toBe('?v=grid&keep=1');
      fireEvent.click(screen.getByRole('button', { name: /^Forward$/ }));
      expect(screen.getByTestId('tab-navigation-location').textContent).toBe('?v=board&keep=1');
      fireEvent.click(screen.getByRole('button', { name: /^Forward$/ }));
      expect(screen.getByTestId('tab-navigation-location').textContent).toBe('?v=grid&keep=1');
    } finally {
      unmount();
      doc.destroy();
    }
  });

  it.each(['container', 'standalone', 'missing folder views', 'surviving selection'])(
    'reconciles the selected tab as the restored root renders: %s',
    (scenario) => {
      const removed = createLegacyDatabaseView('removed-view');
      const surviving = createLegacyDatabaseView('surviving-view');
      const container: View = {
        ...createParentView(removed), view_id: 'container', layout: ViewLayout.Grid,
        extra: { is_space: false, is_database_container: true },
        children: scenario === 'missing folder views' ? [removed] : [removed, surviving],
      };

      removed.parent_view_id = 'container';
      surviving.parent_view_id = 'container';
      global.__databaseViewTestState = { outline: scenario === 'standalone' ? [] : [container] };
      const previous = createDatabaseDoc('database', ['removed-view', 'surviving-view']);
      const restored = createDatabaseDoc('database', scenario === 'surviving selection'
        ? ['removed-view', 'surviving-view'] : ['surviving-view']);

      restored.databaseRestoreId = '33333333-3333-4333-8333-333333333333';
      const viewMeta: ViewMetaProps = {
        viewId: 'removed-view', name: 'Database', layout: ViewLayout.Grid,
        workspaceId: 'workspace', visibleViewIds: [],
      };
      const Location = () => <output data-testid='location'>{useLocation().search}</output>;
      const page = (doc: YDoc) => (
        <MemoryRouter initialEntries={['/app/workspace/removed-view?v=removed-view&keep=1']}>
          <Location />
          <HeaderSelection workspaceId='workspace' routeId='removed-view' />
          <DatabaseView isRouteView doc={doc} workspaceId='workspace' readOnly viewMeta={viewMeta}
            updatePage={jest.fn()} updatePageIcon={jest.fn()} updatePageName={jest.fn()} />
        </MemoryRouter>
      );
      const { rerender, unmount } = render(page(previous));

      rerender(page(restored));
      const expectedView = scenario === 'surviving selection' ? 'removed-view' : 'surviving-view';
      const renders = global.__databaseViewTestState?.renderedDatabaseProps as
        Array<{ doc: YDoc; activeViewId?: string; visibleViewIds?: string[] }>;

      expect(renders.filter((props) => props.doc === restored).every((props) => props.activeViewId === expectedView)).toBe(true);
      expect(global.__databaseViewTestState?.capturedDatabaseProps).toEqual(expect.objectContaining({ activeViewId: expectedView }));
      expect(screen.getByTestId('location').textContent).toBe(`?v=${expectedView}&keep=1`);
      expect(screen.getByTestId('header-selection').textContent).toBe(expectedView);

      if (scenario === 'standalone') {
        const props = global.__databaseViewTestState?.capturedDatabaseProps as { onChangeView: (id: string) => void };

        act(() => {
          restored.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database)
            .get(YjsDatabaseKey.views).set('created-after-restore', new Y.Map());
          props.onChangeView('created-after-restore');
        });
        expect(global.__databaseViewTestState?.capturedDatabaseProps).toEqual(expect.objectContaining({ activeViewId: 'created-after-restore' }));
        expect(screen.getByTestId('location').textContent).toBe('?v=created-after-restore&keep=1');
        expect(screen.getByTestId('header-selection').textContent).toBe('created-after-restore');
      }

      unmount();
      previous.destroy();
      restored.destroy();
    }
  );

  it('does not let a modal database replace the routed header selection and clears it on departure', () => {
    const routeDoc = createDatabaseDoc('route-db', ['route-tab']);
    const modalDoc = createDatabaseDoc('modal-db', ['modal-tab']);
    const page = (showRoute: boolean) => (
      <MemoryRouter initialEntries={['/app/workspace/route-tab']}>
        <HeaderSelection workspaceId='workspace' routeId='route-tab' />
        {showRoute && <DatabaseView isRouteView doc={routeDoc} workspaceId='workspace' readOnly
          viewMeta={{ viewId: 'route-tab', name: 'Route', layout: ViewLayout.Grid,
            workspaceId: 'workspace', visibleViewIds: [] }}
          updatePage={jest.fn()} updatePageIcon={jest.fn()} updatePageName={jest.fn()} />}
        <DatabaseView doc={modalDoc} workspaceId='workspace' readOnly
          viewMeta={{ viewId: 'modal-tab', name: 'Modal', layout: ViewLayout.Grid,
            workspaceId: 'workspace', visibleViewIds: [] }}
          updatePage={jest.fn()} updatePageIcon={jest.fn()} updatePageName={jest.fn()} />
      </MemoryRouter>
    );
    const { rerender, unmount } = render(page(true));

    expect(screen.getByTestId('header-selection').textContent).toBe('route-tab');
    rerender(page(false));
    expect(screen.getByTestId('header-selection').textContent).toBe('');
    unmount();
    routeDoc.destroy();
    modalDoc.destroy();
  });

  it('uses container for page meta and container children for visibleViewIds', () => {
    const containerId = 'container-id';
    const gridViewId = 'grid-view-id';
    const boardViewId = 'board-view-id';

    const gridView: View = {
      view_id: gridViewId,
      name: 'Grid',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false },
      children: [],
      is_published: false,
      is_private: false,
      parent_view_id: containerId,
    };

    const boardView: View = {
      view_id: boardViewId,
      name: 'Board',
      icon: null,
      layout: ViewLayout.Board,
      extra: { is_space: false },
      children: [],
      is_published: false,
      is_private: false,
      parent_view_id: containerId,
    };

    const containerView: View = {
      view_id: containerId,
      name: 'New Database',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false, is_database_container: true },
      children: [gridView, boardView],
      is_published: false,
      is_private: false,
    };

    global.__databaseViewTestState = { outline: [containerView] };

    const viewMeta: ViewMetaProps = {
      viewId: gridViewId,
      name: gridView.name,
      layout: gridView.layout,
      icon: gridView.icon || undefined,
      extra: gridView.extra,
      workspaceId: 'workspace-id',
      visibleViewIds: [],
    };

    render(
      <MemoryRouter initialEntries={['/app/workspace-id/grid-view-id']}>
        <DatabaseView
          doc={createDatabaseDoc('db-1', [gridViewId, boardViewId])}
          workspaceId={'workspace-id'}
          readOnly={false}
          viewMeta={viewMeta}
          updatePage={jest.fn()}
          updatePageIcon={jest.fn()}
          updatePageName={jest.fn()}
          onRendered={jest.fn()}
        />
      </MemoryRouter>
    );

    const databaseProps = global.__databaseViewTestState?.capturedDatabaseProps as
      | { visibleViewIds: string[]; databaseName: string }
      | undefined;
    const metaProps = global.__databaseViewTestState?.capturedViewMetaProps as
      | { viewId?: string; name?: string }
      | undefined;

    expect(databaseProps).toBeDefined();
    expect(metaProps).toBeDefined();

    // Tab bar should only show container's child views (tabs).
    expect(databaseProps?.visibleViewIds).toEqual([gridViewId, boardViewId]);

    // Database should use the container's name (page-level naming).
    expect(databaseProps?.databaseName).toBe('New Database');

    // Page meta preview should target the container for rename/icon updates.
    expect(metaProps?.viewId).toBe(containerId);
    expect(metaProps?.name).toBe('New Database');
  });

  it('uses the first visible child as the active view when the route opens a database container', () => {
    const containerId = 'container-id';
    const gridViewId = 'grid-view-id';
    const boardViewId = 'board-view-id';

    const gridView: View = {
      view_id: gridViewId,
      name: 'Grid',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false },
      children: [],
      is_published: false,
      is_private: false,
      parent_view_id: containerId,
    };

    const boardView: View = {
      view_id: boardViewId,
      name: 'Board',
      icon: null,
      layout: ViewLayout.Board,
      extra: { is_space: false },
      children: [],
      is_published: false,
      is_private: false,
      parent_view_id: containerId,
    };

    const containerView: View = {
      view_id: containerId,
      name: 'New Database',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false, is_database_container: true },
      children: [gridView, boardView],
      is_published: false,
      is_private: false,
    };

    global.__databaseViewTestState = { outline: [containerView] };

    const viewMeta: ViewMetaProps = {
      viewId: containerId,
      name: containerView.name,
      layout: containerView.layout,
      icon: undefined,
      extra: containerView.extra,
      workspaceId: 'workspace-id',
      visibleViewIds: [],
    };

    render(
      <MemoryRouter initialEntries={['/app/workspace-id/container-id']}>
        <DatabaseView
          doc={createDatabaseDoc('db-1', [gridViewId, boardViewId])}
          workspaceId={'workspace-id'}
          readOnly={false}
          viewMeta={viewMeta}
          updatePage={jest.fn()}
          updatePageIcon={jest.fn()}
          updatePageName={jest.fn()}
          onRendered={jest.fn()}
        />
      </MemoryRouter>
    );

    const databaseProps = global.__databaseViewTestState?.capturedDatabaseProps as
      | { databasePageId?: string; activeViewId?: string; visibleViewIds?: string[] }
      | undefined;

    expect(databaseProps?.databasePageId).toBe(containerId);
    expect(databaseProps?.activeViewId).toBe(gridViewId);
    expect(databaseProps?.visibleViewIds).toEqual([gridViewId, boardViewId]);
  });

  it('uses parent container metadata when the active child is missing from a shallow outline', () => {
    const containerId = 'container-id';
    const gridViewId = 'grid-view-id';

    const containerView: View = {
      view_id: containerId,
      name: 'New Database',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false, is_database_container: true, database_id: 'db-1' },
      children: [],
      has_children: true,
      is_published: false,
      is_private: false,
    };

    global.__databaseViewTestState = { outline: [containerView] };

    const viewMeta: ViewMetaProps = {
      viewId: gridViewId,
      parentViewId: containerId,
      name: 'Grid',
      layout: ViewLayout.Grid,
      icon: undefined,
      extra: { is_space: false, database_id: 'db-1' },
      workspaceId: 'workspace-id',
      visibleViewIds: [],
    };

    render(
      <MemoryRouter initialEntries={['/app/workspace-id/grid-view-id']}>
        <DatabaseView
          doc={createDatabaseDoc('db-1', [gridViewId])}
          workspaceId={'workspace-id'}
          readOnly={false}
          viewMeta={viewMeta}
          updatePage={jest.fn()}
          updatePageIcon={jest.fn()}
          updatePageName={jest.fn()}
          onRendered={jest.fn()}
        />
      </MemoryRouter>
    );

    const databaseProps = global.__databaseViewTestState?.capturedDatabaseProps as
      | { visibleViewIds?: string[]; databaseName: string }
      | undefined;
    const metaProps = global.__databaseViewTestState?.capturedViewMetaProps as
      | { viewId?: string; name?: string }
      | undefined;

    expect(databaseProps).toBeDefined();
    expect(metaProps).toBeDefined();

    expect(databaseProps?.visibleViewIds).toBeUndefined();
    expect(databaseProps?.databaseName).toBe('New Database');
    expect(metaProps?.viewId).toBe(containerId);
    expect(metaProps?.name).toBe('New Database');
  });

  it('falls back to breadcrumb container when outline lookup fails', () => {
    const containerId = 'container-id';
    const gridViewId = 'grid-view-id';

    // Outline does NOT contain the container (simulating a stale or shallow
    // outline where the container hasn't been included yet — e.g. right after
    // a hard refresh while loadOutline is still in flight).
    const containerView: View = {
      view_id: containerId,
      name: 'New Database',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false, is_database_container: true, database_id: 'db-1' },
      children: [],
      has_children: true,
      is_published: false,
      is_private: false,
    };

    global.__databaseViewTestState = {
      outline: [],
      breadcrumbs: [
        containerView,
        {
          view_id: gridViewId,
          name: 'Grid',
          icon: null,
          layout: ViewLayout.Grid,
          extra: { is_space: false, database_id: 'db-1' },
          children: [],
          is_published: false,
          is_private: false,
          parent_view_id: containerId,
        },
      ],
    };

    // viewMeta lacks parentViewId and database_id (simulating a fallback view
    // fetched from the server with minimal metadata).
    const viewMeta: ViewMetaProps = {
      viewId: gridViewId,
      name: 'Grid',
      layout: ViewLayout.Grid,
      icon: undefined,
      extra: { is_space: false },
      workspaceId: 'workspace-id',
      visibleViewIds: [],
    };

    render(
      <MemoryRouter initialEntries={['/app/workspace-id/grid-view-id']}>
        <DatabaseView
          doc={createDatabaseDoc('db-1', [gridViewId])}
          workspaceId={'workspace-id'}
          readOnly={false}
          viewMeta={viewMeta}
          updatePage={jest.fn()}
          updatePageIcon={jest.fn()}
          updatePageName={jest.fn()}
          onRendered={jest.fn()}
        />
      </MemoryRouter>
    );

    const databaseProps = global.__databaseViewTestState?.capturedDatabaseProps as { databaseName: string } | undefined;
    const metaProps = global.__databaseViewTestState?.capturedViewMetaProps as
      | { viewId?: string; name?: string }
      | undefined;

    expect(databaseProps?.databaseName).toBe('New Database');
    expect(metaProps?.viewId).toBe(containerId);
    expect(metaProps?.name).toBe('New Database');
  });

  it.each([
    { embedded: false, outlineShell: false },
    { embedded: true, outlineShell: false },
    { embedded: true, outlineShell: true },
  ])('keeps breadcrumb tabs before outline hydration (embedded=$embedded, outline shell=$outlineShell)', ({ embedded, outlineShell }) => {
    const containerId = 'breadcrumb-container';
    const children: View[] = ['grid-view', 'calendar-view'].map((viewId) => ({
      ...createLegacyDatabaseView(viewId, embedded),
      parent_view_id: containerId,
      extra: { is_space: false, embedded, database_id: 'db-1' },
    }));
    const container: View = {
      ...createLegacyDatabaseView(containerId, embedded),
      name: 'Projects calendar',
      extra: { is_space: false, embedded, database_id: 'db-1', is_database_container: true },
      children,
      has_children: true,
    };

    // The page and breadcrumb metadata load independently from the sidebar's
    // navigation request. The breadcrumb already has the server's complete tabs.
    const outlineContainer = { ...container, name: 'Current outline title', children: [] };

    global.__databaseViewTestState = {
      outline: outlineShell ? [outlineContainer] : [],
      breadcrumbs: [container, children[0]],
    };
    const doc = createDatabaseDoc('db-1', children.map((child) => child.view_id));
    const views = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database).get(YjsDatabaseKey.views);

    children.forEach((child) => views.get(child.view_id)?.set(YjsDatabaseKey.embedded, embedded));

    render(
      <MemoryRouter initialEntries={['/app/workspace-id/grid-view?v=missing-view']}>
        <HeaderSelection workspaceId='workspace-id' routeId='grid-view' />
        <DatabaseView
          isRouteView
          doc={doc}
          workspaceId='workspace-id'
          readOnly={false}
          viewMeta={{
            viewId: children[0].view_id,
            parentViewId: containerId,
            name: 'Grid',
            layout: ViewLayout.Grid,
            extra: children[0].extra,
            workspaceId: 'workspace-id',
            visibleViewIds: [],
          }}
          updatePage={jest.fn()}
          updatePageIcon={jest.fn()}
          updatePageName={jest.fn()}
          onRendered={jest.fn()}
        />
      </MemoryRouter>
    );

    expect(global.__databaseViewTestState?.capturedDatabaseProps).toEqual(
      expect.objectContaining({
        databaseName: outlineShell ? outlineContainer.name : container.name,
        visibleViewIds: children.map((child) => child.view_id),
        activeViewId: children[0].view_id,
      })
    );
    expect(screen.getByTestId('header-selection').textContent).toBe(children[0].view_id);
    expect(global.__databaseViewTestState?.capturedViewMetaProps).toEqual(
      expect.objectContaining({ viewId: containerId, extra: container.extra })
    );
  });

  it('does not mark a modern database child as legacy while its parent hierarchy is unresolved', () => {
    const gridViewId = 'modern-grid-view-id';
    const getDatabaseContainerUpgradeStatus = jest.fn();

    global.__databaseViewTestState = { outline: [], getDatabaseContainerUpgradeStatus };

    render(
      <MemoryRouter initialEntries={[`/app/workspace-id/${gridViewId}`]}>
        <DatabaseView
          doc={createDatabaseDoc('db-1', [gridViewId])}
          workspaceId='workspace-id'
          readOnly={false}
          canWrite={true}
          viewMeta={{
            viewId: gridViewId,
            parentViewId: 'unresolved-container-id',
            name: 'Grid',
            layout: ViewLayout.Grid,
            extra: { is_space: false, database_id: 'db-1' },
            workspaceId: 'workspace-id',
          }}
          onRendered={jest.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.queryByTestId('legacy-database-upgrade-banner')).toBeNull();
    expect(getDatabaseContainerUpgradeStatus).not.toHaveBeenCalled();
  });

  it('offers the legacy upgrade for a database directly under the workspace root', async () => {
    const inlineViewId = 'root-legacy-view-id';
    const legacyView: View = {
      ...createLegacyDatabaseView(inlineViewId),
      parent_view_id: 'test-workspace',
    };
    const getDatabaseContainerUpgradeStatus = jest.fn().mockResolvedValue({ eligible: true, already_upgraded: false });

    // getAppOutline returns the workspace root's children, not the root itself.
    global.__databaseViewTestState = {
      outline: [legacyView],
      getDatabaseContainerUpgradeStatus,
    };

    render(
      <MemoryRouter initialEntries={[`/app/test-workspace/${inlineViewId}`]}>
        <DatabaseView
          doc={createDatabaseDoc('db-1', [inlineViewId])}
          workspaceId='test-workspace'
          readOnly={false}
          canWrite={true}
          viewMeta={{
            viewId: inlineViewId,
            name: legacyView.name,
            layout: legacyView.layout,
            extra: legacyView.extra,
            workspaceId: 'test-workspace',
          }}
          onRendered={jest.fn()}
        />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('upgrade-database-container-button')).toBeTruthy();
    expect(getDatabaseContainerUpgradeStatus).toHaveBeenCalledWith('test-workspace', inlineViewId);
  });

  it('offers the legacy upgrade for a mounted database view whose canonical inline view is hidden', async () => {
    const canonicalInlineViewId = 'unprojected-inline-view-id';
    const mountedViewId = 'mounted-legacy-view-id';
    const mountedTabViewId = 'mounted-legacy-tab-id';
    const mountedTab: View = {
      ...createLegacyDatabaseView(mountedTabViewId),
      name: 'Board',
      layout: ViewLayout.Board,
      extra: { is_space: false, database_id: 'db-1' },
      parent_view_id: mountedViewId,
    };
    const mountedView: View = {
      ...createLegacyDatabaseView(mountedViewId),
      extra: { is_space: false, database_id: 'db-1' },
      parent_view_id: 'document-id',
      children: [mountedTab],
    };
    const documentView: View = {
      view_id: 'document-id',
      name: 'Getting started',
      icon: null,
      layout: ViewLayout.Document,
      extra: { is_space: false },
      children: [mountedView],
      has_children: true,
      is_published: false,
      is_private: false,
    };

    const getDatabaseContainerUpgradeStatus = jest.fn().mockResolvedValue({ eligible: true, already_upgraded: false });

    global.__databaseViewTestState = {
      outline: [documentView],
      getDatabaseContainerUpgradeStatus,
    };

    render(
      <MemoryRouter initialEntries={[`/app/workspace-id/${mountedViewId}`]}>
        <DatabaseView
          doc={createDatabaseDoc(
            'db-1',
            [canonicalInlineViewId, mountedViewId, mountedTabViewId],
            canonicalInlineViewId
          )}
          workspaceId='workspace-id'
          readOnly={false}
          canWrite={true}
          viewMeta={{
            viewId: mountedViewId,
            parentViewId: 'document-id',
            name: mountedView.name,
            layout: mountedView.layout,
            extra: mountedView.extra,
            workspaceId: 'workspace-id',
          }}
          onRendered={jest.fn()}
        />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('upgrade-database-container-button')).toBeTruthy();
    expect(getDatabaseContainerUpgradeStatus).toHaveBeenCalledWith('test-workspace', mountedViewId);
  });

  it('retries a transient eligibility response before showing the upgrade', async () => {
    const mountedViewId = 'mounted-legacy-view-id';
    const mountedTabViewId = 'mounted-legacy-tab-id';
    const mountedView: View = {
      ...createLegacyDatabaseView(mountedViewId),
      children: [
        {
          ...createLegacyDatabaseView(mountedTabViewId),
          layout: ViewLayout.Board,
          parent_view_id: mountedViewId,
        },
      ],
    };
    const getDatabaseContainerUpgradeStatus = jest
      .fn()
      .mockRejectedValueOnce({ code: ERROR_CODE.RETRY_LATER, retryAfterSecs: 0 })
      .mockResolvedValueOnce({ eligible: true, already_upgraded: false });

    global.__databaseViewTestState = {
      outline: [createParentView(mountedView)],
      getDatabaseContainerUpgradeStatus,
    };

    render(
      <MemoryRouter initialEntries={[`/app/workspace-id/${mountedViewId}`]}>
        <DatabaseView
          doc={createDatabaseDoc('db-1', [mountedViewId, mountedTabViewId], mountedViewId)}
          workspaceId='workspace-id'
          readOnly={false}
          canWrite={true}
          viewMeta={{
            viewId: mountedViewId,
            name: mountedView.name,
            layout: mountedView.layout,
            extra: mountedView.extra,
            workspaceId: 'workspace-id',
          }}
          onRendered={jest.fn()}
        />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('upgrade-database-container-button')).toBeTruthy();
    expect(getDatabaseContainerUpgradeStatus).toHaveBeenCalledTimes(2);
  });

  it('does not offer the upgrade when the server identifies a modern linked alias', async () => {
    const canonicalInlineViewId = 'modern-inline-view-id';
    const linkedAliasViewId = 'modern-linked-alias-id';
    const linkedAlias: View = {
      ...createLegacyDatabaseView(linkedAliasViewId),
      extra: { is_space: false, database_id: 'db-1' },
      parent_view_id: 'document-id',
    };
    const documentView: View = {
      view_id: 'document-id',
      name: 'Document',
      icon: null,
      layout: ViewLayout.Document,
      extra: { is_space: false },
      children: [linkedAlias],
      has_children: true,
      is_published: false,
      is_private: false,
    };
    const getDatabaseContainerUpgradeStatus = jest.fn().mockResolvedValue({ eligible: false, already_upgraded: false });

    global.__databaseViewTestState = {
      outline: [documentView],
      getDatabaseContainerUpgradeStatus,
    };

    render(
      <MemoryRouter initialEntries={[`/app/workspace-id/${linkedAliasViewId}`]}>
        <DatabaseView
          doc={createDatabaseDoc('db-1', [canonicalInlineViewId, linkedAliasViewId], canonicalInlineViewId)}
          workspaceId='workspace-id'
          readOnly={false}
          canWrite={true}
          viewMeta={{
            viewId: linkedAliasViewId,
            parentViewId: 'document-id',
            name: linkedAlias.name,
            layout: linkedAlias.layout,
            extra: linkedAlias.extra,
            workspaceId: 'workspace-id',
          }}
          onRendered={jest.fn()}
        />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(getDatabaseContainerUpgradeStatus).toHaveBeenCalledWith('test-workspace', linkedAliasViewId);
    });
    expect(screen.queryByTestId('legacy-database-upgrade-banner')).toBeNull();
  });

  it('does not offer the legacy upgrade for a nested database tab', () => {
    const canonicalInlineViewId = 'unprojected-inline-view-id';
    const mountedViewId = 'mounted-legacy-view-id';
    const nestedTabId = 'nested-board-view-id';
    const nestedTab: View = {
      ...createLegacyDatabaseView(nestedTabId),
      name: 'Board',
      layout: ViewLayout.Board,
      extra: { is_space: false, database_id: 'db-1' },
      parent_view_id: mountedViewId,
    };
    const mountedView: View = {
      ...createLegacyDatabaseView(mountedViewId),
      extra: { is_space: false, database_id: 'db-1' },
      children: [nestedTab],
    };
    const getDatabaseContainerUpgradeStatus = jest.fn();

    global.__databaseViewTestState = {
      outline: [createParentView(mountedView)],
      getDatabaseContainerUpgradeStatus,
    };

    render(
      <MemoryRouter initialEntries={[`/app/workspace-id/${nestedTabId}`]}>
        <DatabaseView
          doc={createDatabaseDoc('db-1', [canonicalInlineViewId, mountedViewId, nestedTabId], canonicalInlineViewId)}
          workspaceId='workspace-id'
          readOnly={false}
          canWrite={true}
          viewMeta={{
            viewId: nestedTabId,
            parentViewId: mountedViewId,
            name: nestedTab.name,
            layout: nestedTab.layout,
            extra: nestedTab.extra,
            workspaceId: 'workspace-id',
          }}
          onRendered={jest.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.queryByTestId('legacy-database-upgrade-banner')).toBeNull();
    expect(getDatabaseContainerUpgradeStatus).not.toHaveBeenCalled();
  });

  it.each([
    { caseName: 'read-only view', readOnly: true, canWrite: true, embedded: false },
    { caseName: 'view without write permission', readOnly: false, canWrite: false, embedded: false },
    { caseName: 'embedded database', readOnly: false, canWrite: true, embedded: true },
  ])('does not offer the legacy upgrade for a $caseName', ({ readOnly, canWrite, embedded }) => {
    const inlineViewId = 'legacy-inline-view-id';
    const legacyView = createLegacyDatabaseView(inlineViewId, embedded);
    const getDatabaseContainerUpgradeStatus = jest.fn();

    global.__databaseViewTestState = {
      outline: [createParentView(legacyView)],
      getDatabaseContainerUpgradeStatus,
    };

    render(
      <MemoryRouter initialEntries={[`/app/workspace-id/${inlineViewId}`]}>
        <DatabaseView
          doc={createDatabaseDoc('db-1', [inlineViewId])}
          workspaceId='workspace-id'
          readOnly={readOnly}
          canWrite={canWrite}
          viewMeta={{
            viewId: inlineViewId,
            name: legacyView.name,
            layout: legacyView.layout,
            extra: legacyView.extra,
            workspaceId: 'workspace-id',
          }}
          onRendered={jest.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.queryByTestId('legacy-database-upgrade-banner')).toBeNull();
    expect(getDatabaseContainerUpgradeStatus).not.toHaveBeenCalled();
  });

  it('upgrades an open legacy mounted database and reconciles its preserved view route', async () => {
    const canonicalInlineViewId = 'unprojected-inline-view-id';
    const mountedViewId = 'legacy-mounted-view-id';
    const refreshOutline = jest.fn(async () => {
      global.__databaseViewTestState = {
        ...global.__databaseViewTestState,
        outline: [
          createParentView({
            ...legacyView,
            view_id: 'new-container-id',
            extra: { is_space: false, is_database_container: true },
            children: [{ ...legacyView, parent_view_id: 'new-container-id' }],
          }),
        ],
      };
    });
    const ensureViewVisibleInOutline = jest.fn().mockResolvedValue(['general-space-id', 'new-container-id']);
    const upgradeDatabaseContainer = jest
      .fn()
      .mockRejectedValueOnce({ code: ERROR_CODE.RETRY_LATER, retryAfterSecs: 0 })
      .mockResolvedValue({
        database_id: 'db-1',
        database_view_id: mountedViewId,
        container_view_id: 'new-container-id',
        upgraded: true,
      });
    const invalidateDatabaseCatalog = jest.fn();
    const refreshWorkspaceDatabaseCatalog = jest.fn().mockResolvedValue([]);
    const emit = jest.fn();

    setOutlineExpands('unrelated-expanded-view', true);
    const navigateToView = jest.fn().mockResolvedValue(undefined);
    const legacyView: View = {
      view_id: mountedViewId,
      name: 'Legacy database',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false },
      children: [],
      is_published: false,
      is_private: false,
      parent_view_id: 'general-space-id',
    };
    const parentView: View = {
      view_id: 'general-space-id',
      name: 'General',
      icon: null,
      layout: ViewLayout.Document,
      extra: { is_space: true },
      children: [legacyView],
      has_children: true,
      is_published: false,
      is_private: false,
    };

    global.__databaseViewTestState = {
      outline: [parentView],
      refreshOutline,
      ensureViewVisibleInOutline,
      getDatabaseContainerUpgradeStatus: jest.fn().mockResolvedValue({ eligible: true, already_upgraded: false }),
      upgradeDatabaseContainer,
      invalidateDatabaseCatalog,
      refreshWorkspaceDatabaseCatalog,
      emit,
    };

    render(
      <MemoryRouter initialEntries={[`/app/workspace-id/${mountedViewId}`]}>
        <DatabaseView
          doc={createDatabaseDoc('db-1', [canonicalInlineViewId, mountedViewId], canonicalInlineViewId)}
          workspaceId='workspace-id'
          readOnly={false}
          canWrite={true}
          viewMeta={{
            viewId: mountedViewId,
            name: legacyView.name,
            layout: legacyView.layout,
            extra: legacyView.extra,
            workspaceId: 'workspace-id',
          }}
          navigateToView={navigateToView}
          onRendered={jest.fn()}
        />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByTestId('upgrade-database-container-button'));

    await waitFor(() => {
      expect(upgradeDatabaseContainer).toHaveBeenCalledTimes(2);
      expect(upgradeDatabaseContainer).toHaveBeenLastCalledWith('test-workspace', mountedViewId);
      expect(invalidateDatabaseCatalog).toHaveBeenCalledWith('test-workspace');
      expect(refreshWorkspaceDatabaseCatalog).toHaveBeenCalledWith('test-workspace');
      expect(refreshOutline).toHaveBeenCalledTimes(1);
      expect(ensureViewVisibleInOutline).toHaveBeenCalledWith(mountedViewId);
      expect(emit).toHaveBeenCalledWith(APP_EVENTS.OUTLINE_EXPAND_PATH, {
        workspaceId: 'test-workspace',
        ancestorIds: ['general-space-id', 'new-container-id'],
      });
    });
    // Expand state is persisted per workspace (AppFlowy-Web#526): the legacy global entry
    // keeps what was there before, and the hydrated path lands in the workspace-scoped entry
    // (seeded from the legacy entry on first write).
    expect(getOutlineExpands()).toEqual({
      'unrelated-expanded-view': true,
    });
    expect(getOutlineExpands('test-workspace')).toEqual({
      'unrelated-expanded-view': true,
      'general-space-id': true,
      'new-container-id': true,
    });
    expect(invalidateDatabaseCatalog.mock.invocationCallOrder[0]).toBeLessThan(
      refreshWorkspaceDatabaseCatalog.mock.invocationCallOrder[0]
    );
    expect(refreshOutline.mock.invocationCallOrder[0]).toBeLessThan(
      ensureViewVisibleInOutline.mock.invocationCallOrder[0]
    );
    expect(navigateToView).not.toHaveBeenCalled();
    expect(screen.queryByTestId('legacy-database-upgrade-banner')).toBeNull();
  });

  it('keeps the committed migration successful when outline reconciliation fails', async () => {
    const mountedViewId = 'legacy-mounted-view-id';
    const mountedTabViewId = 'legacy-mounted-tab-id';
    const legacyView: View = {
      ...createLegacyDatabaseView(mountedViewId),
      children: [
        {
          ...createLegacyDatabaseView(mountedTabViewId),
          layout: ViewLayout.Board,
          parent_view_id: mountedViewId,
        },
      ],
    };
    const refreshOutline = jest.fn().mockRejectedValue(new Error('outline refresh unavailable'));

    global.__databaseViewTestState = {
      outline: [createParentView(legacyView)],
      refreshOutline,
      ensureViewVisibleInOutline: jest.fn(),
      getDatabaseContainerUpgradeStatus: jest.fn().mockResolvedValue({ eligible: true, already_upgraded: false }),
      upgradeDatabaseContainer: jest.fn().mockResolvedValue({
        database_id: 'db-1',
        database_view_id: mountedViewId,
        container_view_id: 'new-container-id',
        upgraded: true,
      }),
    };

    render(
      <MemoryRouter initialEntries={[`/app/workspace-id/${mountedViewId}`]}>
        <DatabaseView
          doc={createDatabaseDoc('db-1', [mountedViewId, mountedTabViewId], mountedViewId)}
          workspaceId='workspace-id'
          readOnly={false}
          canWrite={true}
          viewMeta={{
            viewId: mountedViewId,
            name: legacyView.name,
            layout: legacyView.layout,
            extra: legacyView.extra,
            workspaceId: 'workspace-id',
          }}
          onRendered={jest.fn()}
        />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByTestId('upgrade-database-container-button'));

    await waitFor(() => expect(refreshOutline).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith('web.databaseContainerUpgrade.success');
    expect(toast.error).not.toHaveBeenCalled();
    expect(screen.queryByTestId('legacy-database-upgrade-banner')).toBeNull();
  });
});
