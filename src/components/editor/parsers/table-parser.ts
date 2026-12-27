import { nanoid } from 'nanoid';

import { exceedsTablePasteLimit, MAX_TABLE_PASTE_DIMENSION } from '@/application/slate-yjs/utils/simple-table-range';
import { BlockData, BlockType } from '@/application/types';

import { extractInlineContentFromHAST } from './inline-converters';
import { extractInlineFormatsFromMDAST, extractTextFromMDAST } from './mdast-utils';
import { ParsedBlock } from './types';

import type { Element as HastElement } from 'hast';
import type { Table as MdastTable, TableRow, TableCell } from 'mdast';

export class TablePasteLimitError extends Error {}

/**
 * Parses HTML table element to SimpleTable structure
 * @param node HAST table element
 * @returns Parsed table block
 */
export function parseHTMLTable(node: HastElement): ParsedBlock | null {
  if (node.tagName !== 'table') return null;

  const rows: ParsedBlock[] = [];
  const size = { width: 0, height: 0 };
  const direct: HastElement[] = [];

  // A rowspan ends at its row group, even when another tbody follows.
  for (const child of node.children) {
    if (child.type !== 'element') continue;
    if (child.tagName === 'tr') {
      direct.push(child);
    } else if (['thead', 'tbody', 'tfoot'].includes(child.tagName)) {
      appendRows(rows, size, direct.splice(0), false);
      appendRows(rows, size, child.children.filter((row): row is HastElement =>
        row.type === 'element' && row.tagName === 'tr'), child.tagName === 'thead');
    }
  }

  appendRows(rows, size, direct, false);
  return rows.length ? { type: BlockType.SimpleTableBlock, data: {}, text: '', formats: [], children: rows } : null;
}

function tableCell(data: BlockData, element?: HastElement): ParsedBlock {
  return {
    type: BlockType.SimpleTableCellBlock, data, text: '', formats: [],
    children: [{
      type: BlockType.Paragraph, data: {}, children: [],
      ...(element ? extractInlineContentFromHAST(element) : { text: '', formats: [] }),
    }],
  };
}

// Reserve covered coordinates before reading the next physical td. Both the
// document importer and paste into an existing grid use this logical grid.
function appendRows(rows: ParsedBlock[], size: { width: number; height: number }, group: HastElement[], header: boolean) {
  size.height += group.length;
  if (exceedsTablePasteLimit(size.width, size.height)) throw new TablePasteLimitError();
  const grid = group.map(() => [] as ParsedBlock[]);

  group.forEach((row, y) => {
    let x = 0;

    for (const cell of row.children) {
      if (cell.type !== 'element' || !['td', 'th'].includes(cell.tagName)) continue;
      while (grid[y][x]) x++;
      const height = Number(cell.properties.rowSpan ?? 1);
      const width = Number(cell.properties.colSpan ?? 1);
      const h = Number.isSafeInteger(height) && height >= 0 ? Math.min(height || group.length, group.length - y) : 1;
      const w = Number.isSafeInteger(width) && width > 0 ? width : 1;
      const data = { isHeader: header || cell.tagName === 'th' };

      // Never shrink a span to fit the budget. That shifts later values into unrelated cells.
      size.width = Math.max(size.width, x + w);
      if (width > MAX_TABLE_PASTE_DIMENSION || exceedsTablePasteLimit(size.width, size.height)) {
        throw new TablePasteLimitError();
      }

      if (h * w > 1 && !grid[y].slice(x, x + w).some(Boolean)) {
        const merge_id = nanoid(8);

        for (let r = y; r < y + h; r++) {
          for (let c = x; c < x + w; c++) {
            grid[r][c] = r === y && c === x
              ? tableCell({ ...data, merge_id, row_span: h, column_span: w } as BlockData, cell)
              : tableCell({ merge_id } as BlockData);
          }
        }

        x += w;
      } else {
        grid[y][x++] = tableCell(data as BlockData, cell);
      }
    }

    const cells = grid[y];

    if (!cells.length) return;
    for (let c = 0; c < cells.length; c++) cells[c] ??= tableCell({});
    rows.push({ type: BlockType.SimpleTableRowBlock, data: {}, text: '', formats: [], children: cells });
  });
}

/**
 * Parses Markdown table (from MDAST) to SimpleTable structure
 * @param node MDAST table node
 * @returns Parsed table block
 */
export function parseMarkdownTable(node: MdastTable): ParsedBlock | null {
  const rows: ParsedBlock[] = [];

  node.children.forEach((rowNode: TableRow, rowIndex: number) => {
    const cells: ParsedBlock[] = [];

    rowNode.children.forEach((cellNode: TableCell) => {
      // Extract text from cell
      const text = extractTextFromMDAST(cellNode);

      cells.push({
        type: BlockType.SimpleTableCellBlock,
        data: { isHeader: rowIndex === 0 } as BlockData, // First row is header in Markdown
        text: '',
        formats: [],
        children: [
          {
            type: BlockType.Paragraph,
            data: {},
            text,
            formats: extractInlineFormatsFromMDAST(cellNode),
            children: [],
          },
        ],
      });
    });

    if (cells.length > 0) {
      rows.push({
        type: BlockType.SimpleTableRowBlock,
        data: {},
        text: '',
        formats: [],
        children: cells,
      });
    }
  });

  if (rows.length === 0) return null;

  return {
    type: BlockType.SimpleTableBlock,
    data: {},
    text: '',
    formats: [],
    children: rows,
  };
}

/**
 * Parses TSV string into SimpleTable structure
 * @param text TSV string
 * @returns Parsed table block
 */
export function parseTSVTable(text: string): ParsedBlock | null {
  const lines = text.split(/\r\n|\r|\n/).filter((line) => line.trim().length > 0);

  if (lines.length === 0) return null;

  const rows: ParsedBlock[] = [];

  lines.forEach((line, rowIndex) => {
    const cells: ParsedBlock[] = [];
    const values = line.split('\t');

    values.forEach((value) => {
      cells.push({
        type: BlockType.SimpleTableCellBlock,
        data: { isHeader: rowIndex === 0 } as BlockData,
        text: '',
        formats: [],
        children: [
          {
            type: BlockType.Paragraph,
            data: {},
            text: value.trim(),
            formats: [],
            children: [],
          },
        ],
      });
    });

    if (cells.length > 0) {
      rows.push({
        type: BlockType.SimpleTableRowBlock,
        data: {},
        text: '',
        formats: [],
        children: cells,
      });
    }
  });

  if (rows.length === 0) return null;

  return {
    type: BlockType.SimpleTableBlock,
    data: {},
    text: '',
    formats: [],
    children: rows,
  };
}

