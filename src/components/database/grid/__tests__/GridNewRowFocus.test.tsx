import { act, fireEvent, render, renderHook } from '@testing-library/react';
import { type ComponentProps } from 'react';

import { GridColumnType } from '@/components/database/components/grid/grid-column/useRenderFields';
import { RenderRowType } from '@/components/database/components/grid/grid-row/useRenderRows';

import { GridCreatedRowFocus, GridNewRowFocusContext, useGridNewRowFocus } from '../GridNewRowFocus';

const mockContext = { activeViewId: 'view', databaseDoc: {}, readOnly: false, canWrite: true };
let mockLoaded = true;
const mockActivate = jest.fn();

jest.mock('@/application/database-yjs', () => ({
  useDatabaseContext: () => mockContext,
  useIsRowLoaded: () => mockLoaded,
}));
jest.mock('@/components/database/grid/useGridContext', () => ({
  useGridInteractionActions: () => ({ setActiveCell: mockActivate }),
}));

beforeEach(() => {
  mockContext.activeViewId = 'view';
  mockContext.readOnly = false;
  mockContext.canWrite = true;
  mockLoaded = true;
  mockActivate.mockClear();
});

it.each(['pointerdown', 'keydown', 'focusin', 'wheel', 'blur'])('cancels a pending creation on %s', (event) => {
  const { result } = renderHook(useGridNewRowFocus);
  let finish!: ReturnType<typeof result.current.begin>;

  act(() => {
    finish = result.current.begin();
  });
  fireEvent(event === 'blur' ? window : document, new Event(event));
  act(() => finish('created-row'));
  expect(result.current.request).toBeUndefined();
});

it.each(['activeViewId', 'readOnly', 'canWrite'] as const)('cancels when %s changes', (key) => {
  const { result, rerender } = renderHook(useGridNewRowFocus);
  let finish!: ReturnType<typeof result.current.begin>;

  act(() => {
    finish = result.current.begin();
  });
  if (key === 'activeViewId') mockContext.activeViewId = 'another-view';
  if (key === 'readOnly') mockContext.readOnly = true;
  if (key === 'canWrite') mockContext.canWrite = false;
  rerender();
  act(() => finish('created-row'));
  expect(result.current.request).toBeUndefined();
});

it('cleans up on unmount and prevents stale completion from canceling a newer request', () => {
  const { result, unmount } = renderHook(useGridNewRowFocus);
  let first!: ReturnType<typeof result.current.begin>;
  let second!: typeof first;

  act(() => {
    first = result.current.begin();
    second = result.current.begin();
  });
  act(() => second('newer-row'));
  act(() => first('older-row'));
  const request = result.current.request!;

  expect(request.rowId).toBe('newer-row');
  unmount();
  expect(request.isCurrent()).toBe(false);
});

it('does not leave focus pending after a failed creation', () => {
  const { result } = renderHook(useGridNewRowFocus);

  act(() => result.current.begin()(null));
  expect(result.current.request).toBeUndefined();
});

it('waits for hydration and virtualized cells, then activates the requested group’s primary cell once', () => {
  mockLoaded = false;
  let rowMounted = false;
  let columnMounted = false;
  const scrollRows = jest.fn();
  const scrollColumns = jest.fn();
  const props = {
    rows: [
      { type: RenderRowType.Row, rowId: 'row', groupId: 'first', key: 'group:first:row:row' },
      { type: RenderRowType.Row, rowId: 'row', groupId: 'second', key: 'group:second:row:row' },
    ],
    columns: [
      { type: GridColumnType.Field, fieldId: 'notes', width: 100 },
      { type: GridColumnType.Field, fieldId: 'name', width: 100, isPrimary: true },
    ],
    virtualizer: { scrollToIndex: scrollRows, getVirtualItems: () => (rowMounted ? [{ index: 1 }] : []) },
    columnVirtualizer: { scrollToIndex: scrollColumns, getVirtualItems: () => (columnMounted ? [{ index: 1 }] : []) },
    isReady: true,
  } as ComponentProps<typeof GridCreatedRowFocus>;

  function Harness() {
    const focus = useGridNewRowFocus();

    return (
      <GridNewRowFocusContext.Provider value={focus}>
        <button onClick={() => focus.begin('second')('row')}>Create</button>
        <GridCreatedRowFocus {...props} />
      </GridNewRowFocusContext.Provider>
    );
  }

  const { getByRole, rerender } = render(<Harness />);

  fireEvent.click(getByRole('button'));
  expect(mockActivate).not.toHaveBeenCalled();
  mockLoaded = true;
  rerender(<Harness />);
  expect(scrollRows).toHaveBeenCalledWith(1, { align: 'auto' });
  expect(scrollColumns).toHaveBeenCalledWith(1, { align: 'auto' });
  expect(mockActivate).not.toHaveBeenCalled();
  rowMounted = true;
  columnMounted = true;
  rerender(<Harness />);
  expect(mockActivate).toHaveBeenCalledWith({ rowId: 'row', rowKey: 'group:second:row:row', fieldId: 'name' });
  rerender(<Harness />);
  expect(mockActivate).toHaveBeenCalledTimes(1);
});
