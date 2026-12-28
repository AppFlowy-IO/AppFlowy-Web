import { act, fireEvent, render, screen } from '@testing-library/react';
import { Editor, Transforms } from 'slate';
import { Editable, ReactEditor, type RenderElementProps, Slate, withReact } from 'slate-react';
import * as Y from 'yjs';

import { CustomEditor } from '@/application/slate-yjs/command';
import { mergeTableCells, unmergeTableCells } from '@/application/slate-yjs/utils/simple-table-operations';
import { BlockType } from '@/application/types';
import type { SimpleTableCellBlockNode, SimpleTableNode, SimpleTableRowNode } from '@/components/editor/editor.type';

import SimpleTable from '../SimpleTable';
import SimpleTableCell from '../SimpleTableCell';
import { type SimpleTableCellPosition, useSimpleTableContext as mockUseTableContext } from '../SimpleTableContext';
import SimpleTableRow from '../SimpleTableRow';

import { setupSimpleTable } from './setupSimpleTable';

const mockCellRenders = jest.fn();

jest.unmock('lodash-es/isEqual');
// Every visible cell has one resize handle, so this counts the cells that are rendered.
jest.mock('../SimpleTableColumnResizer', () => ({
  SimpleTableColumnResizer: () => {
    mockCellRenders();
    return null;
  },
}));
jest.mock('../SimpleTableActionButtons', () => ({ SimpleTableActionButtons: () => null }));
// Shows where the menu buttons are. A click on them opens a menu.
jest.mock('../SimpleTableActionOverlay', () => ({
  SimpleTableActionOverlay: ({ hoveringCell }: { hoveringCell: SimpleTableCellPosition | null }) => {
    const context = mockUseTableContext();

    return <output onClick={() => context?.setInteraction('drag')}>{hoveringCell?.row},{hoveringCell?.col}</output>;
  },
}));

function renderElement({ attributes, element, children }: RenderElementProps) {
  switch (element.type) {
    case BlockType.SimpleTableBlock:
      return <SimpleTable {...attributes} node={element as SimpleTableNode}>{children}</SimpleTable>;
    case BlockType.SimpleTableRowBlock:
      return <SimpleTableRow {...attributes} node={element as SimpleTableRowNode}>{children}</SimpleTableRow>;
    case BlockType.SimpleTableCellBlock:
      return <SimpleTableCell {...attributes} node={element as SimpleTableCellBlockNode}>{children}</SimpleTableCell>;
    default:
      return <span {...attributes}>{children}</span>;
  }
}

/** A table of 3 x 3 cells in which somebody writes in the cell in the middle. */
async function openTable() {
  const setup = setupSimpleTable();
  const editor = withReact(setup.editor);
  const page = (readOnly: boolean) => (
    <Slate editor={editor} initialValue={editor.children}>
      <Editable readOnly={readOnly} renderElement={renderElement} scrollSelectionIntoView={() => undefined} />
    </Slate>
  );
  const view = render(page(false));
  const change = (edit: () => void) => act(async () => edit());
  const type = async () => {
    mockCellRenders.mockClear();
    await change(() => editor.insertText('x'));
    return mockCellRenders.mock.calls.length;
  };

  /** Another person edits their copy, and the result arrives here. */
  const receive = (edit: () => void) => change(() => {
    setup.sync();
    edit();
    setup.replica.flushLocalChanges();
    Y.applyUpdate(setup.doc, Y.encodeStateAsUpdate(setup.peer, Y.encodeStateVector(setup.doc)));
  });

  await change(() => editor.select(Editor.end(editor, [0, 1, 1])));
  await type();

  return {
    ...setup, editor, change, type, receive,
    cell: (row: number, col: number) => view.container.querySelectorAll('tr')[row].querySelectorAll('td')[col],
    lock: (readOnly: boolean) => act(async () => view.rerender(page(readOnly))),
  };
}

type Page = Awaited<ReturnType<typeof openTable>>;

const setData = (data: Record<string, unknown>) => ({ editor, id }: Page) => CustomEditor.updateTableData(editor, id, data);
const mergeLastRow = ({ editor, id, ids }: Page) => mergeTableCells(editor, id, [ids()[2]]);
const background = (row: number, col: number) => ({ cell }: Page) => cell(row, col).style.backgroundColor;

it('one typed letter renders only its own cell', async () => {
  const page = await openTable();

  expect(await page.type()).toBe(1);
  expect(await page.type()).toBe(1);
  expect(page.cell(1, 1).textContent).toContain('xxx');
});

it('the cell of the caret stays marked, and Tab goes on from it, when another person adds and deletes a line above', async () => {
  const { editor, replica, id, cell, change, receive } = await openTable();
  const marked = 'simple-table-cell-selected sel-top sel-bottom sel-left sel-right';
  // Focusing waits for a render, which can come after the test.
  const focus = jest.spyOn(ReactEditor, 'focus').mockImplementation(() => undefined);
  let line: string | undefined;

  expect(cell(1, 1).className).toBe(marked);
  mockCellRenders.mockClear();
  await receive(() => { line = CustomEditor.addAboveBlock(replica, id, BlockType.Paragraph, {}); });
  expect(cell(1, 1).className).toBe(marked);
  expect(mockCellRenders).toHaveBeenCalledTimes(1);
  await change(() => { fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Tab', which: 9 }); });
  expect(editor.selection?.anchor.path.slice(0, 3)).toEqual([1, 1, 2]);
  await receive(() => CustomEditor.deleteBlock(replica, line!));
  expect(editor.selection?.anchor.path.slice(0, 3)).toEqual([0, 1, 2]);
  expect(cell(1, 2).className).toBe(marked);
  focus.mockRestore();
});

describe('while somebody writes in another cell, a cell still shows', () => {
  it.each<[string, (page: Page) => unknown, (page: Page) => unknown, unknown]>([
    ['the colour of its column', setData({ column_colors: { 2: '#ff0000' } }), background(0, 2), 'rgb(255, 0, 0)'],
    ['the colour of its row', setData({ row_colors: { 2: '#ff0000' } }), background(2, 0), 'rgb(255, 0, 0)'],
    ['bold text', setData({ row_bold_attributes: { 2: true } }), ({ cell }) => cell(2, 0).style.fontWeight, 'bold'],
    ['the width of its column', setData({ column_widths: { 0: 77 } }), ({ cell }) => cell(2, 0).style.width, '77px'],
    ['the alignment of its column', setData({ column_aligns: { 0: 'Right' } }),
      ({ cell }) => cell(2, 0).getAttribute('data-table-cell-horizontal-align'), 'right'],
    ['its place below a new row', ({ editor, id }) => CustomEditor.insertTableRow(editor, id, 0),
      ({ cell }) => cell(3, 0).getAttribute('data-row-index'), '3'],
    ['its place after a new column', ({ editor, id }) => CustomEditor.insertTableColumn(editor, id, 0),
      ({ cell }) => cell(2, 3).getAttribute('data-cell-index'), '3'],
    ['a merge', mergeLastRow, ({ cell }) => [cell(2, 0).colSpan, cell(2, 1).hidden, cell(2, 2).hidden], [3, true, true]],
  ])('%s', async (_, edit, look, expected) => {
    const page = await openTable();

    await page.change(() => { edit(page); });
    expect(look(page)).toEqual(expected);
    await page.type();
    expect(look(page)).toEqual(expected);
  });

  it('that it is selected, and that it is not selected any more', async () => {
    const { editor, cell, change } = await openTable();

    await change(() => editor.select(Editor.range(editor, [0, 0, 0], [0, 2, 0])));
    expect(cell(2, 0).className).toBe('simple-table-cell-selected range-cell sel-bottom sel-left sel-right');
    await change(() => editor.select(Editor.end(editor, [0, 1, 1])));
    expect(cell(2, 0).className).toBe('');
  });

  it('undo and redo of a colour and of a merge', async () => {
    const page = await openTable();
    const { editor, cell, change } = page;
    const look = () => [cell(0, 2).style.backgroundColor, cell(2, 0).colSpan];

    await change(() => setData({ column_colors: { 2: '#ff0000' } })(page));
    editor.undoManager.stopCapturing();
    await change(() => mergeLastRow(page));
    expect(look()).toEqual(['rgb(255, 0, 0)', 3]);
    await change(() => editor.undo());
    expect(look()).toEqual(['rgb(255, 0, 0)', 1]);
    await change(() => editor.undo());
    expect(look()).toEqual(['', 1]);
    await change(() => editor.redo());
    await change(() => editor.redo());
    expect(look()).toEqual(['rgb(255, 0, 0)', 3]);
    await change(() => unmergeTableCells(editor, page.id, page.ids()[2][0]));
    expect(look()).toEqual(['rgb(255, 0, 0)', 1]);
  });

  it('what another person changes at the same time', async () => {
    const page = await openTable();
    const { cell, replica, id } = page;

    await page.receive(() => {
      CustomEditor.updateTableData(replica, id, { row_colors: { 2: '#ff0000' } });
      mergeTableCells(replica, id, [page.ids()[2]]);
    });
    expect([cell(2, 0).style.backgroundColor, cell(2, 0).colSpan]).toEqual(['rgb(255, 0, 0)', 3]);
    expect(await page.type()).toBe(1);
  });

  it('a line that another person starts and erases in a merged cell', async () => {
    const page = await openTable();
    const { replica } = page;
    const line = Editor.end(replica, [0, 2, 1]);
    const hidden = () => page.cell(2, 0).querySelectorAll('.cell-children > div')[1].hasAttribute('hidden');

    await page.change(() => mergeLastRow(page));
    expect(hidden()).toBe(true);
    await page.receive(() => Transforms.insertText(replica, 'new', { at: line }));
    expect(hidden()).toBe(false);
    await page.receive(() => Transforms.delete(replica, { at: line, distance: 3 }));
    expect(hidden()).toBe(true);
  });

  it('that the page is locked and open again', async () => {
    const page = await openTable();

    mockCellRenders.mockClear();
    await page.lock(true);
    expect(mockCellRenders).not.toHaveBeenCalled();
    await page.lock(false);
    expect(mockCellRenders).toHaveBeenCalledTimes(9);
  });

  it('that a menu is open: the pointer does not move its buttons', async () => {
    const { cell } = await openTable();
    const buttons = screen.getByRole('status');

    fireEvent.mouseEnter(cell(0, 0));
    expect(buttons.textContent).toBe('0,0');
    fireEvent.click(buttons);
    fireEvent.mouseEnter(cell(2, 2));
    expect(buttons.textContent).toBe('0,0');
  });
});
