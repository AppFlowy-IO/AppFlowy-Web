import { act, fireEvent, render, screen } from '@testing-library/react';
import { createEditor, type Element, Node, Text, Transforms } from 'slate';
import { Editable, ReactEditor, type RenderElementProps, Slate, withReact } from 'slate-react';

import { BlockType, YjsEditorKey } from '@/application/types';
import type { SimpleTableCellBlockNode, SimpleTableNode, SimpleTableRowNode } from '@/components/editor/editor.type';

import SimpleTable from '../SimpleTable';
import SimpleTableCell from '../SimpleTableCell';
import SimpleTableRow from '../SimpleTableRow';

import type { SimpleTableCellPosition } from '../SimpleTableContext';

jest.mock('../SimpleTableColumnResizer', () => ({ SimpleTableColumnResizer: () => null }));
jest.mock('../SimpleTableActionButtons', () => ({ SimpleTableActionButtons: () => null }));
jest.mock('../SimpleTableActionOverlay', () => ({
  SimpleTableActionOverlay: ({ hoveringCell }: { hoveringCell: SimpleTableCellPosition | null }) =>
    <output>{hoveringCell?.row},{hoveringCell?.col}</output>,
}));

function renderElement({ attributes, element, children }: RenderElementProps) {
  switch (element.type) {
    case BlockType.SimpleTableBlock:
      return <SimpleTable {...attributes} node={element as SimpleTableNode}>{children}</SimpleTable>;
    case BlockType.SimpleTableRowBlock:
      return <SimpleTableRow {...attributes} node={element as SimpleTableRowNode}>{children}</SimpleTableRow>;
    case BlockType.SimpleTableCellBlock:
      return <SimpleTableCell {...attributes} node={element as SimpleTableCellBlockNode}>{children}</SimpleTableCell>;
    case BlockType.Paragraph:
      return <p {...attributes}>{children}</p>;
    default:
      return <span {...attributes}>{children}</span>;
  }
}

const line = (type: BlockType, text: string, children: Element[] = [], data = {}): Element => ({
  type,
  data,
  blockId: text,
  children: [{ type: YjsEditorKey.text, textId: 'text ' + text, children: [{ text }] }, ...children],
} as Element);

const paragraph: Element = {
  type: BlockType.Paragraph,
  blockId: 'below',
  children: [{ type: YjsEditorKey.text, textId: 'text-below', children: [{ text: 'Below' }] }],
};

function renderMergedTable(
  values: string[],
  firstColumn = 0,
  content: Record<number, Element[]> = {},
  below: Element[] = []
) {
  const editor = withReact(createEditor());
  const columns = values.length / 2;
  const table: SimpleTableNode = {
    type: BlockType.SimpleTableBlock,
    blockId: 'table',
    data: {},
    children: [0, 1].map(row => ({
      type: BlockType.SimpleTableRowBlock,
      blockId: 'row' + row,
      children: Array.from({ length: columns }, (_, col) => {
        const i = columns * row + col;

        return {
          type: BlockType.SimpleTableCellBlock,
          blockId: 'cell' + i,
          data: i === firstColumn
            ? { merge_id: 'g', row_span: 2, column_span: 2, merge_content: 'members' }
            : col >= firstColumn && col < firstColumn + 2 ? { merge_id: 'g' } : {},
          children: content[i] ?? [{
            type: BlockType.Paragraph,
            blockId: 'p' + i,
            children: [{
              type: YjsEditorKey.text,
              textId: 'text' + i,
              children: [{ text: values[i], href: i === 3 && values[i] ? '/link' : undefined }],
            }],
          }],
        };
      }),
    })),
  };
  const view = render(
    <Slate editor={editor} initialValue={[table, ...below]}>
      <Editable
        renderElement={renderElement}
        renderLeaf={({ attributes, children, leaf }) => leaf.href
          ? <a {...attributes} href={leaf.href}>{children}</a>
          : <span {...attributes}>{children}</span>}
        scrollSelectionIntoView={() => undefined}
      />
    </Slate>
  );

  return { editor, cells: view.container.querySelectorAll('td') };
}

const lastPoint = { path: [0, 1, 1, 0, 0, 0], offset: 1 };

function visibleParagraphs(cell: HTMLTableCellElement) {
  return Array.from(cell.querySelectorAll('p')).filter(paragraph => !paragraph.closest('[hidden]'));
}

test('renders rich paragraphs once, in row order, with edits bound to the original cell', async () => {
  const { cells, editor } = renderMergedTable(['A', 'B', 'C', 'D']);

  expect(cells).toHaveLength(4);
  expect(cells[0].textContent).toBe('ABCD');
  for (const cell of Array.from(cells).slice(1)) {
    expect(cell.hidden).toBe(true);
    expect(cell.textContent).toBe('');
  }

  const link = screen.getByRole('link');

  expect(link.closest('td')).toBe(cells[0]);
  fireEvent.mouseEnter(link);
  expect(screen.getByRole('status').textContent).toBe('0,0');
  const point = ReactEditor.toDOMPoint(editor, lastPoint);

  expect(link.contains(point[0])).toBe(true);
  expect(ReactEditor.toSlatePoint(editor, point, { exactMatch: true, suppressThrow: false })).toEqual(lastPoint);
  await act(async () => {
    editor.select(lastPoint);
    editor.insertText('!');
  });
  expect(screen.getByRole('link')).toBe(link);
  expect(link.textContent).toBe('D!');
  expect(Node.string(Node.get(editor, [0, 1, 1]))).toBe('D!');
  expect(Node.string(Node.get(editor, [0, 0, 0]))).toBe('A');
});

test('shows selected text as text, and a merged cell as selected only when all of its text is', async () => {
  const { editor, cells } = renderMergedTable(['Name', 'Status', 'C1', 'Alice', 'Ready', 'C2']);
  const select = (offset: number) => act(async () => Transforms.select(editor, {
    anchor: { path: [0, 0, 0, 0, 0, 0], offset: 0 },
    focus: { path: [0, 1, 1, 0, 0, 0], offset },
  }));

  // The browser hides its own text selection in a table with a range of cells.
  await select(4);
  expect(cells[0].classList).toContain('simple-table-cell-selected');
  expect(cells[0].classList).not.toContain('range-cell');
  await select(5);
  expect(cells[0].classList).toContain('range-cell');
  expect(cells[2].classList).not.toContain('range-cell');
  await select(4);
  expect(cells[0].classList).not.toContain('range-cell');
});

test('keeps the caret mounted when a member becomes blank and collapses it after leaving', async () => {
  const { editor, cells } = renderMergedTable(['A', '', '', 'D']);
  const lastParagraph = visibleParagraphs(cells[0])[1];

  await act(async () => {
    editor.select(lastPoint);
    editor.deleteBackward('character');
  });
  expect(visibleParagraphs(cells[0])[1]).toBe(lastParagraph);
  expect(lastParagraph.contains(ReactEditor.toDOMPoint(editor, editor.selection!.anchor)[0])).toBe(true);
  await act(async () => Transforms.select(editor, { path: [0, 0, 0, 0, 0, 0], offset: 0 }));
  expect(visibleParagraphs(cells[0])).toHaveLength(1);
  expect(visibleParagraphs(cells[0])[0].textContent).toBe('A');
  expect(lastParagraph.contains(ReactEditor.toDOMPoint(editor, { ...lastPoint, offset: 0 })[0])).toBe(true);
});

test.each([
  { key: 'ArrowRight', which: 39, expected: 'D' },
  { key: 'ArrowDown', which: 40, expected: 'D' },
  { key: 'ArrowLeft', which: 37, expected: 'A' },
  { key: 'ArrowUp', which: 38, expected: 'A' },
])('$key leaves a newly erased line for the nearest visible paragraph', async ({ key, which, expected }) => {
  const { editor, cells } = renderMergedTable(['A', 'B', 'Right', '', 'D', 'Last']);

  await act(async () => {
    editor.select(editor.end([0, 0, 1]));
    editor.deleteBackward('character');
  });
  expect(visibleParagraphs(cells[0])).toHaveLength(3);
  await act(async () => {
    fireEvent.keyDown(screen.getByRole('textbox'), { key, which });
  });
  expect(Node.string(Node.get(editor, editor.selection!.anchor.path))).toBe(expected);
  expect(visibleParagraphs(cells[0])).toHaveLength(2);
});

describe('arrow keys in a cell with nested lines', () => {
  let focus: jest.SpyInstance;

  // Focusing waits for a render, which can come after the test.
  beforeEach(() => { focus = jest.spyOn(ReactEditor, 'focus').mockImplementation(() => undefined); });
  afterEach(() => focus.mockRestore());

  const nested = (name: string) => [
    line(BlockType.BulletedListBlock, name, [
      line(BlockType.BulletedListBlock, name + ' first'), line(BlockType.QuoteBlock, name + ' last'),
    ]),
  ];
  const collapsed = [
    line(BlockType.ToggleListBlock, 'Toggle', [line(BlockType.Paragraph, 'hidden')], { collapsed: true }),
  ];

  // The first two columns are one merged cell with the lines of its cells: A, B, C, D.
  const nestedTable = () => renderMergedTable(['A', '', '', '', 'D', ''], 0, {
    1: nested('B'), 2: nested('Top'), 3: nested('C'), 5: nested('Bottom'),
  });
  const pathOf = (editor: Editor, name: string) =>
    Array.from(Node.texts(editor)).find(([text]) => text.text === name)![1];

  test.each<[string, string, 'Up' | 'Down', string | null]>([
    ['a line with nested lines', 'Top', 'Down', null],
    ['a nested line', 'Top first', 'Down', null],
    ['the last nested line', 'Top last', 'Down', 'Bottom'],
    ['the last nested line', 'Bottom last', 'Up', null],
    ['a nested line', 'Bottom first', 'Up', null],
    ['the first line', 'Bottom', 'Up', 'Top last'],
    ['a line of a merged cell', 'B', 'Down', null],
    ['a nested line of a merged cell', 'B first', 'Down', null],
    ['the last nested line of a merged cell', 'B last', 'Down', 'C'],
    ['a nested line of a merged cell', 'C first', 'Up', null],
    ['the first line of a merged cell', 'C', 'Up', 'B last'],
  ])('from %s (%s), Arrow %s goes to %s', async (_, from, key, to) => {
    const { editor } = nestedTable();
    let native = true;

    await act(async () => Transforms.select(editor, { path: pathOf(editor, from), offset: 1 }));
    await act(async () => {
      native = fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Arrow' + key, which: key === 'Up' ? 38 : 40 });
    });
    const caret = editor.selection!.anchor;

    // The browser moves the caret to the line above or below in the same cell.
    expect(native).toBe(to === null);
    expect((Node.get(editor, caret.path) as Text).text).toBe(to ?? from);
    if (to) expect(caret.offset).toBe(key === 'Up' ? to.length : 0);
  });

  test.each<[string, string, string, number, string]>([
    ['Top', 'Top last', 'ArrowDown', 40, 'Bottom'],
    ['Bottom last', 'Bottom', 'ArrowUp', 38, 'Top last'],
    ['B', 'B last', 'ArrowDown', 40, 'C'],
    ['C last', 'C', 'ArrowUp', 38, 'B last'],
  ])('a held key moves on from the line that the caret has reached (%s to %s, %s)', async (from, reached, key, which, to) => {
    const { editor } = nestedTable();
    const editable = screen.getByRole('textbox');

    await act(async () => {
      editable.focus();
      editor.select({ path: pathOf(editor, from), offset: 1 });
    });
    // The browser has moved its caret. The editor hears of it later.
    const [text] = ReactEditor.toDOMPoint(editor, { path: pathOf(editor, reached), offset: 1 });

    window.getSelection()!.collapse(text, 1);
    expect(editor.selection!.anchor.path).toEqual(pathOf(editor, from));
    await act(async () => {
      fireEvent.keyDown(editable, { key, which });
    });
    expect((Node.get(editor, editor.selection!.anchor.path) as Text).text).toBe(to);
  });

  test.each([['Top last', false], ['Top first', false], ['Top', true], ['B last', false], ['A', true]])(
    'Arrow Up in the first row lets the page move to its title from %s: %s', async (from, leaves) => {
      const { editor } = nestedTable();
      const page = jest.fn();

      document.body.addEventListener('keydown', page);
      await act(async () => editor.select({ path: pathOf(editor, from), offset: 1 }));
      await act(async () => {
        fireEvent.keyDown(screen.getByRole('textbox'), { key: 'ArrowUp', which: 38 });
      });
      document.body.removeEventListener('keydown', page);
      expect(page).toHaveBeenCalledTimes(leaves ? 1 : 0);
    }
  );

  test('a collapsed toggle is the last line of its cell', async () => {
    const { editor } = renderMergedTable(['A', 'B', '', 'C', 'D', 'Below'], 0, { 2: collapsed });
    const press = (key: string, which: number) => act(async () => {
      fireEvent.keyDown(screen.getByRole('textbox'), { key, which });
    });
    const text = () => (Node.get(editor, editor.selection!.anchor.path) as Text).text;

    await act(async () => Transforms.select(editor, { path: [0, 0, 2, 0, 0, 0], offset: 1 }));
    await press('ArrowDown', 40);
    expect(text()).toBe('Below');
    await press('ArrowUp', 38);
    expect(text()).toBe('Toggle');
  });

  // Arrow Right at the end of a collapsed toggle puts the caret of the editor into the hidden text.
  test.each<[string, number, 'Up' | 'Down', string]>([
    ['a cell', 2, 'Down', 'Below'],
    ['a cell', 5, 'Up', 'Above'],
    ['a line of a merged cell', 1, 'Down', 'C'],
    ['a line of a merged cell', 3, 'Up', 'B'],
  ])('a collapsed toggle that is %s (%i): after Arrow Right, Arrow %s goes to %s', async (_, index, key, to) => {
    const { editor } = renderMergedTable(['A', 'B', 'Above', 'C', 'D', 'Below'], 0, { [index]: collapsed });
    const text = () => (Node.get(editor, editor.selection!.anchor.path) as Text).text;

    await act(async () => {
      Transforms.select(editor, { path: pathOf(editor, 'Toggle'), offset: 'Toggle'.length });
      Transforms.move(editor);
    });
    expect(text()).toBe('hidden');
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Arrow' + key, which: key === 'Up' ? 38 : 40 });
    });
    expect(text()).toBe(to);
  });
});

test('the table lets Shift+Right extend from the native Home position', async () => {
  const { editor } = renderMergedTable(['Task', 'B', 'C', 'D']);
  const editable = screen.getByRole('textbox');

  Object.defineProperty(editable, 'isContentEditable', { value: true });
  await act(async () => {
    editable.focus();
    editor.select(editor.end([0, 0, 0]));
  });
  const [text] = ReactEditor.toDOMPoint(editor, editor.start([0, 0, 0]));
  const selection = window.getSelection()!;

  selection.collapse(text, 0);
  await act(async () => {
    if (fireEvent.keyDown(editable, { key: 'ArrowRight', which: 39, keyCode: 39, shiftKey: true })) {
      selection.extend(text, 1);
    }
  });
  expect(selection.toString()).toBe('T');
});

test('an empty group presents one editable blank at the anchor', async () => {
  const { editor, cells } = renderMergedTable(['', '', '', '']);

  expect(visibleParagraphs(cells[0])).toHaveLength(1);
  await act(async () => {
    editor.select({ path: [0, 0, 0, 0, 0, 0], offset: 0 });
    editor.insertText('first');
  });
  expect(visibleParagraphs(cells[0])[0].textContent).toBe('first');
  expect(Node.string(Node.get(editor, [0, 0, 0]))).toBe('first');
});

test('Select All highlights the last row even when only the final member offset changed', async () => {
  const { editor, cells } = renderMergedTable(['A', 'B', 'C', 'D', 'E', 'F'], 1);
  const all = editor.range([]);

  await act(async () => editor.select({ ...all, focus: { ...all.focus, offset: 0 } }));
  expect(cells[3].classList.contains('range-cell')).toBe(false);
  await act(async () => editor.select(all));
  expect(cells[3].classList.contains('range-cell')).toBe(true);
});

test('a drag into a member in a later row keeps its anchor despite reversed DOM order', async () => {
  const { editor } = renderMergedTable(['A', 'B', 'Right', 'C', 'D', 'Last']);
  const editable = screen.getByRole('textbox');
  const range = { anchor: { path: [0, 0, 2, 0, 0, 0], offset: 0 }, focus: lastPoint };

  Object.defineProperty(editable, 'isContentEditable', { value: true });
  await act(async () => {
    editable.focus();
    editor.select(range);
  });
  const native = window.getSelection()!;

  expect(native.anchorNode?.textContent).toBe('Right');
  expect(native.focusNode?.textContent).toBe('D');
  expect(ReactEditor.toSlateRange(editor, native, { exactMatch: true, suppressThrow: false })).toEqual(range);
});

test.each([
  { while: 'the mouse moves on within the text of a member', offset: 4 },
  { while: 'somebody else writes below the table', offset: 0 },
])('a drag keeps its anchor while $while', async ({ offset }) => {
  const { editor } = renderMergedTable(['A', 'B', 'Right', 'C', 'Done', 'Last'], 0, {}, [paragraph]);
  const editable = screen.getByRole('textbox');
  const range = (offset: number) => ({
    anchor: { path: [0, 0, 2, 0, 0, 0], offset: 0 }, focus: { ...lastPoint, offset },
  });

  Object.defineProperty(editable, 'isContentEditable', { value: true });
  await act(async () => {
    editable.focus();
    editor.select(range(0));
  });
  const native = window.getSelection()!;

  // During a drag Chrome names the element around the text as the anchor. Editable then rewrites the selection.
  native.setBaseAndExtent(
    native.anchorNode!.parentElement!.closest('[data-slate-node="element"]')!, 0, native.focusNode!, offset
  );
  await act(async () => {
    if (offset) editor.select(range(offset));
    else editor.apply({ type: 'insert_text', path: [1, 0, 0], offset: 5, text: '!' });
  });
  expect(native.anchorNode?.textContent).toBe('Right');
  expect(ReactEditor.toSlateRange(editor, native, { exactMatch: true, suppressThrow: false })).toEqual(range(offset));
});
