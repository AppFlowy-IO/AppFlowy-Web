import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { type ReactNode, useEffect } from 'react';
import * as Y from 'yjs';

import {
  DatabaseContext,
  DatabaseContextState,
  DatabaseExtraFiltersContext,
  DatabaseSearchQueryContext,
  DatabaseViewOverlayContext,
  FieldType,
  FieldVisibility,
  FilterType,
  NumberFilterCondition,
  SortCondition,
  TextFilterCondition,
  useFieldCellsByRowsSelector,
  useRowOrdersSelector,
} from '@/application/database-yjs';
import { CalculationType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import {
  useAddAdvancedFilterAndRebuild,
  useCalculateFieldDispatch,
  useUpdateAdvancedFilter,
} from '@/application/database-yjs/dispatch';
import { createRollupField } from '@/application/database-yjs/fields/rollup/utils';
import * as databaseFilter from '@/application/database-yjs/filter';
import { DatabaseHistoryRowStore } from '@/application/database-yjs/history-row-store';
import * as rollupCache from '@/application/database-yjs/rollup/cache';
import * as rowOrderVisibility from '@/application/database-yjs/row-order-visibility';
import { createViewConditionsOverlay } from '@/application/database-yjs/view-conditions-overlay';
import { createRowOrdersStore, usePublishRowOrders } from '@/application/database-yjs/row-orders-store';
import {
  DatabaseSearchProvider,
  useDatabaseSearch,
} from '@/components/database/components/conditions/DatabaseSearchContext';
import { RowPeekRowNavigation } from '@/components/database/row-peek/RowPeekRowNavigation';
import {
  MentionablePerson,
  RowId,
  YDatabase,
  YDatabaseCalculation,
  YDatabaseCalculations,
  YDatabaseField,
  YDatabaseFilter,
  YDatabaseFilters,
  YDatabaseMetas,
  YDatabaseRowOrders,
  YDatabaseRow,
  YDatabaseSort,
  YDatabaseSorts,
  YDatabaseView,
  YDatabaseViews,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';
import * as mentionableUsers from '@/components/database/components/cell/person/useMentionableUsers';

import { createCell, createRowDoc } from './test-helpers';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));

type DatabaseFixture = {
  database: YDatabase;
  databaseDoc: YDoc;
  fields: Y.Map<YDatabaseField>;
  filters: YDatabaseFilters;
  rowMap: Record<RowId, YDoc>;
  rowOrders: YDatabaseRowOrders;
  sorts: YDatabaseSorts;
  view: YDatabaseView;
  viewId: string;
  views: YDatabaseViews;
};

const databaseId = 'database-id';
const fieldId = 'description-field';

function createTextField() {
  const field = new Y.Map() as YDatabaseField;

  field.set(YjsDatabaseKey.id, fieldId);
  field.set(YjsDatabaseKey.name, 'Description');
  field.set(YjsDatabaseKey.type, FieldType.RichText);

  return field;
}

function createTextFilter(content: string, id = 'filter-id') {
  const filter = new Y.Map() as YDatabaseFilter;

  filter.set(YjsDatabaseKey.id, id);
  filter.set(YjsDatabaseKey.field_id, fieldId);
  filter.set(YjsDatabaseKey.filter_type, FilterType.Data);
  filter.set(YjsDatabaseKey.condition, TextFilterCondition.TextContains);
  filter.set(YjsDatabaseKey.content, content);

  return filter;
}

function createDatabaseFixture(): DatabaseFixture {
  const viewId = 'view-id';
  const databaseDoc = new Y.Doc() as unknown as YDoc;
  const sharedRoot = databaseDoc.getMap(YjsEditorKey.data_section);
  const database = new Y.Map() as YDatabase;
  const fields = new Y.Map<YDatabaseField>();
  const views = new Y.Map() as YDatabaseViews;
  const view = new Y.Map() as YDatabaseView;
  const rowOrders = new Y.Array<{ id: RowId; height: number }>();
  const filters = new Y.Array<YDatabaseFilter>() as YDatabaseFilters;
  const sorts = new Y.Array() as YDatabaseSorts;

  fields.set(fieldId, createTextField());
  rowOrders.push([
    { id: 'row-c', height: 44 },
    { id: 'row-a', height: 44 },
    { id: 'row-b', height: 44 },
  ]);

  view.set(YjsDatabaseKey.row_orders, rowOrders);
  view.set(YjsDatabaseKey.filters, filters);
  view.set(YjsDatabaseKey.sorts, sorts);
  views.set(viewId, view);

  database.set(YjsDatabaseKey.id, databaseId);
  database.set(YjsDatabaseKey.fields, fields);
  database.set(YjsDatabaseKey.views, views);
  sharedRoot.set(YjsEditorKey.database, database);

  return {
    database,
    databaseDoc,
    fields,
    filters,
    rowMap: {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.RichText, 'match first'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.RichText, 'match second'),
      }),
      'row-c': createRowDoc('row-c', databaseId, {
        [fieldId]: createCell(FieldType.RichText, 'skip'),
      }),
    },
    rowOrders,
    sorts,
    view,
    viewId,
    views,
  };
}

function addInlineView(fixture: DatabaseFixture, rows: Array<{ id: RowId; height: number; is_deleted?: boolean }>) {
  const inlineViewId = 'inline-view-id';
  const inlineView = new Y.Map() as YDatabaseView;
  const inlineRowOrders = new Y.Array() as YDatabaseRowOrders;
  const metas = new Y.Map() as YDatabaseMetas;

  inlineRowOrders.push(rows);
  inlineView.set(YjsDatabaseKey.is_inline, true);
  inlineView.set(YjsDatabaseKey.row_orders, inlineRowOrders);
  fixture.views.set(inlineViewId, inlineView);
  metas.set(YjsDatabaseKey.iid, inlineViewId);
  fixture.database.set(YjsDatabaseKey.metas, metas);

  return inlineRowOrders;
}

function createWrapper(fixture: DatabaseFixture, contextOverrides: Partial<DatabaseContextState> = {}) {
  const contextValue: DatabaseContextState = {
    readOnly: false,
    databaseDoc: fixture.databaseDoc,
    databasePageId: fixture.viewId,
    activeViewId: fixture.viewId,
    rowMap: fixture.rowMap,
    workspaceId: 'workspace-id',
    ...contextOverrides,
  };

  return ({ children }: { children: ReactNode }) => (
    <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>
  );
}

describe('useRowOrdersSelector', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reuses mounted view orders without adding filter work for row edits', () => {
    const fixture = createDatabaseFixture();

    fixture.filters.push([createTextFilter('match')]);
    const navigateToRow = jest.fn();
    const wrapper = createWrapper(fixture, { rowOrdersStore: createRowOrdersStore(), navigateToRow });
    const filterSpy = jest.spyOn(databaseFilter, 'filterBy');
    const rowRoot = fixture.rowMap['row-b'].getMap(YjsEditorKey.data_section);
    const observeSpy = jest.spyOn(rowRoot, 'observeDeep');
    const unobserveSpy = jest.spyOn(rowRoot, 'unobserveDeep');
    const view = renderHook(() => useRowOrdersSelector(), { wrapper });

    expect(filterSpy).toHaveBeenCalledTimes(1);
    filterSpy.mockClear();
    act(() => {
      const row = rowRoot.get(YjsEditorKey.database_row) as YDatabaseRow;

      row.get(YjsDatabaseKey.cells)?.get(fieldId)?.set(YjsDatabaseKey.data, 'no longer included');
      jest.advanceTimersByTime(250);
    });
    const filterPassesWithoutPeek = filterSpy.mock.calls.length;

    expect(filterPassesWithoutPeek).toBeGreaterThan(0);
    act(() => {
      const row = rowRoot.get(YjsEditorKey.database_row) as YDatabaseRow;

      row.get(YjsDatabaseKey.cells)?.get(fieldId)?.set(YjsDatabaseKey.data, 'match again');
      jest.advanceTimersByTime(250);
    });
    filterSpy.mockClear();
    const peek = render(<RowPeekRowNavigation rowId='row-a' />, { wrapper });

    expect(filterSpy).not.toHaveBeenCalled();
    expect(observeSpy.mock.calls.length - unobserveSpy.mock.calls.length).toBe(1);
    fireEvent.click(screen.getByTestId('row-peek-next'));
    expect(navigateToRow).toHaveBeenCalledWith('row-b');

    filterSpy.mockClear();
    act(() => {
      const row = rowRoot.get(YjsEditorKey.database_row) as YDatabaseRow;

      row.get(YjsDatabaseKey.cells)?.get(fieldId)?.set(YjsDatabaseKey.data, 'no longer included');
      jest.advanceTimersByTime(250);
    });

    expect(filterSpy).toHaveBeenCalledTimes(filterPassesWithoutPeek);
    expect(screen.getByTestId<HTMLButtonElement>('row-peek-next').disabled).toBe(true);
    peek.unmount();
    expect(observeSpy.mock.calls.length - unobserveSpy.mock.calls.length).toBe(1);
    view.unmount();
    expect(observeSpy.mock.calls.length).toBe(unobserveSpy.mock.calls.length);
    filterSpy.mockRestore();
    observeSpy.mockRestore();
    unobserveSpy.mockRestore();
  });

  it('takes over orders when the background view closes and releases them when it returns', () => {
    const fixture = createDatabaseFixture();

    fixture.filters.push([createTextFilter('match')]);
    const wrapper = createWrapper(fixture, { rowOrdersStore: createRowOrdersStore(), navigateToRow: jest.fn() });
    const rowRoot = fixture.rowMap['row-a'].getMap(YjsEditorKey.data_section);
    const observeSpy = jest.spyOn(rowRoot, 'observeDeep');
    const unobserveSpy = jest.spyOn(rowRoot, 'unobserveDeep');
    const view = renderHook(() => useRowOrdersSelector(), { wrapper });
    const peek = render(<RowPeekRowNavigation rowId='row-a' />, { wrapper });

    view.unmount();
    expect(observeSpy.mock.calls.length - unobserveSpy.mock.calls.length).toBe(1);
    expect(screen.getByTestId<HTMLButtonElement>('row-peek-next').disabled).toBe(false);

    const returnedView = renderHook(() => useRowOrdersSelector(), { wrapper });

    expect(observeSpy.mock.calls.length - unobserveSpy.mock.calls.length).toBe(1);
    peek.unmount();
    returnedView.unmount();
    expect(observeSpy.mock.calls.length).toBe(unobserveSpy.mock.calls.length);
    observeSpy.mockRestore();
    unobserveSpy.mockRestore();
  });

  it.each(['feed', 'gallery'] as const)(
    'preserves %s ordering and search after its tab unmounts, with live updates and cleanup',
    async (layout) => {
      const fixture = createDatabaseFixture();
      const fieldOrders = new Y.Array<{ id: string }>();

      fieldOrders.push([{ id: fieldId }]);
      fixture.view.set(YjsDatabaseKey.field_orders, fieldOrders);
      fixture.fields.get(fieldId)!.set(YjsDatabaseKey.is_primary, true);
      ['row-a', 'row-b', 'row-c'].forEach((id, index) => {
        const row = fixture.rowMap[id].getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;

        row.set(YjsDatabaseKey.created_at, (index + 1) * 100);
      });
      const navigateToRow = jest.fn();
      const rowOrdersStore = createRowOrdersStore();
      const wrapper = createWrapper(fixture, {
        rowOrdersStore,
        navigateToRow,
        ensureRow: async (id) => fixture.rowMap[id],
        loadRowFromSeed: async (id) => fixture.rowMap[id],
      });
      const rows = (layout === 'feed' ? ['row-c', 'row-b', 'row-a'] : ['row-a', 'row-b']).map((id) => ({
        id,
        height: 44,
      }));
      const presentation = { layout, query: layout === 'gallery' ? 'match' : '' };
      const observeSpy = jest.spyOn(fixture.rowOrders, 'observeDeep');
      const unobserveSpy = jest.spyOn(fixture.rowOrders, 'unobserveDeep');
      const view = renderHook(() => usePublishRowOrders(rows, true, presentation), { wrapper });
      const peek = render(<RowPeekRowNavigation rowId={rows[0].id} />, { wrapper });

      fireEvent.click(screen.getByTestId('row-peek-next'));
      expect(navigateToRow).toHaveBeenLastCalledWith('row-b');
      expect(screen.getByTestId<HTMLButtonElement>('row-peek-previous').disabled).toBe(true);
      view.unmount();
      // Wait for the lazy fallback's real row selector, not the retained
      // snapshot shown while its chunk loads, to subscribe to this view.
      await waitFor(() => {
        expect(observeSpy.mock.calls.length - unobserveSpy.mock.calls.length).toBeGreaterThan(0);
        expect(screen.getByTestId<HTMLButtonElement>('row-peek-next').disabled).toBe(false);
      });
      fireEvent.click(screen.getByTestId('row-peek-next'));
      expect(navigateToRow).toHaveBeenLastCalledWith('row-b');
      expect(screen.getByTestId<HTMLButtonElement>('row-peek-previous').disabled).toBe(true);

      // Deleting the next row while its tab is absent must update the peek;
      // simply retaining an old array would leave a dead navigation target.
      act(() => {
        fixture.rowOrders.delete(2, 1);
        jest.advanceTimersByTime(250);
      });
      await waitFor(() => {
        expect(screen.getByTestId<HTMLButtonElement>('row-peek-next').disabled).toBe(layout === 'gallery');
      });
      if (layout === 'feed') {
        fireEvent.click(screen.getByTestId('row-peek-next'));
        expect(navigateToRow).toHaveBeenLastCalledWith('row-a');
      }

      const returnedRows = (layout === 'feed' ? ['row-a', 'row-c'] : ['row-c', 'row-a']).map((id) => ({ id, height: 44 }));
      const returnedView = renderHook(() => usePublishRowOrders(returnedRows, true, { layout, query: '' }), { wrapper });

      expect(screen.getByTestId<HTMLButtonElement>('row-peek-next').disabled).toBe(true);
      fireEvent.click(screen.getByTestId('row-peek-previous'));
      expect(navigateToRow).toHaveBeenLastCalledWith(layout === 'feed' ? 'row-a' : 'row-c');
      expect(observeSpy.mock.calls.length).toBe(unobserveSpy.mock.calls.length);
      returnedView.unmount();
      peek.unmount();
      expect(rowOrdersStore.get(fixture.databaseDoc, fixture.viewId).getSnapshot()).toBeUndefined();
      expect(observeSpy.mock.calls.length).toBe(unobserveSpy.mock.calls.length);
      observeSpy.mockRestore();
      unobserveSpy.mockRestore();
    }
  );

  it('does not start a second filter pass when the view and peek mount together', () => {
    const fixture = createDatabaseFixture();

    fixture.filters.push([createTextFilter('match')]);
    const filterSpy = jest.spyOn(databaseFilter, 'filterBy');
    const wrapper = createWrapper(fixture, { rowOrdersStore: createRowOrdersStore(), navigateToRow: jest.fn() });

    function ViewRows() {
      useRowOrdersSelector();
      return null;
    }

    const { unmount } = render(
      <>
        <ViewRows />
        <RowPeekRowNavigation rowId='row-a' />
      </>,
      { wrapper }
    );

    expect(filterSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId<HTMLButtonElement>('row-peek-next').disabled).toBe(false);
    unmount();
    filterSpy.mockRestore();
  });

  it('does not reuse another database document with the same view id', () => {
    const fixture = createDatabaseFixture();
    const related = createDatabaseFixture();
    const rowOrdersStore = createRowOrdersStore();

    fixture.filters.push([createTextFilter('match')]);
    related.filters.push([createTextFilter('skip')]);
    const view = renderHook(() => useRowOrdersSelector(), { wrapper: createWrapper(fixture, { rowOrdersStore }) });
    const peek = render(<RowPeekRowNavigation rowId='row-a' />, {
      wrapper: createWrapper(related, { rowOrdersStore, navigateToRow: jest.fn() }),
    });

    expect(screen.getByTestId<HTMLButtonElement>('row-peek-next').disabled).toBe(true);
    peek.unmount();
    view.unmount();
  });

  it('filters and sorts every historical row without retaining a full row observer map', async () => {
    const fixture = createDatabaseFixture();
    const store = new DatabaseHistoryRowStore('history:conditions');
    const rows = Array.from({ length: 400 }, (_, i) => ({ id: `row-${i}`, height: 44 }));

    fixture.rowOrders.delete(0, fixture.rowOrders.length);
    fixture.rowOrders.push(rows);
    rows.forEach(({ id }, i) => {
      const doc = createRowDoc(id, databaseId, {
        [fieldId]: createCell(FieldType.RichText, `${i % 2 === 0 ? 'match' : 'skip'} ${String(i).padStart(3, '0')}`),
      });

      store.add(id, Y.encodeStateAsUpdate(doc), 1);
      doc.destroy();
    });
    fixture.filters.push([createTextFilter('match')]);
    const sort = new Y.Map() as YDatabaseSort;

    sort.set(YjsDatabaseKey.id, 'historical-sort');
    sort.set(YjsDatabaseKey.field_id, fieldId);
    sort.set(YjsDatabaseKey.condition, SortCondition.Descending);
    fixture.sorts.push([sort]);
    const rowObservers: unknown[] = [];
    const observeDeep = Y.Map.prototype.observeDeep;
    /* eslint-disable no-invalid-this */
    const observerSpy = jest.spyOn(Y.Map.prototype, 'observeDeep').mockImplementation(function (callback) {
      if (this.doc?.guid.startsWith('history:conditions:')) rowObservers.push(this);
      return observeDeep.call(this, callback);
    });
    /* eslint-enable no-invalid-this */
    const ensureRow = jest.fn();
    const { result, unmount } = renderHook(() => useRowOrdersSelector(), {
      wrapper: createWrapper(fixture, {
        readOnly: true,
        dataSource: { type: 'history', id: 'history:conditions' },
        rowMap: store.rows,
        ensureRow,
        seedsReady: true,
        blobPrefetchComplete: true,
      }),
    });

    await waitFor(() => expect(result.current).toHaveLength(200));
    expect(result.current?.map((row) => row.id)).toEqual(rows.filter((_, i) => i % 2 === 0).reverse().map((row) => row.id));
    expect(rowObservers).toHaveLength(0);
    expect(ensureRow).not.toHaveBeenCalled();
    expect(store.cachedDocumentCount).toBeLessThanOrEqual(128);
    unmount();
    observerSpy.mockRestore();
    store.destroy();
    fixture.databaseDoc.destroy();
    Object.values(fixture.rowMap).forEach((doc) => doc.destroy());
  });

  it('does not expose stale row order after a filter is applied', async () => {
    const fixture = createDatabaseFixture();
    const renderedOrders: Array<string[] | undefined> = [];
    const { result } = renderHook(
      () => {
        const rows = useRowOrdersSelector();

        renderedOrders.push(rows?.map((row) => row.id));
        return rows;
      },
      {
        wrapper: createWrapper(fixture),
      }
    );

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    });

    const renderCountBeforeFilter = renderedOrders.length;

    act(() => {
      fixture.filters.push([createTextFilter('match')]);
    });

    const ordersRenderedAfterFilter = renderedOrders.slice(renderCountBeforeFilter);

    expect(ordersRenderedAfterFilter).not.toContainEqual(['row-c', 'row-a', 'row-b']);

    act(() => {
      jest.advanceTimersByTime(250);
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-a', 'row-b']);
    });
  });

  it('keeps the rows of a complete filtered result computed again with the same matches', async () => {
    const fixture = createDatabaseFixture();
    let contextValue: DatabaseContextState = {
      readOnly: false,
      databaseDoc: fixture.databaseDoc,
      databasePageId: fixture.viewId,
      activeViewId: fixture.viewId,
      rowMap: fixture.rowMap,
      workspaceId: 'workspace-id',
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>
    );

    fixture.filters.push([createTextFilter('match')]);
    const { result, rerender } = renderHook(() => useRowOrdersSelector(), { wrapper });

    act(() => {
      jest.advanceTimersByTime(250);
    });
    await waitFor(() => expect(result.current?.map((row) => row.id)).toEqual(['row-a', 'row-b']));
    const rows = result.current;

    // A row doc that loads is a new row map: the filter runs again and finds the same rows.
    contextValue = { ...contextValue, rowMap: { ...fixture.rowMap } };
    rerender();
    act(() => {
      jest.advanceTimersByTime(250);
    });
    expect(result.current).toBe(rows);

    // A cell the filter reads changes: a new result.
    act(() => {
      fixture.rowMap['row-c']
        .getMap(YjsEditorKey.data_section)
        .get(YjsEditorKey.database_row)
        .get(YjsDatabaseKey.cells)
        .get(fieldId)
        .set(YjsDatabaseKey.data, 'match third');
    });
    act(() => {
      jest.advanceTimersByTime(250);
    });
    await waitFor(() => expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']));
    expect(result.current).not.toBe(rows);
  });

  it('keeps current rows visible when a blank filter is created', async () => {
    const fixture = createDatabaseFixture();
    const filterBySpy = jest.spyOn(databaseFilter, 'filterBy');
    const renderedOrders: Array<string[] | undefined> = [];
    const { result } = renderHook(
      () => {
        const rows = useRowOrdersSelector();

        renderedOrders.push(rows?.map((row) => row.id));
        return rows;
      },
      {
        wrapper: createWrapper(fixture),
      }
    );

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    });

    filterBySpy.mockClear();
    const renderCountBeforeFilter = renderedOrders.length;
    const rowsBeforeFilter = result.current;

    act(() => {
      fixture.filters.push([createTextFilter('')]);
    });

    expect(result.current).toBe(rowsBeforeFilter);
    expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    expect(renderedOrders.slice(renderCountBeforeFilter)).not.toContain(undefined);
    expect(filterBySpy).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(250);
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    });

    expect(filterBySpy).not.toHaveBeenCalled();
    filterBySpy.mockRestore();
  });

  it('reacts when a blank inline filter receives its debounced content', async () => {
    const fixture = createDatabaseFixture();
    const filter = createTextFilter('');
    const { result } = renderHook(() => useRowOrdersSelector(), {
      wrapper: createWrapper(fixture),
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    });

    act(() => {
      fixture.filters.push([filter]);
    });

    expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);

    act(() => {
      filter.set(YjsDatabaseKey.condition, TextFilterCondition.TextContains);
    });

    act(() => {
      filter.set(YjsDatabaseKey.content, 'match');
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-a', 'row-b']);
    });
  });

  it('computes each filter change once', async () => {
    const fixture = createDatabaseFixture();
    const filterBySpy = jest.spyOn(databaseFilter, 'filterBy');
    const { result } = renderHook(() => useRowOrdersSelector(), {
      wrapper: createWrapper(fixture),
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    });

    filterBySpy.mockClear();

    act(() => {
      fixture.filters.push([createTextFilter('match')]);
    });

    expect(result.current?.map((row) => row.id)).toEqual(['row-a', 'row-b']);
    expect(filterBySpy).toHaveBeenCalledTimes(1);

    act(() => {
      jest.advanceTimersByTime(250);
    });

    expect(filterBySpy).toHaveBeenCalledTimes(1);
    filterBySpy.mockRestore();
  });

  it('refreshes computed condition fields when an existing sort switches fields', async () => {
    const fixture = createDatabaseFixture();
    const rollupFieldId = 'rollup-field';
    const rollupField = createRollupField(rollupFieldId);
    const sort = new Y.Map() as YDatabaseSort;

    rollupField.set(YjsDatabaseKey.type, FieldType.Rollup);
    fixture.fields.set(rollupFieldId, rollupField);
    sort.set(YjsDatabaseKey.id, 'sort-id');
    sort.set(YjsDatabaseKey.field_id, rollupFieldId);
    sort.set(YjsDatabaseKey.condition, SortCondition.Ascending);
    fixture.sorts.push([sort]);

    const invalidateRollupSpy = jest.spyOn(rollupCache, 'invalidateRollupCell');
    const { result } = renderHook(() => useRowOrdersSelector(), {
      wrapper: createWrapper(fixture),
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toHaveLength(3);
    });

    act(() => {
      sort.set(YjsDatabaseKey.field_id, fieldId);
    });
    invalidateRollupSpy.mockClear();

    act(() => {
      const row = fixture.rowMap['row-a']
        .getMap(YjsEditorKey.data_section)
        .get(YjsEditorKey.database_row) as YDatabaseRow;

      row.get(YjsDatabaseKey.cells).get(fieldId)?.set(YjsDatabaseKey.data, 'changed');
    });

    expect(invalidateRollupSpy).not.toHaveBeenCalledWith(`row-a:${rollupFieldId}`);
    invalidateRollupSpy.mockRestore();
  });

  it('applies conditions that do not require an input value', async () => {
    const fixture = createDatabaseFixture();
    const emptyFilter = createTextFilter('');

    emptyFilter.set(YjsDatabaseKey.condition, TextFilterCondition.TextIsEmpty);

    const { result } = renderHook(() => useRowOrdersSelector(), {
      wrapper: createWrapper(fixture),
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    });

    act(() => {
      fixture.filters.push([emptyFilter]);
    });

    expect(result.current).toEqual([]);
  });

  it('updates unconditioned row order immediately when rows are added or removed', async () => {
    const fixture = createDatabaseFixture();
    const { result } = renderHook(() => useRowOrdersSelector(), {
      wrapper: createWrapper(fixture),
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    });

    act(() => {
      fixture.rowOrders.insert(1, [{ id: 'row-new', height: 44 }]);
    });

    expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-new', 'row-a', 'row-b']);

    act(() => {
      fixture.rowOrders.delete(0);
    });

    expect(result.current?.map((row) => row.id)).toEqual(['row-new', 'row-a', 'row-b']);
  });

  it('renders Desktop linked views from canonical rows and follows placement edits', async () => {
    const fixture = createDatabaseFixture();
    const inline = addInlineView(fixture, fixture.rowOrders.toJSON());
    const placements = new Y.Map<{ a: string; p: Uint8Array }>();

    fixture.rowOrders.delete(0, fixture.rowOrders.length);
    fixture.views.get(fixture.viewId).set(YjsDatabaseKey.row_placements, placements);
    const { result } = renderHook(() => useRowOrdersSelector(), { wrapper: createWrapper(fixture) });
    const ids = () => result.current?.map((row) => row.id);

    await waitFor(() => expect(ids()).toEqual(['row-c', 'row-a', 'row-b']));
    act(() => {
      placements.set('row-a', { a: '', p: new Uint8Array([9, 1]) });
      placements.set('row-b', { a: '', p: new Uint8Array([5, 1]) });
    });
    await waitFor(() => expect(ids()).toEqual(['row-b', 'row-a', 'row-c']));

    act(() => {
      placements.set('row-b', { a: 'row-a', p: new Uint8Array([1]) });
      placements.set('row-c', { a: 'missing', p: new Uint8Array([1]) });
    });
    await waitFor(() => expect(ids()).toEqual(['row-a', 'row-c', 'row-b']));

    act(() => {
      fixture.databaseDoc.transact(() => {
        const first = inline.get(0);

        inline.delete(0);
        inline.insert(0, [{ ...first, is_deleted: true }]);
      });
    });
    await waitFor(() => expect(ids()).toEqual(['row-a', 'row-b']));
    expect(fixture.rowOrders.length).toBe(0);
  });

  it('updates linked-view visibility immediately when the inline tombstone changes', async () => {
    const fixture = createDatabaseFixture();
    const inlineRowOrders = addInlineView(fixture, fixture.rowOrders.toJSON());
    const { result } = renderHook(() => useRowOrdersSelector(), {
      wrapper: createWrapper(fixture),
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    });

    act(() => {
      const rowAIndex = inlineRowOrders.toJSON().findIndex(({ id }) => id === 'row-a');
      const rowA = inlineRowOrders.get(rowAIndex);

      fixture.databaseDoc.transact(() => {
        inlineRowOrders.delete(rowAIndex);
        inlineRowOrders.insert(rowAIndex, [{ ...rowA, is_deleted: true }]);
      });
    });

    expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-b']);

    act(() => {
      const rowAIndex = inlineRowOrders.toJSON().findIndex(({ id }) => id === 'row-a');
      const rowA = inlineRowOrders.get(rowAIndex);

      fixture.databaseDoc.transact(() => {
        inlineRowOrders.delete(rowAIndex);
        inlineRowOrders.insert(rowAIndex, [{ ...rowA, is_deleted: false }]);
      });
    });

    expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
  });

  it('reconciles all-view row-order changes once per Yjs transaction', async () => {
    const fixture = createDatabaseFixture();
    const inlineRowOrders = addInlineView(fixture, fixture.rowOrders.toJSON());
    const materializeSpy = jest.spyOn(rowOrderVisibility, 'readVisibleRowOrders');
    const { result } = renderHook(() => useRowOrdersSelector(), {
      wrapper: createWrapper(fixture),
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    });

    materializeSpy.mockClear();

    act(() => {
      fixture.databaseDoc.transact(() => {
        const row = { id: 'row-new', height: 44 };

        fixture.rowOrders.push([row]);
        inlineRowOrders.push([row]);
      });
    });

    expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b', 'row-new']);
    expect(materializeSpy).toHaveBeenCalledTimes(1);
    materializeSpy.mockRestore();
  });

  it('renders a duplicate row-order ID once and keeps its last value', async () => {
    const fixture = createDatabaseFixture();
    const { result } = renderHook(() => useRowOrdersSelector(), {
      wrapper: createWrapper(fixture),
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    });

    act(() => {
      fixture.rowOrders.push([{ id: 'row-a', height: 72 }]);
    });

    expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    expect(result.current?.find((row) => row.id === 'row-a')?.height).toBe(72);
  });

  it('resubscribes when the row order array is replaced', async () => {
    const fixture = createDatabaseFixture();
    const { result } = renderHook(() => useRowOrdersSelector(), {
      wrapper: createWrapper(fixture),
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    });

    const replacementRowOrders = new Y.Array<{ id: RowId; height: number }>() as YDatabaseRowOrders;

    replacementRowOrders.push([{ id: 'row-replacement', height: 44 }]);

    act(() => {
      fixture.view.set(YjsDatabaseKey.row_orders, replacementRowOrders);
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-replacement']);
    });

    act(() => {
      replacementRowOrders.push([{ id: 'row-new', height: 44 }]);
    });

    expect(result.current?.map((row) => row.id)).toEqual(['row-replacement', 'row-new']);
  });

  it('does not publish raw row order immediately when filters are active', async () => {
    const fixture = createDatabaseFixture();
    const { result } = renderHook(() => useRowOrdersSelector(), {
      wrapper: createWrapper(fixture),
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    });

    act(() => {
      fixture.filters.push([createTextFilter('match')]);
      jest.advanceTimersByTime(250);
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-a', 'row-b']);
    });

    act(() => {
      fixture.rowOrders.insert(0, [{ id: 'row-new', height: 44 }]);
    });

    expect(result.current?.map((row) => row.id)).toEqual(['row-a', 'row-b']);
  });

  it('prunes a deleted row and updates calculations while another conditioned row is still hydrating', async () => {
    const fixture = createDatabaseFixture();
    const ensureRow = jest.fn(() => new Promise<YDoc | undefined>(() => undefined));
    const calculation = new Y.Map() as YDatabaseCalculation;
    const calculations = new Y.Array() as YDatabaseCalculations;

    calculation.set(YjsDatabaseKey.id, 'calculation-id');
    calculation.set(YjsDatabaseKey.field_id, fieldId);
    calculation.set(YjsDatabaseKey.type, CalculationType.Count);
    calculation.set(YjsDatabaseKey.calculation_value, 0);
    calculations.push([calculation]);
    fixture.view.set(YjsDatabaseKey.calculations, calculations);

    const { result } = renderHook(
      () => {
        const rows = useRowOrdersSelector();
        const { cells } = useFieldCellsByRowsSelector(fieldId, rows);
        const calculate = useCalculateFieldDispatch(fieldId);

        useEffect(() => {
          if (cells) {
            calculate(cells);
          }
        }, [calculate, cells]);

        return rows;
      },
      {
        wrapper: createWrapper(fixture, { ensureRow }),
      }
    );

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
      expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe(3);
    });

    act(() => {
      fixture.filters.push([createTextFilter('match')]);
      jest.advanceTimersByTime(250);
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-a', 'row-b']);
      expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe(2);
    });

    act(() => {
      fixture.rowOrders.push([{ id: 'row-hydrating', height: 44 }]);
      jest.advanceTimersByTime(250);
    });

    expect(ensureRow).toHaveBeenCalledWith('row-hydrating');
    expect(result.current?.map((row) => row.id)).toEqual(['row-a', 'row-b']);

    act(() => {
      const rowAIndex = fixture.rowOrders.toJSON().findIndex(({ id }) => id === 'row-a');

      fixture.rowOrders.delete(rowAIndex);
      jest.advanceTimersByTime(250);
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-b']);
      expect(calculation.get(YjsDatabaseKey.calculation_value)).toBe(1);
    });
  });

  it('requests missing row docs while a conditioned view is loading', async () => {
    const fixture = createDatabaseFixture();
    const ensureRow = jest.fn(async () => undefined);

    delete fixture.rowMap['row-a'];

    const { result } = renderHook(() => useRowOrdersSelector(), {
      wrapper: createWrapper(fixture, { ensureRow }),
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    });

    act(() => {
      fixture.filters.push([createTextFilter('match')]);
    });

    expect(result.current).toBeUndefined();

    act(() => {
      jest.advanceTimersByTime(250);
    });

    await waitFor(() => {
      expect(ensureRow).toHaveBeenCalledWith('row-a');
    });
  });

  it('settles a conditioned view when a missing row cannot be hydrated', async () => {
    const fixture = createDatabaseFixture();
    const ensureRow = jest.fn(async () => undefined);

    delete fixture.rowMap['row-a'];

    const { result } = renderHook(() => useRowOrdersSelector(), {
      wrapper: createWrapper(fixture, { ensureRow }),
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    });

    act(() => {
      fixture.filters.push([createTextFilter('match')]);
    });

    expect(result.current).toBeUndefined();

    act(() => {
      jest.advanceTimersByTime(250);
    });

    await waitFor(() => {
      expect(ensureRow).toHaveBeenCalledWith('row-a');
      expect(result.current?.map((row) => row.id)).toEqual(['row-b']);
    });
  });

  it('keeps a conditioned view loading while an opened row doc is still hydrating', async () => {
    const fixture = createDatabaseFixture();
    const emptyRowDoc = new Y.Doc() as unknown as YDoc;
    const ensureRow = jest.fn(async () => emptyRowDoc);

    fixture.rowMap['row-a'] = emptyRowDoc;

    const { result } = renderHook(() => useRowOrdersSelector(), {
      wrapper: createWrapper(fixture, { ensureRow }),
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-c', 'row-a', 'row-b']);
    });

    act(() => {
      fixture.filters.push([createTextFilter('match')]);
    });

    expect(result.current).toBeUndefined();

    act(() => {
      jest.advanceTimersByTime(250);
    });

    await waitFor(() => {
      expect(ensureRow).toHaveBeenCalledWith('row-a');
      expect(result.current).toBeUndefined();
    });

    const hydratedRowDoc = createRowDoc('row-a', databaseId, {
      [fieldId]: createCell(FieldType.RichText, 'match first'),
    });

    act(() => {
      Y.applyUpdate(emptyRowDoc, Y.encodeStateAsUpdate(hydratedRowDoc));
      jest.advanceTimersByTime(250);
    });

    await waitFor(() => {
      expect(result.current?.map((row) => row.id)).toEqual(['row-a', 'row-b']);
    });
  });
});

describe('useUpdateAdvancedFilter', () => {
  it('updates a nested condition without replacing the filter tree', () => {
    const fixture = createDatabaseFixture();
    const root = new Y.Map() as YDatabaseFilter;
    const children = new Y.Array<YDatabaseFilter>() as YDatabaseFilters;
    const target = createTextFilter('match', 'filter-id');
    const sibling = createTextFilter('other', 'sibling-filter');

    root.set(YjsDatabaseKey.id, 'root-filter');
    root.set(YjsDatabaseKey.filter_type, FilterType.And);
    children.push([target, sibling]);
    root.set(YjsDatabaseKey.children, children);
    fixture.filters.push([root]);

    const { result } = renderHook(() => useUpdateAdvancedFilter(), {
      wrapper: createWrapper(fixture),
    });

    act(() => {
      result.current({
        filterId: 'filter-id',
        fieldId,
        condition: TextFilterCondition.TextDoesNotContain,
      });
    });

    expect(fixture.filters.get(0)).toBe(root);
    expect(root.get(YjsDatabaseKey.children)).toBe(children);
    expect(target.get(YjsDatabaseKey.condition)).toBe(TextFilterCondition.TextDoesNotContain);
    expect(sibling.get(YjsDatabaseKey.condition)).toBe(TextFilterCondition.TextContains);
  });

  it('preserves a numeric Rollup variant and Desktop tree shape when another predicate changes', () => {
    const fixture = createDatabaseFixture();
    const rollupFieldId = 'rollup-field';
    const rollupField = new Y.Map() as YDatabaseField;

    rollupField.set(YjsDatabaseKey.id, rollupFieldId);
    rollupField.set(YjsDatabaseKey.name, 'Total');
    rollupField.set(YjsDatabaseKey.type, FieldType.Rollup);
    fixture.fields.set(rollupFieldId, rollupField);

    fixture.filters.push([
      {
        id: 'desktop-root',
        filter_type: FilterType.And,
        children: [
          {
            id: 'filter-id',
            field_id: fieldId,
            filter_type: FilterType.Data,
            ty: FieldType.RichText,
            condition: TextFilterCondition.TextContains,
            content: 'match',
          },
          {
            id: 'rollup-filter',
            field_id: rollupFieldId,
            filter_type: FilterType.Data,
            ty: FieldType.Rollup,
            condition: NumberFilterCondition.Equal,
            content: '10',
            rollup_target_ty: FieldType.Number,
          },
        ],
      } as unknown as YDatabaseFilter,
    ]);

    const { result } = renderHook(() => useUpdateAdvancedFilter(), {
      wrapper: createWrapper(fixture),
    });

    act(() => {
      result.current({
        filterId: 'filter-id',
        fieldId,
        condition: TextFilterCondition.TextIs,
      });
    });

    const updated = fixture.filters.toJSON()[0];

    expect(updated.children[0].condition).toBe(TextFilterCondition.TextIs);
    expect(updated.children[1]).toMatchObject({ content: '10', rollup_target_ty: FieldType.Number });
  });

  it('ignores a delayed update targeting a previous field', () => {
    const fixture = createDatabaseFixture();
    const filter = createTextFilter('');

    fixture.filters.push([filter]);

    const { result } = renderHook(() => useUpdateAdvancedFilter(), {
      wrapper: createWrapper(fixture),
    });

    act(() => {
      filter.set(YjsDatabaseKey.field_id, 'replacement-field');
      result.current({
        filterId: 'filter-id',
        fieldId,
        content: 'stale value',
      });
    });

    expect(filter.get(YjsDatabaseKey.field_id)).toBe('replacement-field');
    expect(filter.get(YjsDatabaseKey.content)).toBe('');
  });
});

describe('useAddAdvancedFilterAndRebuild', () => {
  it('persists the numeric Rollup variant and Number default condition', () => {
    const fixture = createDatabaseFixture();
    const rollupFieldId = 'numeric-rollup-field';

    fixture.fields.set(rollupFieldId, createRollupField(rollupFieldId));

    const { result } = renderHook(() => useAddAdvancedFilterAndRebuild(), {
      wrapper: createWrapper(fixture),
    });

    act(() => {
      result.current(rollupFieldId);
    });

    const root = fixture.filters.get(0);
    const children = root.get(YjsDatabaseKey.children) as YDatabaseFilters;
    const rollupFilter = children.get(0);

    expect(rollupFilter.get(YjsDatabaseKey.condition)).toBe(NumberFilterCondition.Equal);
    expect(rollupFilter.get(YjsDatabaseKey.rollup_target_type)).toBe(FieldType.Number);
  });
});

describe('useRowOrdersSelector row search (WP09 §1.2)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  /** The selector under a search query (and optionally a viewer overlay and global filters). */
  function renderSearch(
    fixture: DatabaseFixture,
    initial: { query: string; overlay?: YDatabaseView; extraFilters?: Record<string, unknown>[] }
  ) {
    const state = { ...initial };
    const contextValue: DatabaseContextState = {
      readOnly: false,
      databaseDoc: fixture.databaseDoc,
      databasePageId: fixture.viewId,
      activeViewId: fixture.viewId,
      rowMap: fixture.rowMap,
      workspaceId: 'workspace-id',
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DatabaseContext.Provider value={contextValue}>
        <DatabaseViewOverlayContext.Provider value={state.overlay}>
          <DatabaseExtraFiltersContext.Provider value={state.extraFilters as never}>
            <DatabaseSearchQueryContext.Provider value={state.query}>{children}</DatabaseSearchQueryContext.Provider>
          </DatabaseExtraFiltersContext.Provider>
        </DatabaseViewOverlayContext.Provider>
      </DatabaseContext.Provider>
    );
    const rendered: Array<string[] | undefined> = [];
    const hook = renderHook(
      () => {
        const rows = useRowOrdersSelector();

        rendered.push(rows?.map((row) => row.id));
        return rows;
      },
      { wrapper }
    );

    return {
      ...hook,
      rendered,
      setQuery(query: string) {
        state.query = query;
        hook.rerender();
      },
      ids: () => hook.result.current?.map((row) => row.id),
    };
  }

  it('lists only the rows that match the trimmed, case-insensitive query', async () => {
    const fixture = createDatabaseFixture();
    const search = renderSearch(fixture, { query: '  FIRST ' });

    await waitFor(() => expect(search.ids()).toEqual(['row-a']));
    search.setQuery('');
    await waitFor(() => expect(search.ids()).toEqual(['row-c', 'row-a', 'row-b']));
  });

  it('adds document matches in filtered row order and discards late or failed searches', async () => {
    const fixture = createDatabaseFixture();
    const Wrapper = createWrapper(fixture);
    const search = jest.fn();
    let answer: (ids: Set<string>) => void;

    fixture.filters.push([createTextFilter('match')]);
    search.mockImplementationOnce(() => new Promise<Set<string>>((resolve) => (answer = resolve)));
    const { result } = renderHook(
      () => ({ ...useDatabaseSearch(), ids: useRowOrdersSelector()?.map((row) => row.id) }),
      {
        wrapper: ({ children }) => (
          <Wrapper>
            <DatabaseSearchProvider activeViewId={fixture.viewId} applyToRows searchRowDocuments={search}>
              {children}
            </DatabaseSearchProvider>
          </Wrapper>
        ),
      }
    );

    expect(search).not.toHaveBeenCalled();
    act(() => result.current.setQuery('second'));
    await waitFor(() => expect(result.current.ids).toEqual(['row-b']));
    expect(result.current.searchingDocuments).toBe(true);
    act(() => answer(new Set(['row-c', 'row-a', 'unknown'])));
    await waitFor(() => expect(result.current.ids).toEqual(['row-a', 'row-b']));
    expect(result.current.searchingDocuments).toBe(false);

    search.mockImplementationOnce(() => new Promise<Set<string>>((resolve) => (answer = resolve)));
    act(() => result.current.setQuery('previous'));
    const signal = search.mock.calls[1][1] as AbortSignal;

    search.mockRejectedValueOnce(new Error('offline'));
    act(() => result.current.setQuery('first'));
    await waitFor(() => expect(result.current.searchingDocuments).toBe(false));
    expect(signal.aborted).toBe(true);
    await act(async () => answer(new Set(['row-b'])));
    await waitFor(() => expect(result.current.ids).toEqual(['row-a']));
    act(() => result.current.clearSearch());
    await waitFor(() => expect(result.current.ids).toEqual(['row-a', 'row-b']));
    expect(search).toHaveBeenCalledTimes(3);
  });

  it.each([FieldType.Person, FieldType.CreatedBy, FieldType.LastEditedBy])(
    'loads names on demand and matches member names for field type %s',
    async (fieldType) => {
      const fixture = createDatabaseFixture();
      const personField = new Y.Map() as YDatabaseField;
      const member = { uid: '123', person_id: 'person-uuid', name: 'Alice', email: 'alice@example.com' } as MentionablePerson;
      const users = jest.spyOn(mentionableUsers, 'useMentionableUsersWithAutoFetch').mockReturnValue({
        users: [],
        usersByUid: new Map(),
        loading: false,
      });

      personField.set(YjsDatabaseKey.id, 'person');
      personField.set(YjsDatabaseKey.name, 'Person');
      personField.set(YjsDatabaseKey.type, fieldType);
      fixture.fields.set('person', personField);
      if (fieldType === FieldType.Person) {
        // Modern Person cells store workspace UUIDs, with no legacy type-option names.
        fixture.rowMap['row-a'] = createRowDoc('row-a', databaseId, {
          person: createCell(FieldType.Person, JSON.stringify([member.person_id])),
        });
      } else {
        const row = fixture.rowMap['row-a'].getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;

        row.set(fieldType === FieldType.CreatedBy ? YjsDatabaseKey.created_by : YjsDatabaseKey.last_edited_by, member.uid);
      }

      const search = renderSearch(fixture, { query: '' });

      await waitFor(() => expect(search.ids()).toEqual(['row-c', 'row-a', 'row-b']));
      expect(users).toHaveBeenLastCalledWith(false);
      search.setQuery('alice');
      expect(users).toHaveBeenLastCalledWith(true);
      // The request completes after the search starts; its new names recompute the rows.
      users.mockReturnValue({ users: [member], usersByUid: new Map([['123', member]]), loading: false });
      search.rerender();
      await waitFor(() => expect(search.ids()).toEqual(['row-a']));

      search.setQuery('');
      await waitFor(() => expect(search.ids()).toEqual(['row-c', 'row-a', 'row-b']));
      expect(users).toHaveBeenLastCalledWith(false);
    }
  );

  it.each([RollupDisplayMode.OriginalList, RollupDisplayMode.UniqueList])(
    'loads names for an attribution rollup without a direct author field (mode %s)',
    async (mode) => {
      const fixture = createDatabaseFixture();
      const rollup = createRollupField('authors');

      fixture.fields.set('authors', rollup);
      rollup.get(YjsDatabaseKey.type_option)?.get(String(FieldType.Rollup))?.set(YjsDatabaseKey.show_as, mode);
      const member = { uid: '101', name: 'Alice' } as MentionablePerson;
      const users = jest.spyOn(mentionableUsers, 'useMentionableUsersWithAutoFetch').mockReturnValue({
        users: [],
        usersByUid: new Map(),
        loading: false,
      });

      jest.spyOn(rollupCache, 'readRollupCellSync').mockImplementation(({ rowId }) =>
        rowId === 'row-a'
          ? { value: '101, 9007199254740991', list: ['101', '9007199254740991'], targetFieldType: FieldType.CreatedBy }
          : { value: '' }
      );
      const search = renderSearch(fixture, { query: 'Alice, AppFlowy Automation' });

      expect(users).toHaveBeenLastCalledWith(true);
      await waitFor(() => expect(search.ids()).toEqual([]));
      users.mockReturnValue({ users: [member], usersByUid: new Map([['101', member]]), loading: false });
      search.rerender();
      await waitFor(() => expect(search.ids()).toEqual(['row-a']));
    }
  );

  it('does not request member names when the search has no visible person fields', async () => {
    const fixture = createDatabaseFixture();
    const users = jest.spyOn(mentionableUsers, 'useMentionableUsersWithAutoFetch').mockReturnValue({
      users: [],
      usersByUid: new Map(),
      loading: false,
    });
    const search = renderSearch(fixture, { query: 'first' });

    await waitFor(() => expect(search.ids()).toEqual(['row-a']));
    expect(users).toHaveBeenLastCalledWith(false);

    act(() => {
      const personField = new Y.Map() as YDatabaseField;
      const settings = new Y.Map();
      const personSettings = new Y.Map();

      personField.set(YjsDatabaseKey.id, 'person');
      personField.set(YjsDatabaseKey.type, FieldType.Person);
      personSettings.set(YjsDatabaseKey.visibility, FieldVisibility.AlwaysHidden);
      settings.set('person', personSettings);
      fixture.view.set(YjsDatabaseKey.field_settings, settings as never);
      fixture.fields.set('person', personField);
    });

    expect(users).toHaveBeenLastCalledWith(false);
    expect(search.ids()).toEqual(['row-a']);
  });

  it('ANDs the search with the view filters', async () => {
    const fixture = createDatabaseFixture();

    fixture.filters.push([createTextFilter('match')]);
    const search = renderSearch(fixture, { query: 'second' });

    await waitFor(() => expect(search.ids()).toEqual(['row-b']));
    search.setQuery('skip');
    await waitFor(() => expect(search.ids()).toEqual([]));
  });

  it("ANDs the search with a viewer's private overlay filters", async () => {
    const fixture = createDatabaseFixture();
    const overlay = createViewConditionsOverlay(fixture.view);

    (overlay.view.get(YjsDatabaseKey.filters) as Y.Array<unknown>).push([createTextFilter('second', 'private')]);
    const search = renderSearch(fixture, { query: 'match', overlay: overlay.view });

    await waitFor(() => expect(search.ids()).toEqual(['row-b']));
    // The shared view itself has no filter: the overlay holds it.
    expect(fixture.filters.length).toBe(0);
    overlay.destroy();
  });

  it('ANDs the search with the dashboard global filters', async () => {
    const fixture = createDatabaseFixture();
    const search = renderSearch(fixture, {
      query: 'match',
      extraFilters: [
        {
          id: 'gf-first',
          filter_type: FilterType.Data,
          field_id: fieldId,
          ty: FieldType.RichText,
          condition: TextFilterCondition.TextContains,
          content: 'first',
        },
      ],
    });

    await waitFor(() => expect(search.ids()).toEqual(['row-a']));
  });

  it('keeps the sorted order of the matching rows', async () => {
    const fixture = createDatabaseFixture();
    const sort = new Y.Map() as YDatabaseSort;

    sort.set(YjsDatabaseKey.id, 'sort-desc');
    sort.set(YjsDatabaseKey.field_id, fieldId);
    sort.set(YjsDatabaseKey.condition, SortCondition.Descending);
    fixture.sorts.push([sort]);
    const search = renderSearch(fixture, { query: 'match' });

    await waitFor(() => expect(search.ids()).toEqual(['row-b', 'row-a']));
  });

  it('keeps the previous rows for the render that brings a new query, never the loading state', async () => {
    const fixture = createDatabaseFixture();
    const search = renderSearch(fixture, { query: 'match' });

    await waitFor(() => expect(search.ids()).toEqual(['row-a', 'row-b']));
    const before = search.rendered.length;

    search.setQuery('second');
    await waitFor(() => expect(search.ids()).toEqual(['row-b']));
    search.setQuery('');
    await waitFor(() => expect(search.ids()).toEqual(['row-c', 'row-a', 'row-b']));
    expect(search.rendered.slice(before)).not.toContain(undefined);
  });
});
