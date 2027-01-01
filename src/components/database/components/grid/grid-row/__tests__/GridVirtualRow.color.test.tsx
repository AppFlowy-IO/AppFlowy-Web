import { render, screen } from '@testing-library/react';

import { ColoredRows } from '@/components/database/components/conditional-color/__tests__/ColoredRows';
import type { CellTint } from '@/components/database/components/conditional-color/row-tint';
import type { RenderColumn } from '@/components/database/components/grid/grid-column';

import GridVirtualRow from '../GridVirtualRow';
import { RenderRow, RenderRowType } from '../useRenderRows';

import type { VirtualItem } from '@tanstack/react-virtual';

// The grid around the row, and what it shows besides its colors.
jest.mock('lodash-es', () => jest.requireActual('lodash'));
jest.mock('@/application/database-yjs', () => ({ useReadOnly: () => true, useSortsSelector: () => [] }));
jest.mock('@/components/database/components/grid/drag-and-drop/GridDragContext', () => ({
  GridDragState: { IDLE: 'idle', IS_OVER: 'is-over', DRAGGING: 'dragging' },
  useGridDragContext: () => ({ registerRow: jest.fn(), rowInstanceId: Symbol('rows') }),
}));
jest.mock('@/components/database/components/grid/controls/HoverControls', () => ({ HoverControls: () => null }));
jest.mock('@/components/database/components/sorts/ClearSortingConfirm', () => ({ ClearSortingConfirm: () => null }));
jest.mock('@/components/database/grid/useGridContext', () => ({
  useGridContext: () => ({ isGrouped: false }),
  useGridOptions: () => ({}),
  useGridInteractionActions: () => ({ setHoverRowKey: jest.fn() }),
  useIsGridRowActive: () => false,
}));
jest.mock('../useGridRowDraggable', () => ({ useGridRowDraggable: jest.fn() }));
jest.mock('../useRenderRows', () => ({
  RenderRowType: { Header: 'header', Row: 'row' },
  getRenderRowKey: ({ rowId }: RenderRow) => rowId ?? 'header',
}));
jest.mock('@/components/database/components/grid/grid-column/GridVirtualColumn', () => ({
  __esModule: true,
  default: ({ columns, column, tint }: { columns: RenderColumn[]; column: VirtualItem; tint?: CellTint }) => (
    <div data-testid={`cell-${columns[column.index].fieldId}`} {...tint} />
  ),
}));

describe('a row of a table', () => {
  const fieldIds = ['name', 'due', 'status'];
  const show = (rowData: RenderRow) =>
    render(
      <ColoredRows cells={{ due: 'Orange', status: null }} color='Aqua'>
        <GridVirtualRow
          columnItems={fieldIds.map((key, index) => ({ key, index, start: index, end: index + 1 } as VirtualItem))}
          columns={fieldIds.map((fieldId) => ({ fieldId } as RenderColumn))}
          rowData={rowData}
          rowIndex={0}
          totalSize={3}
        />
      </ColoredRows>
    );
  const cellColor = (fieldId: string) => screen.getByTestId(`cell-${fieldId}`).getAttribute('data-cell-color');

  it('has the color of its rule, and so do the cells with one of their own', () => {
    show({ type: RenderRowType.Row, rowId: 'row-1' });
    expect(screen.getByTestId('grid-row-row-1').getAttribute('data-row-color')).toBe('Aqua');
    expect(fieldIds.map(cellColor)).toEqual([null, 'Orange', 'default']);
  });

  it('has none if it is the one with the names of the properties', () => {
    const { container } = show({ type: RenderRowType.Header });

    expect(container.querySelector('[data-row-color]')).toBeNull();
    expect(fieldIds.map(cellColor)).toEqual([null, null, null]);
  });
});
