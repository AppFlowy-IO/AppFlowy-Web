import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import * as Y from 'yjs';

import { DatabaseViewLayout, UIVariant, ViewLayout, type YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import DatabaseView from '@/components/app/DatabaseView';
import type { SetPanelSearch } from '@/components/app/hooks/usePanelSearch';
import { Database } from '@/components/database';

jest.mock('@/components/app/app.hooks', () => ({
  useAppOutline: () => undefined,
  useBreadcrumb: () => undefined,
  useCurrentWorkspaceIdOptional: () => 'workspace',
  useEnsureViewVisibleInOutline: () => undefined,
  useEventEmitter: () => ({ emit: jest.fn() }),
  useRefreshOutline: () => undefined,
}));
jest.mock('@/application/services/domains', () => ({
  PageService: {
    moveTo: jest.fn(),
    getDatabaseContainerUpgradeStatus: () => Promise.resolve({ eligible: false, already_upgraded: false }),
    upgradeDatabaseContainer: jest.fn(),
  },
  ViewService: {
    invalidateDatabaseCatalog: jest.fn(),
    refreshWorkspaceDatabaseCatalog: () => Promise.resolve([]),
  },
}));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/utils/log', () => ({ Log: { warn: jest.fn() } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/database', () => ({ Database: jest.fn(() => null) }));
jest.mock('src/components/view-meta/ViewMetaPreview', () => () => null);
jest.mock('@/components/editor/components/blocks/ai-meeting/PageEva', () => ({
  PageEva: (props: object) => <output data-testid='eva'>{JSON.stringify(props)}</output>,
}));

function createDoc(viewIds: string[]) {
  const doc = new Y.Doc() as unknown as YDoc;
  const database = new Y.Map();
  const views = new Y.Map();
  const layouts: Record<string, DatabaseViewLayout> = { board: DatabaseViewLayout.Board, calendar: DatabaseViewLayout.Calendar };

  database.set(YjsDatabaseKey.id, 'database');
  database.set(YjsDatabaseKey.views, views);
  for (const id of viewIds) {
    views.set(id, new Y.Map<unknown>([
      [YjsDatabaseKey.id, id],
      [YjsDatabaseKey.name, `Tab ${id}`],
      [YjsDatabaseKey.layout, layouts[id] ?? DatabaseViewLayout.Grid],
    ]));
  }

  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  return doc;
}

function RouteSearch() {
  return <output data-testid='route-search'>{useLocation().search}</output>;
}

describe('Eva on a standalone database', () => {
  function renderRoute(search = '', variant = UIVariant.App) {
    const doc = createDoc(['grid', 'board', 'calendar']);
    const result = render(
      <MemoryRouter initialEntries={[`/app/workspace/container${search}`]}>
        <DatabaseView
          isRouteView
          unsupportedTabFallback={<button>Get support</button>}
          variant={variant}
          doc={doc}
          readOnly
          workspaceId='workspace'
          viewMeta={{ viewId: 'container', name: 'Tasks', layout: ViewLayout.Grid }}
        />
      </MemoryRouter>
    );

    return () => {
      result.unmount();
      doc.destroy();
    };
  }

  it('uses the active tab view as its source and yields to a row', () => {
    const dispose = renderRoute('?v=grid');
    const eva = () => JSON.parse(screen.getByTestId('eva').textContent || '{}') as unknown;

    expect(screen.queryByRole('button', { name: 'Get support' })).toBeNull();
    expect(eva()).toEqual({
      database: true, workspaceId: 'workspace', sourceId: 'grid', title: 'Tab grid', readOnly: true,
    });
    act(() => { jest.mocked(Database).mock.calls.at(-1)![0].onChangeView('board'); });
    expect(eva()).toMatchObject({ sourceId: 'board', title: 'Tab board' });
    act(() => { jest.mocked(Database).mock.calls.at(-1)![0].onOpenRowPage?.('row'); });
    expect(screen.queryByTestId('eva')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Get support' })).toBeNull();
    dispose();
  });

  it('shows Help only on a resolved unsupported tab and yields it to a supported tab', () => {
    const dispose = renderRoute('?v=calendar');

    expect(screen.getByRole('button', { name: 'Get support' })).toBeTruthy();
    expect(screen.queryByTestId('eva')).toBeNull();
    act(() => { jest.mocked(Database).mock.calls.at(-1)![0].onChangeView('board'); });
    expect(screen.getByTestId('eva')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Get support' })).toBeNull();
    dispose();
  });

  it.each([
    ['?v=grid&r-modal=row', UIVariant.App],
    ['?v=missing', UIVariant.App],
    ['?v=grid&r=row', UIVariant.App],
    ['?v=grid', UIVariant.Publish],
  ] as const)('leaves row modals, unavailable tabs and public pages alone (%s, %s)', (search, variant) => {
    const dispose = renderRoute(search, variant);

    expect(screen.queryByRole('button', { name: 'Get support' })).toBeNull();
    expect(screen.queryByTestId('eva')).toBeNull();
    dispose();
  });
});

describe('a database in the side panel', () => {
  // The chat's own URL, which a panel must neither read nor change.
  const route = '?v=route-tab&r=route-row';

  function panel(doc: YDoc, search: URLSearchParams, setPanelSearch: SetPanelSearch,
    peek?: { onCloseRowPeek: () => void; navigateToView: () => Promise<void> }) {
    return (
      <MemoryRouter initialEntries={[`/app/workspace/chat${route}`]}>
        <RouteSearch />
        <DatabaseView
          {...peek}
          doc={doc}
          readOnly
          workspaceId='workspace'
          viewMeta={{
            viewId: 'cited-view',
            name: 'Cited',
            layout: ViewLayout.Grid,
            workspaceId: 'workspace',
            visibleViewIds: [],
          }}
          panelSearch={search}
          setPanelSearch={setPanelSearch}
        />
      </MemoryRouter>
    );
  }

  const database = () => jest.mocked(Database).mock.calls.at(-1)![0];

  it('expands a native meeting peek via workspace navigation, leaving the list URL intact until then', () => {
    const doc = createDoc(['cited-view']);
    const navigateToView = jest.fn();
    const onCloseRowPeek = jest.fn();
    const setPanelSearch = jest.fn();

    render(panel(doc, new URLSearchParams('r=meeting'), setPanelSearch, { onCloseRowPeek, navigateToView }));
    expect(database()).toMatchObject({ rowId: 'meeting', onCloseRowPeek, shareResources: false });
    expect(navigateToView).not.toHaveBeenCalled();
    database().onOpenRowPage?.('meeting');
    expect(navigateToView).toHaveBeenCalledWith('cited-view', 'meeting');
    expect(setPanelSearch).not.toHaveBeenCalled();
    doc.destroy();
  });

  it.each([
    ['', 'cited-view', undefined],
    ['r=cited-row', 'cited-view', 'cited-row'],
    ['v=board', 'board', undefined],
  ])('shows the tab and row the panel names (%s)', (search, activeViewId, rowId) => {
    const doc = createDoc(['cited-view', 'board', 'route-tab']);

    render(panel(doc, new URLSearchParams(search), jest.fn()));
    expect(database()).toMatchObject({ activeViewId, rowId });
    expect(screen.queryByTestId('eva')).toBeNull();
    doc.destroy();
  });

  it('opens tabs and rows in the panel and leaves the chat’s URL alone', () => {
    const doc = createDoc(['cited-view', 'board', 'route-tab']);
    const updates: string[] = [];

    render(
      panel(doc, new URLSearchParams('r=cited-row'), (update) => {
        updates.push(update(new URLSearchParams('r=cited-row')).toString());
      })
    );
    act(() => {
      database().onChangeView('board');
    });
    act(() => {
      database().onOpenRowPage?.('another-row');
    });
    expect(updates).toEqual(['r=cited-row&v=board', 'r=another-row']);
    expect(screen.getByTestId('route-search').textContent).toBe(route);
    doc.destroy();
  });

  it('keeps the cited view after its database is restored from history', () => {
    const doc = createDoc(['cited-view', 'board']);
    const setPanelSearch = jest.fn();

    doc.databaseRestoreId = '33333333-3333-4333-8333-333333333333';
    render(panel(doc, new URLSearchParams(), setPanelSearch));
    expect(database().activeViewId).toBe('cited-view');
    expect(setPanelSearch).not.toHaveBeenCalled();
    expect(screen.getByTestId('route-search').textContent).toBe(route);
    doc.destroy();
  });
});
