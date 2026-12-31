import { renderHook } from '@testing-library/react';
import * as Y from 'yjs';

import { DatabaseContext, DatabaseContextState, FieldType, GridGrouping, Row } from '@/application/database-yjs';
import { YDoc } from '@/application/types';

import { RenderRow, RenderRowType, useRenderRows } from '../useRenderRows';

import type { ReactNode } from 'react';

function createWrapper() {
  const contextValue: DatabaseContextState = {
    readOnly: false,
    databaseDoc: new Y.Doc() as unknown as YDoc,
    databasePageId: 'database-id',
    activeViewId: 'view-id',
    rowMap: {},
    workspaceId: 'workspace-id',
  };

  return ({ children }: { children: ReactNode }) => (
    <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>
  );
}

describe('useRenderRows', () => {
  it('allows row creation only in the unverified group using native type identity', () => {
    const grouping: GridGrouping = {
      isGrouped: true,
      fieldId: 'ordinary-native-id',
      fieldType: FieldType.Verification,
      hideEmptyGroups: false,
      ready: true,
      groups: [],
      visibleGroups: ['unverified', 'verified', 'expired'].map((id) => ({
        id,
        label: id,
        rows: [],
        isDefault: false,
        visible: true,
        hidden: false,
        automaticallyHidden: false,
        collapsed: false,
      })),
    };
    const { result } = renderHook(() => useRenderRows([], { grouping }), { wrapper: createWrapper() });

    expect(result.current.rows.filter((row) => row.type === RenderRowType.NewRow).map((row) => row.groupId)).toEqual([
      'unverified',
    ]);
  });

  it('renders the loading placeholder above the new-row control while rows are loading', () => {
    const { result } = renderHook(() => useRenderRows(undefined), {
      wrapper: createWrapper(),
    });

    expect(result.current.rows.map((row) => row.type)).toEqual([
      RenderRowType.Header,
      RenderRowType.PlaceholderRow,
      RenderRowType.NewRow,
    ]);
  });

  it('keeps row creation outside automatically computed Created time groups', () => {
    const grouping: GridGrouping = {
      isGrouped: true,
      fieldId: 'created',
      activeGroupIds: ['today'],
      fieldType: FieldType.CreatedTime,
      hideEmptyGroups: true,
      ready: true,
      groups: [],
      visibleGroups: [
        {
          id: 'today', label: 'Today', rows: [{ id: 'row-1', height: 0 }],
          isDefault: false, visible: true, hidden: false, automaticallyHidden: false, collapsed: false,
        },
      ],
    };
    const { result } = renderHook(() => useRenderRows([], { grouping }), { wrapper: createWrapper() });

    expect(result.current.rows.map((row) => row.type)).not.toContain(RenderRowType.NewRow);
    expect(result.current.rows.find((row) => row.type === RenderRowType.Row)).toMatchObject({
      groupFieldType: FieldType.CreatedTime,
    });
  });

  it('renders every visible group as one virtualized stream with repeated field headers', () => {
    const grouping: GridGrouping = {
      isGrouped: true,
      groupId: 'group-config',
      fieldId: 'status',
      fieldName: 'Status',
      fieldType: 3,
      hideEmptyGroups: true,
      ready: true,
      groups: [],
      visibleGroups: [
        {
          id: 'todo',
          label: 'To do',
          rows: [{ id: 'row-1', height: 0 }],
          isDefault: false,
          visible: true,
          hidden: false,
          automaticallyHidden: false,
          collapsed: false,
        },
        {
          id: 'done',
          label: 'Done',
          rows: [{ id: 'row-2', height: 0 }],
          isDefault: false,
          visible: true,
          hidden: false,
          automaticallyHidden: false,
          collapsed: false,
        },
      ],
    };
    const { result } = renderHook(() => useRenderRows([], { grouping }), { wrapper: createWrapper() });

    expect(result.current.rows.map((row) => row.type)).toEqual([
      RenderRowType.GroupHeader,
      RenderRowType.Header,
      RenderRowType.Row,
      RenderRowType.NewRow,
      RenderRowType.GroupSeparator,
      RenderRowType.GroupHeader,
      RenderRowType.Header,
      RenderRowType.Row,
      RenderRowType.NewRow,
      RenderRowType.GroupSeparator,
      RenderRowType.CalculateRow,
    ]);
    expect(result.current.rows.filter((row) => row.type === RenderRowType.NewRow).map((row) => row.groupId)).toEqual([
      'todo',
      'done',
    ]);
    expect(
      result.current.rows
        .filter((row) => row.type === RenderRowType.Row)
        .map((row) => ({ groupFieldId: row.groupFieldId, groupId: row.groupId, rowId: row.rowId }))
    ).toEqual([
      { groupFieldId: 'status', groupId: 'todo', rowId: 'row-1' },
      { groupFieldId: 'status', groupId: 'done', rowId: 'row-2' },
    ]);
  });

  it('keeps a collapsed group header mounted while removing its table rows', () => {
    const grouping: GridGrouping = {
      isGrouped: true,
      hideEmptyGroups: true,
      ready: true,
      groups: [],
      visibleGroups: [
        {
          id: 'todo',
          label: 'To do',
          rows: [{ id: 'row-1', height: 0 }],
          isDefault: false,
          visible: true,
          hidden: false,
          automaticallyHidden: false,
          collapsed: true,
        },
      ],
    };
    const { result } = renderHook(() => useRenderRows([], { grouping }), { wrapper: createWrapper() });

    expect(result.current.rows.map((row) => row.type)).toEqual([
      RenderRowType.GroupHeader,
      RenderRowType.GroupSeparator,
      RenderRowType.CalculateRow,
    ]);
  });

  it('keeps exact large-group counts while limiting the mounted row stream', () => {
    const alphaRows = Array.from({ length: 60 }, (_, index) => ({ id: `alpha-${index}`, height: 0 }));
    const betaRows = Array.from({ length: 40 }, (_, index) => ({ id: `beta-${index}`, height: 0 }));
    const grouping: GridGrouping = {
      isGrouped: true,
      groupId: 'group-config',
      fieldId: 'status',
      fieldName: 'Status',
      fieldType: 3,
      hideEmptyGroups: true,
      ready: true,
      groups: [],
      visibleGroups: [
        {
          id: 'alpha',
          label: 'Alpha',
          rows: alphaRows,
          isDefault: false,
          visible: true,
          hidden: false,
          automaticallyHidden: false,
          collapsed: false,
        },
        {
          id: 'beta',
          label: 'Beta',
          rows: betaRows,
          isDefault: false,
          visible: true,
          hidden: false,
          automaticallyHidden: false,
          collapsed: false,
        },
      ],
    };
    const { result } = renderHook(() => useRenderRows([], { grouping, visibleRowLimit: 25 }), {
      wrapper: createWrapper(),
    });
    const groupHeaders = result.current.rows.filter((row) => row.type === RenderRowType.GroupHeader);
    const mountedRows = result.current.rows.filter((row) => row.type === RenderRowType.Row);

    expect(groupHeaders.map((row) => [row.groupId, row.groupRowCount])).toEqual([
      ['alpha', 60],
      ['beta', 40],
    ]);
    expect(groupHeaders.reduce((total, row) => total + (row.groupRowCount ?? 0), 0)).toBe(100);
    expect(mountedRows).toHaveLength(25);
    expect(result.current.remainingRowCount).toBe(75);
    expect(result.current.lastVisibleRowId).toBe('alpha-24');
  });

  it('uses group-qualified keys when a MultiSelect row appears in multiple groups', () => {
    const sharedRow = { id: 'row-shared', height: 0 };
    const grouping: GridGrouping = {
      isGrouped: true,
      hideEmptyGroups: true,
      ready: true,
      groups: [],
      visibleGroups: [
        {
          id: 'alpha',
          label: 'Alpha',
          rows: [sharedRow],
          isDefault: false,
          visible: true,
          hidden: false,
          automaticallyHidden: false,
          collapsed: false,
        },
        {
          id: 'beta',
          label: 'Beta',
          rows: [sharedRow],
          isDefault: false,
          visible: true,
          hidden: false,
          automaticallyHidden: false,
          collapsed: false,
        },
      ],
    };
    const { result } = renderHook(() => useRenderRows([], { grouping }), { wrapper: createWrapper() });
    const rowKeys = result.current.rows.filter((row) => row.type === RenderRowType.Row).map((row) => row.key);

    expect(rowKeys).toEqual(['group:alpha:row:row-shared', 'group:beta:row:row-shared']);
    expect(new Set(rowKeys).size).toBe(2);
  });

  it('renders the rows read so far above a loading row', () => {
    const hydrating = { ready: 100, total: 500 };
    const rows = [
      { id: 'row-1', height: 36 },
      { id: 'row-2', height: 36 },
    ];
    const { result } = renderHook(() => useRenderRows(rows, { hydrating }), {
      wrapper: createWrapper(),
    });

    // No calculation row: calculations summarize the complete result only.
    expect(result.current.rows.map((row) => row.type)).toEqual([
      RenderRowType.Header,
      RenderRowType.Row,
      RenderRowType.Row,
      RenderRowType.PlaceholderRow,
      RenderRowType.NewRow,
    ]);
    expect(result.current.lastVisibleRowId).toBe('row-2');
  });

  it('keeps the stream of the rows read so far while only the progress or the grouping object changes', () => {
    const rows = [
      { id: 'row-1', height: 36 },
      { id: 'row-2', height: 36 },
    ];
    const ungrouped = (): GridGrouping => ({
      isGrouped: false,
      hideEmptyGroups: false,
      ready: true,
      activeGroupIds: [],
      groups: [],
      visibleGroups: [],
    });
    const { result, rerender } = renderHook(
      ({ ready, grouping }: { ready: number; grouping: GridGrouping }) =>
        useRenderRows(rows, { grouping, hydrating: { ready, total: 500 } }),
      { wrapper: createWrapper(), initialProps: { ready: 100, grouping: ungrouped() } }
    );
    const firstStream = result.current.rows;

    // The loading row reads the progress itself; the rows shown do not re-render.
    rerender({ ready: 300, grouping: ungrouped() });
    expect(result.current.rows).toBe(firstStream);

    rerender({ ready: 300, grouping: ungrouped() });
    expect(result.current.rows).toBe(firstStream);
  });

  it('keeps the render row of every row that stays in the stream when rows are appended', () => {
    const { result, rerender } = renderHook(
      ({ rows }: { rows: { id: string; height: number }[] }) =>
        useRenderRows(rows, { hydrating: { ready: rows.length, total: 500 } }),
      {
        wrapper: createWrapper(),
        initialProps: {
          rows: [
            { id: 'row-1', height: 36 },
            { id: 'row-2', height: 36 },
          ],
        },
      }
    );
    const dataRows = (stream: typeof result.current.rows) => stream.filter((row) => row.type === RenderRowType.Row);
    const [first, second] = dataRows(result.current.rows);

    rerender({
      rows: [
        { id: 'row-1', height: 36 },
        { id: 'row-2', height: 36 },
        { id: 'row-3', height: 36 },
      ],
    });

    const appended = dataRows(result.current.rows);

    // A memoized grid row compares its render row by identity: the rows above do not re-render.
    expect(appended).toHaveLength(3);
    expect(appended[0]).toBe(first);
    expect(appended[1]).toBe(second);
    expect(appended[2]).toEqual({ type: RenderRowType.Row, rowId: 'row-3' });
    expect(result.current.lastVisibleRowId).toBe('row-3');

    // Rows that leave the stream drop out; the one that stays keeps its render row.
    rerender({ rows: [{ id: 'row-2', height: 36 }] });
    expect(dataRows(result.current.rows)).toHaveLength(1);
    expect(dataRows(result.current.rows)[0]).toBe(second);
    expect(result.current.lastVisibleRowId).toBe('row-2');
  });

  it('renders a partial result without matches as loading, never as an empty result', () => {
    const { result } = renderHook(() => useRenderRows([], { hydrating: { ready: 100, total: 500 } }), {
      wrapper: createWrapper(),
    });

    expect(result.current.rows.map((row) => row.type)).toEqual([
      RenderRowType.Header,
      RenderRowType.PlaceholderRow,
      RenderRowType.NewRow,
    ]);
  });

  it('keeps the loading placeholder of a view that waits for every row', () => {
    const { result } = renderHook(() => useRenderRows(undefined, { hydrating: { ready: 100, total: 500 } }), {
      wrapper: createWrapper(),
    });

    expect(result.current.rows.map((row) => row.type)).toEqual([
      RenderRowType.Header,
      RenderRowType.PlaceholderRow,
      RenderRowType.NewRow,
    ]);
  });

  it('keeps the load-more row above the loading row of a limited embedded grid', () => {
    const rows = [
      { id: 'row-1', height: 36 },
      { id: 'row-2', height: 36 },
      { id: 'row-3', height: 36 },
    ];
    const { result } = renderHook(
      () => useRenderRows(rows, { visibleRowLimit: 2, hydrating: { ready: 100, total: 500 } }),
      { wrapper: createWrapper() }
    );

    expect(result.current.rows.map((row) => row.type)).toEqual([
      RenderRowType.Header,
      RenderRowType.Row,
      RenderRowType.Row,
      RenderRowType.LoadMoreRow,
      RenderRowType.PlaceholderRow,
      RenderRowType.NewRow,
    ]);
    expect(result.current.remainingRowCount).toBe(1);
  });

  it('renders an empty filtered result instead of treating it as loading', () => {
    const { result } = renderHook(() => useRenderRows([]), {
      wrapper: createWrapper(),
    });

    expect(result.current.rows.map((row) => row.type)).toEqual([
      RenderRowType.Header,
      RenderRowType.NewRow,
      RenderRowType.CalculateRow,
    ]);
  });

  it('does not limit rows when no visible row limit is provided', () => {
    const rows = [{ id: 'row-1' }, { id: 'row-2' }, { id: 'row-3' }];
    const { result } = renderHook(() => useRenderRows(rows), {
      wrapper: createWrapper(),
    });

    expect(result.current.rows.map((row) => row.type)).toEqual([
      RenderRowType.Header,
      RenderRowType.Row,
      RenderRowType.Row,
      RenderRowType.Row,
      RenderRowType.NewRow,
      RenderRowType.CalculateRow,
    ]);
    expect(result.current.remainingRowCount).toBe(0);
    expect(result.current.lastVisibleRowId).toBe('row-3');
  });

  it('adds a load-more row when a visible row limit hides rows', () => {
    const rows = [{ id: 'row-1' }, { id: 'row-2' }, { id: 'row-3' }, { id: 'row-4' }];
    const { result } = renderHook(() => useRenderRows(rows, { visibleRowLimit: 2 }), {
      wrapper: createWrapper(),
    });

    expect(result.current.rows.map((row) => row.type)).toEqual([
      RenderRowType.Header,
      RenderRowType.Row,
      RenderRowType.Row,
      RenderRowType.LoadMoreRow,
      RenderRowType.NewRow,
      RenderRowType.CalculateRow,
    ]);
    expect(result.current.remainingRowCount).toBe(2);
    expect(result.current.lastVisibleRowId).toBe('row-2');
  });

  describe('with the row that the user edits', () => {
    const rowsOf = (...ids: string[]): Row[] => ids.map((id) => ({ id, height: 36 }));
    const rows = rowsOf('row-1', 'row-2', 'row-3', 'row-4');
    const rowIds = (stream: RenderRow[]) => stream.filter((row) => row.type === RenderRowType.Row).map((row) => row.rowId);

    it('shows it above the load-more row when it is behind the limit', () => {
      const { result } = renderHook(() => useRenderRows(rows, { visibleRowLimit: 2, editedRowId: 'row-4' }), {
        wrapper: createWrapper(),
      });

      expect(result.current.rows.map((row) => row.type)).toEqual([
        RenderRowType.Header,
        RenderRowType.Row,
        RenderRowType.Row,
        RenderRowType.Row,
        RenderRowType.LoadMoreRow,
        RenderRowType.NewRow,
        RenderRowType.CalculateRow,
      ]);
      expect(rowIds(result.current.rows)).toEqual(['row-1', 'row-2', 'row-4']);
      expect(result.current.remainingRowCount).toBe(1);
      // A new row goes below the rows that the limit allows, where it is shown.
      expect(result.current.lastVisibleRowId).toBe('row-2');
    });

    it('leaves the rows as they are when it is not behind the limit, or not in the result', () => {
      const { result, rerender } = renderHook(
        ({ editedRowId }: { editedRowId?: string }) => useRenderRows(rows, { visibleRowLimit: 2, editedRowId }),
        { wrapper: createWrapper(), initialProps: {} }
      );
      const stream = result.current.rows;

      for (const editedRowId of ['row-1', 'row-2', 'filtered-out']) {
        rerender({ editedRowId });
        expect(result.current.rows).toBe(stream);
      }
    });

    it('shows it at the end of its group', () => {
      const group = (id: string, groupRows: Row[]) => ({
        id,
        label: id,
        rows: groupRows,
        isDefault: false,
        visible: true,
        hidden: false,
        automaticallyHidden: false,
        collapsed: false,
      });
      const grouping: GridGrouping = {
        isGrouped: true,
        hideEmptyGroups: true,
        ready: true,
        activeGroupIds: ['todo', 'done'],
        groups: [],
        visibleGroups: [group('todo', rows), group('done', rowsOf('row-5', 'row-6'))],
      };
      const { result, rerender } = renderHook(
        ({ editedRowId }: { editedRowId: string }) =>
          useRenderRows([], { grouping, visibleRowLimit: 2, editedRowId }),
        { wrapper: createWrapper(), initialProps: { editedRowId: 'row-4' } }
      );

      expect(result.current.rows.map((row) => row.rowId ?? row.type)).toEqual([
        RenderRowType.GroupHeader,
        RenderRowType.Header,
        'row-1',
        'row-2',
        'row-4',
        RenderRowType.NewRow,
        RenderRowType.GroupSeparator,
        RenderRowType.GroupHeader,
        RenderRowType.Header,
        RenderRowType.NewRow,
        RenderRowType.GroupSeparator,
        RenderRowType.LoadMoreRow,
        RenderRowType.CalculateRow,
      ]);
      expect(result.current.remainingRowCount).toBe(3);
      expect(result.current.lastVisibleRowId).toBe('row-2');

      rerender({ editedRowId: 'row-6' });
      expect(rowIds(result.current.rows)).toEqual(['row-1', 'row-2', 'row-6']);
      expect(result.current.remainingRowCount).toBe(3);
      expect(result.current.lastVisibleRowId).toBe('row-2');
    });
  });

  it('does not add a load-more row when the limit covers every row', () => {
    const rows = [{ id: 'row-1' }, { id: 'row-2' }];
    const { result } = renderHook(() => useRenderRows(rows, { visibleRowLimit: 25 }), {
      wrapper: createWrapper(),
    });

    expect(result.current.rows.map((row) => row.type)).toEqual([
      RenderRowType.Header,
      RenderRowType.Row,
      RenderRowType.Row,
      RenderRowType.NewRow,
      RenderRowType.CalculateRow,
    ]);
    expect(result.current.remainingRowCount).toBe(0);
    expect(result.current.lastVisibleRowId).toBe('row-2');
  });
});
