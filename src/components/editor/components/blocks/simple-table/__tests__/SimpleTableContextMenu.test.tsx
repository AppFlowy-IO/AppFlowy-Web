import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { createEditor, Editor } from 'slate';

import { CustomEditor } from '@/application/slate-yjs/command';
import { BlockType, SimpleTableData, YjsEditorKey } from '@/application/types';
import type { SimpleTableNode } from '@/components/editor/editor.type';

import { mergedTableCells } from '../SimpleTable.merge';
import { SimpleTableContext, SimpleTableContextValue } from '../SimpleTableContext';
import { CellActionTrigger, ColumnActionTrigger, RowActionTrigger } from '../SimpleTableContextMenu';

const mockEditor = {};

jest.mock('slate-react', () => ({ useSlateStatic: () => mockEditor, ReactEditor: { focus: jest.fn() } }));
jest.mock('@/application/slate-yjs/command', () => ({
  CustomEditor: { updateTableData: jest.fn() },
}));

const mockUpdateTableData = jest.mocked(CustomEditor.updateTableData);

function renderMenu(type: 'row' | 'column', index = 0, initialData: SimpleTableData = {}, readOnly = false) {
  function Harness() {
    const [interaction, setInteraction] = useState<SimpleTableContextValue['interaction']>(null);
    const [data, setData] = useState(initialData);

    mockUpdateTableData.mockImplementation((_, __, updates) => {
      setData((previous) => ({ ...previous, ...updates }));
    });

    const context: SimpleTableContextValue = {
      tableNode: { blockId: 'table', type: BlockType.SimpleTableBlock, data, children: [] },
      cellPositionById: new Map(),
      rowCount: 2,
      columnCount: 2,
      readOnly,
      setHoveringCell: jest.fn(),
      interaction,
      setInteraction,
    };

    return (
      <SimpleTableContext.Provider value={context}>
        {type === 'row' ? <RowActionTrigger rowIndex={index} /> : <ColumnActionTrigger colIndex={index} />}
      </SimpleTableContext.Provider>
    );
  }

  const result = render(<Harness />);
  const trigger = result.container.querySelector('.simple-table-action-btn');

  function openMenu() {
    if (!(trigger instanceof HTMLElement)) throw new Error('Table menu trigger is missing');
    jest.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      x: 100, y: 100, top: 100, left: 100, right: 116, bottom: 116, width: 16, height: 16, toJSON: () => ({}),
    });
    fireEvent.click(trigger);
  }

  return { ...result, trigger, openMenu };
}

describe('Simple table header menus', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([
    { type: 'row' as const, label: 'Header row', flag: 'enable_header_row' },
    { type: 'column' as const, label: 'Header column', flag: 'enable_header_column' },
  ])('toggles $label from its label and switch, and retains its state when reopened', async ({ type, label, flag }) => {
    const { openMenu } = renderMenu(type);

    openMenu();
    const control = screen.getByRole<HTMLButtonElement>('switch', { name: label });

    expect(control.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByText(label));
    expect(mockUpdateTableData).toHaveBeenLastCalledWith(mockEditor, 'table', { [flag]: true });
    expect(control.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('switch', { name: label })).toBe(control);

    fireEvent.keyDown(control, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('switch', { name: label })).toBeNull());
    openMenu();

    const reopenedControl = screen.getByRole<HTMLButtonElement>('switch', { name: label });

    expect(reopenedControl.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(reopenedControl);
    expect(mockUpdateTableData).toHaveBeenLastCalledWith(mockEditor, 'table', { [flag]: false });
    expect(reopenedControl.getAttribute('aria-checked')).toBe('false');
    expect(mockUpdateTableData).toHaveBeenCalledTimes(2);
  });

  it.each(['row', 'column'] as const)('omits the header toggle for a later %s', (type) => {
    const { openMenu } = renderMenu(type, 1);

    openMenu();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByText('Color')).toBeTruthy();
  });

  it.each(['row', 'column'] as const)('hides the %s menu in read-only tables', (type) => {
    const { trigger } = renderMenu(type, 0, {}, true);

    expect(trigger).toBeNull();
    expect(mockUpdateTableData).not.toHaveBeenCalled();
  });
});

describe('Merge cells in the cell menu', () => {
  type Content = { type?: BlockType; data?: object };

  function openCellMenu(rows: Content[][]) {
    const table = {
      blockId: 'table',
      type: BlockType.SimpleTableBlock,
      data: {},
      children: rows.map((row, r) => ({
        blockId: 'row' + r,
        type: BlockType.SimpleTableRowBlock,
        children: row.map(({ type = BlockType.Paragraph, data = {} }, c) => ({
          blockId: 'cell' + r + c,
          type: BlockType.SimpleTableCellBlock,
          data,
          children: [{ type, blockId: 'block' + r + c, children: [{ type: YjsEditorKey.text, children: [{ text: 'text' }] }] }],
        })),
      })),
    } as unknown as SimpleTableNode;
    const editor = createEditor();

    editor.children = [table];
    editor.selection = Editor.range(editor, []);
    Object.assign(mockEditor, editor);
    function Harness() {
      const [interaction, setInteraction] = useState<SimpleTableContextValue['interaction']>(null);

      return (
        <SimpleTableContext.Provider
          value={{
            tableNode: table,
            spans: mergedTableCells(table),
            cellPositionById: new Map(),
            rowCount: rows.length,
            columnCount: rows[0].length,
            readOnly: false,
            setHoveringCell: jest.fn(),
            interaction,
            setInteraction,
          }}
        >
          <CellActionTrigger row={0} column={0} />
        </SimpleTableContext.Provider>
      );
    }

    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Cell actions' }));
    expect(screen.getByText('Clear contents')).toBeTruthy();
    return screen.queryByText('Merge cells');
  }

  it('is offered for cells with any content', () => {
    expect(openCellMenu([
      [{}, { type: BlockType.BulletedListBlock }],
      [{ type: BlockType.HeadingBlock }, { type: BlockType.ImageBlock }],
    ])).toBeTruthy();
  });

  it('is not offered when a selected row has fewer cells', () => {
    expect(openCellMenu([[{}, {}], [{}, {}, {}]])).toBeNull();
  });

  it('is not offered when one of the cells is merged already', () => {
    const covered = { data: { merge_id: 'merged' } };

    expect(openCellMenu([
      [{}, {}, {}],
      [{}, { data: { merge_id: 'merged', merge_content: 'members', row_span: 1, column_span: 2 } }, covered],
    ])).toBeNull();
  });
});
