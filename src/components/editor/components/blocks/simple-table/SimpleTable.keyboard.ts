import { Editor, Element, Node, NodeEntry, Path, Range, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';

import { BlockType } from '@/application/types';
import type { SimpleTableNode } from '@/components/editor/editor.type';

import { mergedTableCells } from './SimpleTable.merge';

/**
 * Find the SimpleTableCellBlock ancestor of the current selection.
 * Returns [cellNode, cellPath] or null if not inside a table cell.
 */
export function findTableCell(editor: Editor): NodeEntry<Element> | null {
  const { selection } = editor;

  if (!selection) return null;

  const cellEntry = Editor.above(editor, {
    at: selection,
    match: (n) => !Editor.isEditor(n) && Element.isElement(n) && n.type === BlockType.SimpleTableCellBlock,
  });

  return (cellEntry as NodeEntry<Element>) ?? null;
}

/**
 * Find the SimpleTableBlock ancestor of the current selection.
 */
export function findTable(editor: Editor): NodeEntry<Element> | null {
  const { selection } = editor;

  if (!selection) return null;

  const tableEntry = Editor.above(editor, {
    at: selection,
    match: (n) => !Editor.isEditor(n) && Element.isElement(n) && n.type === BlockType.SimpleTableBlock,
  });

  return (tableEntry as NodeEntry<Element>) ?? null;
}

/**
 * Find the SimpleTableRowBlock ancestor of the current selection.
 */
export function findTableRow(editor: Editor): NodeEntry<Element> | null {
  const { selection } = editor;

  if (!selection) return null;

  const rowEntry = Editor.above(editor, {
    at: selection,
    match: (n) => !Editor.isEditor(n) && Element.isElement(n) && n.type === BlockType.SimpleTableRowBlock,
  });

  return (rowEntry as NodeEntry<Element>) ?? null;
}

/**
 * Get the cell's row and column indices within its parent table.
 */
export function getCellPosition(editor: Editor, cellEntry: NodeEntry<Element>): { rowIndex: number; colIndex: number } | null {
  const [, cellPath] = cellEntry;

  const rowEntry = Editor.above(editor, {
    at: cellPath,
    match: (n) => !Editor.isEditor(n) && Element.isElement(n) && n.type === BlockType.SimpleTableRowBlock,
  });

  if (!rowEntry) return null;

  const [, rowPath] = rowEntry as NodeEntry<Element>;

  const tableEntry = Editor.above(editor, {
    at: rowPath,
    match: (n) => !Editor.isEditor(n) && Element.isElement(n) && n.type === BlockType.SimpleTableBlock,
  });

  if (!tableEntry) return null;

  const colIndex = cellPath[cellPath.length - 1];
  const rowIndex = rowPath[rowPath.length - 1];

  return { rowIndex, colIndex };
}

/**
 * Get a specific cell at (rowIndex, colIndex) in the table.
 */
export function getCellAt(editor: Editor, tableEntry: NodeEntry<Element>, rowIndex: number, colIndex: number): NodeEntry<Element> | null {
  const [tableNode, tablePath] = tableEntry;
  const rows = tableNode.children as Element[];

  if (rowIndex < 0 || rowIndex >= rows.length) return null;

  const row = rows[rowIndex];
  const cells = row.children as Element[];

  if (colIndex < 0 || colIndex >= cells.length) return null;

  const cellPath = [...tablePath, rowIndex, colIndex];

  try {
    const node = Node.get(editor, cellPath);

    if (Element.isElement(node) && node.type === BlockType.SimpleTableCellBlock) {
      return [node, cellPath];
    }
  } catch {
    return null;
  }

  return null;
}

// A merged cell has one physical caret, but can be visited from each row.
// Slate replaces its Range on every caret move inside the same anchor.
const entryRows = new WeakMap<Editor, { anchor: string; row: number }>();

export function resetTableEntry(editor: Editor, target?: EventTarget | null) {
  const entry = entryRows.get(editor);

  if (!entry) return;
  if (target instanceof HTMLElement) {
    const cell = findTableCell(editor);

    if (cell?.[0].blockId === entry.anchor && ReactEditor.toDOMNode(editor, cell[0]).contains(target)) return;
  }

  entryRows.delete(editor);
}

function spanOf(table: Element, cell: Element) {
  if (!cell.blockId || !(cell.data as { merge_id?: string } | undefined)?.merge_id) return;
  return mergedTableCells(table as SimpleTableNode).get(cell.blockId);
}

function verticalCell(editor: Editor, table: NodeEntry<Element>, startRow: number, col: number, direction: number, from?: string) {
  let row = startRow;
  let entry = getCellAt(editor, table, row, col);

  while (entry) {
    const span = spanOf(table[0], entry[0]);

    if (!span) return entry;
    if (span.anchor !== from) return getCellAt(editor, table, span.anchorRow, span.anchorCol);
    row += direction;
    entry = getCellAt(editor, table, row, col);
  }

  return null;
}

/**
 * Move cursor to the start of a cell's content.
 */
export function focusCellStart(editor: Editor, cellEntry: NodeEntry<Element>) {
  const [, cellPath] = cellEntry;

  try {
    const point = Editor.start(editor, cellPath);

    resetTableEntry(editor);
    Transforms.select(editor, point);
    ReactEditor.focus(editor as ReactEditor);
  } catch {
    // cell may be empty
  }
}

/**
 * Move cursor to the end of a cell's content.
 */
export function focusCellEnd(editor: Editor, cellEntry: NodeEntry<Element>) {
  const [, cellPath] = cellEntry;

  try {
    const point = Editor.end(editor, cellPath);

    resetTableEntry(editor);
    Transforms.select(editor, point);
    ReactEditor.focus(editor as ReactEditor);
  } catch {
    // cell may be empty
  }
}

function moveHorizontally(editor: Editor, direction: 1 | -1, tab: boolean) {
  const cell = findTableCell(editor);
  const table = findTable(editor);

  if (!cell || !table) return false;
  if (!tab && !(direction > 0 ? isCursorAtCellEnd : isCursorAtCellStart)(editor, cell)) return false;
  const pos = getCellPosition(editor, cell);

  if (!pos) return false;
  const rows = table[0].children as Element[];
  const from = cell[0].blockId;
  const span = spanOf(table[0], cell[0]);
  const entry = entryRows.get(editor);
  let row = pos.rowIndex;
  let col = pos.colIndex;

  if (span && entry && entry.anchor === from && entry.row >= row && entry.row < row + span.rows) {
    row = entry.row;
  }

  while (row >= 0 && row < rows.length) {
    col += direction;
    if (col < 0 || col >= rows[row].children.length) {
      row += direction;
      col = direction > 0 ? 0 : (rows[row]?.children.length ?? 0) - 1;
    }

    const next = getCellAt(editor, table, row, col);

    if (!next) break;
    const target = spanOf(table[0], next[0]);

    // Skip the entire current group, including its anchor on reverse traversal.
    if (target && target.anchor === from) continue;
    const visible = target ? getCellAt(editor, table, target.anchorRow, target.anchorCol) : next;

    if (!visible) break;
    if (direction > 0) focusCellStart(editor, visible);
    else focusCellEnd(editor, visible);
    if (target && row !== target.anchorRow && editor.selection) {
      entryRows.set(editor, { anchor: target.anchor, row });
    }

    return true;
  }

  // Tab stays at the table boundary. Arrows may leave the table.
  return tab;
}

export function handleTab(editor: Editor): boolean {
  return moveHorizontally(editor, 1, true);
}

export function handleShiftTab(editor: Editor): boolean {
  return moveHorizontally(editor, -1, true);
}

/**
 * Check if the cursor is at the very start of a cell's content.
 */
function isCursorAtCellStart(editor: Editor, cellEntry: NodeEntry<Element>): boolean {
  const { selection } = editor;

  if (!selection || !Range.isCollapsed(selection)) return false;

  const [, cellPath] = cellEntry;

  try {
    const cellStart = Editor.start(editor, cellPath);

    return Editor.isStart(editor, selection.anchor, cellPath) ||
      (Path.equals(selection.anchor.path, cellStart.path) && selection.anchor.offset === 0);
  } catch {
    return false;
  }
}

/**
 * Check if the cursor is at the very end of a cell's content.
 */
function isCursorAtCellEnd(editor: Editor, cellEntry: NodeEntry<Element>): boolean {
  const { selection } = editor;

  if (!selection || !Range.isCollapsed(selection)) return false;

  const [, cellPath] = cellEntry;

  try {
    return Editor.isEnd(editor, selection.anchor, cellPath);
  } catch {
    return false;
  }
}

/**
 * Handle Arrow Up at the top of a cell: move to same column in previous row.
 * Returns true if handled.
 */
export function handleArrowUp(editor: Editor): boolean {
  const cellEntry = findTableCell(editor);

  if (!cellEntry) return false;

  const { selection } = editor;

  if (!selection || !Range.isCollapsed(selection)) return false;

  // Only intercept if cursor is on the first block of the cell.
  // Check if we're on the first block/line of the cell
  const blockEntry = Editor.above(editor, {
    at: selection,
    match: (n) => !Editor.isEditor(n) && Element.isElement(n) && n.blockId !== undefined,
  });

  if (!blockEntry) return false;

  const [, blockPath] = blockEntry;

  // If this block is not the first child of the cell, let default behavior handle it
  if (blockPath[blockPath.length - 1] !== 0) return false;

  // We're in the first block of the cell — navigate to cell above
  const tableEntry = findTable(editor);

  if (!tableEntry) return false;

  const pos = getCellPosition(editor, cellEntry);

  if (!pos) return false;

  if (pos.rowIndex === 0) {
    // First row — let default behavior handle (move above table)
    return false;
  }

  const aboveCell = verticalCell(editor, tableEntry, pos.rowIndex - 1, pos.colIndex, -1, cellEntry[0].blockId);

  if (aboveCell) {
    focusCellEnd(editor, aboveCell);
    return true;
  }

  return false;
}

/**
 * Handle Arrow Down at the bottom of a cell: move to same column in next row.
 * Returns true if handled.
 */
export function handleArrowDown(editor: Editor): boolean {
  const cellEntry = findTableCell(editor);

  if (!cellEntry) return false;

  const { selection } = editor;

  if (!selection || !Range.isCollapsed(selection)) return false;

  const [cellNode] = cellEntry;

  // Check if we're in the last block of the cell
  const blockEntry = Editor.above(editor, {
    at: selection,
    match: (n) => !Editor.isEditor(n) && Element.isElement(n) && n.blockId !== undefined,
  });

  if (!blockEntry) return false;

  const [, blockPath] = blockEntry;
  const cellChildren = cellNode.children as Element[];
  const lastChildIndex = cellChildren.length - 1;

  // If this block is not the last child of the cell, let default behavior handle it
  if (blockPath[blockPath.length - 1] !== lastChildIndex) return false;

  // We're in the last block of the cell — navigate to cell below
  const tableEntry = findTable(editor);

  if (!tableEntry) return false;

  const pos = getCellPosition(editor, cellEntry);

  if (!pos) return false;

  const [tableNode] = tableEntry;
  const rows = tableNode.children as Element[];

  if (pos.rowIndex >= rows.length - 1) {
    // Last row — let default behavior handle (move below table)
    return false;
  }

  const belowCell = verticalCell(editor, tableEntry, pos.rowIndex + 1, pos.colIndex, 1, cellEntry[0].blockId);

  if (belowCell) {
    focusCellStart(editor, belowCell);
    return true;
  }

  return false;
}

export function handleArrowLeft(editor: Editor): boolean {
  return moveHorizontally(editor, -1, false);
}

export function handleArrowRight(editor: Editor): boolean {
  return moveHorizontally(editor, 1, false);
}

/**
 * Check if the current selection is inside a SimpleTable cell.
 */
export function isInSimpleTable(editor: Editor): boolean {
  return findTableCell(editor) !== null;
}
