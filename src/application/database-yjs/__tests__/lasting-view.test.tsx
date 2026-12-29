import { renderHook } from '@testing-library/react';
import { ReactNode } from 'react';

import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { getLastingViewId, useLastingViewId } from '@/application/database-yjs/lasting-view';
import { getCachedWorkspaceDatabaseCatalog } from '@/application/services/domains/view';
import { WorkspaceDatabaseViewItem, WorkspaceDatabaseWithViews } from '@/application/services/services.type';
import { DatabaseViewLayout, UIVariant, View, ViewLayout } from '@/application/types';
import { AppOutlineReaderContext } from '@/components/app/contexts/AppOutlineContext';

import { DATABASE_ID, databaseIn, databaseWithViews } from './database-documents';

jest.mock('@/application/services/domains/view', () => ({
  ...jest.requireActual('@/application/services/domains/view'),
  getCachedWorkspaceDatabaseCatalog: jest.fn(),
}));

const HIDDEN = { dashboard_owner: 'dashboard' };
const DASHBOARD = { layout: DatabaseViewLayout.Dashboard };

const page = (view_id: string, extra: Record<string, unknown> = {}, children: View[] = []) =>
  ({ view_id, name: view_id, layout: ViewLayout.Grid, extra, children } as unknown as View);

/** A space with the page of the database, whose children are its tabs and hidden views. */
const outlineWith = (...children: View[]): View[] => [
  page('space', { is_space: true }, [
    page('other-database', { is_database_container: true, database_id: 'other' }, [page('other-tab')]),
    page('container', { is_database_container: true, database_id: DATABASE_ID }, children),
  ]),
];

const item = (view_id: string, rest: Partial<WorkspaceDatabaseViewItem> = {}) =>
  ({
    view_id,
    name: view_id,
    layout: ViewLayout.Grid,
    parent_view_id: 'container',
    embedded: false,
    is_container: false,
    ...rest,
  } as WorkspaceDatabaseViewItem);

const catalogWith = (...views: WorkspaceDatabaseViewItem[]) =>
  [
    { database_id: DATABASE_ID, views: [item('container', { is_container: true, parent_view_id: 'space' }), ...views] },
  ] as WorkspaceDatabaseWithViews[];

function lastingViewId(
  viewId: string,
  views: Parameters<typeof databaseWithViews>[0],
  { outline, catalog }: { outline?: View[]; catalog?: WorkspaceDatabaseWithViews[] } = {}
) {
  return getLastingViewId(viewId, {
    database: databaseIn(databaseWithViews(views)),
    outline,
    readCatalog: () => catalog,
  });
}

describe('getLastingViewId', () => {
  it('keeps every view that does not belong to a widget and does not look for another one', () => {
    const readCatalog = jest.fn();
    const database = databaseIn(databaseWithViews({ first: {}, board: {}, hidden: HIDDEN }));
    const outline = outlineWith(page('first'), page('board'), page('hidden', HIDDEN));

    expect(getLastingViewId('board', { database, outline, readCatalog })).toBe('board');
    expect(getLastingViewId('unknown', { database, outline, readCatalog })).toBe('unknown');
    expect(getLastingViewId('', { database, outline, readCatalog })).toBe('');
    expect(getLastingViewId('hidden', { database: undefined, outline, readCatalog })).toBe('hidden');
    expect(readCatalog).not.toHaveBeenCalled();
  });

  it('takes the first tab in the order of the page, without hidden views and views linked in a document', () => {
    const outline = outlineWith(
      page('other-hidden', HIDDEN),
      page('linked', { embedded: true }),
      page('board'),
      page('grid')
    );

    expect(
      lastingViewId(
        'hidden',
        { grid: {}, board: {}, linked: { embedded: true }, hidden: HIDDEN, 'other-hidden': HIDDEN },
        { outline, catalog: catalogWith(item('grid'), item('board')) }
      )
    ).toBe('board');
  });

  it.each([
    ['only the page of the view', { hidden: {}, grid: {} }, outlineWith(page('hidden', HIDDEN), page('grid'))],
    ['only the database', { hidden: HIDDEN, grid: {} }, outlineWith(page('hidden'), page('grid'))],
  ])('knows the view of a widget when %s tells it', (_, views, outline) => {
    expect(lastingViewId('hidden', views, { outline })).toBe('grid');
  });

  it('takes a tab of the catalog when the page of the database is not loaded', () => {
    const views = { linked: {}, embedded: {}, grid: {}, hidden: HIDDEN, 'other-hidden': HIDDEN };
    const catalog = catalogWith(
      item('other-hidden'),
      item('linked', { parent_view_id: 'document' }),
      item('embedded', { embedded: true }),
      item('grid')
    );

    expect(lastingViewId('hidden', views, { outline: [], catalog })).toBe('grid');
  });

  it('takes a view in a document when the database has no tab, and a dashboard only as the last tab', () => {
    const catalog = catalogWith(item('linked', { embedded: true, parent_view_id: 'document' }));

    expect(lastingViewId('hidden', { linked: {}, hidden: HIDDEN }, { catalog })).toBe('linked');
    expect(
      lastingViewId(
        'hidden',
        { dashboard: DASHBOARD, board: {}, hidden: HIDDEN },
        { outline: outlineWith(page('dashboard'), page('board')) }
      )
    ).toBe('board');
    expect(
      lastingViewId(
        'hidden',
        { dashboard: DASHBOARD, linked: {}, hidden: HIDDEN },
        { outline: outlineWith(page('dashboard')), catalog }
      )
    ).toBe('dashboard');
  });

  it('asks the document only when the catalog does not know the database', () => {
    const views = {
      hidden: { ...HIDDEN, created_at: 1 },
      linked: { embedded: true, created_at: 2 },
      board: { created_at: 4 },
      grid: { created_at: 3 },
    };

    expect(lastingViewId('hidden', views)).toBe('grid');
    // A view that the catalog leaves out can be in the trash or closed to this user.
    expect(lastingViewId('hidden', views, { catalog: catalogWith(item('linked', { embedded: true })) })).toBe('linked');
  });

  it('skips views that the document no longer has, and keeps the view when no other one is left', () => {
    const outline = outlineWith(page('deleted'), page('hidden', HIDDEN), page('grid'));

    expect(lastingViewId('hidden', { hidden: HIDDEN, grid: {} }, { outline })).toBe('grid');
    expect(
      lastingViewId(
        'hidden',
        { hidden: HIDDEN, 'other-hidden': HIDDEN, inline: { is_inline: true } },
        { outline: outlineWith(page('deleted')) }
      )
    ).toBe('hidden');
  });
});

describe('useLastingViewId', () => {
  const readCatalog = jest.mocked(getCachedWorkspaceDatabaseCatalog);
  let outline: View[];

  function renderLookup({ variant, inDatabase = true }: { variant?: UIVariant; inDatabase?: boolean } = {}) {
    const databaseDoc = databaseWithViews({ hidden: HIDDEN, grid: {}, board: {} });
    const context = { databaseDoc, workspaceId: 'workspace', variant } as unknown as DatabaseContextState;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AppOutlineReaderContext.Provider value={() => outline}>
        {inDatabase ? <DatabaseContext.Provider value={context}>{children}</DatabaseContext.Provider> : children}
      </AppOutlineReaderContext.Provider>
    );

    return renderHook(() => useLastingViewId(), { wrapper });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    outline = [];
  });

  it('stays the same function and reads the pages at the time of the call', () => {
    readCatalog.mockReturnValue(catalogWith(item('grid'), item('board')));
    const { result, rerender } = renderLookup();
    const lookup = result.current;

    expect(lookup('hidden')).toBe('grid');
    expect(readCatalog).toHaveBeenCalledWith('workspace');
    outline = outlineWith(page('board'), page('grid'));
    rerender();
    expect(result.current).toBe(lookup);
    expect(lookup('hidden')).toBe('board');
  });

  it('changes nothing on a published page and outside a database', () => {
    outline = outlineWith(page('grid'), page('hidden', HIDDEN));

    expect(renderLookup({ variant: UIVariant.Publish }).result.current('hidden')).toBe('hidden');
    expect(renderLookup({ inDatabase: false }).result.current('hidden')).toBe('hidden');
    expect(renderLookup({ variant: UIVariant.App }).result.current('hidden')).toBe('grid');
  });
});
