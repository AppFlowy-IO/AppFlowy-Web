import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { GridDragState } from '@/components/database/components/grid/drag-and-drop/GridDragContext';

import { HoverControls } from '../HoverControls';

jest.mock('@/application/database-yjs', () => ({
  useSortsSelector: () => [],
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) =>
      ({
        'tooltip.dragRow': 'Drag row',
        'tooltip.openMenu': 'Open menu',
      }[key] ?? key),
  }),
}));

jest.mock('../HoverControls.hooks', () => ({
  useHoverControlsActions: () => ({
    canInsert: true,
    addAboveLoading: false,
    addBelowLoading: false,
    onAddRowAbove: jest.fn(),
    onAddRowBelow: jest.fn(),
  }),
  useHoverControlsDisplay: () => ({ ref: jest.fn() }),
}));

jest.mock('@/components/database/components/sorts/ClearSortingConfirm', () => ({
  __esModule: true,
  ClearSortingConfirm: () => null,
  default: () => null,
}));

jest.mock('../RowMenu', () => {
  const { DropdownMenuContent, DropdownMenuItem } = jest.requireActual('@/components/ui/dropdown-menu');

  return {
    __esModule: true,
    default: () => (
      <DropdownMenuContent>
        <DropdownMenuItem data-testid='mock-row-menu-item'>Insert above</DropdownMenuItem>
      </DropdownMenuContent>
    ),
  };
});

describe('HoverControls accessibility', () => {
  it('opens the grouped row menu from a visible, labeled keyboard trigger', async () => {
    render(
      <HoverControls
        canDrag={false}
        groupFieldId='status'
        groupId='todo'
        rowId='row-a'
        rowKey='group:todo:row:row-a'
        state={{ type: GridDragState.IDLE }}
      />
    );

    const trigger = screen.getByRole('button', { name: 'Open menu' });
    const controls = trigger.parentElement?.parentElement;

    expect(trigger.tabIndex).toBe(0);
    expect(trigger.className).toContain('focus-visible:ring-1');
    expect(controls?.className).toContain('focus-within:!opacity-100');

    act(() => trigger.focus());
    expect(document.activeElement).toBe(trigger);

    fireEvent.keyDown(trigger, { code: 'Enter', key: 'Enter' });

    await waitFor(() => expect(screen.getByTestId('mock-row-menu-item')).toBeTruthy());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('preserves native pointer-down behavior and opens the menu only on click', async () => {
    render(<HoverControls rowId='row-a' rowKey='row-a' state={{ type: GridDragState.IDLE }} />);
    const trigger = screen.getByRole('button', { name: 'Drag row. Open menu' });

    expect(fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.click(trigger, { button: 0, ctrlKey: false });

    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy());
  });

  it('keeps only the menu trigger in a gutter too narrow for both buttons', () => {
    const { rerender } = render(
      <HoverControls rowId='row-a' rowKey='row:row-a' state={{ type: GridDragState.IDLE }} />
    );

    expect(screen.getByTestId('row-add-button')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Drag row. Open menu' })).toBeTruthy();

    rerender(<HoverControls compact rowId='row-a' rowKey='row:row-a' state={{ type: GridDragState.IDLE }} />);

    expect(screen.queryByTestId('row-add-button')).toBeNull();
    expect(screen.getByRole('button', { name: 'Drag row. Open menu' })).toBeTruthy();
  });
});
