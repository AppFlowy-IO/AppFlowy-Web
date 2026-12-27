import { createEditor } from 'slate';
import type { ReactEditor } from 'slate-react';

import * as editorUtils from '@/application/slate-yjs/utils/editor';
import { BlockType } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import { withPasted } from '@/components/editor/plugins/withPasted';
import * as insert from '@/components/editor/utils/insert-blocks-at-caret';

import { parseHTML } from '../html-parser';
import { HTMLParseOptions, ParsedBlock } from '../types';

const row = (...cells: string[]) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`;
const rows = (count: number) => Array.from({ length: count }, (_, index) => row(`Row ${index + 1}`)).join('');

/** The table as people see it: `Total [1x3]` covers one row and three columns, `~` is a covered cell. */
function readTable(html: string, options?: HTMLParseOptions) {
  const table = parseHTML(`<table>${html}</table>`, options).find((block) => block.type === BlockType.SimpleTableBlock);

  return table?.children.map((line: ParsedBlock) => line.children.map((cell) => {
    const { merge_id, row_span, column_span } = cell.data as Record<string, unknown>;

    if (row_span) return `${cell.children[0].text} [${row_span}x${column_span}]`;
    return merge_id ? '~' : cell.children[0].text;
  }));
}

describe('HTML tables with cells across columns', () => {
  it.each([20, 100, 1000, 65535])('ends a row that claims %d columns where the table ends', (columns) => {
    expect(readTable(`${row('Name', 'Status')}${row('Ann', 'Done')}<tr><td colspan="${columns}">No more people</td></tr>`))
      .toEqual([
        ['Name', 'Status'],
        ['Ann', 'Done'],
        ['No more people [1x2]', '~'],
      ]);
  });

  it('counts the columns that cells from the rows above still take', () => {
    expect(readTable(
      '<tr><td rowspan="2">Region</td><td>City</td><td>Sales</td></tr><tr><td colspan="50">Not reported</td></tr>'
    )).toEqual([
      ['Region [2x1]', 'City', 'Sales'],
      ['~', 'Not reported [1x2]', '~'],
    ]);
  });

  it('keeps every value under its own column', () => {
    expect(readTable(`${row('Item', 'Price', 'Tax', 'Sum')}<tr><td colspan="3">Total</td><td>42</td></tr>`)).toEqual([
      ['Item', 'Price', 'Tax', 'Sum'],
      ['Total [1x3]', '~', '~', '42'],
    ]);
  });

  it('keeps the size of a merged range that was copied alone', () => {
    expect(readTable('<tr><td colspan="3">Title</td></tr>')).toEqual([['Title [1x3]', '~', '~']]);
    expect(readTable('<tr><td>A</td><td colspan="2">B</td></tr><tr><td>C</td><td colspan="2">D</td></tr>')).toEqual([
      ['A', 'B [1x2]', '~'],
      ['C', 'D [1x2]', '~'],
    ]);
  });

  it('adds no columns for an empty cell that claims thousands of them at the end of every row', () => {
    const line = (...cells: string[]) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}<td colspan="16382"></td></tr>`;

    expect(readTable(line('Ann', '7') + line('Ben', '9'))).toEqual([
      ['Ann', '7', ''],
      ['Ben', '9', ''],
    ]);
  });
});

describe('large HTML tables', () => {
  it('refuses a table over the limit only where somebody hears about it', () => {
    const onTableLimit = jest.fn();
    const html = `<p>Before</p><table>${rows(1001)}</table>`;

    expect(parseHTML(html, { onTableLimit })).toEqual([]);
    expect(onTableLimit).toHaveBeenCalledTimes(1);

    const [before, table] = parseHTML(html);

    expect(before.text).toBe('Before');
    expect(table.children).toHaveLength(1001);
    expect(table.children[1000].children[0].children[0].text).toBe('Row 1001');
  });

  it('keeps merged cells in a table over the limit', () => {
    const table = readTable(`<tr><td colspan="2">Staff</td></tr>${Array.from({ length: 1000 }, (_, index) =>
      row(`Name ${index}`, `Role ${index}`)).join('')}`);

    expect(table).toHaveLength(1001);
    expect(table?.[0]).toEqual(['Staff [1x2]', '~']);
    expect(table?.[1000]).toEqual(['Name 999', 'Role 999']);
  });

  it('keeps the values of a timetable that counts minutes in columns, without a column for every minute', () => {
    const channel = (name: string) =>
      `<tr><td>${name}</td><td colspan="700">Morning</td><td colspan="740">Evening</td></tr>`;
    const onTableLimit = jest.fn();

    expect(readTable(channel('News') + channel('Sports'))).toEqual([
      ['News', 'Morning', 'Evening'],
      ['Sports', 'Morning', 'Evening'],
    ]);
    // Pasted, it is too wide. Its evenings must not shrink until it fits.
    expect(readTable(channel('News') + channel('Sports'), { onTableLimit })).toBeUndefined();
    expect(onTableLimit).toHaveBeenCalledTimes(1);
  });
});

describe('pasting HTML tables', () => {
  function paste(html: string) {
    const editor = withPasted(createEditor() as ReactEditor);

    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(notify, 'error').mockImplementation(() => undefined);
    jest.spyOn(insert, 'insertBlocksAtCaret').mockReturnValue(true);
    jest.spyOn(editorUtils, 'isInsideSimpleTableCell').mockReturnValue(false);
    editor.children = [{ type: BlockType.Paragraph, blockId: 'paragraph', children: [{ text: '' }] }] as never;
    editor.select({ path: [0, 0], offset: 0 });

    return editor.insertTextData({
      getData: (type: string) => (type === 'text/html' ? html : 'Row 1\nRow 2'),
    } as DataTransfer);
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('says that a table is too large and pastes nothing', () => {
    expect(paste(`<p>Before</p><table>${rows(1001)}</table>`)).toBe(true);
    expect(notify.error).toHaveBeenCalledTimes(1);
    expect(insert.insertBlocksAtCaret).not.toHaveBeenCalled();
  });

  it('takes a small table whose last row claims 1000 columns', () => {
    expect(paste(`<table>${rows(12)}<tr><td colspan="1000">No more rows</td></tr></table>`)).toBe(true);
    expect(notify.error).not.toHaveBeenCalled();
    expect(insert.insertBlocksAtCaret).toHaveBeenCalledTimes(1);
  });
});
