import { act, renderHook, waitFor } from '@testing-library/react';
import type React from 'react';
import * as Y from 'yjs';

import {
  DatabaseContext,
  DatabaseContextState,
  FieldType,
  useCalendarEventsSelector,
  useCellSelector,
  useFieldCellsSelector,
  useRowPrimaryContentSelector,
  useSelectFieldOptions,
} from '@/application/database-yjs';
import {
  YDatabase,
  YDatabaseField,
  YDatabaseFields,
  YDatabaseRowOrders,
  YDatabaseSorts,
  YDatabaseView,
  YDatabaseViews,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';
import { AFConfigContext } from '@/components/main/app.hooks';

import { createRowDoc } from './test-helpers';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));

const databaseId = 'database-id';
const viewId = 'view-id';
const rowId = 'row-id';
const fieldId = 'field-id';

function createFixture() {
  const databaseDoc = new Y.Doc({ guid: databaseId }) as YDoc;
  const sharedRoot = databaseDoc.getMap(YjsEditorKey.data_section);
  const database = new Y.Map() as YDatabase;
  const fields = new Y.Map<YDatabaseField>() as YDatabaseFields;
  const views = new Y.Map<YDatabaseView>() as YDatabaseViews;
  const view = new Y.Map() as YDatabaseView;
  const rowOrders = new Y.Array<{ id: string; height: number }>() as YDatabaseRowOrders;
  const field = new Y.Map() as YDatabaseField;
  const typeOptions = new Y.Map();
  const multiSelectOption = new Y.Map();

  field.set(YjsDatabaseKey.id, fieldId);
  field.set(YjsDatabaseKey.name, 'Measurements');
  field.set(YjsDatabaseKey.type, FieldType.MultiSelect);
  field.set(YjsDatabaseKey.is_primary, true);
  multiSelectOption.set(
    YjsDatabaseKey.content,
    JSON.stringify({
      options: [
        { id: 'option-a', name: 'Alpha', color: 'Purple' },
        { id: 'option-b', name: 'Beta', color: 'Pink' },
      ],
    })
  );
  typeOptions.set(String(FieldType.MultiSelect), multiSelectOption);
  field.set(YjsDatabaseKey.type_option, typeOptions);

  rowOrders.push([{ id: rowId, height: 44 }]);
  view.set(YjsDatabaseKey.row_orders, rowOrders);
  view.set(YjsDatabaseKey.filters, new Y.Array());
  view.set(YjsDatabaseKey.sorts, new Y.Array() as YDatabaseSorts);
  fields.set(fieldId, field);
  views.set(viewId, view);
  database.set(YjsDatabaseKey.id, databaseId);
  database.set(YjsDatabaseKey.fields, fields);
  database.set(YjsDatabaseKey.views, views);
  sharedRoot.set(YjsEditorKey.database, database);

  const rowDoc = createRowDoc(rowId, databaseId, {
    [fieldId]: { fieldType: FieldType.MultiSelect, data: 'option-a,option-b' },
  });
  const contextValue = {
    readOnly: false,
    databaseDoc,
    databasePageId: viewId,
    activeViewId: viewId,
    rowMap: { [rowId]: rowDoc },
    workspaceId: 'workspace-id',
  } as DatabaseContextState;
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>
  );

  return { field, rowDoc, wrapper };
}

function createCalendarFixture({ rowDocLoaded = true, date = '2025-01-02', storedType = FieldType.RichText } = {}) {
  const calendarFieldId = 'calendar-field-id';
  const primaryFieldId = 'primary-field-id';
  const databaseDoc = new Y.Doc({ guid: databaseId }) as YDoc;
  const sharedRoot = databaseDoc.getMap(YjsEditorKey.data_section);
  const database = new Y.Map() as YDatabase;
  const fields = new Y.Map<YDatabaseField>() as YDatabaseFields;
  const views = new Y.Map<YDatabaseView>() as YDatabaseViews;
  const view = new Y.Map() as YDatabaseView;
  const rowOrders = new Y.Array<{ id: string; height: number }>() as YDatabaseRowOrders;
  const layoutSettings = new Y.Map();
  const calendarSettings = new Y.Map();
  const calendarField = new Y.Map() as YDatabaseField;
  const primaryField = new Y.Map() as YDatabaseField;
  const primaryTypeOptions = new Y.Map();
  const primaryMultiSelectOption = new Y.Map();

  calendarField.set(YjsDatabaseKey.id, calendarFieldId);
  calendarField.set(YjsDatabaseKey.name, 'Date');
  calendarField.set(YjsDatabaseKey.type, FieldType.DateTime);

  primaryField.set(YjsDatabaseKey.id, primaryFieldId);
  primaryField.set(YjsDatabaseKey.name, 'Name');
  primaryField.set(YjsDatabaseKey.type, FieldType.RichText);
  primaryField.set(YjsDatabaseKey.is_primary, true);
  primaryMultiSelectOption.set(
    YjsDatabaseKey.content,
    JSON.stringify({ options: [{ id: 'title-option', name: 'Experiment Alpha', color: 'Purple' }] })
  );
  primaryTypeOptions.set(String(FieldType.MultiSelect), primaryMultiSelectOption);
  primaryField.set(YjsDatabaseKey.type_option, primaryTypeOptions);

  calendarSettings.set(YjsDatabaseKey.field_id, calendarFieldId);
  layoutSettings.set('2', calendarSettings);
  rowOrders.push([{ id: rowId, height: 44 }]);
  view.set(YjsDatabaseKey.row_orders, rowOrders);
  view.set(YjsDatabaseKey.filters, new Y.Array());
  view.set(YjsDatabaseKey.sorts, new Y.Array() as YDatabaseSorts);
  view.set(YjsDatabaseKey.layout_settings, layoutSettings);
  fields.set(calendarFieldId, calendarField);
  fields.set(primaryFieldId, primaryField);
  views.set(viewId, view);
  database.set(YjsDatabaseKey.id, databaseId);
  database.set(YjsDatabaseKey.fields, fields);
  database.set(YjsDatabaseKey.views, views);
  sharedRoot.set(YjsEditorKey.database, database);

  const rowDoc = createRowDoc(rowId, databaseId, {
    [calendarFieldId]: { fieldType: storedType, data: date },
    [primaryFieldId]: { fieldType: FieldType.MultiSelect, data: 'title-option' },
  });
  const contextValue = {
    readOnly: false,
    databaseDoc,
    databasePageId: viewId,
    activeViewId: viewId,
    // A row document still on its way is asked for (`ensureRow`) and waited for.
    rowMap: rowDocLoaded ? { [rowId]: rowDoc } : {},
    ensureRow: jest.fn(() => new Promise<void>(() => undefined)),
    workspaceId: 'workspace-id',
  } as unknown as DatabaseContextState & { ensureRow: jest.Mock; rowMap: Record<string, YDoc> };
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AFConfigContext.Provider
      value={{
        isAuthenticated: false,
        updateCurrentUser: async () => undefined,
        openLoginModal: () => undefined,
      }}
    >
      <DatabaseContext.Provider value={{ ...contextValue }}>{children}</DatabaseContext.Provider>
    </AFConfigContext.Provider>
  );

  return { calendarField, contextValue, rowDoc, wrapper };
}

describe('field-schema-aware selectors', () => {
  it('refreshes an open multi-select cell and aggregate when only a remote row flag changes', async () => {
    const { rowDoc, wrapper } = createFixture();
    const row = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row);
    const cell = row.get(YjsDatabaseKey.cells).get(fieldId);

    cell.set('_ms_data', 'option-a,option-b');
    const { result } = renderHook(
      () => ({
        value: useCellSelector({ rowId, fieldId })?.data,
        cells: useFieldCellsSelector(fieldId).cells,
      }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.value).toBe('option-a,option-b'));
    const remote = new Y.Doc();

    Y.applyUpdate(remote, Y.encodeStateAsUpdate(rowDoc));
    const peer = remote.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as Y.Map<unknown>;

    peer.set('ms1:["field-id","option-a"]', false);
    act(() => Y.applyUpdate(rowDoc, Y.encodeStateAsUpdate(remote)));
    await waitFor(() => {
      expect(result.current.value).toBe('option-b');
      expect(result.current.cells?.get(rowId)).toBe('option-b');
    });
    expect(cell.get(YjsDatabaseKey.data)).toBe('option-a,option-b');
  });

  it('gives a Person property no options, although its settings are stored under the same key', () => {
    const { field, wrapper } = createFixture();
    const { result } = renderHook(() => useSelectFieldOptions(fieldId), { wrapper });

    expect(result.current.map(({ name }) => name)).toEqual(['Alpha', 'Beta']);
    act(() => {
      const person = new Y.Map();

      person.set(YjsDatabaseKey.content, '{"is_single_select":false,"persons":[]}');
      field.get(YjsDatabaseKey.type_option)?.set(String(FieldType.Person), person as never);
      field.set(YjsDatabaseKey.type, FieldType.Person);
    });
    expect(result.current).toEqual([]);
  });

  it('recomputes aggregate and primary content without rewriting the stored cell', async () => {
    const { field, rowDoc, wrapper } = createFixture();
    const { result } = renderHook(
      () => ({
        cells: useFieldCellsSelector(fieldId).cells,
        primaryContent: useRowPrimaryContentSelector(rowDoc, fieldId),
      }),
      { wrapper }
    );

    await waitFor(() => {
      expect(result.current.cells?.get(rowId)).toBe('option-a,option-b');
      expect(result.current.primaryContent).toBe('Alpha,Beta');
    });

    act(() => {
      field.set(YjsDatabaseKey.type, FieldType.RichText);
    });

    await waitFor(() => {
      expect(result.current.cells?.get(rowId)).toBe('Alpha,Beta');
      expect(result.current.primaryContent).toBe('Alpha,Beta');
    });
  });

  it('keeps a dated event visible even when the row has no timestamps', async () => {
    const { rowDoc, wrapper } = createCalendarFixture();
    const row = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as Y.Map<unknown>;

    row.delete(YjsDatabaseKey.created_at);
    row.delete(YjsDatabaseKey.last_modified);
    const before = Y.encodeStateAsUpdate(rowDoc);
    const { result } = renderHook(() => useCalendarEventsSelector(), { wrapper });

    await waitFor(() => expect(result.current.events[0]?.start).toEqual(new Date('2025-01-02T00:00:00')));
    expect(result.current.emptyEvents).toEqual([]);
    expect(Y.encodeStateAsUpdate(rowDoc)).toEqual(before);
  });

  it.each([
    [FieldType.CreatedTime, YjsDatabaseKey.created_at],
    [FieldType.LastEditedTime, YjsDatabaseKey.last_modified],
  ] as const)('keeps an event undated until its %s timestamp arrives', async (fieldType, key) => {
    const { calendarField, rowDoc, wrapper } = createCalendarFixture();
    const row = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as Y.Map<unknown>;

    calendarField.set(YjsDatabaseKey.type, fieldType);
    row.delete(key);
    const { result } = renderHook(() => useCalendarEventsSelector(), { wrapper });

    await waitFor(() => expect(result.current.emptyEvents[0]?.rowId).toBe(rowId));
    expect(result.current.events).toEqual([]);
    act(() => {
      row.set(key, 1735776000);
    });
    await waitFor(() => expect(result.current.events[0]?.start).toEqual(new Date(1735776000000)));
    expect(result.current.emptyEvents).toEqual([]);
  });

  it('says the calendar loads while a row document has not arrived, and settles once it has', async () => {
    const { contextValue, rowDoc, wrapper } = createCalendarFixture({ rowDocLoaded: false });
    const { result, rerender } = renderHook(() => useCalendarEventsSelector(), { wrapper });

    // The row is known from the view but cannot be placed: not "No date", loading.
    await waitFor(() => {
      expect(result.current.loading).toBe(true);
    });
    expect(result.current.events).toEqual([]);
    expect(contextValue.ensureRow).toHaveBeenCalledWith(rowId);

    contextValue.rowMap = { [rowId]: rowDoc };
    rerender();

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.events).toHaveLength(1);
    });
  });

  it('retries a failed calendar read without showing a phantom undated row', async () => {
    const { contextValue, rowDoc, wrapper } = createCalendarFixture({ rowDocLoaded: false });

    contextValue.ensureRow.mockRejectedValueOnce(new Error('offline'));
    const { result, rerender } = renderHook(() => useCalendarEventsSelector(), { wrapper });

    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current.emptyEvents).toEqual([]);
    expect(result.current.loading).toBe(false);
    act(() => result.current.retry());
    expect(result.current.loading).toBe(true);
    expect(contextValue.ensureRow).toHaveBeenCalledTimes(2);
    contextValue.rowMap = { [rowId]: rowDoc };
    rerender();
    await waitFor(() => expect(result.current.events).toHaveLength(1));
    expect(result.current.failed).toBe(false);
    expect(result.current.emptyEvents).toEqual([]);
  });

  it.each(['2025-03-09', 'Nov 2, 2025', '1999-12-31'])(
    'keeps the wall date of a converted date-only value (%s) without rewriting the row',
    async (date) => {
      const { wrapper, rowDoc } = createCalendarFixture({ date });
      const before = Y.encodeStateAsUpdate(rowDoc);
      const { result } = renderHook(() => useCalendarEventsSelector(), { wrapper });
      const expected = new Date(date.includes('-') ? date + 'T00:00:00' : date);

      await waitFor(() => expect(result.current.events[0]?.start).toEqual(expected));
      expect(Y.encodeStateAsUpdate(rowDoc)).toEqual(before);
    }
  );

  it.each([
    [FieldType.RichText, '2025-01-02 00:00:00'],
    [FieldType.RichText, '1735776000'],
    [FieldType.DateTime, '1735776000'],
  ] as const)('keeps an explicit instant from field %s with value %s', async (storedType, date) => {
    const { wrapper } = createCalendarFixture({ date, storedType });
    const { result } = renderHook(() => useCalendarEventsSelector(), { wrapper });

    await waitFor(() => expect(result.current.events[0]?.start?.getTime()).toBe(1735776000000));
  });

  it('recomputes lazy calendar values and clears stale events for an incompatible target type', async () => {
    const { calendarField, wrapper } = createCalendarFixture();
    const { result } = renderHook(() => useCalendarEventsSelector(), { wrapper });

    await waitFor(() => {
      expect(result.current.loading).toBe(false);
      expect(result.current.events).toHaveLength(1);
      expect(result.current.events[0]?.title).toBe('Experiment Alpha');
      expect(result.current.events[0]?.start?.getFullYear()).toBe(2025);
      expect(result.current.events[0]?.start?.getMonth()).toBe(0);
      expect(result.current.events[0]?.start?.getDate()).toBe(2);
    });

    act(() => {
      calendarField.set(YjsDatabaseKey.type, FieldType.RichText);
    });

    await waitFor(() => {
      expect(result.current.events).toEqual([]);
      expect(result.current.emptyEvents).toEqual([]);
    });
  });
});
