import { renderHook } from '@testing-library/react';
import { Editor, type Element, Node, type Point, type Range } from 'slate';
import { type ReactEditor, withReact } from 'slate-react';
import * as Y from 'yjs';

import { getTestingDocData } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { CustomEditor } from '@/application/slate-yjs/command';
import type { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { EditorMarkFormat, INLINE_COMMENT_IDS_KEY } from '@/application/slate-yjs/types';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { mergeTableCells, pasteTableCells, replaceTableCells } from '@/application/slate-yjs/utils/simple-table-operations';
import { deleteBlock, getBlock } from '@/application/slate-yjs/utils/yjs';
import { BlockType, type YBlock, YjsEditorKey, type YTextMap } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import { APPFLOWY_FRAGMENT_MIME, extractAppFlowyClipboardFragment } from '@/components/editor/clipboard/appflowy-fragment';
import { setupSimpleTable } from '@/components/editor/components/blocks/simple-table/__tests__/setupSimpleTable';
import { mergedTableCells } from '@/components/editor/components/blocks/simple-table/SimpleTable.merge';
import { withPlugins } from '@/components/editor/plugins';
import { clipboardFormatKey } from '@/components/editor/plugins/withCopy';
import { useShortcuts } from '@/components/editor/shortcut.hooks';
import * as server from '@/utils/server-info';

jest.unmock('lodash-es/isEqual');
jest.mock('@/components/editor/EditorContext', () => ({ useEditorContext: () => ({ viewId: 'page' }) }));
jest.mock('@/components/editor/parsers/html-parser', () => ({ parseHTML: jest.fn(() => []) }));

const grid = [['Name', 'Status', 'C1'], ['Alice', 'Ready', 'C2'], ['A3', 'B3', 'C3']];
const at = (row: number, column: number, offset: number, ...block: number[]): Point => ({
  path: [0, row, column, ...(block.length ? block : [0]), 0, 0],
  offset,
});
const reversed = ({ anchor, focus }: Range) => ({ anchor: focus, focus: anchor });
const block = (type: BlockType, text: string, children: unknown[] = [], leaf = {}) => ({
  type,
  data: {},
  children: [{ type: YjsEditorKey.text, children: [{ text, ...leaf }] }, ...children],
});
const image = { type: BlockType.ImageBlock, data: { url: 'https://example.org/plan.png' }, children: [{ text: '' }] };

/** Merge rows and columns of the grid. Each of these cells is then one line of the merged cell. */
function open(
  rows: number[],
  columns: number[],
  content: Record<string, unknown[]> = {},
  change?: (block: YBlock, text: string, textMap: YTextMap) => void
) {
  const state = setupSimpleTable();
  const cells = state.ids();
  const root = state.editor.sharedRoot;
  const { childrenMap, textMap } = getTestingDocData(state.doc);

  pasteTableCells(state.editor, cells[0][0], grid, true);
  expect(mergeTableCells(state.editor, state.id, rows.map((r) => columns.map((c) => cells[r][c])))).toBe(true);
  state.doc.transact(() => {
    for (const [cell, blocks] of Object.entries(content)) {
      const [row, column] = cell.split(',').map(Number);
      const id = cells[row][column];

      childrenMap.get(id).toArray().forEach((child: string) => deleteBlock(root, child));
      slateContentInsertToYData(id, 0, blocks as Element[], state.doc);
      if (change) change(getBlock(childrenMap.get(id).get(0), root), grid[row][column], textMap);
    }
  });
  state.sync();

  const editor = withPlugins(withReact(state.editor, clipboardFormatKey)) as YHistoryEditor & ReactEditor;

  editor.undoManager.clear();
  const texts = (source: Editor = editor) =>
    state.table(source as typeof state.editor).children.map((row) => row.children.map((cell) => Node.string(cell)));
  const check = (expected: string[][]) => {
    editor.flushLocalChanges();
    state.sync();
    expect(texts()).toEqual(expected);
    expect(texts(state.replica)).toEqual(expected);
    expect(yDocToSlateContent(state.doc)?.children).toEqual(editor.children);
  };

  return { ...state, editor, sharedRoot: root, cells, texts, check };
}

function clipboard(values: Record<string, string> = {}) {
  return {
    getData: (type: string) => values[type] ?? '',
    setData: (type: string, value: string) => { values[type] = value; },
    files: [],
  } as unknown as DataTransfer;
}

describe('text selected across the lines of one merged cell', () => {
  // C1 lies between Status and Alice in the document, but not in the merged cell.
  const selection = { anchor: at(0, 1, 3), focus: at(1, 0, 2) };
  const removed = [['Name', 'Sta', 'C1'], ['ice', 'Ready', 'C2'], grid[2]];

  it.each<[string, (editor: YHistoryEditor & ReactEditor) => void]>([
    ['Backspace', (editor) => editor.deleteBackward('character')],
    ['Backspace on a range', (editor) => editor.deleteFragment({ direction: 'backward' })],
    ['Delete', (editor) => editor.deleteForward('character')],
    ['Enter', (editor) => editor.insertBreak()],
    ['Shift+Enter', (editor) => editor.insertSoftBreak()],
    ['Cut', (editor) => {
      editor.setFragmentData(clipboard(), 'cut');
      editor.deleteFragment();
    }],
  ])('%s removes only the selected text', async (_, run) => {
    for (const range of [selection, reversed(selection)]) {
      const { editor, check, table } = open([0, 1], [0, 1]);

      editor.select(range);
      await Promise.resolve();
      run(editor);
      check(removed);
      expect(editor.selection).toEqual({ anchor: at(0, 1, 3), focus: at(0, 1, 3) });
      expect(mergedTableCells(table()).size).toBe(4);
      editor.undo();
      check(grid);
      expect(editor.selection).toEqual(range);
      expect(editor.undoManager.undoStack).toHaveLength(0);
    }
  });

  it('typing replaces only the selected text in one undo step', () => {
    const { editor, check } = open([0, 1], [0, 1]);

    editor.select(selection);
    editor.insertText('x');
    editor.insertText('y');
    check([['Name', 'Staxy', 'C1'], ['ice', 'Ready', 'C2'], grid[2]]);
    editor.undo();
    check(grid);
  });

  it('clears whole lines in between and hides them, but keeps a cell outside the merge', () => {
    const { editor, check, table, cells } = open([0, 1], [1, 2]);

    // Alice lies between C1 and Ready in the document.
    editor.select({ anchor: at(0, 1, 2), focus: at(1, 2, 1) });
    editor.deleteFragment({ direction: 'backward' });
    check([['Name', 'St', ''], ['Alice', '', '2'], grid[2]]);
    expect(mergedTableCells(table()).get(cells[0][1])?.visibleMembers).toEqual([cells[0][1], cells[1][2]]);
  });

  it('keeps the caret in the first line when all of that line was selected', () => {
    const { editor, check } = open([0, 1], [0, 1], { '0,1': [block(BlockType.HeadingBlock, 'Status')] });

    editor.select({ anchor: at(0, 1, 0), focus: at(1, 0, 2) });
    editor.insertText('x');
    check([['Name', 'x', 'C1'], ['ice', 'Ready', 'C2'], grid[2]]);
  });

  const line = (...leaves: object[]) => ({
    type: BlockType.Paragraph, data: {}, children: [{ type: YjsEditorKey.text, children: leaves }],
  });

  // Each selection starts in the line of Status, right before the last text or image that is named here.
  it.each<[string, unknown[], number[], string[]]>([
    ['bold text', [line({ text: 'Status: ' }, { text: 'Ready', bold: true })], [0, 0, 1], ['Status: x']],
    ['a link', [line({ text: 'See ' }, { text: 'Site', href: 'https://appflowy.com' })], [0, 0, 1], ['See x']],
    ['a mention', [line({ text: 'Ask ' }, { text: '@', mention: { type: 'page', page_id: 'plan' } })], [0, 0, 1], ['Ask x']],
    ['a formula', [line({ text: 'Sum ' }, { text: '$', formula: 'a+b' })], [0, 0, 1], ['Sum x']],
    ['bold text of a second paragraph', [
      block(BlockType.Paragraph, 'First'), line({ text: 'a ' }, { text: 'b', bold: true }, { text: ' c' }),
    ], [1, 0, 1], ['First', 'a x']],
    // The new text gets a line of its own, like the image.
    ['an image below text', [block(BlockType.Paragraph, 'Status'), image], [1, 0], ['Status', 'x']],
    ['the second image', [image, image], [1, 0], ['', 'x']],
  ])('what replaces a selection that starts at %s goes there', (_, blocks, start, left) => {
    for (const write of [
      (editor: ReactEditor) => editor.insertText('x'),
      (editor: ReactEditor) => {
        editor.deleteBackward('character');
        editor.insertText('x');
      },
      (editor: ReactEditor) => editor.insertData(clipboard({ 'text/plain': 'x' })),
    ]) {
      const { editor, table, texts, check } = open([0, 1], [0, 1], { '0,1': blocks });
      const before = texts();

      editor.select({ anchor: { path: [0, 0, 1, ...start], offset: 0 }, focus: at(1, 0, 2) });
      write(editor);
      expect((table().children[0].children[1] as Element).children.map((child) => Node.string(child))).toEqual(left);
      check([['Name', left.join(''), 'C1'], ['ice', 'Ready', 'C2'], grid[2]]);
      editor.undo();
      check(before);
    }
  });

  it('removes only the selected blocks of a line with several blocks', () => {
    const { editor, check, table } = open([0, 1], [0, 1], {
      '0,1': [
        block(BlockType.Paragraph, 'keep '),
        block(BlockType.BulletedListBlock, 'Status', [block(BlockType.BulletedListBlock, 'nested')]),
        block(BlockType.Paragraph, 'last'),
      ],
      '1,0': [
        block(BlockType.HeadingBlock, 'title'),
        block(BlockType.BulletedListBlock, 'parent', [block(BlockType.BulletedListBlock, 'Alice')]),
        block(BlockType.Paragraph, ' stays'),
      ],
    });

    editor.select({ anchor: at(0, 1, 3, 1), focus: at(1, 0, 2, 1, 1) });
    editor.deleteFragment();
    check([['Name', 'keep Sta', 'C1'], ['ice stays', 'Ready', 'C2'], grid[2]]);
    expect(editor.selection?.anchor).toEqual(at(0, 1, 3, 1));
    // The nested line keeps its place, so its parent stays as an empty item.
    expect(table().children[1].children[0].children.map((child) => (child as Element).children.length)).toEqual([2, 1]);
  });

  it('puts exactly the selected text on the clipboard', () => {
    const { editor } = open([0, 1], [0, 1], {
      '0,1': [block(BlockType.Paragraph, 'Status', [], { bold: true })],
      '1,0': [
        block(BlockType.BulletedListBlock, 'Site', [], { href: 'https://appflowy.com', [INLINE_COMMENT_IDS_KEY]: ['comment'] }),
        block(BlockType.BulletedListBlock, 'parent', [block(BlockType.BulletedListBlock, 'Alice')]),
      ],
    });
    const data = clipboard();

    editor.select({ anchor: at(0, 1, 3), focus: at(1, 0, 2, 1, 1) });
    editor.setFragmentData(data);
    expect(data.getData('text/plain')).toBe('tus\nSite\nparent\nAl');
    const html = new DOMParser().parseFromString(data.getData('text/html'), 'text/html');

    expect(Array.from(html.querySelectorAll('p'), (line) => line.innerHTML))
      .toEqual(['<strong>tus</strong>', '<a href="https://appflowy.com">Site</a>', 'parent', 'Al']);
    expect(html.querySelector('table')).toBeNull();
    expect(data.getData(APPFLOWY_FRAGMENT_MIME)).not.toBe('');
    const fragment = extractAppFlowyClipboardFragment(data)?.fragment ?? [];

    expect(fragment.map((node) => [(node as Element).type, Node.string(node)])).toEqual([
      [BlockType.Paragraph, 'tus'], [BlockType.BulletedListBlock, 'Site'], [BlockType.BulletedListBlock, 'parentAl'],
    ]);
    expect(JSON.stringify(fragment)).not.toContain(INLINE_COMMENT_IDS_KEY);
  });

  it('copies a nested line without its parent when only the nested line is selected', () => {
    const { editor } = open([0, 1], [0, 1], {
      '0,1': [block(BlockType.BulletedListBlock, 'parent', [block(BlockType.NumberedListBlock, 'Status')])],
    });
    const data = clipboard();

    editor.select({ anchor: at(0, 1, 3, 0, 1), focus: at(1, 0, 2) });
    editor.setFragmentData(data);
    expect(data.getData('text/plain')).toBe('tus\nAl');
    expect(extractAppFlowyClipboardFragment(data)?.fragment.map((node) => (node as Element).type))
      .toEqual([BlockType.NumberedListBlock, BlockType.Paragraph]);
  });

  it('marks only the selected text, and shows the mark of that text', () => {
    const { editor, table, check } = open([0, 1], [0, 1]);
    const bold = () => Array.from(Node.texts(table())).filter(([text]) => text.bold).map(([text]) => text.text);

    editor.select(selection);
    expect(CustomEditor.isMarkActive(editor, EditorMarkFormat.Bold)).toBe(false);
    CustomEditor.toggleMark(editor, { key: EditorMarkFormat.Bold, value: true });
    check(grid);
    expect(bold()).toEqual(['tus', 'Al']);
    expect(CustomEditor.isMarkActive(editor, EditorMarkFormat.Bold)).toBe(true);
    expect(CustomEditor.getAllMarks(editor)).toEqual([{ bold: true }, { bold: true }]);
    CustomEditor.toggleMark(editor, { key: EditorMarkFormat.Bold, value: true });
    expect(bold()).toEqual([]);
    editor.deleteFragment();
    check(removed);
  });

  it.each([
    ['text', (editor: YHistoryEditor & ReactEditor) => editor.insertData(clipboard({ 'text/plain': 'x' }))],
    ['plain text by shortcut', (editor: YHistoryEditor & ReactEditor) => CustomEditor.pastedText(editor, 'x')],
  ])('pasting %s replaces only the selected text', (_, paste) => {
    const { editor, check } = open([0, 1], [0, 1]);

    editor.select(selection);
    paste(editor);
    check([['Name', 'Stax', 'C1'], ['ice', 'Ready', 'C2'], grid[2]]);
  });

  it('pasting cells over the selected text is one undo step', async () => {
    for (const range of [selection, reversed(selection)]) {
      const { editor, check } = open([0, 1], [0, 1]);

      editor.select(range);
      await Promise.resolve();
      editor.insertData(clipboard({ 'text/plain': 'a\tb\nc\td' }));
      check([['Name', 'Staa', 'b'], ['ice', 'c', 'd'], grid[2]]);
      editor.undo();
      check(grid);
      expect(editor.selection).toEqual(range);
      expect(editor.undoManager.undoStack).toHaveLength(0);
    }
  });

  describe('pasting something other than text', () => {
    const workspace = '3df0c6bb-417f-4f81-939a-c6114f160f9a';
    const page = '5d62b705-fee1-43c5-bd20-75a40aef254d';

    beforeEach(() => {
      window.history.pushState({}, '', `/app/${workspace}/0f1a2b3c-4d5e-4f60-8172-93a4b5c6d7e8`);
      // JSDOM has no DataTransfer.
      Object.assign(global, { DataTransfer: function () { return clipboard(); } });
    });

    afterEach(() => {
      window.history.pushState({}, '', '/');
      Reflect.deleteProperty(global, 'DataTransfer');
    });

    it.each<[string, Record<string, string>, string[]]>([
      ['a web address', { 'text/plain': 'https://example.org' }, ['Stahttps://example.org']],
      ['a link to a page', { 'text/plain': `${window.location.origin}/app/${workspace}/${page}` }, ['Sta@']],
      ['a copied image', {
        [APPFLOWY_FRAGMENT_MIME]: window.btoa(encodeURIComponent(JSON.stringify([image]))),
      }, ['Sta', '']],
      ['a copied list', {
        [APPFLOWY_FRAGMENT_MIME]: window.btoa(encodeURIComponent(JSON.stringify([
          block(BlockType.BulletedListBlock, 'one'), block(BlockType.BulletedListBlock, 'two'),
        ]))),
      }, ['Staone', 'two']],
    ])('%s takes the place of the selected text', (_, values, left) => {
      for (const range of [selection, reversed(selection)]) {
        const { editor, table, check } = open([0, 1], [0, 1]);

        editor.select(range);
        editor.insertData(clipboard({ ...values }));
        expect((table().children[0].children[1] as Element).children.map((child) => Node.string(child))).toEqual(left);
        check([['Name', left.join(''), 'C1'], ['ice', 'Ready', 'C2'], grid[2]]);
        editor.undo();
        check(grid);
      }
    });
  });

  it.each<[string, Record<string, string>, number]>([
    ['too many columns', { 'text/plain': Array(1001).fill('v').join('\t') }, 1],
    ['too many rows', { 'text/plain': Array(1001).fill('v\tw').join('\n') }, 1],
    ['too many lines', { 'text/plain': 'x\n'.repeat(100) }, 1],
    ['only spaces', { 'text/plain': '  ' }, 0],
    ['a web page without content', { 'text/html': '<meta charset="utf-8">' }, 0],
  ])('keeps the selected text when %s cannot be pasted', (_, values, messages) => {
    const { editor, check } = open([0, 1], [0, 1]);
    const error = jest.spyOn(notify, 'error').mockImplementation(() => undefined);
    const limit = jest.spyOn(server, 'getServerInfoSnapshot').mockReturnValue({
      status: 'available',
      info: { enable_page_history: true, max_update_bytes: 1000 },
    });

    editor.select(selection);
    editor.insertData(clipboard(values));
    expect(error).toHaveBeenCalledTimes(messages);
    error.mockRestore();
    limit.mockRestore();
    check(grid);
    expect(editor.selection).toEqual(selection);
    expect(editor.undoManager.undoStack).toHaveLength(0);
  });

  it('removes selected text that an older document keeps in the paragraph itself', () => {
    const { editor, check, table, texts } = open([0, 1], [0, 1], {
      '0,1': [block(BlockType.Paragraph, 'Status')],
      '1,0': [block(BlockType.Paragraph, 'Alice')],
    }, (paragraph, text, textMap) => {
      textMap.delete(paragraph.get(YjsEditorKey.block_external_id));
      paragraph.delete(YjsEditorKey.block_external_id);
      paragraph.set(YjsEditorKey.block_data, JSON.stringify({ delta: [{ insert: text, attributes: { bold: true } }] }));
    });

    expect(texts()).toEqual(grid);
    editor.select(selection);
    editor.insertText('x');
    check([['Name', 'Stax', 'C1'], ['ice', 'Ready', 'C2'], grid[2]]);
    expect(Array.from(Node.texts(table())).filter(([text]) => text.bold).map(([text]) => text.text)).toEqual(['Stax', 'ice']);
    editor.undo();
    check(grid);
  });

  it('still clears everything when all lines are selected', () => {
    const { editor, check } = open([0, 1], [0, 1]);

    editor.select({ anchor: at(0, 0, 0), focus: at(1, 1, 5) });
    editor.deleteFragment();
    check([['', '', 'C1'], ['', '', 'C2'], grid[2]]);
  });
});

it('keeps the other lines when somebody else empties the selected ones', () => {
  const { editor, replica, doc, peer, cells, check } = open([0, 1, 2], [2]);

  editor.select({ anchor: at(0, 2, 1), focus: at(1, 2, 1) });
  replaceTableCells(replica, [cells[0][2], cells[1][2]], '', true);
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer));
  editor.deleteBackward('character');
  check([['Name', 'Status', ''], ['Alice', 'Ready', ''], grid[2]]);
  editor.insertText('x');
  check([['Name', 'Status', 'x'], ['Alice', 'Ready', ''], grid[2]]);
});

it.each<[string, Record<string, unknown[]>, Range, string[]]>([
  ['ends after a list line of a merged cell', { '1,0': [block(BlockType.BulletedListBlock, 'Alice')] },
    { anchor: at(0, 1, 3), focus: at(1, 0, 5) }, ['StaIntro', '', 'C3']],
  ['starts at an image in a merged cell', { '0,1': [image] },
    { anchor: { path: [0, 0, 1, 0, 0], offset: 0 }, focus: at(1, 0, 2) }, ['Intro', 'ice', 'C3']],
  ['goes over two paragraphs of a cell', {
    '2,2': [block(BlockType.Paragraph, 'C3'), block(BlockType.Paragraph, 'more')],
  }, { anchor: at(2, 2, 1), focus: at(2, 2, 2, 1) }, ['Status', 'Alice', 'CIntrore']],
])('text and a table can be pasted over a selection that %s', (_, content, range, [status, alice, last]) => {
  for (const selected of [range, reversed(range)]) {
    const { editor, check } = open([0, 1], [0, 1], content);

    editor.select(selected);
    editor.insertData(clipboard({ 'text/plain': 'Intro\n\n| a | b |\n| --- | --- |\n| 1 | 2 |' }));
    check([['Name', status, 'C1'], [alice, 'Ready', 'C2'], ['A3', 'B3', last]]);
    expect(editor.children.slice(1).map((below) => Node.string(below))).toEqual(['ab12']);
  }
});

it('types into the next selected line when somebody else empties the first one', () => {
  const { editor, replica, doc, peer, cells, check } = open([0, 1, 2], [2]);

  editor.select({ anchor: at(0, 2, 1), focus: at(1, 2, 1) });
  replaceTableCells(replica, [cells[0][2]], '', true);
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer));
  editor.insertText('x');
  check([['Name', 'Status', ''], ['Alice', 'Ready', 'x2'], grid[2]]);
});

describe('cells pasted over a selection that starts in an empty line of a merged cell', () => {
  it('start in that line when somebody else has just erased it', () => {
    const { editor, replica, doc, peer, cells, check } = open([0, 1, 2], [1]);

    editor.select({ anchor: at(0, 1, 3), focus: at(1, 1, 2) });
    replaceTableCells(replica, [cells[0][1]], '', true);
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer));
    editor.insertData(clipboard({ 'text/plain': 'a\tb\nc\td' }));
    check([['Name', 'a', 'b'], ['Alice', 'c', 'd'], grid[2]]);
    editor.undo();
    check([['Name', '', 'C1'], ...grid.slice(1)]);
  });

  it('start in that line when the person has erased it before', () => {
    const { editor, check } = open([0, 1], [0, 1]);

    editor.select({ anchor: at(0, 0, 0), focus: at(0, 0, 4) });
    editor.deleteFragment({ direction: 'backward' });
    editor.select({ anchor: at(0, 0, 0), focus: at(0, 1, 2) });
    editor.insertData(clipboard({ 'text/plain': 'a\tb' }));
    check([['a', 'b', 'C1'], ...grid.slice(1)]);
  });

  it('are saved in that line when an older document has no text object for it', () => {
    const { editor, check } = open([0, 1, 2], [1], {
      '0,1': [block(BlockType.Paragraph, '')],
    }, (paragraph, _, textMap) => {
      textMap.delete(paragraph.get(YjsEditorKey.block_external_id));
      paragraph.delete(YjsEditorKey.block_external_id);
    });

    editor.select({ anchor: { path: [0, 0, 1, 0, 0], offset: 0 }, focus: at(1, 1, 2) });
    editor.insertData(clipboard({ 'text/plain': 'a\tb' }));
    check([['Name', 'a', 'b'], ['Alice', 'ady', 'C2'], grid[2]]);
  });
});

describe('a merged cell with lists, an image, a heading and a quote', () => {
  const content = {
    '0,0': [block(BlockType.BulletedListBlock, 'Plan', [
      block(BlockType.BulletedListBlock, 'Draft', [block(BlockType.TodoListBlock, 'Ink')]),
      block(BlockType.BulletedListBlock, 'Send'),
    ])],
    '0,1': [{ type: BlockType.ImageBlock, data: { url: 'https://example.org/plan.png' }, children: [{ text: '' }] }],
    '1,0': [block(BlockType.HeadingBlock, 'Alice')],
    '1,1': [block(BlockType.QuoteBlock, 'Ready', [block(BlockType.Paragraph, 'Soon')])],
  };
  const everything = { anchor: at(0, 0, 0), focus: at(1, 1, 4, 0, 1) };
  const text = [['PlanDraftInkSend', '', 'C1'], ['Alice', 'ReadySoon', 'C2'], grid[2]];

  it('copies every block, also a nested one, on a line of its own', () => {
    const { editor } = open([0, 1], [0, 1], content);
    const data = clipboard();

    editor.select(everything);
    editor.setFragmentData(data);
    const lines = ['Plan', 'Draft', 'Ink', 'Send', 'Alice', 'Ready', 'Soon'];
    const html = new DOMParser().parseFromString(data.getData('text/html'), 'text/html');

    expect(data.getData('text/plain')).toBe(lines.join('\n'));
    expect(Array.from(html.body.children, (line) => line.outerHTML.replace(/ data-[^>]*/, ''))).toEqual(
      lines.map((line) => `<p>${line}</p>`)
    );
    // The image is not text, but it is copied too.
    expect(extractAppFlowyClipboardFragment(data)?.fragment.map((node) => (node as Element).type)).toEqual([
      BlockType.BulletedListBlock, BlockType.ImageBlock, BlockType.HeadingBlock, BlockType.QuoteBlock,
    ]);
  });

  it('saves what is typed in each of them', () => {
    const { editor, check } = open([0, 1], [0, 1], content);

    for (const end of [
      at(0, 0, 4), at(0, 0, 5, 0, 1), at(0, 0, 3, 0, 1, 1), at(0, 0, 4, 0, 2), at(1, 0, 5), at(1, 1, 5), at(1, 1, 4, 0, 1),
    ]) {
      editor.select(end);
      editor.insertText('!');
    }

    check([['Plan!Draft!Ink!Send!', '', 'C1'], ['Alice!', 'Ready!Soon!', 'C2'], grid[2]]);
  });

  it('typing over all of it leaves only the typed text', () => {
    const { editor, check, table } = open([0, 1], [0, 1], content);

    check(text);
    editor.select(everything);
    editor.insertText('x');
    check([['x', '', 'C1'], ['', '', 'C2'], grid[2]]);
    for (const row of table().children.slice(0, 2)) {
      for (const cell of row.children.slice(0, 2)) {
        expect((cell as Element).children.map((child) => (child as Element).type)).toEqual([BlockType.Paragraph]);
      }
    }

    expect(mergedTableCells(table()).size).toBe(4);
    editor.undo();
    check(text);
  });
});

describe('a cell with an indented line below its first line', () => {
  const nested = (name: string) => [block(BlockType.Paragraph, name, [block(BlockType.Paragraph, 'indented')])];
  const actions: [string, string, (editor: ReactEditor, ids: string[]) => void][] = [
    ['Cut', '', (editor) => {
      editor.setFragmentData(clipboard(), 'cut');
      editor.deleteFragment();
    }],
    ['Clear contents', '', (editor, ids) => replaceTableCells(editor as YHistoryEditor & ReactEditor, ids, '')],
    ['typing', 'x', (editor) => editor.insertText('x')],
    ['pasting', 'x', (editor) => editor.insertData(clipboard({ 'text/plain': 'x' }))],
  ];

  it.each(actions)('%s over whole cells takes the indented line along', (_, typed, run) => {
    const { editor, cells, check } = open([2], [0, 1], { '0,0': nested('Name') });

    editor.select({ anchor: at(0, 0, 0), focus: at(0, 1, 6) });
    run(editor, cells[0].slice(0, 2) as string[]);
    check([[typed, '', 'C1'], ...grid.slice(1)]);
    editor.undo();
    check([['Nameindented', 'Status', 'C1'], ...grid.slice(1)]);
  });

  it('typing over all of a line of a merged cell takes the indented line along', () => {
    const { editor, check } = open([0, 1], [0, 1], { '0,1': nested('Status') });

    editor.select({ anchor: at(0, 1, 0), focus: at(1, 0, 2) });
    editor.insertText('x');
    check([['Name', 'x', 'C1'], ['ice', 'Ready', 'C2'], grid[2]]);
  });
});

describe('a selection from another cell into a merged cell', () => {
  const lines: [string, Point][] = [
    ['first', at(0, 1, 2)], ['second', at(0, 2, 1)], ['third', at(1, 1, 0)], ['last', at(1, 2, 2)],
  ];
  const select = (editor: Editor, end: Point, backward: boolean) => {
    const range = { anchor: at(0, 0, 0), focus: end };

    editor.selection = null;
    (editor as ReactEditor).select(backward ? reversed(range) : range);
  };
  // Alice is next to the merged cell, but not in the highlighted cells.
  const cleared = [['', '', ''], ['Alice', '', ''], grid[2]];

  it.each(lines)('takes the whole merged cell when it ends in the %s line', (_, end) => {
    for (const backward of [false, true]) {
      const { editor, table, check } = open([0, 1], [1, 2]);
      const bold = () => Array.from(Node.texts(table())).filter(([text]) => text.bold).map(([text]) => text.text);
      const data = clipboard();

      select(editor, end, backward);
      editor.setFragmentData(data);
      expect(data.getData('text/plain')).toBe('Name\tStatus\nC1\nReady\nC2');
      expect(data.getData('text/html')).toContain('<td>Name</td><td>Status<br>C1<br>Ready<br>C2</td>');
      CustomEditor.toggleMark(editor, { key: EditorMarkFormat.Bold, value: true });
      expect(bold()).toEqual(['Name', 'Status', 'C1', 'Ready', 'C2']);
      expect(CustomEditor.isMarkActive(editor, EditorMarkFormat.Bold)).toBe(true);
      CustomEditor.toggleMark(editor, { key: EditorMarkFormat.Bold, value: true });
      expect(bold()).toEqual([]);
      editor.setFragmentData(data, 'cut');
      editor.deleteFragment();
      check(cleared);
      expect(mergedTableCells(table()).size).toBe(4);
      editor.undo();
      check(grid);
      select(editor, end, backward);
      editor.deleteBackward('character');
      check(cleared);
      editor.undo();
      select(editor, end, backward);
      editor.insertText('x');
      check([['x', '', ''], ...cleared.slice(1)]);
    }
  });

  it('takes the whole merged cell when it starts there', () => {
    const { editor, check } = open([0, 1], [0, 1]);
    const data = clipboard();

    editor.select({ anchor: at(1, 0, 3), focus: at(0, 2, 1) });
    editor.setFragmentData(data);
    expect(data.getData('text/plain')).toBe('Name\nStatus\nAlice\nReady\t\tC1');
    editor.insertText('x');
    check([['x', '', ''], ['', '', 'C2'], grid[2]]);
  });
});

it.each([
  { column: 0, copied: 'Name\nAlice\nA3', left: [['', 'Status', 'C1'], ['', 'Ready', 'C2'], ['', 'B3', 'C3']] },
  { column: 1, copied: 'Status\n\nB3', left: [['Name', '', 'C1'], ['Alice', 'Ready', 'C2'], ['A3', '', 'C3']] },
])('deleting column $column through a merged row keeps the text that is not copied', ({ column, copied, left }) => {
  const actions: [string, (editor: ReactEditor) => void][] = [
    ['', (editor) => editor.deleteBackward('character')],
    ['', (editor) => editor.deleteFragment()],
    ['x', (editor) => editor.insertText('x')],
    ['', (editor) => {
      editor.setFragmentData(clipboard(), 'cut');
      editor.deleteFragment();
    }],
  ];

  for (const [typed, run] of actions) {
    const { editor, check, table } = open([1], [0, 1]);
    const data = clipboard();

    editor.select({ anchor: at(0, column, 0), focus: at(2, column, 2) });
    editor.setFragmentData(data);
    expect(data.getData('text/plain')).toBe(copied);
    run(editor);
    check(left.map((row, r) => row.map((text, c) => r === 0 && c === column ? typed : text)));
    expect(mergedTableCells(table()).size).toBe(2);
  }
});

it('cells that an old merge does not cover stay separate after their text is deleted', () => {
  const { editor, sharedRoot, cells, table } = open([1, 2], [1, 2]);
  const [first, second] = cells[0];

  // Older merges are valid only while the covered cell is blank.
  getBlock(first, sharedRoot).set(YjsEditorKey.block_data, JSON.stringify({ merge_id: 'old', row_span: 1, column_span: 2 }));
  getBlock(second, sharedRoot).set(YjsEditorKey.block_data, JSON.stringify({ merge_id: 'old' }));
  expect(mergedTableCells(table()).has(first)).toBe(false);
  editor.select({ anchor: at(0, 0, 0), focus: at(0, 1, 6) });
  editor.deleteBackward('character');
  expect(mergedTableCells(table()).has(first)).toBe(false);
});

it('pasting plain text by shortcut over several cells keeps the cells', () => {
  const { editor, check } = open([1, 2], [1, 2]);

  editor.select({ anchor: at(0, 0, 1), focus: at(0, 1, 2) });
  CustomEditor.pastedText(editor, 'x');
  check([['x', '', 'C1'], ...grid.slice(1)]);
});

it('pasting plain text by shortcut replaces a selection that goes on below the table', () => {
  const { editor, doc } = open([0], [0, 1]);

  doc.transact(() => slateContentInsertToYData('page', 1, [block(BlockType.Paragraph, 'Below')] as Element[], doc));
  editor.select({ anchor: at(2, 1, 1), focus: { path: [1, 0, 0], offset: 2 } });
  CustomEditor.pastedText(editor, 'x');
  editor.flushLocalChanges();
  expect(editor.children.map((node) => Node.string(node))).toEqual(['NameStatusC1AliceReadyC2A3Bxlow']);
  expect(yDocToSlateContent(doc)?.children).toEqual(editor.children);
});

describe('deleting a word or a line by shortcut', () => {
  type Key = 'Backspace' | 'Delete' | 'Alt+Backspace';

  function press(editor: ReactEditor, key: Key) {
    const { onKeyDown } = renderHook(() => useShortcuts(editor)).result.current;
    const target = document.createElement('div');
    const nativeEvent = new KeyboardEvent('keydown', {
      key: key.replace('Alt+', ''), which: key === 'Delete' ? 46 : 8, ctrlKey: true, altKey: key.startsWith('Alt'),
    });

    onKeyDown({ nativeEvent, target, currentTarget: target, preventDefault: jest.fn() } as never);
  }

  it.each<[string, Key, Point]>([
    ['the start of a cell', 'Backspace', at(0, 1, 0)],
    ['the start of a row', 'Backspace', at(1, 0, 0)],
    ['the start of a row', 'Alt+Backspace', at(1, 0, 0)],
    ['the end of a cell', 'Delete', at(0, 0, 4)],
    ['the end of a row', 'Delete', at(0, 2, 2)],
    ['the start of a merged cell', 'Backspace', at(1, 1, 0)],
    ['the start of a line in a merged cell', 'Backspace', at(1, 2, 0)],
    ['the end of a line in a merged cell', 'Delete', at(1, 1, 5)],
    ['an empty cell', 'Backspace', at(2, 0, 0)],
    ['an empty cell', 'Delete', at(2, 0, 0)],
  ])('changes nothing at %s (Ctrl+%s)', (_, key, caret) => {
    const { editor, check } = open([1, 2], [1, 2], { '2,0': [block(BlockType.Paragraph, '')] });

    editor.select(caret);
    press(editor, key);
    check([...grid.slice(0, 2), ['', 'B3', 'C3']]);
    expect(editor.selection?.anchor).toEqual(caret);
    expect(editor.undoManager.undoStack).toHaveLength(0);
  });

  it('keeps the table and the text around it apart', () => {
    const { editor, doc } = open([0], [0, 1]);

    for (const [index, text] of ['Above', 'Below'].entries()) {
      doc.transact(() => slateContentInsertToYData('page', index * 2, [block(BlockType.Paragraph, text)] as Element[], doc));
    }

    const before = editor.children;
    const places: [Key, Point][] = [
      ['Backspace', Editor.start(editor, [1])], ['Delete', Editor.end(editor, [1])],
      ['Delete', Editor.end(editor, [0])], ['Backspace', Editor.start(editor, [2])],
    ];

    for (const [key, caret] of places) {
      editor.select(caret);
      press(editor, key);
      expect(editor.children).toEqual(before);
    }
  });

  it.each<[Key, Point]>([['Backspace', at(0, 1, 6)], ['Alt+Backspace', at(0, 1, 6)], ['Delete', at(0, 1, 0)]])(
    'still removes the text of a cell (Ctrl+%s)', (key, caret) => {
      const { editor, check } = open([1, 2], [1, 2]);

      editor.select(caret);
      press(editor, key);
      check([['Name', '', 'C1'], ...grid.slice(1)]);
      editor.undo();
      check(grid);
    }
  );
});
