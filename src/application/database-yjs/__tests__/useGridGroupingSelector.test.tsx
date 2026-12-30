import { act, renderHook, waitFor } from '@testing-library/react';
import { StrictMode, type ReactNode, useLayoutEffect, useState } from 'react';
import * as Y from 'yjs';

import {
  DatabaseContext,
  DatabaseContextState,
  DateGroupCondition,
  FieldType,
  CheckboxFilterCondition,
  FilterType,
  SortCondition,
  TextFilterCondition,
  useCreateDatabaseSelectGroupDispatch,
  useDatabaseGroupingSelector,
  useGroupByFieldDispatch,
  useGridGroupingSelector,
  useListGroupingSelector,
  useTimelineGroupingSelector,
  useToggleDatabaseHideEmptyGroups,
  useUpdateCellDispatch,
  useUpdateDateGroupConditionDispatch,
  useUpdateGroupContentDispatch,
  useUpdateNumberGroupConfigurationDispatch,
} from '@/application/database-yjs';
import { createYDatabaseGroupColumn } from '@/application/database-yjs/group-column';
import { DatabaseHistoryRowStore } from '@/application/database-yjs/history-row-store';
import { defaultNumberGroupConfiguration, NumberGroupMode, parseNumberGroupConfiguration } from '@/application/database-yjs/number-grouping';
import {
  DatabaseViewLayout,
  YDatabase,
  YDatabaseCell,
  YDatabaseField,
  YDatabaseFields,
  YDatabaseFilter,
  YDatabaseFilters,
  YDatabaseGroup,
  YDatabaseGroupColumns,
  YDatabaseGroups,
  YDatabaseLayoutSettings,
  YDatabaseRow,
  YDatabaseRowOrders,
  YDatabaseSort,
  YDatabaseSorts,
  YDatabaseView,
  YDatabaseViews,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';
import { useSyncGridGroupingMetadata } from '@/components/database/grid/GridGroupingContext';

import { createCell, createRowDoc } from './test-helpers';


jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));

function createGridGroupingFixture({
  fieldType = FieldType.RichText,
  rowAValue = 'A',
  rowBValue = 'B',
}: {
  fieldType?: FieldType;
  rowAValue?: string;
  rowBValue?: string;
} = {}) {
  const databaseId = 'grid-grouping-database';
  const viewId = 'grid-view';
  const fieldId = 'name';
  const otherFieldId = 'notes';
  const databaseDoc = new Y.Doc({ guid: databaseId }) as YDoc;
  const database = new Y.Map() as YDatabase;
  const fields = new Y.Map<YDatabaseField>() as YDatabaseFields;
  const field = new Y.Map() as YDatabaseField;
  const otherField = new Y.Map() as YDatabaseField;
  const views = new Y.Map<YDatabaseView>() as YDatabaseViews;
  const view = new Y.Map() as YDatabaseView;
  const rowOrders = new Y.Array<{ id: string; height: number }>() as YDatabaseRowOrders;
  const groups = new Y.Array<YDatabaseGroup>() as YDatabaseGroups;
  const filters = new Y.Array<YDatabaseFilter>() as YDatabaseFilters;
  const sorts = new Y.Array<YDatabaseSort>() as YDatabaseSorts;
  const group = new Y.Map() as YDatabaseGroup;
  const columns = new Y.Array() as YDatabaseGroupColumns;
  const layoutSettings = new Y.Map() as YDatabaseLayoutSettings;
  const gridLayoutSetting = new Y.Map();

  field.set(YjsDatabaseKey.id, fieldId);
  field.set(YjsDatabaseKey.name, 'Name');
  field.set(YjsDatabaseKey.type, fieldType);
  otherField.set(YjsDatabaseKey.id, otherFieldId);
  otherField.set(YjsDatabaseKey.name, 'Notes');
  otherField.set(YjsDatabaseKey.type, FieldType.RichText);
  fields.set(fieldId, field);
  fields.set(otherFieldId, otherField);

  columns.push([createYDatabaseGroupColumn({ id: fieldId })]);
  group.set(YjsDatabaseKey.id, 'group-config');
  group.set(YjsDatabaseKey.field_id, fieldId);
  group.set(YjsDatabaseKey.type, fieldType);
  group.set(YjsDatabaseKey.content, '');
  group.set(YjsDatabaseKey.groups, columns);
  groups.push([group]);

  rowOrders.push([
    { id: 'row-a', height: 36 },
    { id: 'row-b', height: 36 },
  ]);
  gridLayoutSetting.set(YjsDatabaseKey.hide_empty_groups, true);
  layoutSettings.set('0', gridLayoutSetting);
  view.set(YjsDatabaseKey.id, viewId);
  view.set(YjsDatabaseKey.layout, DatabaseViewLayout.Grid);
  view.set(YjsDatabaseKey.row_orders, rowOrders);
  view.set(YjsDatabaseKey.filters, filters);
  view.set(YjsDatabaseKey.sorts, sorts);
  view.set(YjsDatabaseKey.groups, groups);
  view.set(YjsDatabaseKey.layout_settings, layoutSettings);
  views.set(viewId, view);

  database.set(YjsDatabaseKey.id, databaseId);
  database.set(YjsDatabaseKey.fields, fields);
  database.set(YjsDatabaseKey.views, views);
  databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);

  const rowA = createRowDoc('row-a', databaseId, {
    [fieldId]: createCell(fieldType, rowAValue),
    [otherFieldId]: createCell(FieldType.RichText, 'before'),
  });
  const rowB = createRowDoc('row-b', databaseId, {
    [fieldId]: createCell(fieldType, rowBValue),
    [otherFieldId]: createCell(FieldType.RichText, 'before'),
  });
  const contextValue: DatabaseContextState = {
    activeViewId: viewId,
    blobPrefetchComplete: true,
    databaseDoc,
    databasePageId: viewId,
    readOnly: false,
    rowMap: { 'row-a': rowA, 'row-b': rowB },
    seedsReady: true,
    workspaceId: 'workspace-id',
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>
  );
  const updateCell = (rowDoc: YDoc, targetFieldId: string, value: string) => {
    const row = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;

    row.get(YjsDatabaseKey.cells).get(targetFieldId)?.set(YjsDatabaseKey.data, value);
  };

  const setCell = (rowDoc: YDoc, targetFieldId: string, value: string) => {
    const row = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;
    const cell = new Y.Map() as YDatabaseCell;

    cell.set(YjsDatabaseKey.field_type, targetFieldId === fieldId ? fieldType : FieldType.RichText);
    cell.set(YjsDatabaseKey.data, value);
    row.get(YjsDatabaseKey.cells).set(targetFieldId, cell);
  };

  const deleteCell = (rowDoc: YDoc, targetFieldId: string) => {
    const row = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;

    row.get(YjsDatabaseKey.cells).delete(targetFieldId);
  };

  return {
    columns,
    contextValue,
    databaseDoc,
    fieldId,
    filters,
    group,
    groups,
    gridLayoutSetting,
    otherField,
    otherFieldId,
    rowA,
    rowB,
    rowOrders,
    sorts,
    setCell,
    deleteCell,
    updateCell,
    view,
    wrapper,
  };
}

test('timeline grouping keeps over 1000 rows and updates their order after settings and sort changes', async () => {
  const fixture = createGridGroupingFixture({ rowAValue: 'A', rowBValue: 'A' });

  fixture.view.set(YjsDatabaseKey.layout, DatabaseViewLayout.Timeline);
  fixture.updateCell(fixture.rowA, fixture.otherFieldId, '0000');
  fixture.updateCell(fixture.rowB, fixture.otherFieldId, '0001');
  const extraRows = Array.from({ length: 1203 }, (_, index) => {
    const id = `row-${index + 2}`;
    const doc = createRowDoc(id, 'grid-grouping-database', {
      [fixture.fieldId]: createCell(FieldType.RichText, 'A'),
      [fixture.otherFieldId]: createCell(FieldType.RichText, String(index + 2).padStart(4, '0')),
    });

    fixture.contextValue.rowMap![id] = doc;
    return { id, doc };
  });

  fixture.rowOrders.push(extraRows.map(({ id }) => ({ id, height: 36 })));
  const { result, unmount } = renderHook(useTimelineGroupingSelector, { wrapper: fixture.wrapper });

  await waitFor(() => expect(result.current.visibleGroups[0].rows).toHaveLength(1205));

  act(() => {
    const settings = new Y.Map();

    settings.set(YjsDatabaseKey.hide_empty_groups, true);
    fixture.view.get(YjsDatabaseKey.layout_settings).set('8', settings);
  });
  expect(result.current.visibleGroups[0].rows).toHaveLength(1205);
  const sort = new Y.Map() as YDatabaseSort;

  sort.set(YjsDatabaseKey.id, 'timeline-sort');
  sort.set(YjsDatabaseKey.field_id, fixture.otherFieldId);
  sort.set(YjsDatabaseKey.condition, SortCondition.Descending);
  act(() => fixture.sorts.push([sort]));
  await waitFor(() => {
    expect(result.current.visibleGroups[0].rows).toHaveLength(1205);
    expect(result.current.visibleGroups[0].rows[0].id).toBe('row-1204');
  });
  unmount();
  extraRows.forEach(({ doc }) => doc.destroy());
  fixture.rowA.destroy();
  fixture.rowB.destroy();
  fixture.databaseDoc.destroy();
});

describe('useGridGroupingSelector refresh behavior', () => {
  const useGroupingWithMetadataSync = () => {
    const grouping = useGridGroupingSelector();

    useSyncGridGroupingMetadata(grouping);
    return grouping;
  };

  it('starts new numeric grouping in Range and preserves settings and column metadata on reselection', async () => {
    const fixture = createGridGroupingFixture({ fieldType: FieldType.Number, rowAValue: '10', rowBValue: '100' });

    fixture.groups.delete(0, fixture.groups.length);
    fixture.gridLayoutSetting.set(YjsDatabaseKey.hide_empty_groups, false);
    const { result, unmount } = renderHook(() => ({
      grouping: useGroupingWithMetadataSync(),
      groupBy: useGroupByFieldDispatch(),
      update: useUpdateNumberGroupConfigurationDispatch(),
    }), { wrapper: fixture.wrapper });

    act(() => result.current.groupBy(fixture.fieldId));
    await waitFor(() => expect(result.current.grouping.visibleGroups).toHaveLength(13));
    expect(parseNumberGroupConfiguration(result.current.grouping.content).mode).toBe(NumberGroupMode.Range);
    const group = fixture.groups.get(0);
    const columns = group.get(YjsDatabaseKey.groups);
    const final = columns.toArray().find((column) => column.get(YjsDatabaseKey.id) === 'number_interval_closed_90_100')!;

    act(() => {
      final.set(YjsDatabaseKey.visible, false);
      final.set(YjsDatabaseKey.group_color, 'appflowy_tint5');
      group.get(YjsDatabaseKey.collapsed_group_ids).push(['number_interval_closed_90_100']);
      result.current.groupBy(fixture.fieldId);
      result.current.update({ ...defaultNumberGroupConfiguration(NumberGroupMode.Range), range_start: '-0.0', sort_descending: true });
    });
    await waitFor(() => expect(result.current.grouping.activeGroupIds.slice(0, 3))
      .toEqual(['name', 'number_above_100', 'number_interval_closed_90_100']));
    expect(fixture.groups.get(0)).toBe(group);
    expect(result.current.grouping.groups.find(({ id }) => id === 'number_interval_closed_90_100'))
      .toMatchObject({ hidden: true, collapsed: true });
    const canonicalColumns = columns.toArray();

    act(() => result.current.update(parseNumberGroupConfiguration(result.current.grouping.content)));
    expect(columns.toArray()).toEqual(canonicalColumns);
    expect(columns.toJSON()).toContainEqual({ id: 'number_interval_closed_90_100', visible: false, group_color: 'appflowy_tint5' });
    unmount();
    fixture.rowA.destroy(); fixture.rowB.destroy(); fixture.databaseDoc.destroy();
  });

  it('switches numeric modes atomically and never shows stale exact headers after editing', async () => {
    const fixture = createGridGroupingFixture({ fieldType: FieldType.Number, rowAValue: '1', rowBValue: '2' });
    const { result, unmount } = renderHook(() => ({
      grouping: useGroupingWithMetadataSync(), update: useUpdateNumberGroupConfigurationDispatch(),
    }), { wrapper: fixture.wrapper });

    act(() => result.current.update(defaultNumberGroupConfiguration(NumberGroupMode.Exact)));
    await waitFor(() => expect(result.current.grouping.visibleGroups.map(({ id }) => id)).toEqual(['number_value_1', 'number_value_2']));
    act(() => fixture.updateCell(fixture.rowA, fixture.fieldId, '2.0'));
    await waitFor(() => expect(result.current.grouping.visibleGroups.map(({ id }) => id)).toEqual(['number_value_2']));
    act(() => { fixture.gridLayoutSetting.set(YjsDatabaseKey.hide_empty_groups, false); });
    await waitFor(() => expect(result.current.grouping.visibleGroups.map(({ id }) => id)).toEqual(['name', 'number_value_2']));
    act(() => result.current.update({ ...defaultNumberGroupConfiguration(NumberGroupMode.Range), range_start: '-0.5', range_end: '0.6', range_interval: '0.5' }));
    await waitFor(() => expect(result.current.grouping.visibleGroups).toHaveLength(6));
    expect(fixture.columns.toJSON().some(({ id }: { id: string }) => id.startsWith('number_value'))).toBe(false);
    expect(result.current.grouping.groups.find(({ id }) => id === 'number_above_0.6')?.rows).toHaveLength(2);
    const before = fixture.group.toJSON();

    expect(() => result.current.update({ ...defaultNumberGroupConfiguration(NumberGroupMode.Range), range_interval: '0' })).toThrow(RangeError);
    expect(fixture.group.toJSON()).toEqual(before);
    unmount();
    const reopened = renderHook(useGroupingWithMetadataSync, { wrapper: fixture.wrapper });

    await waitFor(() => expect(reopened.result.current.visibleGroups).toHaveLength(6));
    expect(parseNumberGroupConfiguration(reopened.result.current.content).range_interval).toBe('0.5');
    reopened.unmount();
    fixture.rowA.destroy(); fixture.rowB.destroy(); fixture.databaseDoc.destroy();
  });

  it('preserves unhydrated valid numeric group metadata while discarding IDs from another mode', async () => {
    const fixture = createGridGroupingFixture({ fieldType: FieldType.Number, rowAValue: '2', rowBValue: '10' });

    fixture.group.set(YjsDatabaseKey.content, JSON.stringify({ ...defaultNumberGroupConfiguration(NumberGroupMode.Exact), sort_descending: true }));
    fixture.columns.push([
      createYDatabaseGroupColumn({ id: 'number_value_9007199254740993', visible: false, groupColor: 'appflowy_tint5' }),
      createYDatabaseGroupColumn({ id: 'number_range_0_100' }),
    ]);
    fixture.rowOrders.push([{ id: 'not-hydrated', height: 36 }]);
    // The row is still syncing; a row whose load fails would settle instead.
    fixture.contextValue.ensureRow = () => new Promise(() => undefined);
    const { result, unmount } = renderHook(useGroupingWithMetadataSync, { wrapper: fixture.wrapper });

    await waitFor(() => expect(result.current.activeGroupIds).toEqual(['name', 'number_value_9007199254740993', 'number_value_10', 'number_value_2']));
    expect(result.current.ready).toBe(false);
    expect(fixture.columns.toJSON()).toContainEqual({ id: 'number_value_9007199254740993', visible: false, group_color: 'appflowy_tint5' });
    expect(result.current.metadataGroupIds).toContain('number_value_9007199254740993');
    unmount();
    fixture.rowA.destroy(); fixture.rowB.destroy(); fixture.databaseDoc.destroy();
  });

  it('uses the current field type when a grouped schema changes in either direction', async () => {
    const fixture = createGridGroupingFixture({ fieldType: FieldType.Number, rowAValue: '2', rowBValue: '10' });
    const field = fixture.databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database)
      ?.get(YjsDatabaseKey.fields).get(fixture.fieldId) as YDatabaseField;
    const { result, unmount } = renderHook(useGroupingWithMetadataSync, { wrapper: fixture.wrapper });

    await waitFor(() => expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['number_range_0_100']));
    act(() => {
      field.set(YjsDatabaseKey.type, FieldType.RichText);
      [fixture.rowA, fixture.rowB].forEach((doc) => {
        const row = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;

        row.get(YjsDatabaseKey.cells).get(fixture.fieldId).set(YjsDatabaseKey.field_type, FieldType.RichText);
      });
      fixture.updateCell(fixture.rowA, fixture.fieldId, 'Alpha');
      fixture.updateCell(fixture.rowB, fixture.fieldId, 'Beta');
    });
    await waitFor(() => expect(fixture.columns.toJSON().map(({ id }: { id: string }) => id)).toContain('Alpha'));
    const alpha = fixture.columns.toArray().find((column) => column.get(YjsDatabaseKey.id) === 'Alpha')!;

    act(() => {
      alpha.set(YjsDatabaseKey.visible, false);
      alpha.set(YjsDatabaseKey.group_color, 'appflowy_tint5');
      fixture.updateCell(fixture.rowB, fixture.fieldId, 'Gamma');
    });
    await waitFor(() => expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['Gamma']));
    expect(fixture.columns.toJSON()).toContainEqual({ id: 'Alpha', visible: false, group_color: 'appflowy_tint5' });
    act(() => {
      // Imported schema snapshots can retain the old group type too.
      fixture.group.set(YjsDatabaseKey.type, FieldType.RichText);
      fixture.group.set(YjsDatabaseKey.content, JSON.stringify({ ...defaultNumberGroupConfiguration(NumberGroupMode.Exact), sort_descending: true }));
      field.set(YjsDatabaseKey.type, FieldType.Number);
      fixture.updateCell(fixture.rowA, fixture.fieldId, '2');
      fixture.updateCell(fixture.rowB, fixture.fieldId, '10');
    });
    await waitFor(() => expect(fixture.columns.toJSON().map(({ id }: { id: string }) => id))
      .toEqual(['name', 'number_value_10', 'number_value_2']));
    expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['number_value_10', 'number_value_2']);
    unmount();
    fixture.rowA.destroy(); fixture.rowB.destroy(); fixture.databaseDoc.destroy();
  });

  it('uses List layout slot 4 through the generic selector and List alias', async () => {
    const fixture = createGridGroupingFixture();
    const listLayoutSetting = new Y.Map<unknown>();

    listLayoutSetting.set(YjsDatabaseKey.hide_empty_groups, false);
    fixture.view.get(YjsDatabaseKey.layout_settings).set('4', listLayoutSetting);
    fixture.view.set(YjsDatabaseKey.layout, DatabaseViewLayout.List);
    const { result, unmount } = renderHook(
      () => ({
        generic: useDatabaseGroupingSelector(DatabaseViewLayout.List),
        list: useListGroupingSelector(),
      }),
      { wrapper: fixture.wrapper }
    );

    await waitFor(() => {
      expect(result.current.generic.hideEmptyGroups).toBe(false);
      expect(result.current.list.hideEmptyGroups).toBe(false);
      expect(result.current.list.visibleGroups.map(({ id }) => id)).toEqual(['name', 'A', 'B']);
    });

    act(() => {
      listLayoutSetting.set(YjsDatabaseKey.hide_empty_groups, true);
    });

    await waitFor(() => {
      expect(result.current.generic.hideEmptyGroups).toBe(true);
      expect(result.current.list.hideEmptyGroups).toBe(true);
      expect(result.current.list.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B']);
    });

    act(() => {
      fixture.gridLayoutSetting.set(YjsDatabaseKey.hide_empty_groups, false);
    });
    expect(result.current.list.hideEmptyGroups).toBe(true);

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('uses Gallery slot 5 for hide-empty settings independently of Grid', async () => {
    const fixture = createGridGroupingFixture();
    const galleryLayoutSetting = new Y.Map<unknown>();

    galleryLayoutSetting.set(YjsDatabaseKey.hide_empty_groups, false);
    fixture.view.get(YjsDatabaseKey.layout_settings).set('5', galleryLayoutSetting);
    fixture.view.set(YjsDatabaseKey.layout, DatabaseViewLayout.Gallery);
    const { result, unmount } = renderHook(
      () => ({
        generic: useDatabaseGroupingSelector(DatabaseViewLayout.Gallery),
      }),
      { wrapper: fixture.wrapper }
    );

    await waitFor(() => {
      expect(result.current.generic.hideEmptyGroups).toBe(false);
      expect(result.current.generic.visibleGroups.map(({ id }) => id)).toEqual(['name', 'A', 'B']);
    });

    act(() => {
      galleryLayoutSetting.set(YjsDatabaseKey.hide_empty_groups, true);
    });

    await waitFor(() => {
      expect(result.current.generic.hideEmptyGroups).toBe(true);
      expect(result.current.generic.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B']);
    });

    act(() => {
      fixture.gridLayoutSetting.set(YjsDatabaseKey.hide_empty_groups, false);
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('keeps a Gallery select group created through New group visible while it is empty', async () => {
    const fixture = createGridGroupingFixture({
      fieldType: FieldType.SingleSelect,
      rowAValue: 'opt-a',
      rowBValue: 'opt-a',
    });
    const database = fixture.databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
    const field = database.get(YjsDatabaseKey.fields).get(fixture.fieldId);
    const typeOptions = new Y.Map();
    const selectTypeOption = new Y.Map();

    selectTypeOption.set(
      YjsDatabaseKey.content,
      JSON.stringify({ disable_color: false, options: [{ color: 'Purple', id: 'opt-a', name: 'Alpha' }] })
    );
    typeOptions.set(String(FieldType.SingleSelect), selectTypeOption);
    field.set(YjsDatabaseKey.type_option, typeOptions as never);
    fixture.columns.push([createYDatabaseGroupColumn({ id: 'opt-a' })]);
    fixture.view.set(YjsDatabaseKey.layout, DatabaseViewLayout.Gallery);

    const { result, unmount } = renderHook(
      () => ({
        createGroup: useCreateDatabaseSelectGroupDispatch(DatabaseViewLayout.Gallery),
        grouping: useDatabaseGroupingSelector(DatabaseViewLayout.Gallery),
        toggleHideEmpty: useToggleDatabaseHideEmptyGroups(DatabaseViewLayout.Gallery),
      }),
      { wrapper: fixture.wrapper }
    );
    const visibleIds = () => result.current.grouping.visibleGroups.map(({ id }) => id);

    await waitFor(() => expect(visibleIds()).toEqual(['opt-a']));

    let createdId: string | undefined;

    act(() => {
      createdId = result.current.createGroup(fixture.fieldId, 'Fresh');
    });

    expect(createdId).toBeTruthy();
    await waitFor(() => expect(visibleIds()).toEqual(['opt-a', createdId]));
    expect(result.current.grouping.visibleGroups[1].option?.name).toBe('Fresh');

    // A repeated name reveals the existing option instead of adding a duplicate.
    act(() => {
      expect(result.current.createGroup(fixture.fieldId, 'Fresh')).toBe(createdId);
    });
    expect(JSON.parse(selectTypeOption.get(YjsDatabaseKey.content) as string).options).toHaveLength(2);

    // Showing every empty group retires the exception, so hiding them again hides the new group too.
    act(() => {
      result.current.toggleHideEmpty(false);
    });
    await waitFor(() => expect(visibleIds()).toEqual([fixture.fieldId, 'opt-a', createdId]));
    act(() => {
      result.current.toggleHideEmpty(true);
    });
    await waitFor(() => expect(visibleIds()).toEqual(['opt-a']));

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('refreshes group membership immediately after the grouping cell changes', async () => {
    const fixture = createGridGroupingFixture();
    const { result, unmount } = renderHook(useGridGroupingSelector, { wrapper: fixture.wrapper });

    await waitFor(() => expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B']));

    act(() => fixture.updateCell(fixture.rowA, fixture.fieldId, 'B'));

    await waitFor(() => {
      expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['B']);
      expect(result.current.visibleGroups[0].rows.map(({ id }) => id)).toEqual(['row-a', 'row-b']);
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('regroups only for remote multi-select markers belonging to the grouping field', async () => {
    const fixture = createGridGroupingFixture({ fieldType: FieldType.MultiSelect });
    const database = fixture.databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
    const field = database.get(YjsDatabaseKey.fields).get(fixture.fieldId);
    const typeOptions = new Y.Map();
    const selectOptions = new Y.Map();
    const options = ['A', 'B'].map((id) => ({ id, name: id, color: 'Purple' }));

    selectOptions.set(YjsDatabaseKey.content, JSON.stringify({ options }));
    typeOptions.set(String(FieldType.MultiSelect), selectOptions);
    field.set(YjsDatabaseKey.type_option, typeOptions as never);
    const row = fixture.rowA.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row);
    const cell = row.get(YjsDatabaseKey.cells).get(fixture.fieldId);

    cell.set('_ms_data', 'A');
    const remote = new Y.Doc();

    Y.applyUpdate(remote, Y.encodeStateAsUpdate(fixture.rowA));
    const peer = remote.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as Y.Map<unknown>;
    const { result, unmount } = renderHook(useGridGroupingSelector, { wrapper: fixture.wrapper });
    const members = (id: string) => result.current.visibleGroups.find((group) => group.id === id)?.rows.map((r) => r.id);
    const sync = () => act(() => Y.applyUpdate(fixture.rowA, Y.encodeStateAsUpdate(remote)));

    await waitFor(() => expect(members('B')).toEqual(['row-b']));
    const previous = result.current;

    peer.set('ms1:["notes","B"]', true);
    sync();
    expect(result.current).toBe(previous);

    peer.set('ms1:["name","B"]', true);
    sync();
    await waitFor(() => expect(members('B')).toEqual(['row-a', 'row-b']));
    expect(members('A')).toEqual(['row-a']);

    peer.set('ms1:["name","A"]', false);
    sync();
    await waitFor(() => expect(members('A')).toBeUndefined());
    expect(cell.get(YjsDatabaseKey.data)).toBe('A');

    unmount();
    remote.destroy();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('observes grouping changes in seed-only row documents', async () => {
    const fixture = createGridGroupingFixture();
    const contextValue: DatabaseContextState = {
      ...fixture.contextValue,
      blobPrefetchComplete: false,
      peekRowDocFromSeed: (rowId) => (rowId === 'row-a' ? fixture.rowA : rowId === 'row-b' ? fixture.rowB : null),
      rowMap: {},
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>
    );
    const { result, unmount } = renderHook(useGridGroupingSelector, { wrapper });

    await waitFor(() => expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B']));

    act(() => fixture.updateCell(fixture.rowA, fixture.fieldId, 'B'));

    await waitFor(() => {
      expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['B']);
      expect(result.current.visibleGroups[0].rows.map(({ id }) => id)).toEqual(['row-a', 'row-b']);
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('keeps grouping row observers active across StrictMode effect replay', async () => {
    const fixture = createGridGroupingFixture();
    const FixtureWrapper = fixture.wrapper;
    const StrictWrapper = ({ children }: { children: ReactNode }) => (
      <StrictMode>
        <FixtureWrapper>{children}</FixtureWrapper>
      </StrictMode>
    );
    const { result, unmount } = renderHook(useGridGroupingSelector, { wrapper: StrictWrapper });

    await waitFor(() => expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B']));

    act(() => fixture.updateCell(fixture.rowA, fixture.fieldId, 'B'));

    await waitFor(() => {
      expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['B']);
      expect(result.current.visibleGroups[0].rows.map(({ id }) => id)).toEqual(['row-a', 'row-b']);
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('keeps the grouping object of an ungrouped grid while its rows load', async () => {
    const fixture = createGridGroupingFixture();

    fixture.groups.delete(0, 1);
    const { result, rerender, unmount } = renderHook(useGridGroupingSelector, { wrapper: fixture.wrapper });

    await waitFor(() => expect(result.current.rowOrders?.map(({ id }) => id)).toEqual(['row-a', 'row-b']));
    const grouping = result.current;

    expect(grouping.isGrouped).toBe(false);
    // Each row doc that loads is a new row map; the ungrouped result does not change.
    fixture.contextValue.rowMap = { ...fixture.contextValue.rowMap };
    rerender();
    expect(result.current).toBe(grouping);

    // A new row is a new result.
    const rowC = createRowDoc('row-c', 'grid-grouping-database', {
      [fixture.fieldId]: createCell(FieldType.RichText, 'C'),
    });

    fixture.contextValue.rowMap = { ...fixture.contextValue.rowMap, 'row-c': rowC };
    act(() => {
      fixture.rowOrders.push([{ id: 'row-c', height: 36 }]);
    });
    rerender();
    await waitFor(() => expect(result.current.rowOrders?.map(({ id }) => id)).toEqual(['row-a', 'row-b', 'row-c']));
    expect(result.current).not.toBe(grouping);

    unmount();
    rowC.destroy();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('does not serialize row orders for unrelated view or field updates', async () => {
    const fixture = createGridGroupingFixture();
    const rowOrdersToJSON = jest.spyOn(fixture.rowOrders, 'toJSON');
    const { result, unmount } = renderHook(useGridGroupingSelector, { wrapper: fixture.wrapper });

    await waitFor(() => expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B']));
    rowOrdersToJSON.mockClear();

    act(() => {
      fixture.view.set(YjsDatabaseKey.name, 'Renamed view');
      fixture.otherField.set(YjsDatabaseKey.name, 'Renamed notes');
    });

    expect(rowOrdersToJSON).not.toHaveBeenCalled();

    unmount();
    rowOrdersToJSON.mockRestore();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('inserts a newly derived Number range in ascending selector and persisted metadata order', async () => {
    const fixture = createGridGroupingFixture({
      fieldType: FieldType.Number,
      rowAValue: '150',
      rowBValue: '175',
    });
    const { result, unmount } = renderHook(useGroupingWithMetadataSync, { wrapper: fixture.wrapper });

    await waitFor(() => {
      expect(result.current.activeGroupIds).toEqual(['name', 'number_range_100_200']);
      expect(fixture.columns.toJSON().map(({ id }: { id: string }) => id)).toEqual(['name', 'number_range_100_200']);
    });

    act(() => fixture.updateCell(fixture.rowA, fixture.fieldId, '-50'));

    await waitFor(() => {
      expect(result.current.activeGroupIds).toEqual(['name', 'number_range_-100_0', 'number_range_100_200']);
      expect(fixture.columns.toJSON().map(({ id }: { id: string }) => id)).toEqual([
        'name',
        'number_range_-100_0',
        'number_range_100_200',
      ]);
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('groups by Created time metadata and updates when the sort, timestamp or date condition changes', async () => {
    const fixture = createGridGroupingFixture({ fieldType: FieldType.CreatedTime });
    const setCreatedAt = (doc: YDoc, day: number) => {
      const row = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;

      row.set(YjsDatabaseKey.created_at, String(new Date(2024, 0, day, 12).getTime() / 1000));
    };

    setCreatedAt(fixture.rowA, 10);
    setCreatedAt(fixture.rowB, 15);
    fixture.groups.delete(0);
    const { result, unmount } = renderHook(
      () => ({
        groupBy: useGroupByFieldDispatch(),
        grouping: useGroupingWithMetadataSync(),
        updateDateCondition: useUpdateDateGroupConditionDispatch(),
      }),
      { wrapper: fixture.wrapper }
    );
    const ids = () => result.current.grouping.visibleGroups.map(({ id }) => id);

    act(() => result.current.groupBy(fixture.fieldId));
    await waitFor(() => expect(ids()).toEqual(['2024/01/01']));
    const group = fixture.groups.get(0);

    expect(JSON.parse(group.get(YjsDatabaseKey.content))).toEqual({ condition: DateGroupCondition.Relative, hide_empty: false });
    act(() => result.current.updateDateCondition(DateGroupCondition.Day));
    await waitFor(() => expect(ids()).toEqual(['2024/01/15', '2024/01/10']));

    const sort = new Y.Map() as YDatabaseSort;

    sort.set(YjsDatabaseKey.id, 'creation-sort');
    sort.set(YjsDatabaseKey.field_id, fixture.fieldId);
    sort.set(YjsDatabaseKey.condition, SortCondition.Ascending);
    act(() => fixture.sorts.push([sort]));
    await waitFor(() => expect(ids()).toEqual(['2024/01/10', '2024/01/15']));
    await act(() => sort.set(YjsDatabaseKey.condition, SortCondition.Descending));
    await waitFor(() => expect(ids()).toEqual(['2024/01/15', '2024/01/10']));

    act(() => setCreatedAt(fixture.rowA, 15));
    await waitFor(() => expect(ids()).toEqual(['2024/01/15']));
    act(() => result.current.updateDateCondition(DateGroupCondition.Month));
    await waitFor(() => expect(ids()).toEqual(['2024/01/01']));
    expect(fixture.groups.get(0)).toBe(group);
    unmount();
  });

  it('rewrites Date metadata in place when the grouping condition changes', async () => {
    const localTimestamp = (year: number, month: number, day: number) =>
      String(Math.floor(new Date(year, month - 1, day, 12).getTime() / 1000));
    const fixture = createGridGroupingFixture({
      fieldType: FieldType.DateTime,
      rowAValue: localTimestamp(2024, 1, 15),
      rowBValue: localTimestamp(2024, 1, 20),
    });
    const { result, unmount } = renderHook(
      () => {
        const grouping = useGroupingWithMetadataSync();
        const updateDateCondition = useUpdateDateGroupConditionDispatch();

        return { grouping, updateDateCondition };
      },
      { wrapper: fixture.wrapper }
    );

    const columnIds = () =>
      fixture.groups
        .get(0)
        ?.get(YjsDatabaseKey.groups)
        .toJSON()
        .map(({ id }: { id: string }) => id);

    await waitFor(() => expect(columnIds()).toEqual(['name', '2024/01/01']));

    act(() => result.current.updateDateCondition(DateGroupCondition.Day));

    await waitFor(() => {
      // The Relative month bucket persisted before the switch is still a valid
      // Day id, so it survives (desktop keeps every persisted id); it stays
      // automatically hidden because no row maps onto it.
      expect(result.current.grouping.activeGroupIds).toEqual(['name', '2024/01/01', '2024/01/15', '2024/01/20']);
      expect(columnIds()).toEqual(['name', '2024/01/01', '2024/01/15', '2024/01/20']);
      expect(result.current.grouping.visibleGroups.map(({ id }) => id)).toEqual(['2024/01/15', '2024/01/20']);
    });

    const dayGroup = fixture.groups.get(0);
    const dayGroupId = dayGroup?.get(YjsDatabaseKey.id);

    // Desktop keeps the same group setting and only rewrites its content, so
    // the setting id, per-group visibility and still-valid collapsed ids all
    // survive while IDs invalid under the new condition are pruned.
    act(() => {
      dayGroup?.get(YjsDatabaseKey.groups).get(0).set(YjsDatabaseKey.visible, false);
      dayGroup?.set(YjsDatabaseKey.collapsed_group_ids, Y.Array.from(['name', '2024/01/15']));
    });
    act(() => result.current.updateDateCondition(DateGroupCondition.Month));

    await waitFor(() => {
      const monthGroup = fixture.groups.get(0);
      const monthColumns = monthGroup?.get(YjsDatabaseKey.groups).toJSON() as Array<{ id: string; visible: boolean }>;
      const monthColumnIds = monthColumns.map(({ id }) => id);
      const collapsed = monthGroup?.get(YjsDatabaseKey.collapsed_group_ids);

      expect(monthGroup).toBe(dayGroup);
      expect(monthGroup?.get(YjsDatabaseKey.id)).toBe(dayGroupId);
      expect(result.current.grouping.activeGroupIds).toEqual(['name', '2024/01/01']);
      expect(monthColumnIds).toEqual(['name', '2024/01/01']);
      expect(monthColumns[0].visible).toBe(false);
      expect(collapsed instanceof Y.Array ? collapsed.toArray() : collapsed).toEqual(['name']);
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('prunes a plain-array collapsed_group_ids (as desktop writes it) in place on a date condition change', async () => {
    const localTimestamp = (year: number, month: number, day: number) =>
      String(Math.floor(new Date(year, month - 1, day, 12).getTime() / 1000));
    const fixture = createGridGroupingFixture({
      fieldType: FieldType.DateTime,
      rowAValue: localTimestamp(2024, 1, 15),
      rowBValue: localTimestamp(2024, 1, 20),
    });
    const { result, unmount } = renderHook(
      () => {
        const grouping = useGroupingWithMetadataSync();
        const updateDateCondition = useUpdateDateGroupConditionDispatch();

        return { grouping, updateDateCondition };
      },
      { wrapper: fixture.wrapper }
    );

    await waitFor(() => expect(result.current.grouping.activeGroupIds).toEqual(['name', '2024/01/01']));
    act(() => result.current.updateDateCondition(DateGroupCondition.Day));
    await waitFor(() => {
      expect(result.current.grouping.activeGroupIds).toEqual(['name', '2024/01/01', '2024/01/15', '2024/01/20']);
    });

    const dayGroup = fixture.groups.get(0);

    act(() => {
      (dayGroup as unknown as Y.Map<unknown>).set(YjsDatabaseKey.collapsed_group_ids, ['name', '2024/01/15']);
    });
    act(() => result.current.updateDateCondition(DateGroupCondition.Month));

    await waitFor(() => {
      const collapsed = fixture.groups.get(0)?.get(YjsDatabaseKey.collapsed_group_ids);

      expect(fixture.groups.get(0)).toBe(dayGroup);
      expect(collapsed instanceof Y.Array ? collapsed.toArray() : collapsed).toEqual(['name']);
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('does not miss a grouping-cell change during commit', async () => {
    const fixture = createGridGroupingFixture();
    const useGroupingWithCommitMutation = () => {
      const grouping = useGridGroupingSelector();

      useLayoutEffect(() => {
        fixture.updateCell(fixture.rowA, fixture.fieldId, 'B');
      }, []);
      return grouping;
    };

    const { result, unmount } = renderHook(useGroupingWithCommitMutation, { wrapper: fixture.wrapper });

    await waitFor(() => {
      expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['B']);
      expect(result.current.visibleGroups[0].rows.map(({ id }) => id)).toEqual(['row-a', 'row-b']);
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('refreshes membership when a grouping cell is inserted or deleted', async () => {
    const fixture = createGridGroupingFixture();
    const { result, unmount } = renderHook(useGridGroupingSelector, { wrapper: fixture.wrapper });

    await waitFor(() => expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B']));

    act(() => fixture.deleteCell(fixture.rowA, fixture.fieldId));

    await waitFor(() => {
      expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['name', 'B']);
      expect(result.current.groups.find(({ id }) => id === 'name')?.rows.map(({ id }) => id)).toEqual(['row-a']);
    });

    act(() => fixture.setCell(fixture.rowA, fixture.fieldId, 'C'));

    await waitFor(() => {
      expect(new Set(result.current.visibleGroups.map(({ id }) => id))).toEqual(new Set(['B', 'C']));
      expect(result.current.groups.find(({ id }) => id === 'C')?.rows.map(({ id }) => id)).toEqual(['row-a']);
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('does not mutate persisted group metadata after an unrelated cell changes', async () => {
    const fixture = createGridGroupingFixture();
    let renderCount = 0;
    const useTrackedGrouping = () => {
      renderCount += 1;
      return useGroupingWithMetadataSync();
    };

    const { result, unmount } = renderHook(useTrackedGrouping, { wrapper: fixture.wrapper });

    await waitFor(() => expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B']));
    await waitFor(() =>
      expect(fixture.columns.toJSON().map(({ id }: { id: string }) => id)).toEqual(['name', 'A', 'B'])
    );
    const originalColumns = fixture.columns.toArray();
    const originalGrouping = result.current;
    const settledRenderCount = renderCount;

    act(() => fixture.updateCell(fixture.rowA, fixture.otherFieldId, 'after'));

    expect(result.current.groups.find(({ id }) => id === 'A')?.rows.map(({ id }) => id)).toEqual(['row-a']);
    expect(fixture.columns.toArray()).toEqual(originalColumns);
    expect(result.current).toBe(originalGrouping);
    expect(renderCount).toBe(settledRenderCount);

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('refreshes persisted visibility and collapse state without reloading the view', async () => {
    const fixture = createGridGroupingFixture();
    const { result, unmount } = renderHook(useGridGroupingSelector, { wrapper: fixture.wrapper });

    await waitFor(() => expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B']));

    act(() => {
      fixture.columns.push([
        createYDatabaseGroupColumn({ id: 'A', visible: false }),
        createYDatabaseGroupColumn({ id: 'A', visible: true }),
      ]);
      const collapsedIds = new Y.Array<string>();

      fixture.group.set(YjsDatabaseKey.collapsed_group_ids, collapsedIds);
      collapsedIds.push(['B']);
    });

    await waitFor(() => {
      expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['B']);
      expect(result.current.groups.filter(({ id }) => id === 'A')).toHaveLength(1);
      expect(result.current.groups.find(({ id }) => id === 'A')?.hidden).toBe(true);
      expect(result.current.groups.find(({ id }) => id === 'B')?.collapsed).toBe(true);
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('appends dynamic groups as desktop-compatible Y.Map entries without pruning persisted metadata', async () => {
    const fixture = createGridGroupingFixture();

    fixture.gridLayoutSetting.set(YjsDatabaseKey.hide_empty_groups, false);
    const { result, unmount } = renderHook(useGroupingWithMetadataSync, { wrapper: fixture.wrapper });

    await waitFor(() => {
      expect(result.current.ready).toBe(true);
      expect(fixture.columns.toJSON().map(({ id }: { id: string }) => id)).toEqual(['name', 'A', 'B']);
      expect(fixture.columns.toArray().every((column) => column instanceof Y.Map)).toBe(true);
    });

    const groupB = fixture.columns.toArray().find((column) => column.get(YjsDatabaseKey.id) === 'B');

    act(() => {
      groupB?.set(YjsDatabaseKey.visible, false);
      groupB?.set(YjsDatabaseKey.group_color, 'appflowy_tint5');
      fixture.updateCell(fixture.rowA, fixture.fieldId, 'C');
    });

    await waitFor(() => {
      expect(fixture.columns.toJSON()).toEqual([
        { id: 'name', visible: true },
        { id: 'A', visible: true },
        { group_color: 'appflowy_tint5', id: 'B', visible: false },
        { id: 'C', visible: true },
      ]);
      // Desktop removes empty row-derived groups. Web retains the shared maps
      // conservatively for cross-client safety, but never renders stale empty
      // dynamic headers even when static empty groups are configured visible.
      expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['name', 'C']);
    });

    act(() => fixture.updateCell(fixture.rowB, fixture.fieldId, 'C'));

    await waitFor(() => {
      expect(fixture.columns.toJSON()).toEqual([
        { id: 'name', visible: true },
        { id: 'A', visible: true },
        { group_color: 'appflowy_tint5', id: 'B', visible: false },
        { id: 'C', visible: true },
      ]);
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('does not prune persisted groups while a newly ordered row is still hydrating', async () => {
    const consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fixture = createGridGroupingFixture();

    // row-c is still syncing; a row whose load fails would settle instead.
    fixture.contextValue.ensureRow = () => new Promise(() => undefined);
    const { result, unmount } = renderHook(useGroupingWithMetadataSync, { wrapper: fixture.wrapper });

    await waitFor(() => {
      expect(result.current.ready).toBe(true);
      expect(fixture.columns.toJSON().map(({ id }: { id: string }) => id)).toEqual(['name', 'A', 'B']);
    });

    act(() => {
      fixture.databaseDoc.transact(() => {
        fixture.rowOrders.push([{ height: 36, id: 'row-c' }]);
        fixture.columns.push([createYDatabaseGroupColumn({ id: 'C', visible: false })]);
      });
    });

    await waitFor(() => {
      expect(result.current.ready).toBe(false);
      expect(fixture.columns.toJSON()).toContainEqual({ id: 'C', visible: false });
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
    consoleWarn.mockRestore();
  });

  it('initializes dynamic metadata once when Web locally groups existing rows', async () => {
    const fixture = createGridGroupingFixture();

    fixture.groups.delete(0, fixture.groups.length);
    const contextValue: DatabaseContextState = {
      ...fixture.contextValue,
      getCellLocalMutationRevision: () => '0:0',
      hasCellLocalMutation: () => false,
      markCellLocalMutation: () => undefined,
      subscribeToCellLocalMutations: () => () => undefined,
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>
    );
    const { result, unmount } = renderHook(
      () => {
        const grouping = useGroupingWithMetadataSync();
        const groupByField = useGroupByFieldDispatch();
        const updateGroupContent = useUpdateGroupContentDispatch();

        return { groupByField, grouping, updateGroupContent };
      },
      { wrapper }
    );

    expect(result.current.grouping.isGrouped).toBe(false);

    act(() => result.current.groupByField(fixture.fieldId));

    await waitFor(() => {
      const localColumns = fixture.groups.get(0)?.get(YjsDatabaseKey.groups);

      expect(result.current.grouping.ready).toBe(true);
      expect(localColumns?.toJSON().map(({ id }: { id: string }) => id)).toEqual(['name', 'A', 'B']);
      expect(localColumns?.toArray().every((column) => column instanceof Y.Map)).toBe(true);
    });

    const localColumns = fixture.groups.get(0)?.get(YjsDatabaseKey.groups);

    // The provenance is one-shot. A later unproven row-doc change may refresh
    // the UI, but cannot append seed-derived metadata.
    act(() => fixture.updateCell(fixture.rowA, fixture.fieldId, 'C'));

    await waitFor(() => expect(result.current.grouping.activeGroupIds).toContain('C'));
    expect(localColumns?.toJSON().map(({ id }: { id: string }) => id)).toEqual(['name', 'A', 'B']);

    act(() => result.current.updateGroupContent('locally-updated-group-config'));

    await waitFor(() => {
      expect(localColumns?.toJSON().map(({ id }: { id: string }) => id)).toEqual(['name', 'A', 'B', 'C']);
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('syncs visible live edits without resurrecting a permanently offscreen seed value', async () => {
    const fixture = createGridGroupingFixture();
    const locallyMutatedCells = new Set<string>();
    const localMutationRevisions = new Map<string, number>();
    const localMutationSubscribersByFieldId = new Map<string, Set<() => void>>();
    const cellKey = (rowId: string, fieldId: string) => `${rowId}\u0000${fieldId}`;

    const markCellLocalMutation = (rowId: string, fieldId: string) => {
      const key = cellKey(rowId, fieldId);

      if (locallyMutatedCells.has(key)) return;

      locallyMutatedCells.add(key);
      localMutationRevisions.set(fieldId, (localMutationRevisions.get(fieldId) ?? 0) + 1);
      localMutationSubscribersByFieldId.get(fieldId)?.forEach((subscriber) => subscriber());
    };

    const contextValue: DatabaseContextState = {
      ...fixture.contextValue,
      getCellLocalMutationRevision: (fieldId) => `0:${localMutationRevisions.get(fieldId) ?? 0}`,
      hasCellLocalMutation: (rowId, fieldId) => locallyMutatedCells.has(cellKey(rowId, fieldId)),
      markCellLocalMutation,
      subscribeToCellLocalMutations: (fieldId, subscriber) => {
        let subscribers = localMutationSubscribersByFieldId.get(fieldId);

        if (!subscribers) {
          subscribers = new Set();
          localMutationSubscribersByFieldId.set(fieldId, subscribers);
        }

        subscribers.add(subscriber);
        return () => {
          subscribers.delete(subscriber);
          if (subscribers.size === 0) localMutationSubscribersByFieldId.delete(fieldId);
        };
      },
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>
    );
    const { result, unmount } = renderHook(
      () => {
        const grouping = useGroupingWithMetadataSync();
        const updateRowA = useUpdateCellDispatch('row-a', fixture.fieldId);
        const updateRowAOtherField = useUpdateCellDispatch('row-a', fixture.otherFieldId);
        const updateRowB = useUpdateCellDispatch('row-b', fixture.fieldId);

        return { grouping, updateRowA, updateRowAOtherField, updateRowB };
      },
      { wrapper }
    );

    await waitFor(() => {
      expect(result.current.grouping.ready).toBe(true);
      expect(result.current.grouping.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B']);
      // Seed values are renderable, but neither has local-write provenance.
      expect(fixture.columns.toJSON()).toEqual([{ id: 'name', visible: true }]);
    });

    const remoteColumns = [
      createYDatabaseGroupColumn({ id: 'name' }),
      createYDatabaseGroupColumn({ groupColor: 'appflowy_tint5', id: 'B', visible: false }),
      createYDatabaseGroupColumn({ id: 'C' }),
    ];

    act(() => {
      fixture.columns.delete(0, fixture.columns.length);
      fixture.columns.insert(0, remoteColumns);
    });

    await waitFor(() => {
      // The stale seed still says A. Keep it local to the conservative UI
      // union, but never append it to Desktop's shared group setting.
      expect(result.current.grouping.activeGroupIds).toEqual(['name', 'B', 'C', 'A']);
    });
    expect(fixture.columns.toArray()).toEqual(remoteColumns);
    const groupingBeforeUnrelatedEdit = result.current.grouping;

    await act(async () => {
      await result.current.updateRowAOtherField('after');
    });

    await waitFor(() => expect(locallyMutatedCells).toContain(cellKey('row-a', fixture.otherFieldId)));
    expect(result.current.grouping).toBe(groupingBeforeUnrelatedEdit);
    expect(fixture.columns.toArray()).toEqual(remoteColumns);
    expect(fixture.columns.toJSON().some(({ id }: { id: string }) => id === 'A')).toBe(false);

    await act(async () => {
      await result.current.updateRowB('D');
    });

    await waitFor(() => {
      expect(fixture.columns.toJSON()).toEqual([
        { id: 'name', visible: true },
        { group_color: 'appflowy_tint5', id: 'B', visible: false },
        { id: 'C', visible: true },
        { id: 'D', visible: true },
      ]);
    });
    expect(fixture.columns.toJSON().some(({ id }: { id: string }) => id === 'A')).toBe(false);
    expect(fixture.columns.get(2)).toBe(remoteColumns[2]);

    await act(async () => {
      await result.current.updateRowA('E');
    });

    await waitFor(() => {
      expect(locallyMutatedCells).toEqual(
        new Set([
          cellKey('row-a', fixture.otherFieldId),
          cellKey('row-b', fixture.fieldId),
          cellKey('row-a', fixture.fieldId),
        ])
      );
      expect(fixture.columns.toJSON().map(({ id }: { id: string }) => id)).toEqual(['name', 'B', 'C', 'D', 'E']);
    });
    expect(fixture.columns.get(2)).toBe(remoteColumns[2]);
    expect(fixture.columns.toJSON().some(({ id }: { id: string }) => id === 'A')).toBe(false);

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('keeps existing grouping-row observers attached when the row map grows', async () => {
    const fixture = createGridGroupingFixture();
    const rowADataSection = fixture.rowA.getMap(YjsEditorKey.data_section);
    const rowBDataSection = fixture.rowB.getMap(YjsEditorKey.data_section);
    const observeRowA = jest.spyOn(rowADataSection, 'observeDeep');
    const observeRowB = jest.spyOn(rowBDataSection, 'observeDeep');
    const unobserveRowA = jest.spyOn(rowADataSection, 'unobserveDeep');
    const unobserveRowB = jest.spyOn(rowBDataSection, 'unobserveDeep');
    let appendRowToContext: ((rowId: string, rowDoc: YDoc) => void) | undefined;
    const ObserverWrapper = ({ children }: { children: ReactNode }) => {
      const [contextValue, setContextValue] = useState(fixture.contextValue);

      appendRowToContext = (rowId, rowDoc) => {
        setContextValue((current) => ({
          ...current,
          rowMap: { ...current.rowMap, [rowId]: rowDoc },
        }));
      };

      return <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>;
    };

    const { result, unmount } = renderHook(useGridGroupingSelector, { wrapper: ObserverWrapper });

    await waitFor(() => expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B']));
    const rowAObserveCount = observeRowA.mock.calls.length;
    const rowBObserveCount = observeRowB.mock.calls.length;
    const rowC = createRowDoc('row-c', fixture.databaseDoc.guid, {
      [fixture.fieldId]: createCell(FieldType.RichText, 'C'),
    });

    act(() => {
      fixture.rowOrders.push([{ height: 36, id: 'row-c' }]);
      appendRowToContext?.('row-c', rowC);
    });

    await waitFor(() => expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B', 'C']));
    expect(observeRowA).toHaveBeenCalledTimes(rowAObserveCount);
    expect(observeRowB).toHaveBeenCalledTimes(rowBObserveCount);
    expect(unobserveRowA).not.toHaveBeenCalled();
    expect(unobserveRowB).not.toHaveBeenCalled();

    unmount();
    observeRowA.mockRestore();
    observeRowB.mockRestore();
    unobserveRowA.mockRestore();
    unobserveRowB.mockRestore();
    rowC.destroy();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it.each([DatabaseViewLayout.Timeline, DatabaseViewLayout.Gallery])('preserves filters when grouping optional layout %s', async (layout) => {
    const fixture = createGridGroupingFixture();
    const database = fixture.databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
    const doneField = new Y.Map() as YDatabaseField;

    doneField.set(YjsDatabaseKey.id, 'done');
    doneField.set(YjsDatabaseKey.name, 'Done');
    doneField.set(YjsDatabaseKey.type, FieldType.Checkbox);
    database.get(YjsDatabaseKey.fields).set('done', doneField);
    fixture.view.set(YjsDatabaseKey.layout, layout);
    const filter = new Y.Map() as YDatabaseFilter;

    filter.set(YjsDatabaseKey.id, 'done-filter');
    filter.set(YjsDatabaseKey.field_id, 'done');
    filter.set(YjsDatabaseKey.filter_type, FilterType.Data);
    filter.set(YjsDatabaseKey.condition, CheckboxFilterCondition.IsChecked);
    filter.set(YjsDatabaseKey.content, '');
    fixture.filters.push([filter]);
    const { result, unmount } = renderHook(() => useGroupByFieldDispatch(), { wrapper: fixture.wrapper });

    act(() => result.current('done'));

    expect(fixture.filters.toArray().map((entry) => entry.get(YjsDatabaseKey.field_id))).toEqual(['done']);
    expect(fixture.groups.get(0).get(YjsDatabaseKey.field_id)).toBe('done');
    // Optional grouping preserves filters and initializes its own hide-empty setting.
    expect(fixture.view.get(YjsDatabaseKey.layout_settings).get(String(layout) as '8' | '5')?.get(YjsDatabaseKey.hide_empty_groups)).toBe(true);

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('keeps metadata for groups temporarily excluded by a filter', async () => {
    const fixture = createGridGroupingFixture();
    const { result, unmount } = renderHook(useGroupingWithMetadataSync, { wrapper: fixture.wrapper });

    await waitFor(() => {
      expect(fixture.columns.toJSON().map(({ id }: { id: string }) => id)).toEqual(['name', 'A', 'B']);
    });

    const groupB = fixture.columns.toArray().find((column) => column.get(YjsDatabaseKey.id) === 'B');

    act(() => {
      groupB?.set(YjsDatabaseKey.visible, false);
      groupB?.set(YjsDatabaseKey.group_color, 'appflowy_tint5');
      fixture.updateCell(fixture.rowA, fixture.otherFieldId, 'Zulu');
      fixture.updateCell(fixture.rowB, fixture.otherFieldId, 'Alpha');
    });

    const filter = new Y.Map() as YDatabaseFilter;

    filter.set(YjsDatabaseKey.id, 'notes-filter');
    filter.set(YjsDatabaseKey.field_id, fixture.otherFieldId);
    filter.set(YjsDatabaseKey.filter_type, FilterType.Data);
    filter.set(YjsDatabaseKey.condition, TextFilterCondition.TextContains);
    filter.set(YjsDatabaseKey.content, 'Zulu');
    act(() => fixture.filters.push([filter]));

    await waitFor(() => {
      expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['A']);
      expect(result.current.activeGroupIds).toEqual(['name', 'A', 'B']);
      expect(fixture.columns.toJSON()).toContainEqual({
        group_color: 'appflowy_tint5',
        id: 'B',
        visible: false,
      });
    });

    act(() => fixture.filters.delete(0));

    await waitFor(() => {
      expect(result.current.groups.find(({ id }) => id === 'B')?.rows.map(({ id }) => id)).toEqual(['row-b']);
      expect(result.current.groups.find(({ id }) => id === 'B')?.hidden).toBe(true);
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('sorts headers only for a primary sort on the grouped field without persisting that display order', async () => {
    const fixture = createGridGroupingFixture();
    const { result, unmount } = renderHook(useGroupingWithMetadataSync, { wrapper: fixture.wrapper });

    await waitFor(() => {
      expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B']);
      expect(fixture.columns.toJSON().map(({ id }: { id: string }) => id)).toEqual(['name', 'A', 'B']);
    });

    const sort = new Y.Map() as YDatabaseSort;

    sort.set(YjsDatabaseKey.id, 'name-sort');
    sort.set(YjsDatabaseKey.field_id, fixture.fieldId);
    sort.set(YjsDatabaseKey.condition, SortCondition.Descending);
    act(() => fixture.sorts.push([sort]));

    await waitFor(() => {
      expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['B', 'A']);
      expect(fixture.columns.toJSON().map(({ id }: { id: string }) => id)).toEqual(['name', 'A', 'B']);
    });

    act(() => fixture.sorts.delete(0));

    await waitFor(() => expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B']));

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('keeps persisted header order when the primary sort targets another field', async () => {
    const fixture = createGridGroupingFixture();
    const { result, unmount } = renderHook(useGroupingWithMetadataSync, { wrapper: fixture.wrapper });

    await waitFor(() => {
      expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B']);
      expect(fixture.columns.toJSON().map(({ id }: { id: string }) => id)).toEqual(['name', 'A', 'B']);
    });

    act(() => {
      fixture.updateCell(fixture.rowA, fixture.otherFieldId, 'Zulu');
      fixture.updateCell(fixture.rowB, fixture.otherFieldId, 'Alpha');
    });

    const sort = new Y.Map() as YDatabaseSort;

    sort.set(YjsDatabaseKey.id, 'notes-sort');
    sort.set(YjsDatabaseKey.field_id, fixture.otherFieldId);
    sort.set(YjsDatabaseKey.condition, SortCondition.Ascending);
    act(() => fixture.sorts.push([sort]));

    await waitFor(() => {
      expect(result.current.rowOrders?.map(({ id }) => id)).toEqual(['row-b', 'row-a']);
      expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['A', 'B']);
      expect(fixture.columns.toJSON().map(({ id }: { id: string }) => id)).toEqual(['name', 'A', 'B']);
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });

  it('rebuilds grouped rows when filters and sorts change', async () => {
    const fixture = createGridGroupingFixture();
    const { result, unmount } = renderHook(useGroupingWithMetadataSync, { wrapper: fixture.wrapper });

    act(() => {
      fixture.updateCell(fixture.rowB, fixture.fieldId, 'A');
      fixture.updateCell(fixture.rowA, fixture.otherFieldId, 'Zulu');
      fixture.updateCell(fixture.rowB, fixture.otherFieldId, 'Alpha');
    });

    await waitFor(() => {
      expect(result.current.visibleGroups.map(({ id }) => id)).toEqual(['A']);
      expect(result.current.visibleGroups[0].rows.map(({ id }) => id)).toEqual(['row-a', 'row-b']);
    });

    const sort = new Y.Map() as YDatabaseSort;

    sort.set(YjsDatabaseKey.id, 'notes-sort');
    sort.set(YjsDatabaseKey.field_id, fixture.otherFieldId);
    sort.set(YjsDatabaseKey.condition, SortCondition.Ascending);
    act(() => fixture.sorts.push([sort]));

    await waitFor(() => {
      expect(result.current.visibleGroups[0].rows.map(({ id }) => id)).toEqual(['row-b', 'row-a']);
    });

    const filter = new Y.Map() as YDatabaseFilter;

    filter.set(YjsDatabaseKey.id, 'notes-filter');
    filter.set(YjsDatabaseKey.field_id, fixture.otherFieldId);
    filter.set(YjsDatabaseKey.filter_type, FilterType.Data);
    filter.set(YjsDatabaseKey.condition, TextFilterCondition.TextContains);
    filter.set(YjsDatabaseKey.content, 'Zulu');
    act(() => fixture.filters.push([filter]));

    await waitFor(() => {
      expect(result.current.visibleGroups[0].rows.map(({ id }) => id)).toEqual(['row-a']);
    });

    act(() => fixture.filters.delete(0));

    await waitFor(() => {
      expect(result.current.visibleGroups[0].rows.map(({ id }) => id)).toEqual(['row-b', 'row-a']);
    });

    unmount();
    fixture.rowA.destroy();
    fixture.rowB.destroy();
    fixture.databaseDoc.destroy();
  });
});


test.each([DatabaseViewLayout.Grid, DatabaseViewLayout.List, DatabaseViewLayout.Gallery])('groups the complete historical layout %s with bounded row documents', async (layout) => {
  const fixture = createGridGroupingFixture({ fieldType: FieldType.Checkbox, rowAValue: 'No', rowBValue: 'Yes' });
  const store = new DatabaseHistoryRowStore('history:groups');
  const rows = Array.from({ length: 400 }, (_, i) => ({ id: String(i), height: 36 }));

  fixture.view.set(YjsDatabaseKey.layout, layout);
  fixture.rowOrders.delete(0, fixture.rowOrders.length);
  fixture.rowOrders.push(rows);
  rows.forEach(({ id }, i) => {
    const doc = createRowDoc(id, 'database', { [fixture.fieldId]: createCell(FieldType.Checkbox, i % 2 ? 'Yes' : 'No') });

    store.add(id, Y.encodeStateAsUpdate(doc), 1);
    doc.destroy();
  });
  fixture.contextValue.rowMap = store.rows;
  fixture.contextValue.readOnly = true;
  fixture.contextValue.dataSource = { type: 'history', id: 'groups' };
  const before = Y.encodeStateAsUpdate(fixture.databaseDoc);
  const { result, unmount } = renderHook(() => useDatabaseGroupingSelector(layout), { wrapper: fixture.wrapper });

  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(result.current.groups.find((group) => group.id === 'Yes')?.rows).toHaveLength(200);
  expect(result.current.groups.find((group) => group.id === 'No')?.rows).toHaveLength(200);
  expect(store.cachedDocumentCount).toBeLessThanOrEqual(128);
  expect(Y.encodeStateAsUpdate(fixture.databaseDoc)).toEqual(before);
  unmount();
  store.destroy();
  fixture.rowA.destroy(); fixture.rowB.destroy(); fixture.databaseDoc.destroy();
});
