import { type Element, Node, Text } from 'slate';
import * as Y from 'yjs';

import { getTestingDocData } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import {
  alignTableAxis,
  canReorderTable,
  clearColumnContent,
  clearRowContent,
  deleteColumn,
  deleteRow,
  duplicateColumn,
  duplicateRow,
  insertColumnAtIndex,
  insertRowAtIndex,
  isTableLayoutCurrent,
  mergeTableCells,
  pasteTableCells,
  unmergeTableCells,
  reorderColumn,
  reorderRow,
  replaceTableCells,
  resizeTableGrid,
  updateTableData,
} from '@/application/slate-yjs/utils/simple-table-operations';
import { type BlockData, BlockType, TableAlignType, YjsEditorKey } from '@/application/types';
import { tableTextRuns } from '@/components/editor/clipboard/table-fragment';
import type { SimpleTableCellBlockNode, SimpleTableNode } from '@/components/editor/editor.type';

import { isSimpleTableCellNode, isSimpleTableRowNode } from '../simple-table.utils';
import { mergedTableCells } from '../SimpleTable.merge';
import { effectiveAlign } from '../SimpleTable.styles';
import { tableCommand } from '../useTableDrag';

import { setupSimpleTable as setup } from './setupSimpleTable';

jest.unmock('lodash-es/isEqual');

jest.mock('@/components/editor/parsers/html-parser', () => ({ parseHTML: jest.fn() }));
jest.mock('@/components/editor/parsers/markdown-parser', () => ({ parseMarkdown: jest.fn() }));

test('row and column moves preserve cell references and carry widths and alignment to another editor', () => {
  const { editor, replica, id, sync, table, ids } = setup(true);
  const before = ids();

  updateTableData(editor, id, { column_widths: { 2: 185 } });
  alignTableAxis(editor, id, 'column', 2, TableAlignType.Center);
  alignTableAxis(editor, id, 'row', 0, TableAlignType.Right);
  editor.undoManager.stopCapturing();
  reorderRow(editor, id, 0, 2);
  reorderColumn(editor, id, 2, 0);
  sync();
  const expected = [before[1], before[2], before[0]].map(([a, b, c]) => [c, a, b]);

  expect(ids()).toEqual(expected);
  expect(ids(replica)).toEqual(expected);
  expect(table(replica).data.column_widths).toEqual({ 0: 185 });
  const moved = table(replica).children.filter(isSimpleTableRowNode)[2].children.filter(isSimpleTableCellNode)[0];

  expect(effectiveAlign(table(replica).data, 2, 0, moved.data)).toBe(TableAlignType.Right);
  expect(effectiveAlign(table(replica).data, 1, 0)).toBe(TableAlignType.Center);
  expect(effectiveAlign(table(replica).data, 2, 1)).toBe(TableAlignType.Right);
  editor.undo();
  sync();
  expect(ids(replica)).toEqual(before);
  editor.redo();
  sync();
  expect(ids(replica)).toEqual(expected);
});

test.each(['row', 'column'])('shared editors cannot emit competing %s moves, even while offline', (axis) => {
  const { editor, replica, id, sync, ids, doc, peer } = setup();
  const before = ids();
  const move = axis === 'row' ? reorderRow : reorderColumn;
  const changed = jest.fn();

  doc.on('update', changed);
  peer.on('update', changed);
  move(editor, id, 2, 0);
  move(replica, id, 2, 1);
  sync();
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)));
  expect(changed).not.toHaveBeenCalled();
  expect(ids()).toEqual(before);
  expect(ids(replica)).toEqual(before);
});

test.each(['row', 'column'])('a remote %s move invalidates a pending deletion but allows a new one', (axis) => {
  // Only the sender can move. The other editor must still read updates written by older builds.
  const { editor, replica, id, sync, table, ids } = setup(true);
  const snapshot = table(replica);
  const move = axis === 'row' ? reorderRow : reorderColumn;
  const remove = axis === 'row' ? deleteRow : deleteColumn;
  const command = () => remove(replica, id, 0);

  expect(canReorderTable(replica)).toBe(false);
  move(editor, id, 2, 0);
  sync();
  const moved = ids();

  expect(ids(replica)).toEqual(moved);
  expect(isTableLayoutCurrent(replica, snapshot)).toBe(false);
  tableCommand(replica, command, snapshot);
  expect(ids(replica)).toEqual(moved);
  tableCommand(replica, command, table(replica));
  expect(ids(replica)).toEqual(axis === 'row' ? moved.slice(1) : moved.map((row) => row.slice(1)));
});

test('alignment writes lowercase values and honors legacy markers until an axis changes', () => {
  const { editor, id, table, ids } = setup();
  const snapshot = table();

  alignTableAxis(editor, id, 'column', 0, TableAlignType.Center);
  alignTableAxis(editor, id, 'row', 0, TableAlignType.Right);
  expect(table().data).toMatchObject({ column_aligns: { 0: 'center' }, row_aligns: { 0: 'right' } });
  const cell = () => table().children.filter(isSimpleTableRowNode)[0].children.filter(isSimpleTableCellNode)[0];

  expect(cell().data).toMatchObject({ row_align_override: 'right/center' });
  updateTableData(editor, ids()[0][0], { row_align_override: 'Right/Center' });
  expect(effectiveAlign(table().data, 0, 0, cell().data)).toBe(TableAlignType.Right);
  updateTableData(editor, id, { column_aligns: { 0: 'Left' } });
  expect(effectiveAlign(table().data, 0, 0, cell().data)).toBe(TableAlignType.Left);
  expect(isTableLayoutCurrent(editor, snapshot)).toBe(true);
});

test('a legacy Flutter default yields to the row until a column alignment is explicitly chosen', () => {
  const { editor, id, table } = setup();
  const cell = () => table().children.filter(isSimpleTableRowNode)[0].children.filter(isSimpleTableCellNode)[0];
  const current = () => effectiveAlign(table().data, 0, 0, cell().data);

  updateTableData(editor, id, { column_aligns: { 0: 'left' }, row_aligns: { 0: 'right' } });
  expect(current()).toBe(TableAlignType.Right);
  expect(cell().data).not.toHaveProperty('column_align_override');
  alignTableAxis(editor, id, 'column', 0, TableAlignType.Left);
  expect(cell().data).toMatchObject({ column_align_override: 'right/left' });
  expect(current()).toBe(TableAlignType.Left);
  updateTableData(editor, id, { row_aligns: { 0: 'center' } });
  expect(current()).toBe(TableAlignType.Center);
  alignTableAxis(editor, id, 'row', 0, TableAlignType.Right);
  expect(cell().data).not.toHaveProperty('column_align_override');
  expect(current()).toBe(TableAlignType.Right);
});

test('shrinking rechecks the persisted edge, including whitespace, before deleting anything', () => {
  const { editor, id, ids } = setup();
  const before = ids();

  replaceTableCells(editor, [before[2][2]], ' ');
  resizeTableGrid(editor, id, 1, 1);
  expect(ids()).toEqual(before);
  replaceTableCells(editor, [before[2][2]], '');
  resizeTableGrid(editor, id, 1, 1);
  expect(ids()).toEqual([[before[0][0]]]);
  resizeTableGrid(editor, id, 0, 0);
  expect(ids()).toEqual([[before[0][0]]]);
});

test.each([[1, 2], [2, 1], [2, 2]])('merge and unmerge %i x %i across replicas and history', (height, width) => {
  const { editor, replica, id, sync, table, ids } = setup(true);
  const original = ids();
  const selection = original.slice(0, height).map(row => row.slice(0, width));
  const values = selection.flat().map((_, i) => String(i));
  const assertSources = (node: SimpleTableNode) => {
    const cells = node.children.filter(isSimpleTableRowNode)
      .flatMap(row => row.children.filter(isSimpleTableCellNode));

    expect(cells.filter(cell => selection.flat().includes(cell.blockId)).map(Node.string)).toEqual(values);
  };

  selection.flat().forEach((cell, i) => replaceTableCells(editor, [cell], String(i)));
  expect(mergeTableCells(editor, id, selection)).toBe(true);
  expect(mergeTableCells(editor, id, selection)).toBe(false);
  sync();
  expect(mergedTableCells(table(replica)).size).toBe(height * width);
  expect(mergedTableCells(table(replica)).get(original[0][0])?.visibleMembers).toEqual(selection.flat());
  assertSources(table(replica));
  expect(unmergeTableCells(editor, id, original[0][0])).toBe(true);
  expect(mergedTableCells(table()).size).toBe(0);
  assertSources(table());
  editor.undo();
  expect(mergedTableCells(table()).size).toBe(height * width);
  editor.undo();
  assertSources(table());
  editor.redo();
  sync();
  expect(ids(replica)).toEqual(original);
  assertSources(table());
  replaceTableCells(editor, [selection[height - 1][width - 1]], 'new edit');
  expect(mergedTableCells(table()).size).toBe(0);
});

test('an empty anchor shows its members without a leading blank and rejects stale rectangles', () => {
  const { editor, id, ids, table } = setup(true);
  const [a, b, c] = ids()[0];

  replaceTableCells(editor, [b], '  next  ');
  expect(mergeTableCells(editor, id, [[a, c]])).toBe(false);
  expect(mergeTableCells(editor, id, [[a]])).toBe(false);
  expect(mergeTableCells(editor, id, [[a, b]])).toBe(true);
  const first = () => table().children.filter(isSimpleTableRowNode)[0].children.filter(isSimpleTableCellNode)[0];

  expect(mergedTableCells(table()).get(a)?.visibleMembers).toEqual([b]);
  expect(Node.string(table())).toBe('  next  ');
  expect(Node.string(first())).toBe('');
  expect(first().children).toHaveLength(1);
  editor.undo();
  expect(Node.string(first())).toBe('');
  expect(mergedTableCells(table()).size).toBe(0);
});

test('merge keeps legacy inline text and formatting at its original source', () => {
  const { editor, id, ids, table, doc, sync, replica } = setup(false, (doc, tableId) => {
    const { childrenMap, blocks, textMap } = getTestingDocData(doc);
    const row = childrenMap.get(tableId).get(0);

    const deltas = [[{ insert: '' }], [{ insert: 'Legacy value', attributes: { bold: true } }], []];

    for (const [column, delta] of deltas.entries()) {
      const cell = childrenMap.get(row).get(column);
      const paragraph = blocks.get(childrenMap.get(cell).get(0));

      textMap.delete(paragraph.get(YjsEditorKey.block_external_id));
      paragraph.delete(YjsEditorKey.block_external_id);
      paragraph.delete(YjsEditorKey.block_external_type);
      paragraph.set(YjsEditorKey.block_data, JSON.stringify({ delta }));
    }
  });
  const selection = [ids()[0]];
  const check = () => {
    sync();
    for (const node of [table(), table(replica), yDocToSlateContent(doc)!.children[0] as SimpleTableNode]) {
      expect(mergedTableCells(node).size).toBe(3);
      expect(Node.string(node)).toBe('Legacy value');
      expect(Node.get(node, [0, 0])).toHaveProperty('children.length', 1);
      expect(mergedTableCells(node).get(selection[0][0])?.visibleMembers).toEqual([selection[0][1]]);
      expect(Node.leaf(node, [0, 1, 0, 0, 0])).toMatchObject({ text: 'Legacy value', bold: true });
      expect(tableTextRuns([node])?.[0]).toEqual([[{ text: 'Legacy value', bold: true }], [], []]);
    }
  };

  expect(mergeTableCells(editor, id, selection)).toBe(true);
  check();
  editor.undo();
  expect(Node.string(Node.get(table(), [0, 1]))).toBe('Legacy value');
  expect(mergedTableCells(table()).size).toBe(0);
  editor.redo();
  check();
});

test('older merged tables keep their combined text on unmerge and reveal a newly edited covered cell', () => {
  const { editor, id, ids, table, sync, replica } = setup();
  const [a, b] = ids()[0];

  replaceTableCells(editor, [a], 'combined');
  updateTableData(editor, a, { merge_id: 'old', row_span: 1, column_span: 2 });
  updateTableData(editor, b, { merge_id: 'old' });
  sync();
  expect(mergedTableCells(table(replica)).size).toBe(2);
  expect(unmergeTableCells(editor, id, a)).toBe(true);
  expect(Node.string(Node.get(table(), [0, 0]))).toBe('combined');
  expect(Node.string(Node.get(table(), [0, 1]))).toBe('');
  editor.undo();
  expect(mergedTableCells(table()).size).toBe(2);
  replaceTableCells(editor, [b], 'new');
  expect(mergedTableCells(table()).size).toBe(0);
  expect(Node.string(table())).toBe('combinednew');
});

test('unrecognized merge formats remain visible and are cleared by the next structural edit', () => {
  const { editor, id, ids, table } = setup();
  const [a, b] = ids()[0];

  updateTableData(editor, a, { merge_id: 'future', row_span: 1, column_span: 2, merge_content: 'unknown' });
  updateTableData(editor, b, { merge_id: 'future' });
  expect(mergedTableCells(table()).size).toBe(0);
  insertRowAtIndex(editor, id, 1);
  expect(Node.get(table(), [0, 0])).not.toHaveProperty('data.merge_content');
  expect(Node.get(table(), [0, 1])).not.toHaveProperty('data.merge_id');
});

describe('merging a cell that holds more than plain text', () => {
  const block = (type: BlockType, text: string, children: Element[] = [], data = {}) => ({
    type, data, children: [{ type: YjsEditorKey.text, children: [{ text }] }, ...children],
  } as Element);
  // What a person sees: kind of block, its settings and its text.
  const outline = (node: Node): unknown => {
    if (Text.isText(node)) return node.text;
    const { delta: _, ...data } = (node as { data?: BlockData }).data ?? {};

    return [(node as Element).type, data, ...(node as Element).children.map(outline)];
  };

  test.each<[string, Element[]]>([
    ['a nested list', [block(BlockType.BulletedListBlock, 'Plan', [
      block(BlockType.NumberedListBlock, 'Draft', [], { number: 1 }), block(BlockType.NumberedListBlock, 'Send', [], { number: 1 }),
    ])]],
    ['a nested paragraph', [block(BlockType.Paragraph, 'Plan', [block(BlockType.Paragraph, 'Draft')])]],
    ['a heading', [block(BlockType.HeadingBlock, 'Plan', [], { level: 2 })]],
    ['a to-do', [block(BlockType.TodoListBlock, 'Plan', [], { checked: true })]],
    ['an image', [{ type: BlockType.ImageBlock, data: { url: 'https://example.org/plan.png' }, children: [{ text: '' }] } as Element]],
    ['several blocks', [block(BlockType.Paragraph, 'Plan'), block(BlockType.QuoteBlock, 'Later')]],
    ['a heading of an older document', [block(BlockType.HeadingBlock, 'Plan', [], { level: 1 })]],
  ])('keeps %s when cells are merged, duplicated, deleted and unmerged', (kind, content) => {
    const { editor, id, ids, table, sync, replica } = setup(true, (doc, tableId) => {
      const { blocks, childrenMap, textMap } = getTestingDocData(doc);
      const cell = childrenMap.get(childrenMap.get(tableId).get(0)).get(1);

      slateContentInsertToYData(cell, 0, content, doc);
      childrenMap.get(cell).delete(content.length, 1);
      if (!kind.includes('older')) return;
      const heading = blocks.get(childrenMap.get(cell).get(0));

      textMap.delete(heading.get(YjsEditorKey.block_external_id));
      heading.delete(YjsEditorKey.block_external_id);
      heading.set(YjsEditorKey.block_data, JSON.stringify({ level: 1, delta: [{ insert: 'Plan' }] }));
    });
    const [first, second] = ids()[0];
    const cell = (row: number, column: number, source = editor) => Node.get(table(source), [row, column]) as Element;
    const shown = cell(0, 1).children.map(outline);

    replaceTableCells(editor, [first], 'Task');
    const before = cell(0, 1);

    expect(shown).toHaveLength(content.length);
    expect(mergeTableCells(editor, id, [[first, second]])).toBe(true);
    // Only the layout changes, so everybody keeps the same blocks.
    expect(cell(0, 1).children).toBe(before.children);
    expect(mergedTableCells(table()).get(first)?.visibleMembers).toEqual([first, second]);
    duplicateRow(editor, id, 0);
    sync();
    for (const source of [editor, replica]) {
      expect(mergedTableCells(table(source)).get(ids()[1][0])?.visibleMembers).toEqual(ids()[1].slice(0, 2));
      expect(cell(1, 1, source).children.map(outline)).toEqual(shown);
    }

    expect(unmergeTableCells(editor, id, second)).toBe(true);
    expect(mergedTableCells(table()).has(second)).toBe(false);
    expect(cell(0, 1).children.map(outline)).toEqual(shown);
    // The copy in the second row is still merged. Its other column takes over the content.
    deleteColumn(editor, id, 1);
    expect(cell(1, 0).children.map(outline)).toEqual([outline(cell(0, 0).children[0]), ...shown]);
  });
});

test('merge accepts an older paragraph without text and leaves the other cells untouched', () => {
  const { editor, id, ids, table } = setup(false, (doc, tableId) => {
    const { childrenMap, blocks, textMap } = getTestingDocData(doc);
    const row = childrenMap.get(tableId).get(0);
    const cell = childrenMap.get(row).get(2);
    const paragraph = blocks.get(childrenMap.get(cell).get(0));

    textMap.delete(paragraph.get(YjsEditorKey.block_external_id));
  });
  const selection = ids()[0];

  replaceTableCells(editor, [selection[1]], 'keep me');
  expect(mergeTableCells(editor, id, [selection])).toBe(true);
  expect(mergedTableCells(table()).get(selection[0])?.visibleMembers).toEqual([selection[1]]);
  expect(Node.string(Node.get(table(), [0, 1]))).toBe('keep me');
});

test('merge accepts an older cell without any block', () => {
  const { editor, id, ids, table } = setup(false, (doc, tableId) => {
    const { childrenMap } = getTestingDocData(doc);

    childrenMap.get(childrenMap.get(childrenMap.get(tableId).get(0)).get(1)).delete(0, 1);
  });
  const selection = ids()[0].slice(0, 2);

  replaceTableCells(editor, [selection[0]], 'keep me');
  expect(mergeTableCells(editor, id, [selection])).toBe(true);
  duplicateRow(editor, id, 0);
  expect(mergedTableCells(table()).get(ids()[1][0])?.visibleMembers).toEqual([ids()[1][0]]);
  expect(unmergeTableCells(editor, id, selection[1])).toBe(true);
  expect(table().children.map(row => Node.string(row))).toEqual(['keep me', 'keep me', '', '']);
  replaceTableCells(editor, [selection[1]], 'typed');
  expect(Node.string(Node.get(table(), [0, 1]))).toBe('typed');
});

test('shared editors cannot promote competing anchors, even before the next sync', () => {
  const { editor, replica, id, ids, table, doc, peer, sync } = setup();
  const before = ids();
  const selection = before.slice(0, 2).map(row => row.slice(0, 2));

  selection.flat().forEach((cell, i) => replaceTableCells(editor, [cell], String(i)));
  expect(mergeTableCells(editor, id, selection)).toBe(true);
  updateTableData(editor, before[2][2], { merge_id: 'incomplete' });
  sync();
  const changed = jest.fn();

  doc.on('update', changed);
  peer.on('update', changed);
  deleteRow(editor, id, 0);
  deleteColumn(replica, id, 0);
  sync();
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)));
  expect(changed).not.toHaveBeenCalled();
  for (const source of [editor, replica]) {
    expect(ids(source)).toEqual(before);
    expect(Node.string(table(source))).toBe('0123');
    expect(mergedTableCells(table(source)).size).toBe(4);
  }

  // Empty covered slots can still be removed without relocating paragraphs.
  replaceTableCells(editor, [before[0][0]], '0123');
  deleteRow(editor, id, 1);
  expect(mergedTableCells(table()).size).toBe(2);
  deleteColumn(editor, id, 1);
  expect(Node.string(table())).toBe('0123');
  expect(mergedTableCells(table()).size).toBe(0);
});

test('paste rejects oversized combined grids and destination growth without adding an undo step', () => {
  const { editor, ids, doc } = setup();
  const before = ids();
  const changed = jest.fn();
  const wide = Array<string>(100).fill('');
  const tall = Array.from({ length: 100 }, () => ['value']);

  doc.on('update', changed);
  expect(pasteTableCells(editor, before[0][0], [wide, ...tall], true)).toBe('too-large');
  expect(pasteTableCells(editor, before[1][0], [wide, ...tall.slice(1)], true)).toBe('too-large');
  expect(pasteTableCells(editor, before[0][1], [Array<string>(1000).fill('')], true)).toBe('too-large');
  expect(ids()).toEqual(before);
  expect(changed).not.toHaveBeenCalled();
  expect(editor.undoManager.undoStack).toHaveLength(0);
});

describe.each(['row', 'column'])('merged %s edits', axis => {
  const row = axis === 'row';
  const remove = row ? deleteRow : deleteColumn;
  const insert = row ? insertRowAtIndex : insertColumnAtIndex;
  const duplicate = row ? duplicateRow : duplicateColumn;
  const grid = (node: SimpleTableNode) => node.children.filter(isSimpleTableRowNode)
    .map(line => line.children.filter(isSimpleTableCellNode));

  function merged() {
    const state = setup(true);
    const { editor, id, ids, sync } = state;
    const selection = ids().slice(0, 2).map(line => line.slice(0, 2));

    selection.flat().forEach((cell, i) => replaceTableCells(editor, [cell], String(i)));
    expect(mergeTableCells(editor, id, selection)).toBe(true);
    sync();
    return state;
  }

  test('clearing a covered axis or its anchor preserves IDs, styles and span through undo', () => {
    const { editor, id, ids, table, sync, replica } = merged();
    const before = ids();
    const clear = row ? clearRowContent : clearColumnContent;
    const covered = row ? before[1][0] : before[0][1];
    const neighbor = row ? before[1][2] : before[2][1];

    updateTableData(editor, covered, { bgColor: 'blue' });
    replaceTableCells(editor, [neighbor], 'neighbor');
    tableCommand(editor, () => clear(editor, id, 1));
    sync();
    for (const source of [editor, replica]) {
      expect(ids(source)).toEqual(before);
      expect(grid(table(source)).flat().find(cell => cell.blockId === covered)?.data?.bgColor).toBe('blue');
      expect(Node.string(table(source))).toBe('0123');
      expect(mergedTableCells(table(source)).size).toBe(4);
    }

    tableCommand(editor, () => clear(editor, id, 0));
    expect(Node.string(table())).toBe('');
    expect(ids()).toEqual(before);
    expect(mergedTableCells(table()).size).toBe(4);
    editor.undo();
    expect(Node.string(table())).toBe('0123');
    editor.undo();
    expect(Node.string(table())).toContain('neighbor');
  });

  test('promotes the surviving cell and retains rich paragraphs on both replicas through history', () => {
    const { editor, id, ids, table, sync, replica } = merged();
    const original = ids();
    const survivor = row ? original[1][0] : original[0][1];
    const verify = () => {
      sync();
      for (const source of [editor, replica]) {
        const anchor = grid(table(source))[0][0];

        expect(anchor.blockId).toBe(survivor);
        const members = grid(table(source)).flat().filter(cell => cell.data?.merge_id === anchor.data?.merge_id);

        expect(members.flatMap(cell => cell.children.map(Node.string))).toEqual(['0', '1', '2', '3']);
        expect(mergedTableCells(table(source)).size).toBe(2);
      }
    };

    remove(editor, id, 0);
    verify();
    editor.undo();
    sync();
    expect(ids(replica)).toEqual(original);
    expect(mergedTableCells(table(replica)).size).toBe(4);
    editor.redo();
    verify();
    (row ? deleteColumn : deleteRow)(editor, id, 0);
    expect(Node.string(grid(table())[0][0])).toBe('0123');
    expect(grid(table()).flat().every(cell => !cell.data?.merge_id)).toBe(true);
  });

  test('keeps the text of a removed cell that also refers to a missing block', () => {
    const { editor, id, ids, table, doc } = merged();
    const { childrenMap } = getTestingDocData(doc);

    childrenMap.get(ids()[0][0]).push(['missing']);
    remove(editor, id, 0);
    expect(Node.string(table())).toBe('0123');
    expect(ids()).toHaveLength(row ? 2 : 3);
  });

  test.each(['insert', 'duplicate'])('%s grows a crossing span once', action => {
    const { editor, id, table, sync, replica } = merged();

    if (action === 'insert') insert(editor, id, 1);
    else duplicate(editor, id, 0);
    sync();
    for (const source of [editor, replica]) {
      expect(mergedTableCells(table(source)).size).toBe(6);
      expect(Node.string(table(source))).toBe('0123');
    }
    editor.undo();
    expect(mergedTableCells(table()).size).toBe(4);
    editor.redo();
    expect(mergedTableCells(table()).size).toBe(6);
  });

  test('duplicate adds no second copy of an indented line in a merged cell', () => {
    const { editor, id, ids, table, sync, replica, doc } = merged();
    const { childrenMap } = getTestingDocData(doc);

    doc.transact(() => slateContentInsertToYData(childrenMap.get(ids()[0][0]).get(0), 0, [{
      type: BlockType.Paragraph, data: {}, children: [{ type: YjsEditorKey.text, children: [{ text: ' indented' }] }],
    } as Element], doc));
    expect(Node.string(table())).toBe('0 indented123');
    duplicate(editor, id, 0);
    sync();
    for (const source of [editor, replica]) {
      expect(mergedTableCells(table(source)).size).toBe(6);
      expect(Node.string(table(source))).toBe('0 indented123');
    }
  });

  test('duplicates complete merges independently and cleans stale groups without hiding new edits', () => {
    const { editor, id, table, ids } = merged();

    remove(editor, id, 1);
    duplicate(editor, id, 0);
    const cells = grid(table());

    expect(mergedTableCells(table()).size).toBe(4);
    expect(cells[0][0].data?.merge_id).not.toBe((row ? cells[1][0] : cells[0][1]).data?.merge_id);
    replaceTableCells(editor, [row ? ids()[0][1] : ids()[1][0]], 'peer');
    insert(editor, id, 1);
    expect(grid(table())[0][0].data?.merge_id).toBeUndefined();
    expect(Node.string(table())).toContain('peer');
    expect(mergedTableCells(table()).size).toBe(2);
  });
});

describe.each(['row', 'column'])('duplicating a %s of an older document', axis => {
  const duplicate = axis === 'row' ? duplicateRow : duplicateColumn;
  const open = (change: (data: ReturnType<typeof getTestingDocData>, cell: string) => void) => {
    const state = setup(false, (doc, tableId) => {
      const data = getTestingDocData(doc);

      change(data, data.childrenMap.get(data.childrenMap.get(tableId).get(1)).get(1));
    });
    const { blocks, childrenMap } = getTestingDocData(state.doc);
    const outside = () => {
      const inside = new Set<string>();
      const visit = (id: string) => {
        inside.add(id);
        childrenMap.get(blocks.get(id)?.get(YjsEditorKey.block_children))?.forEach(visit);
      };

      visit('page');
      return Array.from(blocks.keys() as Iterable<string>).filter(id => !inside.has(id));
    };

    return { ...state, blocks, outside };
  };

  test.each<[string, (data: ReturnType<typeof getTestingDocData>, cell: string) => void, number]>([
    ['has a paragraph without text', ({ blocks, childrenMap, textMap }, cell) => {
      textMap.delete(blocks.get(childrenMap.get(cell).get(0)).get(YjsEditorKey.block_external_id));
    }, 1],
    ['also refers to a missing block', ({ childrenMap }, cell) => childrenMap.get(cell).insert(0, ['missing']), 1],
    ['refers only to a missing block', ({ blocks, childrenMap }, cell) => {
      blocks.delete(childrenMap.get(cell).get(0));
      childrenMap.get(cell).delete(0, 1);
      childrenMap.get(cell).push(['missing']);
    }, 1],
  ])('copies a cell that %s', (_, change, children) => {
    const { editor, id, ids, table, sync, replica, outside } = open(change);
    const before = ids();

    duplicate(editor, id, 1);
    sync();
    for (const source of [editor, replica]) {
      const copy = Node.get(table(source), axis === 'row' ? [2, 1] : [1, 2]) as SimpleTableCellBlockNode;

      expect(ids(source).map(line => line.length)).toEqual(axis === 'row' ? [3, 3, 3, 3] : [4, 4, 4]);
      expect(before.flat()).not.toContain(copy.blockId);
      expect(copy.children).toHaveLength(children);
      // A person can type in the copied cell.
      expect(copy.children[0]).toMatchObject({ type: BlockType.Paragraph, children: [{ type: YjsEditorKey.text }] });
    }

    expect(outside()).toEqual([]);
    editor.undo();
    expect(ids()).toEqual(before);
  });

  test('changes nothing when the text of a later cell cannot be read', () => {
    const { editor, id, blocks, doc, outside } = open(({ blocks, childrenMap, textMap }, cell) => {
      const paragraph = blocks.get(childrenMap.get(cell).get(0));

      textMap.delete(paragraph.get(YjsEditorKey.block_external_id));
      paragraph.set(YjsEditorKey.block_data, JSON.stringify({ delta: 'unknown' }));
    });
    const changed = jest.fn();
    const { size } = blocks;

    doc.on('update', changed);
    duplicate(editor, id, 1);
    expect(changed).not.toHaveBeenCalled();
    expect(blocks.size).toBe(size);
    expect(outside()).toEqual([]);
  });
});

test.each(['resize', 'reorder', 'paste', 'stale'])('%s cleans invalid spans and preserves visible content', action => {
  const { editor, table, id, ids, sync, replica } = setup(true);
  const selection = ids().slice(0, 2).map(row => row.slice(0, 2));

  replaceTableCells(editor, [selection[0][0]], 'anchor');
  expect(mergeTableCells(editor, id, selection)).toBe(true);
  if (action === 'resize') resizeTableGrid(editor, id, 1, 1);
  if (action === 'reorder') reorderRow(editor, id, 1, 2);
  if (action === 'paste') pasteTableCells(editor, selection[0][0], [['anchor', 'second']], true);
  if (action === 'stale') {
    updateTableData(editor, selection[0][0], { row_span: 99 });
    insertRowAtIndex(editor, id, 1);
  }
  sync();
  for (const source of [editor, replica]) {
    const cells = table(source).children.filter(isSimpleTableRowNode).flatMap(row => row.children.filter(isSimpleTableCellNode));

    expect(Node.string(table(source))).toBe(action === 'paste' ? 'anchorsecond' : 'anchor');
    for (const cell of cells) {
      expect(cell.data?.merge_id).toBeUndefined();
      expect(cell.data?.row_span).toBeUndefined();
      expect(cell.data?.column_span).toBeUndefined();
    }
  }
});

test('merge lookup reuses a Slate snapshot and immediately reveals edits to covered cells', () => {
  const { editor, id, table, ids } = setup();
  const [first, second] = ids()[0];

  expect(mergeTableCells(editor, id, [[first, second]])).toBe(true);
  const spans = mergedTableCells(table());

  expect(spans.size).toBe(2);
  expect(mergedTableCells(table())).toBe(spans);
  replaceTableCells(editor, [ids()[0][2]], 'unrelated');
  const read = jest.spyOn(Node, 'string');

  try {
    expect(mergedTableCells(table()).size).toBe(2);
    expect(read).not.toHaveBeenCalled();
  } finally {
    read.mockRestore();
  }

  replaceTableCells(editor, [second], 'visible');
  expect(mergedTableCells(table()).size).toBe(0);
  expect(Node.string(table())).toContain('visible');
});
