import { act, renderHook, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

import {
  DatabaseContext,
  DatabaseContextState,
  FieldVisibility,
  FieldType,
  useBoardLayoutSettings,
  useGroup,
} from '@/application/database-yjs';
import {
  useClearGroupByFieldDispatch,
  useGroupByFieldDispatch,
  useReorderGroupColumnDispatch,
  useSetAllGridGroupsVisibilityDispatch,
  useSetAllListGroupsVisibilityDispatch,
  useSetBoardColumnRenderedDispatch,
  useSetGridGroupVisibilityDispatch,
  useSetListGroupVisibilityDispatch,
  useSyncGridGroupColumnsDispatch,
  useToggleGridGroupCollapsedDispatch,
  useToggleGridHideEmptyGroups,
  useToggleListGroupCollapsedDispatch,
  useToggleListHideEmptyGroups,
  useToggleHiddenGroupColumnDispatch,
  useToggleHideEmptyGroups,
  useToggleHideUnGrouped,
  useUpdateDatabaseLayout,
} from '@/application/database-yjs/dispatch';
import { useSetBoardGroupCalculation, useToggleBoardColorColumns } from '@/application/database-yjs/dispatch/board';
import { useGroupByFieldDispatch as useGroupByFieldDispatchCompatibility } from '@/application/database-yjs/dispatch/group';
import { getOrCreateDatabaseHistoryManager, runDatabaseAction } from '@/application/database-yjs/history';
import { generateListFieldSettings } from '@/application/database-yjs/list-layout';
import { DatabaseViewLayout, GalleryCardSize, YDatabase, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

import type { ReactNode } from 'react';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));

jest.mock('@/components/main/app.hooks', () => ({
  useCurrentUser: () => undefined,
  useAuthenticatedUserIdOptional: () => undefined,
}));

function createDatabaseDoc({
  fieldId,
  groupId,
  groupColumns,
  includeLayoutSettings = true,
  viewId,
}: {
  fieldId: string;
  groupId: string;
  groupColumns: unknown[];
  includeLayoutSettings?: boolean;
  viewId: string;
}): YDoc {
  const doc = new Y.Doc() as unknown as YDoc;
  const sharedRoot = doc.getMap(YjsEditorKey.data_section);
  const database = new Y.Map();
  const fields = new Y.Map();
  const field = new Y.Map();
  const views = new Y.Map();
  const view = new Y.Map();
  const groups = new Y.Array();
  const group = new Y.Map();
  const columns = new Y.Array();

  field.set(YjsDatabaseKey.id, fieldId);
  field.set(YjsDatabaseKey.type, FieldType.SingleSelect);
  fields.set(fieldId, field);

  columns.push(groupColumns);
  group.set(YjsDatabaseKey.id, groupId);
  group.set(YjsDatabaseKey.field_id, fieldId);
  group.set(YjsDatabaseKey.type, FieldType.SingleSelect);
  group.set(YjsDatabaseKey.groups, columns);
  groups.push([group]);

  view.set(YjsDatabaseKey.groups, groups);
  if (includeLayoutSettings) {
    const layoutSettings = new Y.Map();
    const boardLayoutSetting = new Y.Map();

    boardLayoutSetting.set(YjsDatabaseKey.hide_empty_groups, false);
    layoutSettings.set('1', boardLayoutSetting);
    view.set(YjsDatabaseKey.layout_settings, layoutSettings);
  }

  views.set(viewId, view);

  database.set(YjsDatabaseKey.id, 'database-id');
  database.set(YjsDatabaseKey.fields, fields);
  database.set(YjsDatabaseKey.views, views);
  sharedRoot.set(YjsEditorKey.database, database);

  return doc;
}

function createWrapper(databaseDoc: YDoc, activeViewId: string) {
  const contextValue: DatabaseContextState = {
    readOnly: false,
    databaseDoc,
    databasePageId: activeViewId,
    activeViewId,
    rowMap: null,
    workspaceId: 'workspace-id',
  };

  return ({ children }: { children: ReactNode }) => (
    <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>
  );
}

describe('useGroup', () => {
  it('uses one canonical grouping dispatch through the compatibility module', () => {
    expect(useGroupByFieldDispatchCompatibility).toBe(useGroupByFieldDispatch);
  });

  it('keeps the column snapshot stable across unrelated view updates while observing group changes', () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'board-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [{ id: 'A', visible: true, group_color: 'appflowy_tint3' }],
      viewId,
    });
    const view = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database)
      ?.get(YjsDatabaseKey.views)?.get(viewId);
    const { result } = renderHook(() => useGroup(groupId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });
    const initialColumns = result.current.columns;

    act(() => { view?.set(YjsDatabaseKey.name, 'Renamed board'); });
    expect(result.current.columns).toBe(initialColumns);

    act(() => {
      const columns = view?.get(YjsDatabaseKey.groups)?.get(0)?.get(YjsDatabaseKey.groups);

      columns?.delete(0, 1);
      columns?.push([{ id: 'A', visible: false, group_color: 'appflowy_tint5' }]);
    });
    expect(result.current.columns).toEqual([
      { id: 'A', visible: false, visibleExplicit: true, groupColor: 'appflowy_tint5' },
    ]);
  });

  it.each<[FieldType, string[]]>([
    [FieldType.RichText, ['field-id']],
    [FieldType.Number, [
      'field-id', 'number_below_0', 'number_interval_0_10', 'number_interval_10_20',
      'number_interval_20_30', 'number_interval_30_40', 'number_interval_40_50',
      'number_interval_50_60', 'number_interval_60_70', 'number_interval_70_80',
      'number_interval_80_90', 'number_interval_closed_90_100', 'number_above_100',
    ]],
    [FieldType.URL, ['field-id']],
    [FieldType.Checkbox, ['Yes', 'No']],
    [FieldType.SingleSelect, ['field-id']],
    [FieldType.MultiSelect, ['field-id']],
    [FieldType.DateTime, ['field-id']],
  ])('creates desktop-compatible Grid group settings for field type %s', (fieldType, expectedColumnIds) => {
    const fieldId = 'field-id';
    const viewId = 'grid-view-id';
    const databaseDoc = createDatabaseDoc({ fieldId, groupId: 'old-group', groupColumns: [], viewId });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
    const field = database?.get(YjsDatabaseKey.fields)?.get(fieldId);

    view?.set(YjsDatabaseKey.layout, 0);
    view?.get(YjsDatabaseKey.groups)?.delete(0, 1);
    field?.set(YjsDatabaseKey.type, fieldType);
    const { result } = renderHook(useGroupByFieldDispatch, { wrapper: createWrapper(databaseDoc, viewId) });

    act(() => result.current(fieldId));

    const group = view?.get(YjsDatabaseKey.groups)?.get(0);

    expect(group?.get(YjsDatabaseKey.type)).toBe(fieldType);
    expect(group?.get(YjsDatabaseKey.groups)?.toJSON()).toEqual(expectedColumnIds.map((id) => ({ id, visible: true })));
    expect(
      group
        ?.get(YjsDatabaseKey.groups)
        ?.toArray()
        .every((column) => column instanceof Y.Map)
    ).toBe(true);
    expect(group?.get(YjsDatabaseKey.collapsed_group_ids)?.toArray()).toEqual([]);
    expect(group?.get(YjsDatabaseKey.content)).toBe(
      fieldType === FieldType.DateTime ? JSON.stringify({ hide_empty: false, condition: 0 }) :
        fieldType === FieldType.Number ? JSON.stringify({ hide_empty: false, mode: 2, range_start: '0', range_end: '100', range_interval: '10', sort_descending: false }) : ''
    );
    expect(view?.get(YjsDatabaseKey.layout_settings)?.get('0')?.get(YjsDatabaseKey.hide_empty_groups)).toBe(true);
  });

  it('can clear and immediately regroup by the same field with a fresh desktop-compatible setting', () => {
    const fieldId = 'field-id';
    const viewId = 'grid-view-id';
    const databaseDoc = createDatabaseDoc({ fieldId, groupId: 'old-group', groupColumns: [], viewId });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
    const { result } = renderHook(
      () => ({
        clear: useClearGroupByFieldDispatch(),
        groupBy: useGroupByFieldDispatch(),
      }),
      { wrapper: createWrapper(databaseDoc, viewId) }
    );

    act(() => {
      result.current.clear();
      result.current.groupBy(fieldId);
    });

    const group = view?.get(YjsDatabaseKey.groups)?.get(0);

    expect(view?.get(YjsDatabaseKey.groups)?.length).toBe(1);
    expect(group?.get(YjsDatabaseKey.id)).not.toBe('old-group');
    expect(group?.get(YjsDatabaseKey.field_id)).toBe(fieldId);
    expect(
      group
        ?.get(YjsDatabaseKey.groups)
        ?.toArray()
        .every((column) => column instanceof Y.Map)
    ).toBe(true);
  });

  it('preserves an existing Grid filter on the grouping field', () => {
    const fieldId = 'field-id';
    const viewId = 'grid-view-id';
    const databaseDoc = createDatabaseDoc({ fieldId, groupId: 'old-group', groupColumns: [], viewId });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
    const filters = new Y.Array<Y.Map<unknown>>();
    const filter = new Y.Map<unknown>();

    filter.set(YjsDatabaseKey.id, 'priority-vip-filter');
    filter.set(YjsDatabaseKey.field_id, fieldId);
    filter.set(YjsDatabaseKey.content, 'VIP');
    filters.push([filter]);
    view?.set(YjsDatabaseKey.layout, DatabaseViewLayout.Grid);
    view?.set(YjsDatabaseKey.filters, filters);
    view?.get(YjsDatabaseKey.groups)?.delete(0, 1);
    const { result } = renderHook(useGroupByFieldDispatch, { wrapper: createWrapper(databaseDoc, viewId) });

    act(() => result.current(fieldId));

    expect(view?.get(YjsDatabaseKey.groups)?.get(0)?.get(YjsDatabaseKey.field_id)).toBe(fieldId);
    expect(view?.get(YjsDatabaseKey.filters)?.length).toBe(1);
    expect(view?.get(YjsDatabaseKey.filters)?.get(0)).toBe(filter);
    expect(filter.get(YjsDatabaseKey.content)).toBe('VIP');
  });

  it('preserves a List filter and initializes List hide-empty metadata when grouping', () => {
    const fieldId = 'field-id';
    const viewId = 'list-view-id';
    const databaseDoc = createDatabaseDoc({ fieldId, groupId: 'old-group', groupColumns: [], viewId });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
    const filters = new Y.Array<Y.Map<unknown>>();
    const filter = new Y.Map<unknown>();

    filter.set(YjsDatabaseKey.id, 'list-filter');
    filter.set(YjsDatabaseKey.field_id, fieldId);
    filter.set(YjsDatabaseKey.content, 'VIP');
    filters.push([filter]);
    view?.set(YjsDatabaseKey.layout, DatabaseViewLayout.List);
    view?.set(YjsDatabaseKey.filters, filters);
    view?.get(YjsDatabaseKey.groups)?.delete(0, 1);
    const { result } = renderHook(useGroupByFieldDispatch, { wrapper: createWrapper(databaseDoc, viewId) });

    act(() => result.current(fieldId));

    expect(view?.get(YjsDatabaseKey.groups)?.get(0)?.get(YjsDatabaseKey.field_id)).toBe(fieldId);
    expect(view?.get(YjsDatabaseKey.filters)?.toArray()).toEqual([filter]);
    expect(view?.get(YjsDatabaseKey.layout_settings)?.get('4')?.get(YjsDatabaseKey.hide_empty_groups)).toBe(true);
    expect(view?.get(YjsDatabaseKey.layout_settings)?.has('0')).toBe(false);
  });

  it('retains the existing Board behavior of removing a filter on the grouping field', () => {
    const fieldId = 'field-id';
    const viewId = 'board-view-id';
    const databaseDoc = createDatabaseDoc({ fieldId, groupId: 'old-group', groupColumns: [], viewId });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
    const filters = new Y.Array<Y.Map<unknown>>();
    const filter = new Y.Map<unknown>();

    filter.set(YjsDatabaseKey.id, 'priority-vip-filter');
    filter.set(YjsDatabaseKey.field_id, fieldId);
    filter.set(YjsDatabaseKey.content, 'VIP');
    filters.push([filter]);
    view?.set(YjsDatabaseKey.layout, DatabaseViewLayout.Board);
    view?.set(YjsDatabaseKey.filters, filters);
    view?.get(YjsDatabaseKey.groups)?.delete(0, 1);
    const { result } = renderHook(useGroupByFieldDispatch, { wrapper: createWrapper(databaseDoc, viewId) });

    act(() => result.current(fieldId));

    expect(view?.get(YjsDatabaseKey.groups)?.get(0)?.get(YjsDatabaseKey.field_id)).toBe(fieldId);
    expect(view?.get(YjsDatabaseKey.filters)?.length).toBe(0);
  });

  it('migrates legacy group objects and preserves desktop group metadata while syncing dynamic IDs', () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'grid-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [
        { id: fieldId, visible: true },
        { group_color: 'appflowy_tint5', id: 'A', visible: false },
        { id: 'stale', visible: true },
      ],
      viewId,
    });
    const { result } = renderHook(() => useSyncGridGroupColumnsDispatch(groupId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    act(() => result.current([fieldId, 'A', 'B']));

    const columns = databaseDoc
      .getMap(YjsEditorKey.data_section)
      .get(YjsEditorKey.database)
      ?.get(YjsDatabaseKey.views)
      ?.get(viewId)
      ?.get(YjsDatabaseKey.groups)
      ?.get(0)
      ?.get(YjsDatabaseKey.groups);

    expect(columns?.toJSON()).toEqual([
      { id: fieldId, visible: true },
      { group_color: 'appflowy_tint5', id: 'A', visible: false },
      { id: 'stale', visible: true },
      { id: 'B', visible: true },
    ]);
    expect(columns?.toArray().every((column) => column instanceof Y.Map)).toBe(true);
  });

  it('deduplicates concurrently appended group maps while preserving the first map metadata', () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'grid-view-id';
    const firstA = new Y.Map();
    const duplicateA = new Y.Map();

    firstA.set(YjsDatabaseKey.id, 'A');
    firstA.set(YjsDatabaseKey.visible, false);
    firstA.set(YjsDatabaseKey.group_color, 'appflowy_tint5');
    duplicateA.set(YjsDatabaseKey.id, 'A');
    duplicateA.set(YjsDatabaseKey.visible, true);
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [{ id: fieldId, visible: true }, firstA, duplicateA, {}],
      viewId,
    });
    const { result } = renderHook(() => useSyncGridGroupColumnsDispatch(groupId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    act(() => result.current([fieldId, 'A']));

    const columns = databaseDoc
      .getMap(YjsEditorKey.data_section)
      .get(YjsEditorKey.database)
      ?.get(YjsDatabaseKey.views)
      ?.get(viewId)
      ?.get(YjsDatabaseKey.groups)
      ?.get(0)
      ?.get(YjsDatabaseKey.groups);

    expect(columns?.toJSON()).toEqual([
      { id: fieldId, visible: true },
      { group_color: 'appflowy_tint5', id: 'A', visible: false },
    ]);
    expect(columns?.get(1)).toBe(firstA);
  });

  it('keeps automatic group-column synchronization out of history and preserves redo', () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'grid-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [{ id: fieldId, visible: true }],
      viewId,
    });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const history = getOrCreateDatabaseHistoryManager(databaseDoc);

    runDatabaseAction(databaseDoc, { type: 'database.test-marker' }, () => {
      database?.set('history-marker', true);
    });
    history.undo();
    expect(history.canRedo()).toBe(true);

    const { result } = renderHook(() => useSyncGridGroupColumnsDispatch(groupId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    act(() => result.current([fieldId, 'new-dynamic-group']));

    const columns = database
      ?.get(YjsDatabaseKey.views)
      ?.get(viewId)
      ?.get(YjsDatabaseKey.groups)
      ?.get(0)
      ?.get(YjsDatabaseKey.groups);

    expect(columns?.toJSON()).toEqual([
      { id: fieldId, visible: true },
      { id: 'new-dynamic-group', visible: true },
    ]);
    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(true);

    act(() => {
      history.redo();
    });

    expect(database?.get('history-marker')).toBe(true);
    expect(columns?.toJSON()).toEqual([
      { id: fieldId, visible: true },
      { id: 'new-dynamic-group', visible: true },
    ]);
  });

  it('reorders nested group maps without losing visibility or group color', () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'grid-view-id';
    const groupA = new Y.Map();
    const groupB = new Y.Map();

    groupA.set(YjsDatabaseKey.id, 'A');
    groupA.set(YjsDatabaseKey.visible, false);
    groupA.set(YjsDatabaseKey.group_color, 'appflowy_tint5');
    groupB.set(YjsDatabaseKey.id, 'B');
    groupB.set(YjsDatabaseKey.visible, true);
    const databaseDoc = createDatabaseDoc({ fieldId, groupId, groupColumns: [groupA, groupB], viewId });
    const { result } = renderHook(() => useReorderGroupColumnDispatch(groupId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    act(() => result.current('B'));

    const columns = databaseDoc
      .getMap(YjsEditorKey.data_section)
      .get(YjsEditorKey.database)
      ?.get(YjsDatabaseKey.views)
      ?.get(viewId)
      ?.get(YjsDatabaseKey.groups)
      ?.get(0)
      ?.get(YjsDatabaseKey.groups);

    expect(columns?.toJSON()).toEqual([
      { id: 'B', visible: true },
      { group_color: 'appflowy_tint5', id: 'A', visible: false },
    ]);
    expect(columns?.toArray().every((column) => column instanceof Y.Map)).toBe(true);
  });

  it('falls back to default group columns when persisted board columns are empty', async () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'board-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [],
      viewId,
    });

    const { result } = renderHook(() => useGroup(groupId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    await waitFor(() => {
      expect(result.current.fieldId).toBe(fieldId);
    });

    expect(result.current.columns).toEqual([{ id: fieldId, visible: true, visibleExplicit: false }]);
  });

  it('persists dynamic Grid group visibility even when the group was generated from cell data', () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'grid-view-id';
    const databaseDoc = createDatabaseDoc({ fieldId, groupId, groupColumns: [{ id: fieldId, visible: true }], viewId });
    const { result } = renderHook(() => useSetGridGroupVisibilityDispatch(groupId, fieldId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    act(() => result.current('dynamic-text-value', false));

    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const columns = database
      ?.get(YjsDatabaseKey.views)
      ?.get(viewId)
      ?.get(YjsDatabaseKey.groups)
      ?.get(0)
      ?.get(YjsDatabaseKey.groups);

    expect(columns?.toJSON()).toEqual([
      { id: fieldId, visible: true },
      { id: 'dynamic-text-value', visible: false },
    ]);
  });

  it('can hide and restore every non-default Grid group in one transaction', () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'grid-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [
        { id: fieldId, visible: true },
        { id: 'A', visible: true },
        { id: 'B', visible: true },
      ],
      viewId,
    });
    const { result } = renderHook(() => useSetAllGridGroupsVisibilityDispatch(groupId, fieldId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });
    const getColumns = () =>
      databaseDoc
        .getMap(YjsEditorKey.data_section)
        .get(YjsEditorKey.database)
        ?.get(YjsDatabaseKey.views)
        ?.get(viewId)
        ?.get(YjsDatabaseKey.groups)
        ?.get(0)
        ?.get(YjsDatabaseKey.groups)
        ?.toJSON();

    act(() => result.current(['A', 'B'], false));
    expect(getColumns()).toEqual([
      { id: fieldId, visible: true },
      { id: 'A', visible: false },
      { id: 'B', visible: false },
    ]);

    act(() => result.current(['A', 'B'], true));
    expect(getColumns()).toEqual([
      { id: fieldId, visible: true },
      { id: 'A', visible: true },
      { id: 'B', visible: true },
    ]);
  });

  it('scans Grid group columns once when changing bulk visibility', () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'grid-view-id';
    const dynamicGroupIds = Array.from({ length: 250 }, (_, index) => `group-${index}`);
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [{ id: fieldId, visible: true }, ...dynamicGroupIds.map((id) => ({ id, visible: true }))],
      viewId,
    });
    const columns = databaseDoc
      .getMap(YjsEditorKey.data_section)
      .get(YjsEditorKey.database)
      ?.get(YjsDatabaseKey.views)
      ?.get(viewId)
      ?.get(YjsDatabaseKey.groups)
      ?.get(0)
      ?.get(YjsDatabaseKey.groups);
    const columnsToArray = jest.spyOn(columns, 'toArray');
    const { result } = renderHook(() => useSetAllGridGroupsVisibilityDispatch(groupId, fieldId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    columnsToArray.mockClear();
    act(() => result.current(dynamicGroupIds, false));

    expect(columnsToArray).toHaveBeenCalledTimes(1);
    expect(
      columns
        ?.toJSON()
        .slice(1)
        .every(({ visible }: { visible?: boolean }) => visible === false)
    ).toBe(true);
    columnsToArray.mockRestore();
  });

  it('persists Grid hide-empty and per-group collapse settings without changing Board settings', () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'grid-view-id';
    const databaseDoc = createDatabaseDoc({ fieldId, groupId, groupColumns: [{ id: fieldId, visible: true }], viewId });
    const { result } = renderHook(
      () => ({
        toggleCollapse: useToggleGridGroupCollapsedDispatch(groupId),
        toggleHideEmpty: useToggleGridHideEmptyGroups(),
      }),
      { wrapper: createWrapper(databaseDoc, viewId) }
    );

    act(() => {
      result.current.toggleHideEmpty(true);
      result.current.toggleCollapse('A', true);
    });

    const view = databaseDoc
      .getMap(YjsEditorKey.data_section)
      .get(YjsEditorKey.database)
      ?.get(YjsDatabaseKey.views)
      ?.get(viewId);

    expect(view?.get(YjsDatabaseKey.layout_settings)?.get('0')?.get(YjsDatabaseKey.hide_empty_groups)).toBe(true);
    expect(view?.get(YjsDatabaseKey.layout_settings)?.get('1')?.get(YjsDatabaseKey.hide_empty_groups)).toBe(false);
    expect(view?.get(YjsDatabaseKey.groups)?.get(0)?.get(YjsDatabaseKey.collapsed_group_ids)?.toArray()).toEqual(['A']);

    act(() => result.current.toggleCollapse('A', false));
    expect(view?.get(YjsDatabaseKey.groups)?.get(0)?.get(YjsDatabaseKey.collapsed_group_ids)?.toArray()).toEqual([]);
  });

  it('persists List grouping visibility, hide-empty, and collapse through List dispatch aliases', () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'list-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [
        { id: fieldId, visible: true },
        { id: 'A', visible: true },
        { id: 'B', visible: true },
      ],
      viewId,
    });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);

    view?.set(YjsDatabaseKey.layout, DatabaseViewLayout.List);
    const { result } = renderHook(
      () => ({
        setAllVisibility: useSetAllListGroupsVisibilityDispatch(groupId, fieldId),
        setVisibility: useSetListGroupVisibilityDispatch(groupId, fieldId),
        toggleCollapse: useToggleListGroupCollapsedDispatch(groupId),
        toggleHideEmpty: useToggleListHideEmptyGroups(),
      }),
      { wrapper: createWrapper(databaseDoc, viewId) }
    );

    act(() => {
      result.current.setVisibility('A', false);
      result.current.setAllVisibility(['B'], false);
      result.current.toggleCollapse('A', true);
      result.current.toggleHideEmpty(false);
    });

    expect(view?.get(YjsDatabaseKey.groups)?.get(0)?.get(YjsDatabaseKey.groups)?.toJSON()).toEqual([
      { id: fieldId, visible: true },
      { id: 'A', visible: false },
      { id: 'B', visible: false },
    ]);
    expect(view?.get(YjsDatabaseKey.groups)?.get(0)?.get(YjsDatabaseKey.collapsed_group_ids)?.toArray()).toEqual(['A']);
    expect(view?.get(YjsDatabaseKey.layout_settings)?.get('4')?.get(YjsDatabaseKey.hide_empty_groups)).toBe(false);
    expect(view?.get(YjsDatabaseKey.layout_settings)?.get('1')?.get(YjsDatabaseKey.hide_empty_groups)).toBe(false);
    expect(view?.get(YjsDatabaseKey.layout_settings)?.has('0')).toBe(false);
  });

  it('removes optional Grid grouping without affecting rows or fields', () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'grid-view-id';
    const databaseDoc = createDatabaseDoc({ fieldId, groupId, groupColumns: [{ id: fieldId, visible: true }], viewId });
    const { result } = renderHook(useClearGroupByFieldDispatch, {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    act(() => result.current());

    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);

    expect(view?.get(YjsDatabaseKey.groups)?.length).toBe(0);
    expect(database?.get(YjsDatabaseKey.fields)?.has(fieldId)).toBe(true);
  });

  it('clears observed group layout state when the active setting is removed', async () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'grid-view-id';
    const databaseDoc = createDatabaseDoc({ fieldId, groupId, groupColumns: [{ id: fieldId, visible: false }], viewId });
    const { result } = renderHook(
      () => ({
        clear: useClearGroupByFieldDispatch(),
        layoutSettings: useBoardLayoutSettings(),
      }),
      { wrapper: createWrapper(databaseDoc, viewId) }
    );

    await waitFor(() => {
      expect(result.current.layoutSettings.fieldId).toBe(fieldId);
      expect(result.current.layoutSettings.ungroupedColumnHidden).toBe(true);
    });

    act(() => result.current.clear());

    await waitFor(() => {
      expect(result.current.layoutSettings.fieldId).toBeNull();
      expect(result.current.layoutSettings.ungroupedColumnHidden).toBe(false);
    });
  });

  it('clears the persisted Board grouping when switching to Grid', async () => {
    const fieldId = 'field-id';
    const viewId = 'board-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId: 'board-group-id',
      groupColumns: [{ id: fieldId, visible: true }],
      viewId,
    });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);

    view?.set(YjsDatabaseKey.layout, DatabaseViewLayout.Board);
    const { result } = renderHook(() => useUpdateDatabaseLayout(viewId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    await act(async () => {
      await result.current(DatabaseViewLayout.Grid);
    });

    expect(view?.get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Grid);
    expect(view?.get(YjsDatabaseKey.groups)?.length).toBe(0);
  });

  it('preserves existing field settings when switching to an ungrouped List', async () => {
    const primaryFieldId = 'field-id';
    const viewId = 'board-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId: primaryFieldId,
      groupId: 'board-group-id',
      groupColumns: [{ id: primaryFieldId, visible: true }],
      viewId,
    });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
    const existingFieldSettings = new Y.Map();
    const primaryFieldSetting = new Y.Map();

    primaryFieldSetting.set(YjsDatabaseKey.visibility, FieldVisibility.AlwaysHidden);
    primaryFieldSetting.set(YjsDatabaseKey.wrap, true);
    primaryFieldSetting.set(YjsDatabaseKey.width, '420');
    existingFieldSettings.set(primaryFieldId, primaryFieldSetting);
    view?.set(YjsDatabaseKey.field_settings, existingFieldSettings);
    view?.set(YjsDatabaseKey.layout, DatabaseViewLayout.Board);
    const { result } = renderHook(() => useUpdateDatabaseLayout(viewId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    await act(async () => {
      await result.current(DatabaseViewLayout.List);
    });

    const listSetting = view?.get(YjsDatabaseKey.layout_settings)?.get('4');
    const fieldSettings = view?.get(YjsDatabaseKey.field_settings);

    expect(view?.get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.List);
    expect(view?.get(YjsDatabaseKey.groups)?.length).toBe(0);
    expect(view?.get(YjsDatabaseKey.layout_settings)?.get('1')?.get(YjsDatabaseKey.hide_empty_groups)).toBe(false);
    expect(listSetting?.toJSON()).toEqual({
      card_width: 0,
      display_mode: 1,
      show_cover: true,
      show_field_names: true,
      show_icon: true,
      visible_field_ids: [],
    });
    expect(fieldSettings).toBe(existingFieldSettings);
    expect(fieldSettings?.get(primaryFieldId)?.get(YjsDatabaseKey.visibility)).toBe(FieldVisibility.AlwaysHidden);
    expect(fieldSettings?.get(primaryFieldId)?.get(YjsDatabaseKey.wrap)).toBe(true);
    expect(fieldSettings?.get(primaryFieldId)?.get(YjsDatabaseKey.width)).toBe('420');
  });

  it('initializes a default Board group when the view has no persisted groups', async () => {
    const fieldId = 'field-id';
    const viewId = 'grid-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId: 'group-id',
      groupColumns: [],
      viewId,
    });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
    const fieldOrders = new Y.Array<{ id: string }>();

    fieldOrders.push([{ id: fieldId }]);
    view?.get(YjsDatabaseKey.groups)?.delete(0, 1);
    view?.set(YjsDatabaseKey.field_orders, fieldOrders);
    view?.set(YjsDatabaseKey.layout, DatabaseViewLayout.Grid);

    const { result } = renderHook(() => useUpdateDatabaseLayout(viewId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    await act(async () => {
      await result.current(DatabaseViewLayout.Board);
    });

    expect(view?.get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Board);
    expect(view?.get(YjsDatabaseKey.groups)?.length).toBe(1);
    expect(view?.get(YjsDatabaseKey.groups)?.get(0)?.get(YjsDatabaseKey.field_id)).toBe(fieldId);
  });

  it.each([
    ['a missing field', undefined],
    ['a RichText field', FieldType.RichText],
    ['a Number field', FieldType.Number],
    ['a URL field', FieldType.URL],
    ['a DateTime field', FieldType.DateTime],
  ])('replaces a persisted Board group that references %s', async (_description, fieldType) => {
    const fieldId = 'incompatible-field-id';
    const fallbackFieldId = 'board-field-id';
    const viewId = 'grid-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId: 'incompatible-group-id',
      groupColumns: [{ id: fieldId, visible: true }],
      viewId,
    });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const fields = database?.get(YjsDatabaseKey.fields);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
    const fieldOrders = new Y.Array<{ id: string }>();
    const fallbackField = new Y.Map();
    const incompatibleGroups = view?.get(YjsDatabaseKey.groups);

    if (fieldType === undefined) {
      fields?.delete(fieldId);
    } else {
      fields?.get(fieldId)?.set(YjsDatabaseKey.type, fieldType);
    }

    fallbackField.set(YjsDatabaseKey.id, fallbackFieldId);
    fallbackField.set(YjsDatabaseKey.type, FieldType.Checkbox);
    fields?.set(fallbackFieldId, fallbackField);
    fieldOrders.push([{ id: fieldId }, { id: fallbackFieldId }]);
    view?.set(YjsDatabaseKey.field_orders, fieldOrders);
    view?.set(YjsDatabaseKey.layout, DatabaseViewLayout.Grid);
    const { result } = renderHook(() => useUpdateDatabaseLayout(viewId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    await act(async () => {
      await result.current(DatabaseViewLayout.Board);
    });

    const boardGroups = view?.get(YjsDatabaseKey.groups);

    expect(view?.get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Board);
    expect(boardGroups).not.toBe(incompatibleGroups);
    expect(boardGroups?.get(0)?.get(YjsDatabaseKey.field_id)).toBe(fallbackFieldId);
    expect(boardGroups?.get(0)?.get(YjsDatabaseKey.type)).toBe(FieldType.Checkbox);
  });

  it('preserves field settings, layout settings, and Board groups across a Gallery round trip', async () => {
    const fieldId = 'selected-field-id';
    const fallbackFieldId = 'fallback-field-id';
    const viewId = 'board-view-id';
    const hiddenColumn = new Y.Map();
    const visibleColumn = new Y.Map();

    hiddenColumn.set(YjsDatabaseKey.id, 'hidden-option');
    hiddenColumn.set(YjsDatabaseKey.visible, false);
    hiddenColumn.set(YjsDatabaseKey.group_color, 'purple');
    visibleColumn.set(YjsDatabaseKey.id, 'visible-option');
    visibleColumn.set(YjsDatabaseKey.visible, true);

    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId: 'custom-board-group',
      groupColumns: [hiddenColumn, visibleColumn],
      viewId,
    });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const fields = database?.get(YjsDatabaseKey.fields);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
    const fallbackField = new Y.Map();
    const fieldOrders = new Y.Array<{ id: string }>();
    const fieldSettings = new Y.Map();
    const fieldSetting = new Y.Map();
    const layoutSettings = view?.get(YjsDatabaseKey.layout_settings);
    const boardSetting = layoutSettings?.get('1');
    const gallerySetting = new Y.Map();
    const persistedGroups = view?.get(YjsDatabaseKey.groups);
    const persistedGroup = persistedGroups?.get(0);
    const persistedColumns = persistedGroup?.get(YjsDatabaseKey.groups);
    const collapsedGroupIds = new Y.Array<string>();

    fallbackField.set(YjsDatabaseKey.id, fallbackFieldId);
    fallbackField.set(YjsDatabaseKey.type, FieldType.SingleSelect);
    fields?.set(fallbackFieldId, fallbackField);
    fieldOrders.push([{ id: fallbackFieldId }, { id: fieldId }]);
    fieldSetting.set(YjsDatabaseKey.visibility, FieldVisibility.AlwaysHidden);
    fieldSetting.set(YjsDatabaseKey.wrap, true);
    fieldSetting.set(YjsDatabaseKey.width, '420');
    fieldSettings.set(fieldId, fieldSetting);
    collapsedGroupIds.push(['hidden-option']);
    persistedGroup?.set(YjsDatabaseKey.collapsed_group_ids, collapsedGroupIds);
    persistedGroup?.set(YjsDatabaseKey.content, JSON.stringify({ hide_empty: true }));
    gallerySetting.set(YjsDatabaseKey.card_size, GalleryCardSize.Large);
    gallerySetting.set(YjsDatabaseKey.card_width, 420);
    layoutSettings?.set('5', gallerySetting);
    boardSetting?.set(YjsDatabaseKey.hide_empty_groups, true);
    view?.set(YjsDatabaseKey.field_orders, fieldOrders);
    view?.set(YjsDatabaseKey.field_settings, fieldSettings);
    view?.set(YjsDatabaseKey.layout, DatabaseViewLayout.Board);

    const { result } = renderHook(() => useUpdateDatabaseLayout(viewId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    await act(async () => {
      await result.current(DatabaseViewLayout.Gallery);
    });

    expect(view?.get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Gallery);
    expect(view?.get(YjsDatabaseKey.groups)).toBe(persistedGroups);
    expect(view?.get(YjsDatabaseKey.groups)?.get(0)).toBe(persistedGroup);
    expect(persistedGroup?.get(YjsDatabaseKey.id)).toBe('custom-board-group');
    expect(persistedGroup?.get(YjsDatabaseKey.field_id)).toBe(fieldId);
    expect(persistedGroup?.get(YjsDatabaseKey.groups)).toBe(persistedColumns);
    expect(persistedColumns?.toJSON()).toEqual([
      { group_color: 'purple', id: 'hidden-option', visible: false },
      { id: 'visible-option', visible: true },
    ]);
    expect(persistedGroup?.get(YjsDatabaseKey.collapsed_group_ids)).toBe(collapsedGroupIds);
    expect(collapsedGroupIds.toArray()).toEqual(['hidden-option']);
    expect(view?.get(YjsDatabaseKey.field_settings)).toBe(fieldSettings);
    expect(view?.get(YjsDatabaseKey.layout_settings)).toBe(layoutSettings);
    expect(view?.get(YjsDatabaseKey.layout_settings)?.get('1')).toBe(boardSetting);
    expect(view?.get(YjsDatabaseKey.layout_settings)?.get('5')).toBe(gallerySetting);
    expect(gallerySetting.get(YjsDatabaseKey.card_size)).toBe(GalleryCardSize.Large);
    expect(gallerySetting.get(YjsDatabaseKey.card_width)).toBe(420);

    await act(async () => {
      await result.current(DatabaseViewLayout.Board);
    });

    expect(view?.get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Board);
    expect(view?.get(YjsDatabaseKey.groups)).toBe(persistedGroups);
    expect(view?.get(YjsDatabaseKey.groups)?.get(0)).toBe(persistedGroup);
    expect(persistedGroup?.get(YjsDatabaseKey.field_id)).toBe(fieldId);
    expect(persistedGroup?.get(YjsDatabaseKey.groups)).toBe(persistedColumns);
    expect(persistedColumns?.toJSON()).toEqual([
      { group_color: 'purple', id: 'hidden-option', visible: false },
      { id: 'visible-option', visible: true },
    ]);
    expect(persistedGroup?.get(YjsDatabaseKey.collapsed_group_ids)).toBe(collapsedGroupIds);
    expect(collapsedGroupIds.toArray()).toEqual(['hidden-option']);
    expect(view?.get(YjsDatabaseKey.field_settings)).toBe(fieldSettings);
    expect(view?.get(YjsDatabaseKey.layout_settings)).toBe(layoutSettings);
    expect(view?.get(YjsDatabaseKey.layout_settings)?.get('1')).toBe(boardSetting);
    expect(view?.get(YjsDatabaseKey.layout_settings)?.get('5')).toBe(gallerySetting);
  });

  it('preserves other layouts and existing Calendar settings when switching to Calendar', async () => {
    const fieldId = 'date-field-id';
    const viewId = 'grid-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId: 'group-id',
      groupColumns: [{ id: fieldId, visible: true }],
      viewId,
    });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
    const fieldOrders = new Y.Array<{ id: string }>();
    const firstDateFieldId = 'first-date-field-id';
    const fieldSettings = new Y.Map();
    const fieldSetting = new Y.Map();
    const layoutSettings = view?.get(YjsDatabaseKey.layout_settings);
    const boardSetting = layoutSettings?.get('1');
    const calendarSetting = new Y.Map();
    const gallerySetting = new Y.Map();

    const firstDateField = new Y.Map();

    database?.get(YjsDatabaseKey.fields)?.get(fieldId)?.set(YjsDatabaseKey.type, FieldType.DateTime);
    firstDateField.set(YjsDatabaseKey.id, firstDateFieldId);
    firstDateField.set(YjsDatabaseKey.type, FieldType.DateTime);
    database?.get(YjsDatabaseKey.fields)?.set(firstDateFieldId, firstDateField);
    fieldOrders.push([{ id: firstDateFieldId }, { id: fieldId }]);
    fieldSetting.set(YjsDatabaseKey.visibility, FieldVisibility.AlwaysHidden);
    fieldSettings.set(fieldId, fieldSetting);
    calendarSetting.set(YjsDatabaseKey.field_id, fieldId);
    calendarSetting.set(YjsDatabaseKey.show_weekends, false);
    gallerySetting.set(YjsDatabaseKey.card_width, 360);
    layoutSettings?.set('2', calendarSetting);
    layoutSettings?.set('5', gallerySetting);
    view?.set(YjsDatabaseKey.field_orders, fieldOrders);
    view?.set(YjsDatabaseKey.field_settings, fieldSettings);
    view?.set(YjsDatabaseKey.layout, DatabaseViewLayout.Grid);

    const { result } = renderHook(() => useUpdateDatabaseLayout(viewId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    await act(async () => {
      await result.current(DatabaseViewLayout.Calendar);
    });

    expect(view?.get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Calendar);
    expect(view?.get(YjsDatabaseKey.field_settings)).toBe(fieldSettings);
    expect(view?.get(YjsDatabaseKey.layout_settings)).toBe(layoutSettings);
    expect(view?.get(YjsDatabaseKey.layout_settings)?.get('1')).toBe(boardSetting);
    expect(view?.get(YjsDatabaseKey.layout_settings)?.get('2')).toBe(calendarSetting);
    expect(view?.get(YjsDatabaseKey.layout_settings)?.get('5')).toBe(gallerySetting);
    expect(calendarSetting.get(YjsDatabaseKey.field_id)).toBe(fieldId);
    expect(calendarSetting.get(YjsDatabaseKey.show_weekends)).toBe(false);
  });

  it.each([
    ['deleted', true],
    ['converted', false],
  ])('refreshes a %s Calendar field while preserving the other Calendar options', async (_state, deleted) => {
    const invalidFieldId = 'invalid-date-field-id';
    const replacementFieldId = 'replacement-date-field-id';
    const viewId = 'grid-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId: invalidFieldId,
      groupId: 'group-id',
      groupColumns: [{ id: invalidFieldId, visible: true }],
      viewId,
    });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const fields = database?.get(YjsDatabaseKey.fields);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
    const fieldOrders = new Y.Array<{ id: string }>();
    const replacementField = new Y.Map();
    const calendarSetting = new Y.Map();
    const layoutSettings = view?.get(YjsDatabaseKey.layout_settings);

    if (deleted) {
      fields?.delete(invalidFieldId);
    } else {
      fields?.get(invalidFieldId)?.set(YjsDatabaseKey.type, FieldType.RichText);
    }

    replacementField.set(YjsDatabaseKey.id, replacementFieldId);
    replacementField.set(YjsDatabaseKey.type, FieldType.DateTime);
    fields?.set(replacementFieldId, replacementField);
    fieldOrders.push([{ id: invalidFieldId }, { id: replacementFieldId }]);
    calendarSetting.set(YjsDatabaseKey.field_id, invalidFieldId);
    calendarSetting.set(YjsDatabaseKey.layout_ty, 1);
    calendarSetting.set(YjsDatabaseKey.show_week_numbers, false);
    calendarSetting.set(YjsDatabaseKey.show_weekends, false);
    layoutSettings?.set('2', calendarSetting);
    view?.set(YjsDatabaseKey.field_orders, fieldOrders);
    view?.set(YjsDatabaseKey.layout, DatabaseViewLayout.Grid);
    const { result } = renderHook(() => useUpdateDatabaseLayout(viewId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    await act(async () => {
      await result.current(DatabaseViewLayout.Calendar);
    });

    expect(view?.get(YjsDatabaseKey.layout)).toBe(DatabaseViewLayout.Calendar);
    expect(view?.get(YjsDatabaseKey.layout_settings)?.get('2')).toBe(calendarSetting);
    expect(calendarSetting.toJSON()).toEqual({
      field_id: replacementFieldId,
      layout_ty: 1,
      show_week_numbers: false,
      show_weekends: false,
    });
  });

  it("keeps List's primary field visible when it is ordered after Desktop's three-field cutoff", () => {
    const primaryFieldId = 'field-id';
    const viewId = 'board-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId: primaryFieldId,
      groupId: 'board-group-id',
      groupColumns: [{ id: primaryFieldId, visible: true }],
      viewId,
    });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const fields = database?.get(YjsDatabaseKey.fields);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
    const fieldOrders = new Y.Array<{ id: string }>();
    const nonPrimaryFieldIds = ['field-1', 'field-2', 'field-3', 'field-4', 'field-5'];

    fields?.get(primaryFieldId)?.set(YjsDatabaseKey.is_primary, true);
    nonPrimaryFieldIds.forEach((fieldId) => {
      const field = new Y.Map<unknown>();

      field.set(YjsDatabaseKey.id, fieldId);
      field.set(YjsDatabaseKey.type, FieldType.RichText);
      fields?.set(fieldId, field);
    });
    fieldOrders.push(
      [
        nonPrimaryFieldIds[0],
        nonPrimaryFieldIds[1],
        nonPrimaryFieldIds[2],
        nonPrimaryFieldIds[3],
        primaryFieldId,
        nonPrimaryFieldIds[4],
      ].map((id) => ({ id }))
    );
    view?.set(YjsDatabaseKey.field_orders, fieldOrders);
    view?.set(
      YjsDatabaseKey.field_settings,
      generateListFieldSettings(database as YDatabase, view.get(YjsDatabaseKey.field_orders) as typeof fieldOrders)
    );
    const fieldSettings = view?.get(YjsDatabaseKey.field_settings);

    expect(fieldSettings?.get(primaryFieldId)?.get(YjsDatabaseKey.visibility)).toBe(FieldVisibility.AlwaysShown);
    nonPrimaryFieldIds.forEach((fieldId, index) => {
      expect(fieldSettings?.get(fieldId)?.get(YjsDatabaseKey.visibility)).toBe(
        index < 3 ? FieldVisibility.AlwaysShown : FieldVisibility.AlwaysHidden
      );
    });
  });

  it("ignores missing and duplicate field orders before applying List's three-field cutoff", () => {
    const primaryFieldId = 'field-id';
    const viewId = 'board-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId: primaryFieldId,
      groupId: 'board-group-id',
      groupColumns: [{ id: primaryFieldId, visible: true }],
      viewId,
    });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const fields = database?.get(YjsDatabaseKey.fields);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
    const fieldOrders = new Y.Array<{ id: string }>();
    const nonPrimaryFieldIds = ['field-1', 'field-2', 'field-3', 'field-4'];

    fields?.get(primaryFieldId)?.set(YjsDatabaseKey.is_primary, true);
    nonPrimaryFieldIds.forEach((fieldId) => {
      const field = new Y.Map<unknown>();

      field.set(YjsDatabaseKey.id, fieldId);
      field.set(YjsDatabaseKey.type, FieldType.RichText);
      fields?.set(fieldId, field);
    });
    fieldOrders.push(
      [
        'missing-field',
        primaryFieldId,
        primaryFieldId,
        nonPrimaryFieldIds[0],
        nonPrimaryFieldIds[0],
        nonPrimaryFieldIds[1],
        nonPrimaryFieldIds[2],
        nonPrimaryFieldIds[3],
      ].map((id) => ({ id }))
    );
    view?.set(YjsDatabaseKey.field_orders, fieldOrders);
    view?.set(
      YjsDatabaseKey.field_settings,
      generateListFieldSettings(database as YDatabase, view.get(YjsDatabaseKey.field_orders) as typeof fieldOrders)
    );
    const fieldSettings = view?.get(YjsDatabaseKey.field_settings);

    expect(fieldSettings?.get(primaryFieldId)?.get(YjsDatabaseKey.visibility)).toBe(FieldVisibility.AlwaysShown);
    nonPrimaryFieldIds.forEach((fieldId, index) => {
      expect(fieldSettings?.get(fieldId)?.get(YjsDatabaseKey.visibility)).toBe(
        index < 2 ? FieldVisibility.AlwaysShown : FieldVisibility.AlwaysHidden
      );
    });
  });

  it('materializes fallback columns before persisting their visibility', async () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const optionId = 'option-id';
    const viewId = 'board-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [],
      viewId,
    });
    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as Y.Map<unknown>;
    const fields = database.get(YjsDatabaseKey.fields) as Y.Map<Y.Map<unknown>>;
    const field = fields.get(fieldId)!;
    const typeOptions = new Y.Map();
    const selectOptions = new Y.Map();

    field.set(YjsDatabaseKey.type_option, typeOptions);
    typeOptions.set(String(FieldType.SingleSelect), selectOptions);
    selectOptions.set(
      YjsDatabaseKey.content,
      JSON.stringify({
        disable_color: false,
        options: [{ id: optionId, name: 'Option', color: 0 }],
      })
    );

    const fallbackColumns = [
      { id: fieldId, visible: true, visibleExplicit: false },
      { id: optionId, visible: true, visibleExplicit: false },
    ];
    const materializedColumns = [
      { id: fieldId, visible: true, visibleExplicit: true },
      { id: optionId, visible: true, visibleExplicit: true },
    ];
    const { result } = renderHook(
      () => ({
        group: useGroup(groupId),
        toggleHidden: useToggleHiddenGroupColumnDispatch(groupId, fieldId),
      }),
      {
        wrapper: createWrapper(databaseDoc, viewId),
      }
    );

    await waitFor(() => {
      expect(result.current.group.columns).toEqual(fallbackColumns);
    });

    expect(() => {
      act(() => {
        result.current.toggleHidden(optionId, false);
      });
    }).not.toThrow();

    await waitFor(() => {
      expect(result.current.group.columns).toEqual(materializedColumns);
    });

    const views = database.get(YjsDatabaseKey.views) as Y.Map<Y.Map<unknown>>;
    const view = views.get(viewId);
    const groups = view?.get(YjsDatabaseKey.groups) as Y.Array<Y.Map<unknown>>;
    const persistedColumns = groups.get(0).get(YjsDatabaseKey.groups) as Y.Array<unknown>;

    expect(persistedColumns.toJSON()).toEqual([
      { id: fieldId, visible: true },
      { id: optionId, visible: true },
    ]);
  });

  it('normalizes Y.Map group columns from persisted collab data', async () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const optionId = 'option-id';
    const viewId = 'board-view-id';
    const column = new Y.Map();

    column.set(YjsDatabaseKey.id, optionId);
    column.set(YjsDatabaseKey.visible, false);
    column.set(YjsDatabaseKey.group_color, 'appflowy_tint5');

    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [column],
      viewId,
    });

    const { result } = renderHook(() => useGroup(groupId), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    await waitFor(() => {
      expect(result.current.fieldId).toBe(fieldId);
    });

    expect(result.current.columns).toEqual([
      { groupColor: 'appflowy_tint5', id: optionId, visible: false, visibleExplicit: true },
    ]);
  });

  it('derives the ungrouped hidden state from the persisted visible flag written by desktop', async () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'board-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [{ id: fieldId, visible: false }],
      viewId,
    });

    const { result } = renderHook(() => useBoardLayoutSettings(), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    await waitFor(() => {
      expect(result.current.ungroupedColumnHidden).toBe(true);
    });

    expect(result.current.hideUnGroup).toBe(false);
  });

  it('lets an explicit visible flag override a stale legacy hide_ungrouped_column key', async () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'board-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [{ id: fieldId, visible: true }],
      viewId,
    });
    const view = databaseDoc
      .getMap(YjsEditorKey.data_section)
      .get(YjsEditorKey.database)
      ?.get(YjsDatabaseKey.views)
      ?.get(viewId);

    view?.get(YjsDatabaseKey.layout_settings)?.get('1')?.set(YjsDatabaseKey.hide_ungrouped_column, true);

    const { result } = renderHook(() => useBoardLayoutSettings(), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    await waitFor(() => {
      expect(result.current.hideUnGroup).toBe(true);
    });

    expect(result.current.ungroupedColumnHidden).toBe(false);
  });

  it('writes the canonical visible flag and mirrors the legacy key when toggling Show ungrouped', async () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'board-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [{ id: fieldId, visible: true }],
      viewId,
    });

    const { result } = renderHook(
      () => ({
        layoutSettings: useBoardLayoutSettings(),
        toggleHideUnGrouped: useToggleHideUnGrouped(),
      }),
      {
        wrapper: createWrapper(databaseDoc, viewId),
      }
    );

    act(() => {
      result.current.toggleHideUnGrouped(true);
    });

    await waitFor(() => {
      expect(result.current.layoutSettings.ungroupedColumnHidden).toBe(true);
    });

    expect(result.current.layoutSettings.hideUnGroup).toBe(true);

    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as Y.Map<unknown>;
    const views = database.get(YjsDatabaseKey.views) as Y.Map<Y.Map<unknown>>;
    const groups = views.get(viewId)?.get(YjsDatabaseKey.groups) as Y.Array<Y.Map<unknown>>;
    const persistedColumns = groups.get(0).get(YjsDatabaseKey.groups) as Y.Array<unknown>;

    expect(persistedColumns.toJSON()).toEqual([{ id: fieldId, visible: false }]);
  });

  it('keeps Hidden Groups collapsed when the collapse setting is absent', async () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'board-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [{ id: fieldId, visible: true }],
      viewId,
    });
    const view = databaseDoc
      .getMap(YjsEditorKey.data_section)
      .get(YjsEditorKey.database)
      ?.get(YjsDatabaseKey.views)
      ?.get(viewId);

    view?.get(YjsDatabaseKey.layout_settings)?.get('1')?.set(YjsDatabaseKey.hide_ungrouped_column, true);

    const { result } = renderHook(() => useBoardLayoutSettings(), {
      wrapper: createWrapper(databaseDoc, viewId),
    });

    await waitFor(() => {
      expect(result.current.hideUnGroup).toBe(true);
    });

    expect(result.current.isCollapsed).toBe(true);
  });

  it('persists and observes the shared hide empty groups Board setting', async () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const viewId = 'board-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [{ id: fieldId, visible: true }],
      includeLayoutSettings: false,
      viewId,
    });

    const { result } = renderHook(
      () => ({
        layoutSettings: useBoardLayoutSettings(),
        toggleHideEmptyGroups: useToggleHideEmptyGroups(),
      }),
      {
        wrapper: createWrapper(databaseDoc, viewId),
      }
    );

    expect(result.current.layoutSettings.hideEmptyGroups).toBe(false);

    act(() => {
      result.current.toggleHideEmptyGroups(true);
    });

    await waitFor(() => {
      expect(result.current.layoutSettings.hideEmptyGroups).toBe(true);
    });
  });

  it('persists and observes explicitly shown empty Board groups', async () => {
    const fieldId = 'field-id';
    const groupId = 'group-id';
    const emptyGroupId = 'empty-group-id';
    const viewId = 'board-view-id';
    const databaseDoc = createDatabaseDoc({
      fieldId,
      groupId,
      groupColumns: [{ id: emptyGroupId, visible: true }],
      viewId,
    });

    const { result } = renderHook(
      () => ({
        layoutSettings: useBoardLayoutSettings(),
        setColumnRendered: useSetBoardColumnRenderedDispatch(groupId, fieldId),
        toggleHideEmptyGroups: useToggleHideEmptyGroups(),
      }),
      {
        wrapper: createWrapper(databaseDoc, viewId),
      }
    );

    act(() => {
      result.current.toggleHideEmptyGroups(true);
      result.current.setColumnRendered(emptyGroupId, true, true);
    });

    await waitFor(() => {
      expect(result.current.layoutSettings.shownEmptyGroupIds).toEqual(new Set([emptyGroupId]));
    });

    act(() => {
      result.current.setColumnRendered(emptyGroupId, false, true);
    });

    await waitFor(() => {
      expect(result.current.layoutSettings.shownEmptyGroupIds).toEqual(new Set());
    });

    const database = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database);
    const view = database?.get(YjsDatabaseKey.views)?.get(viewId);
    const groups = view?.get(YjsDatabaseKey.groups) as Y.Array<Y.Map<unknown>>;
    const columns = groups.get(0).get(YjsDatabaseKey.groups) as Y.Array<{ id: string; visible: boolean }>;

    expect(columns.toJSON()).toEqual([{ id: emptyGroupId, visible: false }]);
  });
});

describe('useBoardLayoutSettings: color columns and column calculation (WP09)', () => {
  const fieldId = 'field-id';
  const groupId = 'group-id';
  const viewId = 'board-view-id';

  function boardLayout(databaseDoc: YDoc) {
    return databaseDoc
      .getMap(YjsEditorKey.data_section)
      .get(YjsEditorKey.database)
      ?.get(YjsDatabaseKey.views)
      ?.get(viewId)
      ?.get(YjsDatabaseKey.layout_settings)
      ?.get('1') as Y.Map<unknown>;
  }

  function addNumberField(databaseDoc: YDoc, id: string) {
    const fields = databaseDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database)?.get(YjsDatabaseKey.fields);
    const field = new Y.Map();

    field.set(YjsDatabaseKey.id, id);
    field.set(YjsDatabaseKey.name, 'Estimate');
    field.set(YjsDatabaseKey.type, FieldType.Number);
    fields?.set(id, field as never);
    return field;
  }

  it('reads show_color_columns as on only when it is stored as true, and the default card count', async () => {
    const databaseDoc = createDatabaseDoc({ fieldId, groupId, groupColumns: [], viewId });
    const { result } = renderHook(() => useBoardLayoutSettings(), { wrapper: createWrapper(databaseDoc, viewId) });

    expect(result.current.showColorColumns).toBe(false);
    expect(result.current.groupCalculation).toBeUndefined();
    act(() => {
      boardLayout(databaseDoc).set(YjsDatabaseKey.show_color_columns, 'true');
    });
    expect(result.current.showColorColumns).toBe(false);
    act(() => {
      boardLayout(databaseDoc).set(YjsDatabaseKey.show_color_columns, true);
    });
    await waitFor(() => expect(result.current.showColorColumns).toBe(true));
  });

  it('reads a stored calculation against the fields and falls back to the card count when it cannot', async () => {
    const databaseDoc = createDatabaseDoc({ fieldId, groupId, groupColumns: [], viewId });
    const estimate = addNumberField(databaseDoc, 'estimate');
    const { result } = renderHook(() => useBoardLayoutSettings(), { wrapper: createWrapper(databaseDoc, viewId) });

    act(() => {
      boardLayout(databaseDoc).set(YjsDatabaseKey.group_calculation, { type: 4, field_id: 'estimate' });
    });
    await waitFor(() => expect(result.current.groupCalculation).toEqual({ type: 4, fieldId: 'estimate' }));
    // The field changes type: a text field has no Sum, so the column shows its count again.
    act(() => {
      estimate.set(YjsDatabaseKey.type, FieldType.RichText);
    });
    await waitFor(() => expect(result.current.groupCalculation).toBeUndefined());
    act(() => {
      estimate.set(YjsDatabaseKey.type, FieldType.Number);
    });
    await waitFor(() => expect(result.current.groupCalculation).toEqual({ type: 4, fieldId: 'estimate' }));
    act(() => {
      boardLayout(databaseDoc).set(YjsDatabaseKey.group_calculation, { type: 5, field_id: '' });
    });
    await waitFor(() => expect(result.current.groupCalculation).toBeUndefined());
  });

  it('writes color columns and the calculation key by key, keeping every other board key', async () => {
    const databaseDoc = createDatabaseDoc({ fieldId, groupId, groupColumns: [], viewId });

    addNumberField(databaseDoc, 'estimate');
    boardLayout(databaseDoc).set('future_board_key', { x: 1 });
    const { result } = renderHook(
      () => ({
        settings: useBoardLayoutSettings(),
        toggleColorColumns: useToggleBoardColorColumns(),
        setCalculation: useSetBoardGroupCalculation(),
      }),
      { wrapper: createWrapper(databaseDoc, viewId) }
    );

    act(() => {
      result.current.toggleColorColumns(true);
    });
    act(() => {
      result.current.setCalculation({ type: 4, fieldId: 'estimate' });
    });
    await waitFor(() => expect(result.current.settings.groupCalculation).toEqual({ type: 4, fieldId: 'estimate' }));
    expect(boardLayout(databaseDoc).toJSON()).toEqual({
      hide_empty_groups: false,
      future_board_key: { x: 1 },
      show_color_columns: true,
      group_calculation: { type: 4, field_id: 'estimate' },
    });
    act(() => {
      result.current.setCalculation(null);
    });
    expect(boardLayout(databaseDoc).get(YjsDatabaseKey.group_calculation)).toEqual({ type: 5, field_id: '' });
    expect(boardLayout(databaseDoc).get('future_board_key')).toEqual({ x: 1 });
  });
});
