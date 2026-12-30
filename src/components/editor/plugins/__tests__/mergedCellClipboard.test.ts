import { Editor, type Element, Node, type Point, type Range } from 'slate';
import { type ReactEditor, withReact } from 'slate-react';

import { getTestingDocData } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { CustomEditor } from '@/application/slate-yjs/command';
import type { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { INLINE_COMMENT_IDS_KEY } from '@/application/slate-yjs/types';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { mergeTableCells, pasteTableCells } from '@/application/slate-yjs/utils/simple-table-operations';
import { deleteBlock } from '@/application/slate-yjs/utils/yjs';
import { BlockType, YjsEditorKey } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import {
  APPFLOWY_FRAGMENT_MIME,
  APPFLOWY_HTML_FRAGMENT_ATTR,
  extractAppFlowyClipboardFragment,
} from '@/components/editor/clipboard/appflowy-fragment';
import { setupSimpleTable } from '@/components/editor/components/blocks/simple-table/__tests__/setupSimpleTable';
import { mergedTableCells } from '@/components/editor/components/blocks/simple-table/SimpleTable.merge';
import { withPlugins } from '@/components/editor/plugins';
import { clipboardFormatKey } from '@/components/editor/plugins/withCopy';
import * as server from '@/utils/server-info';

jest.unmock('lodash-es/isEqual');

type TestEditor = YHistoryEditor & ReactEditor;

const letters = [['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i'], ['j', 'k', 'l']];
const start = 'a | b | c / d | e | f / g | h | i / j | k | l';
const at = (row: number, column: number, offset: number): Point => ({ path: [0, row, column, 0, 0, 0], offset });
const caret = (point: Point): Range => ({ anchor: point, focus: point });
/** From the start of a to the end of e. */
const whole = { anchor: at(0, 0, 0), focus: at(1, 1, 1) };
const reversed = ({ anchor, focus }: Range) => ({ anchor: focus, focus: anchor });
const block = (type: BlockType, text: string, leaf = {}) => ({
  type,
  data: {},
  children: [{ type: YjsEditorKey.text, children: [{ text, ...leaf }] }],
});
const paragraph = (text: string, leaf = {}) => block(BlockType.Paragraph, text, leaf);
const childrenOf = (node: Node) => Array.from(Node.children(node, []), ([child]) => child);

/** A table with the letters a to l and a paragraph below it. The cells of a, b, d and e are one merged cell. */
function open(content: Record<string, unknown[]> = {}, rows = 2, columns = 2) {
  const state = setupSimpleTable();

  pasteTableCells(state.editor, state.ids()[0][0], letters, true);
  const cells = state.ids();
  const { childrenMap } = getTestingDocData(state.doc);

  expect(mergeTableCells(state.editor, state.id, cells.slice(0, rows).map((row) => row.slice(0, columns)))).toBe(true);
  state.doc.transact(() => {
    for (const [cell, blocks] of Object.entries(content)) {
      const [row, column] = cell.split(',').map(Number);
      const id = cells[row][column];

      childrenMap.get(id).toArray().forEach((child: string) => deleteBlock(state.editor.sharedRoot, child));
      slateContentInsertToYData(id, 0, blocks as Element[], state.doc);
    }

    slateContentInsertToYData('page', 1, [paragraph('Below')] as Element[], state.doc);
  });
  const editor = withPlugins(withReact(state.editor, clipboardFormatKey)) as TestEditor;

  editor.undoManager.clear();
  const show = (source: Editor) => childrenOf(state.table(source as typeof state.editor)).map((row) =>
    childrenOf(row).map((cell) => childrenOf(cell).map(Node.string).join('; ')).join(' | ')).join(' / ');
  // Everybody sees the same table, and it is saved like that.
  const check = (table: string, merged = 4) => {
    editor.flushLocalChanges();
    state.sync();
    expect(show(editor)).toBe(table);
    expect(show(state.replica)).toBe(table);
    expect(yDocToSlateContent(state.doc)?.children).toEqual(editor.children);
    expect(mergedTableCells(state.table(editor as typeof state.editor)).size).toBe(merged);
  };

  return { editor, check };
}

function clipboard(values: Record<string, string> = {}) {
  return {
    getData: (type: string) => values[type] ?? '',
    setData: (type: string, value: string) => { values[type] = value; },
    files: [],
  } as unknown as DataTransfer;
}

function copy(editor: TestEditor, range: Range = whole) {
  const data = clipboard();

  editor.select(range);
  editor.setFragmentData(data, 'copy');
  return data;
}

const encode = (nodes: unknown[]) => window.btoa(encodeURIComponent(JSON.stringify(nodes)));
const htmlOf = (data: DataTransfer) => new DOMParser().parseFromString(data.getData('text/html'), 'text/html');
const boldText = (editor: Editor) => Array.from(Node.texts(editor)).flatMap(([text]) => text.bold ? text.text : []);

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('all text of a merged cell is copied', () => {
  // Other apps and other versions of this app read one of these.
  const formats: [string, (data: DataTransfer) => DataTransfer][] = [
    ['with all formats', (data) => data],
    ['as a web page', (data) => {
      const html = htmlOf(data);

      html.querySelector(`[${APPFLOWY_HTML_FRAGMENT_ATTR}]`)?.removeAttribute(APPFLOWY_HTML_FRAGMENT_ATTR);
      return clipboard({ 'text/html': html.body.innerHTML, 'text/plain': data.getData('text/plain') });
    }],
    ['as plain text', (data) => clipboard({ 'text/plain': data.getData('text/plain') })],
  ];

  it.each([['down', whole], ['up', reversed(whole)]])('one line for each line of text, selected %s', (_, range) => {
    const { editor } = open({
      '0,1': [paragraph('b', { bold: true, [INLINE_COMMENT_IDS_KEY]: ['comment'] })],
      '1,0': [paragraph('')],
    });
    const data = copy(editor, range);
    const fragment = extractAppFlowyClipboardFragment(data)?.fragment ?? [];

    expect(data.getData('text/plain')).toBe('a\nb\ne');
    expect(htmlOf(data).querySelector('table')).toBeNull();
    expect(Array.from(htmlOf(data).querySelectorAll('p'), (line) => line.innerHTML)).toEqual(['a', '<strong>b</strong>', 'e']);
    expect(fragment.map((node) => [(node as Element).type, Node.string(node)])).toEqual(
      ['a', 'b', 'e'].map((text) => [BlockType.Paragraph, text])
    );
    expect(JSON.stringify(fragment)).not.toContain(INLINE_COMMENT_IDS_KEY);
  });

  describe.each(formats)('%s', (_, format) => {
    it.each<[string, Point, string]>([
      ['another cell', at(2, 1, 1), 'a | b | c / d | e | f / g | ha; b; d; e | i / j | k | l'],
      ['the last cell', at(3, 2, 1), 'a | b | c / d | e | f / g | h | i / j | k | la; b; d; e'],
    ])('is pasted into %s, and the cells around it stay as they are', (__, target, expected) => {
      const { editor, check } = open();
      const data = format(copy(editor));

      editor.select(caret(target));
      editor.insertData(data);
      check(expected);
      editor.undo();
      check(start);
    });

    it('is pasted below the table as text', () => {
      const { editor, check } = open();
      const data = format(copy(editor));

      editor.select(Editor.end(editor, [1]));
      editor.insertData(data);
      check(start);
      expect(editor.children.slice(1).map((node) => [(node as Element).type, Node.string(node)])).toEqual(
        ['Belowa', 'b', 'd', 'e'].map((text) => [BlockType.Paragraph, text])
      );
    });

    it('replaces the merged cell as a whole in one undo step', async () => {
      for (const range of [whole, reversed(whole)]) {
        const { editor, check } = open();
        const data = format(copy(editor, range));

        await Promise.resolve();
        editor.insertData(data);
        check('a; b; d; e |  | c /  |  | f / g | h | i / j | k | l');
        // The next letter comes behind the last line.
        expect(editor.selection).toEqual(caret({ path: [0, 0, 0, 3, 0, 0], offset: 1 }));
        editor.undo();
        check(start);
        expect(editor.selection).toEqual(range);
        expect(editor.undoManager.undoStack).toHaveLength(0);
      }
    });
  });

  it('keeps bold text when it replaces the merged cell', () => {
    const { editor, check } = open({ '0,0': [paragraph('a', { bold: true })] });

    editor.insertData(copy(editor));
    check('a; b; d; e |  | c /  |  | f / g | h | i / j | k | l');
    expect(boldText(editor)).toEqual(['a']);
  });

  it('keeps lists, images and headings when it replaces the merged cell', () => {
    const types = [BlockType.BulletedListBlock, BlockType.ImageBlock, BlockType.HeadingBlock, BlockType.QuoteBlock];
    const { editor, check } = open({
      '0,0': [block(types[0], 'a')], '0,1': [block(types[1], '')], '1,0': [block(types[2], 'd')], '1,1': [block(types[3], 'e')],
    });

    editor.insertData(copy(editor));
    check('a; ; d; e |  | c /  |  | f / g | h | i / j | k | l');
    expect((Node.get(editor, [0, 0, 0]) as Element).children.map((node) => (node as Element).type)).toEqual(types);
    editor.undo();
    check('a |  | c / d | e | f / g | h | i / j | k | l');
  });

  it.each([
    ['next to', at(1, 2, 1), 'a\nb\nd\ne\t\tc\n\t\tf', ['c', 'f']],
    ['below', at(2, 1, 1), 'a\nb\nd\ne\t\n\t\ng\th', ['g', 'h']],
  ])('is still part of a table when the cells %s it are copied too', (_, focus, text, others) => {
    const { editor } = open();
    const data = copy(editor, { anchor: at(0, 0, 0), focus });

    expect(data.getData('text/plain')).toBe(text);
    expect(Array.from(htmlOf(data).querySelectorAll('td'), (cell) => [cell.innerHTML, cell.colSpan, cell.rowSpan])).toEqual(
      [['a<br>b<br>d<br>e', 2, 2], ...others.map((other) => [other, 1, 1])]
    );
  });

  it('is text as well when the whole table is this one cell', () => {
    const { editor } = open({}, 4, 3);
    const data = copy(editor, { anchor: at(0, 0, 0), focus: at(3, 2, 1) });

    expect(data.getData('text/plain')).toBe(letters.flat().join('\n'));
    expect(htmlOf(data).querySelector('table')).toBeNull();
  });
});

describe('something else is pasted over all text of a merged cell', () => {
  it.each<[string, Record<string, string>, string, number]>([
    ['a word', { 'text/plain': 'x' }, 'x |  | c /  |  | f / g | h | i / j | k | l', 4],
    ['a list', { 'text/html': '<ul><li>x</li><li>y</li></ul>' }, 'x; y |  | c /  |  | f / g | h | i / j | k | l', 4],
    ['text of another editor', { 'application/x-slate-fragment': encode([{ text: 'x' }]) },
      'x |  | c /  |  | f / g | h | i / j | k | l', 4],
    // The values fill the cells of a grid, so nothing is left to be merged.
    ['cells', { 'text/plain': '1\t2\n3\t4' }, '1 | 2 | c / 3 | 4 | f / g | h | i / j | k | l', 0],
  ])('%s takes its place', (_, values, expected, merged) => {
    const { editor, check } = open();

    editor.select(whole);
    editor.insertData(clipboard(values));
    check(expected, merged);
    editor.undo();
    check(start);
    expect(editor.undoManager.undoStack).toHaveLength(0);
  });

  it.each<[string, (editor: TestEditor) => void, string]>([
    ['a word', (editor) => editor.insertData(clipboard({ 'text/plain': 'x' })), 'x'],
    ['several lines', (editor) => editor.insertData(clipboard({ 'text/plain': 'x\ny' })), 'x; y'],
    ['plain text by shortcut', (editor) => CustomEditor.pastedText(editor, 'x'), 'x'],
  ])('the first cell gets %s, also when it was empty', (_, paste, expected) => {
    const { editor, check } = open({ '0,0': [paragraph('')] });

    editor.select({ anchor: at(0, 1, 0), focus: at(1, 1, 1) });
    paste(editor);
    check(`${expected} |  | c /  |  | f / g | h | i / j | k | l`);
  });

  it('a copied image takes its place', () => {
    const { editor, check } = open();
    const image = { type: BlockType.ImageBlock, data: { url: 'https://example.org/plan.png' }, children: [{ text: '' }] };

    editor.select(whole);
    editor.insertData(clipboard({ [APPFLOWY_FRAGMENT_MIME]: encode([image]) }));
    // It is in the first cell, where the text started.
    expect(Array.from(Node.elements(editor)).filter(([node]) => node.type === BlockType.ImageBlock).map(([, path]) =>
      path.slice(0, 3))).toEqual([[0, 0, 0]]);
    check(';  |  | c /  |  | f / g | h | i / j | k | l');
    editor.undo();
    check(start);
  });

  describe('a link', () => {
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

    it.each([
      ['a website', 'https://example.org', 'https://example.org'],
      ['a page', `${window.location.origin}/app/${workspace}/${page}`, '@'],
    ])('to %s takes its place', (_, url, text) => {
      const { editor, check } = open();

      editor.select(whole);
      editor.insertData(clipboard({ 'text/plain': url }));
      check(`${text} |  | c /  |  | f / g | h | i / j | k | l`);
      editor.undo();
      check(start);
    });
  });

  it.each<[string, Record<string, string>, number]>([
    ['too much text', { 'text/plain': 'x\n'.repeat(100) }, 1],
    ['too many columns', { 'text/plain': Array(1001).fill('v').join('\t') }, 1],
    ['a web page without content', { 'text/html': '<meta charset="utf-8">' }, 0],
  ])('%s cannot be pasted, and the text stays', (_, values, messages) => {
    const { editor, check } = open();
    const error = jest.spyOn(notify, 'error').mockImplementation(() => undefined);

    jest.spyOn(server, 'getServerInfoSnapshot').mockReturnValue({
      status: 'available',
      info: { enable_page_history: true, max_update_bytes: 1000 },
    });
    editor.select(whole);
    editor.insertData(clipboard(values));
    expect(error).toHaveBeenCalledTimes(messages);
    check(start);
    expect(editor.selection).toEqual(whole);
    expect(editor.undoManager.undoStack).toHaveLength(0);
  });
});

it.each<[string, string, Range, Record<string, string>, string, number]>([
  ['all lines of a merged cell', '0,0', whole, {
    [APPFLOWY_FRAGMENT_MIME]: encode([paragraph('x'), block(BlockType.ImageBlock, ''), paragraph('y')]),
    'text/plain': 'x\ny',
  }, 'x; ; y |  | c /  |  | f / g | h | i / j | k | l', 4],
  ['a merged cell by values', '0,0', whole, { 'text/plain': '1\t2\n3\t4' },
    '1 | 2 | c / 3 | 4 | f / g | h | i / j | k | l', 0],
  ['other cells by values', '2,0', { anchor: at(2, 0, 0), focus: at(3, 1, 1) }, { 'text/plain': '1\t2\n3\t4' },
    'a | b | c / d | e | f / 1 | 2 | i / 3 | 4 | l', 4],
  // Only the code itself takes everything as text.
  ['no cell while its code is edited', '2,0', caret(at(2, 0, 4)), { 'text/plain': '1\t2' },
    'a | b | c / d | e | f / code1\t2 | h | i / j | k | l', 4],
])('what is pasted replaces %s, also when they start with code', (_, cell, selection, values, expected, merged) => {
  const { editor, check } = open({ [cell]: [block(BlockType.CodeBlock, 'code')] });

  editor.select(selection);
  editor.insertData(clipboard(values));
  check(expected, merged);
});

it.each<[string, unknown[], string]>([
  ['no empty line below text', [paragraph('x'), paragraph('y')], 'x; y'],
  ['a line to type in below an image', [paragraph('x'), block(BlockType.ImageBlock, '')], 'x; ; '],
  ['a line to type in below code', [paragraph('x'), block(BlockType.CodeBlock, 'y')], 'x; y; '],
])('lines that are pasted into an empty cell leave %s', (_, blocks, expected) => {
  const { editor, check } = open({ '2,1': [paragraph('')] });

  editor.select(at(2, 1, 0));
  editor.insertData(clipboard({ [APPFLOWY_FRAGMENT_MIME]: encode(blocks) }));
  check(`a | b | c / d | e | f / g | ${expected} | i / j | k | l`);
  editor.undo();
  check('a | b | c / d | e | f / g |  | i / j | k | l');
});

it('lines that are pasted into an empty line outside of a table leave a line to type in', () => {
  const { editor } = open();

  editor.select({ path: [1, 0, 0], offset: 5 });
  editor.insertBreak();
  editor.insertData(clipboard({ [APPFLOWY_FRAGMENT_MIME]: encode([paragraph('x'), paragraph('y')]) }));
  expect(editor.children.slice(1).map(Node.string)).toEqual(['Below', 'x', 'y', '']);
});

describe('a tab in text that was copied in this app does not divide it', () => {
  const code = [block(BlockType.CodeBlock, 'if x:\n\treturn')];

  it.each<[string, Record<string, unknown[]>, Range, Range, string]>([
    ['a merged cell, pasted into another cell', { '0,0': [paragraph('a\ta')] }, whole, caret(at(2, 1, 1)),
      'a\ta | b | c / d | e | f / g | ha\ta; b; d; e | i / j | k | l'],
    ['a merged cell, pasted over several cells', { '0,0': [paragraph('a\ta')] }, whole,
      { anchor: at(2, 1, 0), focus: at(2, 2, 1) },
      'a\ta | b | c / d | e | f / g | a\ta\nb\nd\ne |  / j | k | l'],
  ])('%s', (_, content, source, target, expected) => {
    const { editor, check } = open(content);
    const data = copy(editor, source);

    editor.select(target);
    editor.insertData(data);
    check(expected);
  });

  it('code of a page, pasted into a cell', () => {
    const { editor, check } = open();

    editor.select(at(2, 1, 1));
    editor.insertData(clipboard({ [APPFLOWY_FRAGMENT_MIME]: encode(code), 'text/plain': 'if x:\n\treturn' }));
    check('a | b | c / d | e | f / g | h; if x:\n\treturn | i / j | k | l');
  });
});

it.each([
  ['bold text', '<b>1</b>', '1', ['1']],
  ['nothing', '', '', []],
])('a value with %s takes the place of all lines of a cell', (_, html, expected, bold) => {
  const { editor, check } = open({ '2,1': [paragraph('h1'), paragraph('h2')] });

  editor.select({ anchor: at(2, 1, 0), focus: { path: [0, 2, 1, 1, 0, 0], offset: 2 } });
  editor.insertData(clipboard({
    'text/html': `<table><tr><td>${html}</td><td>2</td></tr></table>`,
    'text/plain': `${expected}\t2`,
  }));
  check(`a | b | c / d | e | f / g | ${expected} | 2 / j | k | l`);
  expect(boldText(editor)).toEqual(bold);
  editor.undo();
  check('a | b | c / d | e | f / g | h1; h2 | i / j | k | l');
  expect(editor.undoManager.undoStack).toHaveLength(0);
});

describe('several values are pasted while a merged cell is edited', () => {
  const sheet = (html: string, text: string) => clipboard({ 'text/html': `<table>${html}</table>`, 'text/plain': text });
  const team = () => sheet(
    '<tr><td colspan="2" rowspan="2">Team</td><td>Q1</td></tr><tr><td>Q2</td></tr>', 'Team\t\tQ1\n\t\tQ2'
  );
  const blank = { '0,1': [paragraph('')], '1,0': [paragraph('')], '1,1': [paragraph('')] };

  it.each<[string, Record<string, unknown[]>, Range, DataTransfer, string, number]>([
    ['two rows go around all of its lines', {}, caret(at(0, 0, 1)), clipboard({ 'text/plain': '1\t2\n3\t4' }),
      'a1 | b | 2 / d | e | f / 3 | h | 4 / j | k | l', 4],
    ['one row goes on behind it', {}, caret(at(0, 0, 1)), clipboard({ 'text/plain': '1\t2' }),
      'a1 | b | 2 / d | e | f / g | h | i / j | k | l', 4],
    ['one column goes on below it', {}, caret(at(0, 0, 0)), sheet('<tr><td>1</td></tr><tr><td>2</td></tr>', '1\n2'),
      '1a | b | c / d | e | f / 2 | h | i / j | k | l', 4],
    ['they are counted from its first line', {}, caret(at(1, 1, 1)), clipboard({ 'text/plain': '1\t2\n3\t4' }),
      'a | b | 2 / d | e1 | f / 3 | h | 4 / j | k | l', 4],
    ['the table gets the columns that it needs', {}, caret(at(1, 0, 1)), clipboard({ 'text/plain': '1\t2\t3\n4\t5\t6' }),
      'a | b | 2 | 3 / d1 | e | f |  / 4 | h | 5 | 6 / j | k | l | ', 4],
    ['the table gets the rows that it needs', {}, caret(at(0, 1, 1)), clipboard({ 'text/plain': '1\n\t2\n3\t\n\t4' }),
      'a | b1 | c / d | e | f /  | h | 2 / 3 | k |  /  |  | 4', 4],
    ['selected text of a line is replaced', {}, { anchor: at(0, 1, 0), focus: at(0, 1, 1) },
      clipboard({ 'text/plain': '1\t2' }), 'a | 1 | 2 / d | e | f / g | h | i / j | k | l', 4],
    // A spreadsheet writes blank values for the cells that its own merged cell covers.
    ['a merged cell of a spreadsheet fits into it', {}, caret(at(1, 0, 1)), team(),
      'a | b | Q1 / dTeam | e | Q2 / g | h | i / j | k | l', 4],
    // There is no text to keep, and the values need these cells.
    ['they fill the cells of one that has only one line', blank, caret(at(0, 0, 1)), clipboard({ 'text/plain': '1\t2\n3\t4' }),
      'a1 | 2 | c / 3 | 4 | f / g | h | i / j | k | l', 0],
    ['the empty line of the caret is text of the merged cell', blank, caret(at(1, 0, 0)), clipboard({ 'text/plain': '1\t2' }),
      'a |  | 2 / 1 |  | f / g | h | i / j | k | l', 4],
  ])('%s', (_, content, selection, data, expected, merged) => {
    const { editor, check } = open(content);
    const before = 'a |  | c /  |  | f / g | h | i / j | k | l';

    editor.select(selection);
    editor.insertData(data);
    check(expected, merged);
    editor.undo();
    check(content === blank ? before : start);
    expect(editor.undoManager.undoStack).toHaveLength(0);
  });

  it('nothing changes when the table would get too large around the merged cell', () => {
    const { editor, check } = open();
    const error = jest.spyOn(notify, 'error').mockImplementation(() => undefined);

    editor.select(at(0, 0, 1));
    // 1000 values fit into a table, but the merged cell is two columns wide.
    editor.insertData(clipboard({ 'text/plain': Array(1000).fill('v').join('\t') }));
    expect(error).toHaveBeenCalledTimes(1);
    check(start);
  });
});
