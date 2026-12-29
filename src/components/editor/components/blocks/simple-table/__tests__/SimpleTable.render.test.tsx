import { fireEvent, render, screen } from '@testing-library/react';

import { BlockType } from '@/application/types';
import type { SimpleTableNode } from '@/components/editor/editor.type';

import SimpleTable from '../SimpleTable';
import { type SimpleTableCellPosition, useSimpleTableContext } from '../SimpleTableContext';

jest.mock('slate-react', () => ({ useReadOnly: () => false, useSlateSelector: () => null, useSlateStatic: () => mockEditor }));
jest.mock('../SimpleTableActionButtons', () => ({ SimpleTableActionButtons: () => null }));
jest.mock('../SimpleTableActionOverlay', () => ({
  SimpleTableActionOverlay: ({ hoveringCell }: { hoveringCell: SimpleTableCellPosition | null }) =>
    <output>{hoveringCell?.col}</output>,
}));

const mockEditor = {};
const renderCell = jest.fn();

function Cell({ row, col }: SimpleTableCellPosition) {
  const context = useSimpleTableContext();

  renderCell();
  return <td onMouseEnter={() => context?.setHoveringCell({ row, col })}>{row}-{col}</td>;
}

test('moving across a 1000-cell table updates the overlay without rerendering cell consumers', () => {
  const rows = Array.from({ length: 100 }, (_, row) => ({
    type: BlockType.SimpleTableRowBlock as const,
    blockId: String(row),
    data: {},
    children: Array.from({ length: 10 }, (_, col) => ({
      type: BlockType.SimpleTableCellBlock as const, blockId: row + '-' + col, data: {}, children: [],
    })),
  }));
  const table: SimpleTableNode = { blockId: 'table', type: BlockType.SimpleTableBlock, data: {}, children: rows };

  render(
    <SimpleTable node={table}>
      {rows.map((line, row) => (
        <tr key={line.blockId}>
          {line.children.map((cell, col) => <Cell key={cell.blockId} row={row} col={col} />)}
        </tr>
      ))}
    </SimpleTable>
  );
  expect(renderCell).toHaveBeenCalledTimes(1000);
  fireEvent.mouseEnter(screen.getByText('0-0'));
  expect(screen.getByRole('status').textContent).toBe('0');
  fireEvent.mouseEnter(screen.getByText('99-9'));
  expect(screen.getByRole('status').textContent).toBe('9');
  expect(renderCell).toHaveBeenCalledTimes(1000);
});
