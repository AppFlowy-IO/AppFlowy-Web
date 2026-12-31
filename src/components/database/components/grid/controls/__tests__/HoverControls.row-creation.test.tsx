import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { FieldType } from '@/application/database-yjs/database.type';
import { GridDragState } from '@/components/database/components/grid/drag-and-drop/GridDragContext';

import { HoverControls } from '../HoverControls';

const mockCreate = jest.fn();
const mockTrash = jest.fn().mockResolvedValue(undefined);
let mockSorted = false;
let mockOptions = {};

jest.mock('@/application/database-yjs', () => ({
  useDatabaseFields: () => ({}),
  useDatabaseView: () => undefined,
  useDatabaseViewLayout: () => 0,
  useSortsSelector: () => (mockSorted ? [{}] : []),
}));

jest.mock('@/application/database-yjs/dispatch', () => {
  const { useEffect, useRef } = jest.requireActual('react');

  return {
    useDuplicateRowDispatch: () => jest.fn(),
    useTrashAwareDeleteRowsDispatch: () => mockTrash,
    useNewRowDispatch: () => {
      const mounted = useRef(true);

      useEffect(() => () => { mounted.current = false; }, []);
      // Atomic row creation must retain its owning component until commit.
      return (options: unknown) => mockCreate(options, () => mounted.current);
    },
  };
});

jest.mock('@/components/database/grid/useGridContext', () => ({
  useGridOptions: () => mockOptions,
  useGridContext: () => ({ rowOrders: [{ id: 'row-a' }] }),
  useIsGridRowHovered: () => true,
}));

jest.mock('@/components/database/components/grid/grid-row/GridNewRow', () => ({
  getGridGroupCellsData: (_fields: unknown, fieldId: string, groupId: string) => ({ [fieldId]: groupId }),
}));

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

jest.mock('@/components/database/components/sorts/ClearSortingConfirm', () => ({
  __esModule: true,
  default: ({ onRemoved, onClose }: { onRemoved: () => void; onClose: () => void }) => (
    <button onClick={() => { onRemoved(); onClose(); }}>Remove sorting</button>
  ),
}));

describe('row creation from the grid row menu', () => {
  beforeEach(() => {
    mockCreate.mockReset();
    mockTrash.mockClear();
    mockOptions = {};
  });

  it('uses the embedded trash action throughout the native row menu and confirmation', async () => {
    const label = 'Move to trash';
    const description = 'Move this meeting and its notes to Trash?';

    mockOptions = { rows: { showAddButtons: false, menu: 'deleteOnly', deleteConfirmation: { label, description } } };
    render(<HoverControls rowId='row-a' rowKey='row-a' state={{ type: GridDragState.IDLE }} />);

    fireEvent.click(screen.getByTestId('row-accessory-button'));
    const action = await screen.findByTestId('row-menu-delete');

    expect(action.textContent).toBe(label);
    expect(screen.queryByTestId('row-add-button')).toBeNull();
    expect(screen.queryByTestId('row-menu-insert-above')).toBeNull();
    expect(screen.queryByTestId('row-menu-insert-below')).toBeNull();
    expect(screen.queryByTestId('row-menu-duplicate')).toBeNull();
    expect(mockCreate).not.toHaveBeenCalled();
    fireEvent.click(action);
    await screen.findByRole('dialog', { name: label, description });
    const confirm = screen.getByTestId('delete-row-confirm-button');

    expect(confirm.textContent).toBe(label);
    expect(mockTrash).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    expect(mockTrash).toHaveBeenCalledTimes(1);
    expect(mockTrash).toHaveBeenCalledWith(['row-a']);
  });

  it('removes both relative insertion controls for Created time groups', async () => {
    render(
      <HoverControls
        rowId='row-a'
        rowKey='row-a'
        groupFieldId='created'
        groupFieldType={FieldType.CreatedTime}
        groupId='last-week'
        state={{ type: GridDragState.IDLE }}
      />
    );
    expect(screen.queryByTestId('row-add-button')).toBeNull();
    fireEvent.click(screen.getByTestId('row-accessory-button'));
    expect(await screen.findByTestId('row-menu-duplicate')).toBeTruthy();
    expect(screen.getByTestId('row-menu-delete')).toBeTruthy();
    expect(screen.queryByTestId('row-menu-insert-above')).toBeNull();
    expect(screen.queryByTestId('row-menu-insert-below')).toBeNull();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('can hide the row plus without changing the list of menu actions', async () => {
    mockOptions = { rows: { showAddButtons: false } };
    render(<HoverControls rowId='row-a' rowKey='row-a' state={{ type: GridDragState.IDLE }} />);
    expect(screen.queryByTestId('row-add-button')).toBeNull();
    fireEvent.click(screen.getByTestId('row-accessory-button'));
    expect(await screen.findByTestId('row-menu-duplicate')).toBeTruthy();
    expect(screen.getByTestId('row-menu-insert-below')).toBeTruthy();
  });

  it('keeps the default Grid confirmation and leaves the row untouched on cancellation', async () => {
    render(<HoverControls rowId='row-a' rowKey='row-a' state={{ type: GridDragState.IDLE }} />);
    fireEvent.click(screen.getByTestId('row-accessory-button'));
    fireEvent.click(await screen.findByTestId('row-menu-delete'));
    await screen.findByRole('dialog', { name: 'grid.row.delete', description: 'grid.row.deleteRowPrompt' });
    expect(screen.getByTestId('delete-row-confirm-button').textContent).toBe('button.delete');
    fireEvent.click(screen.getByRole('button', { name: 'button.cancel' }));
    expect(mockTrash).not.toHaveBeenCalled();
  });

  it.each([false, true])('keeps the row owner alive after the menu closes (sorted: %s)', async (sorted) => {
    mockSorted = sorted;
    let finish!: () => void;
    let isOwnerMounted!: () => boolean;

    mockCreate.mockImplementation((_options: unknown, isMounted: () => boolean) => {
      isOwnerMounted = isMounted;
      return new Promise<void>((resolve) => { finish = resolve; });
    });
    render(
      <HoverControls
        rowId='row-a'
        rowKey='row-a'
        groupFieldId='status'
        groupId='ready'
        state={{ type: GridDragState.IDLE }}
      />
    );

    fireEvent.click(screen.getByTestId('row-accessory-button'));
    fireEvent.click(await screen.findByTestId('row-menu-insert-below'));
    await waitFor(() => expect(screen.queryByTestId('row-menu-insert-below')).toBeNull());
    if (sorted) fireEvent.click(screen.getByText('Remove sorting'));

    expect(mockCreate).toHaveBeenCalledWith({ beforeRowId: 'row-a', cellsData: { status: 'ready' } }, expect.any(Function));
    expect(isOwnerMounted()).toBe(true);
    await act(async () => { finish(); });
  });
});
