import { act, render, screen } from '@testing-library/react';
import { type ReactNode } from 'react';

import { CustomEditor } from '@/application/slate-yjs/command';
import { resizeTableGrid } from '@/application/slate-yjs/utils/simple-table-operations';
import { BlockType } from '@/application/types';

import { SimpleTableActionOverlay } from '../SimpleTableActionOverlay';
import { SimpleTableContext, type SimpleTableContextValue } from '../SimpleTableContext';
import { useTableDrag } from '../useTableDrag';

const mockEditor = { readOnly: false };

jest.mock('slate-react', () => ({
  useSlateStatic: () => mockEditor,
  ReactEditor: { toDOMNode: () => document.body },
}));
jest.mock('@/application/slate-yjs', () => ({ YjsEditor: { isYjsEditor: () => false } }));
jest.mock('@/application/slate-yjs/plugins/withHistory', () => ({ YHistoryEditor: { isYHistoryEditor: () => false } }));
jest.mock('@/application/slate-yjs/command', () => ({ CustomEditor: { reorderTableColumn: jest.fn() } }));
jest.mock('@/application/slate-yjs/utils/simple-table-operations', () => ({
  canReorderTable: () => true,
  isTableLayoutCurrent: () => true,
  resizeTableGrid: jest.fn(),
}));
jest.mock('../SimpleTableContextMenu', () => ({
  CellActionTrigger: () => null,
  ColumnActionTrigger: () => null,
  RowActionTrigger: () => null,
}));

const widths = [100, 60, 200, 300];
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const layout = {
  getBoundingClientRect(this: HTMLElement) {
    let left = 0;
    let width = sum(widths);

    // A covered cell has no box, and Safari has none for a <col>.
    if (this.tagName === 'COL' || this.style.display === 'none') width = 0;
    else if (this instanceof HTMLTableCellElement) {
      left = sum(widths.slice(0, this.cellIndex));
      width = sum(widths.slice(this.cellIndex, this.cellIndex + this.colSpan));
    }

    return { left, width, right: left + width, top: 0, height: 80, bottom: 80 } as DOMRect;
  },
};
const context: SimpleTableContextValue = {
  tableNode: { blockId: 'table', type: BlockType.SimpleTableBlock, data: {}, children: [] },
  rowCount: 2,
  columnCount: widths.length,
  cellPositionById: new Map(),
  readOnly: false,
  setHoveringCell: jest.fn(),
  interaction: null,
  setInteraction: jest.fn(),
};

function Table({ mergedTitle, children }: { mergedTitle: boolean; children: ReactNode }) {
  return (
    <SimpleTableContext.Provider value={context}>
      <div className='simple-table-root-wrapper'>
        <div className='simple-table-scroll-container'>
          <table>
            <colgroup>
              {widths.map((width, c) => (
                <col key={c} style={{ width: `${width}px` }} />
              ))}
            </colgroup>
            <tbody>
              <tr data-row-index={0}>
                {widths.map((_, c) => (
                  <td
                    key={c}
                    data-cell-index={c}
                    colSpan={mergedTitle && !c ? widths.length : 1}
                    style={{ display: mergedTitle && c ? 'none' : undefined }}
                  />
                ))}
              </tr>
              <tr data-row-index={1}>
                {widths.map((_, c) => (
                  <td key={c} data-cell-index={c} />
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        {children}
      </div>
    </SimpleTableContext.Provider>
  );
}

function Handle({ index }: { index?: number }) {
  const { start, indicator } = useTableDrag();

  return (
    <>
      <button onPointerDown={(event) => start(event, { axis: 'column', index })} />
      {indicator}
    </>
  );
}

function pointer(type: string, clientX: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 5 });

  Object.assign(event, { pointerId: 1, isPrimary: true });
  act(() => {
    screen.getByRole('button').dispatchEvent(event);
  });
}

/** Drags the handle and returns where the page showed the result before the release. */
function drag(from: number, to: number) {
  pointer('pointerdown', from);
  pointer('pointermove', to);
  const { left, width } = (document.querySelector('.simple-table-drag-preview') as HTMLElement).style;

  pointer('pointerup', to);
  return { left, width };
}

describe.each([false, true])('columns of a table, first row merged: %s', (mergedTitle) => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(window, { ResizeObserver: jest.fn(() => ({ observe: jest.fn(), disconnect: jest.fn() })) });
    Object.assign(HTMLElement.prototype, {
      setPointerCapture: jest.fn(), releasePointerCapture: jest.fn(), hasPointerCapture: () => true,
    });
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(layout.getBoundingClientRect);
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([[0, 0], [1, 0], [1, 1], [1, 2], [1, 3]])('the pointer in row %s, column %s shows the menu of that column', (row, col) => {
    render(
      <Table mergedTitle={mergedTitle}>
        <SimpleTableActionOverlay hoveringCell={{ row, col }} />
      </Table>
    );
    const { left, width, visibility } = (document.querySelector('.simple-table-col-trigger-container') as HTMLElement).style;

    expect({ left, width, visibility }).toEqual({
      left: `${sum(widths.slice(0, col))}px`, width: `${widths[col]}px`, visibility: 'visible',
    });
  });

  it.each([
    { from: 0, x: 90, line: 100, to: undefined },
    { from: 0, x: 200, line: 160, to: 1 },
    { from: 0, x: 270, line: 360, to: 2 },
    { from: 0, x: 600, line: 660, to: 3 },
    { from: 3, x: 270, line: 360, to: undefined },
    { from: 3, x: 120, line: 100, to: 1 },
    { from: 3, x: 10, line: 0, to: 0 },
  ])('column $from goes to the line that is shown at $line', ({ from, x, line, to }) => {
    render(
      <Table mergedTitle={mergedTitle}>
        <Handle index={from} />
      </Table>
    );
    expect(drag(sum(widths.slice(0, from)) + widths[from] / 2, x).left).toBe(`${line}px`);
    if (to === undefined) expect(CustomEditor.reorderTableColumn).not.toHaveBeenCalled();
    else expect(CustomEditor.reorderTableColumn).toHaveBeenCalledWith(mockEditor, 'table', from, to);
  });

  it('pulling the edge by the width of the last column adds one column', () => {
    render(
      <Table mergedTitle={mergedTitle}>
        <Handle />
      </Table>
    );
    expect(drag(660, 960).width).toBe('960px');
    expect(resizeTableGrid).toHaveBeenCalledWith(mockEditor, 'table', 2, 5);
  });
});
