import { act, renderHook, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';

import { View, ViewLayout } from '@/application/types';

import { DashboardHostContext, DashboardHostServices } from '../../DashboardUiContext';
import { usePageLocations } from '../usePageLocations';

const mockGetMultiple = jest.fn<Promise<View[]>, [string, string[], number]>();

jest.mock('@/application/services/domains', () => ({
  ViewService: {
    getMultiple: (...args: [string, string[], number]) => mockGetMultiple(...args),
    getCached: () => undefined,
    getCachedMetadata: () => undefined,
  },
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: () => 'Untitled' }) }));

const PAGES: Record<string, Partial<View> & { parent_view_id: string }> = {
  space: { name: 'General', parent_view_id: 'ws' },
  hidden: { name: 'Other pages', parent_view_id: 'ws', extra: { is_space: true, is_hidden_space: true } },
  people: { name: 'People', parent_view_id: 'space' },
  crm: { name: 'CRM', parent_view_id: 'people' },
  nameless: { name: ' ', parent_view_id: 'space' },
  shared: { name: 'Shared', parent_view_id: 'hidden' },
  orphan: { name: 'Orphan', parent_view_id: 'gone' },
  first: { name: 'First', parent_view_id: 'second' },
  second: { name: 'Second', parent_view_id: 'first' },
  widget: { name: 'Widget view', parent_view_id: 'crm', extra: { is_space: false, dashboard_owner: 'dashboard' } },
  below: { name: 'Below', parent_view_id: 'widget' },
  row: {
    name: 'Row page',
    parent_view_id: 'elsewhere',
    extra: {
      is_space: false,
      row_document: { source: { database_id: 'tasks', database_view_id: 'crm', row_id: 'r1' } },
    },
  },
};

function pageOf(viewId: string): View | undefined {
  const page = PAGES[viewId];

  return (
    page && ({ view_id: viewId, icon: null, layout: ViewLayout.Document, children: [], ...page } as unknown as View)
  );
}

const loadViewMeta = jest.fn(async (viewId: string) => {
  const page = pageOf(viewId);

  if (!page) throw new Error('not found');
  return page;
});

function wrapper({ children }: { children: ReactNode }) {
  return <DashboardHostContext.Provider value={SERVICES}>{children}</DashboardHostContext.Provider>;
}

const SERVICES = { workspaceId: 'ws', loadViewMeta } as unknown as DashboardHostServices;

async function locationOf(pageId: string) {
  const pageIds = [pageId];
  const { result } = renderHook(() => usePageLocations(pageIds), { wrapper });

  expect(result.current.get(pageId)).toBeUndefined();
  await waitFor(() => expect(result.current.get(pageId)).toBeDefined());
  return result.current.get(pageId);
}

beforeEach(() => {
  loadViewMeta.mockClear();
  mockGetMultiple
    .mockReset()
    .mockImplementation(async (_workspaceId, viewIds) => viewIds.flatMap((viewId) => pageOf(viewId) ?? []));
});

describe('usePageLocations', () => {
  it.each([
    ['names the page and every page around it, the outermost one first', 'crm', ['General', 'People', 'CRM']],
    ['leaves out a hidden space', 'shared', ['Shared']],
    ['calls a page without a name Untitled', 'nameless', ['General', 'Untitled']],
    ['ends at a page that cannot be read', 'orphan', ['Orphan']],
    ['is empty if the page itself cannot be read', 'gone', []],
    ['ends if pages contain each other', 'first', ['Second', 'First']],
    ['goes on from the page of a row to its database', 'row', ['General', 'People', 'CRM', 'Row page']],
    ['leaves out the hidden view of a widget', 'below', ['General', 'People', 'CRM', 'Below']],
  ])('%s', async (_name, pageId, location) => {
    expect(await locationOf(pageId)).toEqual(location);
  });

  it('asks for the pages of all databases together, and for each page once', async () => {
    const pageIds = ['crm', 'nameless', 'people', 'crm'];
    const { result } = renderHook(() => usePageLocations(pageIds), { wrapper });

    await waitFor(() => expect(result.current.size).toBe(3));
    expect(mockGetMultiple.mock.calls.map(([, viewIds]) => viewIds)).toEqual([['crm', 'nameless', 'people']]);
    // The one page left is the space around them.
    expect(loadViewMeta.mock.calls).toEqual([['space']]);
  });

  it('keeps the known locations while the pages change', async () => {
    const { result, rerender } = renderHook(({ pageIds }) => usePageLocations(pageIds), {
      initialProps: { pageIds: ['people'] },
      wrapper,
    });

    await waitFor(() => expect(result.current.get('people')).toEqual(['General', 'People']));
    rerender({ pageIds: ['people', 'nameless'] });
    expect(result.current.get('people')).toEqual(['General', 'People']);
    await waitFor(() => expect(result.current.get('nameless')).toEqual(['General', 'Untitled']));
  });

  it('ignores an answer that comes after the pages changed', async () => {
    let answer!: (page: View) => void;

    loadViewMeta.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const { result, rerender } = renderHook(({ pageIds }) => usePageLocations(pageIds), {
      initialProps: { pageIds: ['space'] },
      wrapper,
    });

    await waitFor(() => expect(loadViewMeta).toHaveBeenCalledTimes(1));
    rerender({ pageIds: [] });
    await act(async () => answer(pageOf('space') as View));
    expect(result.current.size).toBe(0);
  });
});
