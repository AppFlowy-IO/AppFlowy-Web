import { createEditor, Element, Node } from 'slate';
import type { ReactEditor } from 'slate-react';

import { mergeTableCells, pasteTableCells } from '@/application/slate-yjs/utils/simple-table-operations';
import { BlockType, YjsEditorKey } from '@/application/types';
import { setupSimpleTable } from '@/components/editor/components/blocks/simple-table/__tests__/setupSimpleTable';
import { withSimpleTable } from '@/components/editor/plugins/withSimpleTable';

import { APPFLOWY_FRAGMENT_MIME, appFlowyDocumentToSlateFragment, clipboardPayloadToSlateFragment } from '../appflowy-fragment';
import { containsSimpleTableBlocks, extractTSVFromTableFragment, tableTextRuns } from '../table-fragment';

jest.mock('@/components/editor/parsers/html-parser', () => ({ parseHTML: jest.fn() }));
jest.mock('@/components/editor/parsers/markdown-parser', () => ({ parseMarkdown: jest.fn() }));
jest.unmock('lodash-es/isEqual');

describe('table clipboard fragment helpers', () => {
  it('projects Desktop members without IDs into a single rich grid value and keeps the native fragment intact', () => {
    const marks = { href: 'https://example.org/plan', italic: true };
    const cell = (text: string, data: object, attributes = {}) => ({
      type: BlockType.SimpleTableCellBlock,
      data,
      children: [{ type: BlockType.Paragraph, data: { delta: [{ insert: text, attributes }] } }],
    });
    const group = { merge_id: 'group' };
    const fragment = appFlowyDocumentToSlateFragment({
      type: BlockType.SimpleTableBlock,
      children: [{
        type: BlockType.SimpleTableRowBlock,
        children: [
          cell('', { ...group, row_span: 1, column_span: 3, merge_content: 'members' }),
          cell('A', group), cell('Plan', group, marks), cell('B', {}),
        ],
      }],
    })!;
    const original = JSON.stringify(fragment);

    expect(tableTextRuns(fragment)).toEqual([[
      [{ text: 'A' }, { text: '\n' }, { text: 'Plan', ...marks }], [], [], [{ text: 'B' }],
    ]]);
    expect(extractTSVFromTableFragment(fragment)).toBe('A\nPlan\t\t\tB');
    expect(JSON.stringify(fragment)).toBe(original);
  });

  it('copies a live merge once, preserving its members in the native payload and clipping partial selections', () => {
    const editor = withSimpleTable(createEditor() as ReactEditor);
    const link = { text: 'Plan', href: 'https://example.org/plan', bold: true };
    const group = { merge_id: 'group' };
    const anchor = { ...group, row_span: 2, column_span: 2, merge_content: 'members' };
    const cell = (value: string | typeof link, data = {}) => ({
      ...createCell(typeof value === 'string' ? value : value.text, typeof value === 'string' ? {} : value),
      blockId: typeof value === 'string' ? value : value.text,
      data,
    });

    editor.children = [{
      type: BlockType.SimpleTableBlock,
      children: [
        { type: BlockType.SimpleTableRowBlock, children: [cell('X'), cell('Y'), cell('Z')] },
        { type: BlockType.SimpleTableRowBlock, children: [cell('A', anchor), cell('B', group), cell('C')] },
        { type: BlockType.SimpleTableRowBlock, children: [cell('D', group), cell(link, group), cell('F')] },
        { type: BlockType.SimpleTableRowBlock, children: [cell('G'), cell('H'), cell('I')] },
      ],
    }];
    const copy = (left: number, right: number) => {
      const data = new Map<string, string>();

      editor.select({ anchor: editor.start([0, 0, left]), focus: editor.end([0, 3, right]) });
      editor.setFragmentData({ setData: (key: string, value: string) => data.set(key, value) } as unknown as DataTransfer);
      return data;
    };
    const full = copy(0, 2);
    const native = clipboardPayloadToSlateFragment(full.get(APPFLOWY_FRAGMENT_MIME)!)!;

    expect(Node.string(Node.get(native[0], [1, 0]))).toBe('A');
    expect(Node.string(Node.get(native[0], [2, 1]))).toBe('Plan');
    expect(tableTextRuns(native)?.[1][0].at(-1)).toEqual(link);
    expect(full.get('text/plain')).toBe('X\tY\tZ\nA\nB\nD\nPlan\t\tC\n\t\tF\nG\tH\tI');
    expect(full.get('text/html')).toContain('A<br>B<br>D<br><a href="https://example.org/plan"><strong>Plan</strong></a>');
    expect(full.get('text/html')).toContain('rowspan="2" colspan="2"');
    const covered = copy(1, 2);

    expect(covered.has(APPFLOWY_FRAGMENT_MIME)).toBe(false);
    expect(covered.get('text/plain')).toBe('Y\tZ\n\tC\n\tF\nH\tI');
    expect(covered.get('text/html')).not.toContain('Plan');
    const clipped = copy(0, 0);

    expect(clipped.get('text/plain')).toBe('X\nA\nD\n\nG');
    expect(clipped.get('text/html')).not.toContain('Plan');
    expect(clipped.get('text/html')).not.toContain('rowspan');
  });

  it.each([
    { reverse: false, last: 'I' },
    { reverse: true, last: '' },
  ])('keeps every physical cell on Select All when the final cell is covered (reverse=$reverse)', ({ reverse, last }) => {
    const { editor, id, ids } = setupSimpleTable();
    const cells = ids();

    pasteTableCells(editor, cells[0][0], [['A', 'B', 'C'], ['D', 'E', 'F'], ['G', 'H', last]], true);
    expect(mergeTableCells(editor, id, cells.slice(1).map(row => row.slice(1)))).toBe(true);
    const plugin = withSimpleTable(editor as ReactEditor);
    const data = new Map<string, string>();
    const { anchor, focus } = editor.range([]);

    plugin.select(reverse ? { anchor: focus, focus: anchor } : { anchor, focus });
    plugin.setFragmentData({ setData: (key: string, value: string) => data.set(key, value) } as unknown as DataTransfer);
    expect(data.get('text/plain')).toBe('A\tB\tC\nD\tE\nF\nH' + (last ? '\nI' : '') + '\t\nG\t\t');
    const native = clipboardPayloadToSlateFragment(data.get(APPFLOWY_FRAGMENT_MIME)!)!;

    expect(Node.string(native[0])).toBe('ABCDEFGH' + last);
    expect(Node.string(Node.get(native[0], [2, 1]))).toBe('H');
  });

  it.each([
    { column: 0, copied: 'X\nA\nY', remaining: 'UBV' },
    { column: 1, copied: 'U\n\nV', remaining: 'XABY' },
  ])('cuts column $column without clearing uncopied members', ({ column, copied, remaining }) => {
    const { editor, id, ids, table } = setupSimpleTable();
    const cells = ids();

    pasteTableCells(editor, cells[0][0], [['X', 'U'], ['A', 'B'], ['Y', 'V']], true);
    expect(mergeTableCells(editor, id, [cells[1].slice(0, 2)])).toBe(true);
    const plugin = withSimpleTable(editor as ReactEditor);
    const data = new Map<string, string>();

    plugin.select({ anchor: editor.start([0, 0, column]), focus: editor.end([0, 2, column]) });
    plugin.setFragmentData({ setData: (key: string, value: string) => data.set(key, value) } as unknown as DataTransfer, 'cut');
    plugin.deleteFragment();
    expect(data.get('text/plain')).toBe(copied);
    expect(Node.string(table())).toBe(remaining);
  });

  it('extracts TSV from desktop table fragments without counting text wrappers as rows or cells', () => {
    const fragment = appFlowyDocumentToSlateFragment({
      document: {
        type: BlockType.Page,
        children: [
          {
            type: BlockType.SimpleTableBlock,
            data: {},
            children: [
              {
                type: BlockType.SimpleTableRowBlock,
                data: {},
                children: [
                  {
                    type: BlockType.SimpleTableCellBlock,
                    data: {},
                    children: [
                      {
                        type: BlockType.Paragraph,
                        data: { delta: [{ insert: 'A1' }] },
                        children: [],
                      },
                    ],
                  },
                  {
                    type: BlockType.SimpleTableCellBlock,
                    data: {},
                    children: [
                      {
                        type: BlockType.Paragraph,
                        data: { delta: [{ insert: 'B1' }] },
                        children: [],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    });

    expect(fragment).not.toBeNull();
    expect(extractTSVFromTableFragment(fragment ?? [])).toBe('A1\tB1');
  });

  it('keeps Desktop rich runs, blank cells and paragraph boundaries without source cell styles', () => {
    const marks = { href: 'https://example.org/echo', font_color: '0xff22aa66', bold: true };
    const paragraph = (insert: string) => ({
      type: BlockType.Paragraph,
      data: { delta: [{ insert, attributes: marks }] },
    });
    const fragment = appFlowyDocumentToSlateFragment({
      type: BlockType.SimpleTableBlock,
      children: [{
        type: BlockType.SimpleTableRowBlock,
        children: [
          { type: BlockType.SimpleTableCellBlock, data: { align: 'Right' }, children: [paragraph(' A '), paragraph('中')] },
          { type: BlockType.SimpleTableCellBlock, children: [paragraph('')] },
        ],
      }],
    });

    expect(tableTextRuns(fragment ?? [])).toEqual([[
      [{ text: ' A ', ...marks }, { text: '\n' }, { text: '中', ...marks }],
      [],
    ]]);
    expect(tableTextRuns([createCell('partial')])).toBeUndefined();
  });

  it('defers nested cell content to the portable HTML reader', () => {
    const fragment = appFlowyDocumentToSlateFragment({
      type: BlockType.SimpleTableBlock,
      children: [{
        type: BlockType.SimpleTableRowBlock,
        children: [{
          type: BlockType.SimpleTableCellBlock,
          children: [{
            type: BlockType.Paragraph,
            data: { delta: [{ insert: 'Parent' }] },
            children: [{ type: BlockType.Paragraph, data: { delta: [{ insert: 'Nested' }] } }],
          }],
        }],
      }],
    });

    expect(fragment).not.toBeNull();
    expect(tableTextRuns(fragment ?? [])).toBeUndefined();
  });

  it('extracts TSV from row and cell fragments', () => {
    const row = {
      type: BlockType.SimpleTableRowBlock,
      data: {},
      children: [
        {
          type: YjsEditorKey.text,
          children: [{ text: '' }],
        },
        createCell('A1'),
        createCell('B1'),
      ],
    } as Element;

    expect(extractTSVFromTableFragment([row])).toBe('A1\tB1');
    expect(extractTSVFromTableFragment([createCell('A1')])).toBe('A1');
  });

  it('detects table blocks nested under another element', () => {
    const fragment = [
      {
        type: BlockType.ColumnsBlock,
        data: {},
        children: [
          {
            type: YjsEditorKey.text,
            children: [{ text: '' }],
          },
          {
            type: BlockType.SimpleTableCellBlock,
            data: {},
            children: [
              {
                type: YjsEditorKey.text,
                children: [{ text: '' }],
              },
            ],
          },
        ],
      },
    ] as Element[];

    expect(containsSimpleTableBlocks(fragment)).toBe(true);
  });
});

function createCell(text: string, marks = {}): Element {
  return {
    type: BlockType.SimpleTableCellBlock,
    data: {},
    children: [
      {
        type: YjsEditorKey.text,
        children: [{ text: '' }],
      },
      {
        type: BlockType.Paragraph,
        data: {},
        children: [
          {
            type: YjsEditorKey.text,
            children: [{ text, ...marks }],
          },
        ],
      },
    ],
  } as Element;
}
