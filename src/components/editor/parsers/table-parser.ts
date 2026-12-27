import { nanoid } from 'nanoid';

import { exceedsTablePasteLimit } from '@/application/slate-yjs/utils/simple-table-range';
import { BlockData, BlockType } from '@/application/types';

import { extractInlineContentFromHAST } from './inline-converters';
import { extractInlineFormatsFromMDAST, extractTextFromMDAST } from './mdast-utils';
import { HTMLParseOptions, ParsedBlock } from './types';

import type { Element as HastElement } from 'hast';
import type { Table as MdastTable, TableRow, TableCell } from 'mdast';

export class TablePasteLimitError extends Error {}

// The most columns that a browser lets one cell cover.
const MAX_COLSPAN = 1000;

// A page with more table cells than this hardly opens.
const MAX_IMPORTED_CELLS = 25_000;

interface PlacedCell {
  element: HastElement;
  column: number;
  width: number;
  height: number;
}

interface PlacedRow {
  cells: PlacedCell[];
  /** The first column after the row. */
  end: number;
}

/**
 * Parses HTML table element to SimpleTable structure
 * @param node HAST table element
 * @returns Parsed table block
 */
export function parseHTMLTable(
  node: HastElement,
  { onTableLimit, onTableFlattened }: HTMLParseOptions = {}
): ParsedBlock | null {
  if (node.tagName !== 'table') return null;

  const groups: { rows: HastElement[]; header: boolean }[] = [];
  const direct: HastElement[] = [];

  // A rowspan ends at its row group, even when another tbody follows.
  for (const child of node.children) {
    if (child.type !== 'element') continue;
    if (child.tagName === 'tr') {
      direct.push(child);
    } else if (['thead', 'tbody', 'tfoot'].includes(child.tagName)) {
      groups.push({ rows: direct.splice(0), header: false }, {
        rows: child.children.filter((row): row is HastElement => row.type === 'element' && row.tagName === 'tr'),
        header: child.tagName === 'thead',
      });
    }
  }

  groups.push({ rows: direct, header: false });

  const height = groups.reduce((count, { rows }) => count + rows.length, 0);
  let placed = groups.map(({ rows }) => placeCells(rows));
  let width = countColumns(placed.flat());

  if (exceedsTablePasteLimit(width, height)) {
    if (onTableLimit) throw new TablePasteLimitError();
    const cells = placed.flat().flatMap((row) => row.cells);

    width = dropSpareColumns(cells, width);
    // Merged cells can make a table many times larger than its values. If that is too large to open,
    // every value gets a single cell instead.
    if (width * height > Math.max(MAX_IMPORTED_CELLS, cells.length * 4)) {
      placed = groups.map(({ rows }) => placeCells(rows, false));
      width = countColumns(placed.flat());
      onTableFlattened?.();
    }
  }

  const rows = groups.flatMap(({ header }, index) => expandRows(placed[index], width, header));

  // A table shows as many columns as its first row has. Pasted rows can go into another table, where
  // more blank cells would clear existing ones.
  if (!onTableLimit && rows.length) {
    while (rows[0].children.length < width) rows[0].children.push(tableCell({}));
  }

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

// Start each cell after the cells before it and the ones that reach down from the rows above.
function placeCells(rows: HastElement[], withSpans = true): PlacedRow[] {
  // The first row in which a column is free again.
  const freeFrom: number[] = [];

  return rows.map((row, y) => {
    const cells: PlacedCell[] = [];
    let column = 0;

    for (const element of row.children) {
      if (element.type !== 'element' || !['td', 'th'].includes(element.tagName)) continue;
      while (freeFrom[column] > y) column++;

      const rowSpan = Number(element.properties.rowSpan ?? 1);
      const colSpan = Number(element.properties.colSpan ?? 1);
      let height = Number.isSafeInteger(rowSpan) && rowSpan >= 0 ? Math.min(rowSpan || rows.length, rows.length - y) : 1;
      let width = Number.isSafeInteger(colSpan) && colSpan > 0 ? Math.min(colSpan, MAX_COLSPAN) : 1;

      if (!withSpans || freeFrom.slice(column, column + width).some((free) => free > y)) height = width = 1;
      cells.push({ element, column, width, height });
      for (const end = column + width; column < end; column++) freeFrom[column] = y + height;
    }

    let end = freeFrom.length;

    while (freeFrom[end - 1] <= y) end--;
    return { cells, end };
  });
}

// A cell can claim more columns than its table has. The narrowest row that still has a column for
// every cell tells how many there are, so no value moves to another column. A merged range that
// was copied alone keeps its size, because all of its rows have the same width.
function countColumns(rows: PlacedRow[]): number {
  let used = 0;
  let narrowest = Infinity;

  for (const { cells } of rows) {
    for (const { column } of cells) used = Math.max(used, column + 1);
  }

  for (const { cells, end } of rows) {
    // The largest colspan means "all columns", not a number of them.
    if (end >= used && cells.every(({ width }) => width < MAX_COLSPAN)) narrowest = Math.min(narrowest, end);
  }

  return Number.isFinite(narrowest) ? narrowest : used;
}

// A timetable can have a column for every minute. The ones in which a cell starts are enough to keep
// each value under its header. Returns how many are left.
function dropSpareColumns(cells: PlacedCell[], columns: number): number {
  const starts = new Set(cells.map(({ column }) => column));
  const position = [0];

  for (let column = 0; column < columns; column++) position.push(position[column] + Number(starts.has(column)));

  for (const cell of cells) {
    cell.width = position[Math.min(cell.column + cell.width, columns)] - position[cell.column];
    cell.column = position[cell.column];
  }

  return position[columns];
}

// Both the document importer and paste into an existing grid use this logical grid.
function expandRows(rows: PlacedRow[], columns: number, header: boolean): ParsedBlock[] {
  const grid = rows.map((): ParsedBlock[] => []);

  rows.forEach(({ cells }, y) => cells.forEach(({ element, column, width, height }) => {
    const span = Math.min(width, columns - column);
    const data = { isHeader: header || element.tagName === 'th' };

    if (height * span === 1) {
      grid[y][column] = tableCell(data as BlockData, element);
      return;
    }

    const merge_id = nanoid(8);

    for (let r = y; r < y + height; r++) {
      for (let c = column; c < column + span; c++) {
        grid[r][c] = r === y && c === column
          ? tableCell({ ...data, merge_id, row_span: height, column_span: span } as BlockData, element)
          : tableCell({ merge_id } as BlockData);
      }
    }
  }));

  return grid.filter((cells) => cells.length).map((cells) => ({
    type: BlockType.SimpleTableRowBlock, data: {}, text: '', formats: [],
    children: Array.from(cells, (cell) => cell ?? tableCell({})),
  }));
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

