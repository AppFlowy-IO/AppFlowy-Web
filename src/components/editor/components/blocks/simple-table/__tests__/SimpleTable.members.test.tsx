import { act, fireEvent, render, screen } from '@testing-library/react';
import { createEditor, Node, Transforms } from 'slate';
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

function renderMergedTable(values: string[], firstColumn = 0) {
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
          children: [{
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
    <Slate editor={editor} initialValue={[table]}>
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
