import { Editor, Element, Node, NodeEntry, Path, Point, Range, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';

import { BlockType, ToggleListBlockData } from '@/application/types';
import type { SimpleTableNode } from '@/components/editor/editor.type';

import { displayedTableMembers, memberPath, mergedTableCells, type TableSpan } from './SimpleTable.merge';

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

// Track the visual entry row while the caret moves between source paragraphs.
const entryRows = new WeakMap<Editor, { anchor: string; row: number }>();

export function resetTableEntry(editor: Editor, target?: EventTarget | null) {
  const entry = entryRows.get(editor);

  if (!entry) return;
  if (target instanceof HTMLElement) {
    const table = findTable(editor);
    const span = table && mergedTableCells(table[0] as SimpleTableNode).get(entry.anchor);
    const cell = span && getCellAt(editor, table, span.anchorRow, span.anchorCol);

    if (cell && ReactEditor.toDOMNode(editor, cell[0]).contains(target)) return;
  }

  entryRows.delete(editor);
}

function spanOf(table: Element, cell: Element) {
  if (!cell.blockId || !(cell.data as { merge_id?: string } | undefined)?.merge_id) return;
  return mergedTableCells(table as SimpleTableNode).get(cell.blockId);
}

function memberAt(editor: Editor, table: NodeEntry<Element>, span: TableSpan, id: string) {
  const i = span.members?.indexOf(id) ?? -1;

  if (i < 0) return null;
  const [row, column] = memberPath([], span, i);

  return getCellAt(editor, table, row, column);
}

// A collapsed toggle hides its nested blocks. In their place, a person sees the end of the toggle's own text.
function visiblePoint(editor: Editor, cell: Path, at: Point) {
  const toggle = Editor.above<Element>(editor, {
    at,
    mode: 'highest',
    match: (n, path) => path.length > cell.length && Element.isElement(n) && n.type === BlockType.ToggleListBlock &&
      !!(n.data as ToggleListBlockData | undefined)?.collapsed,
  });

  return toggle ? Editor.end(editor, [...toggle[1], 0]) : at;
}

function visibleEnd(editor: Editor, cell: Path) {
  return visiblePoint(editor, cell, Editor.end(editor, cell));
}

function moveWithinSpan(
  editor: Editor, table: NodeEntry<Element>, cell: Element, span: TableSpan | undefined, direction: number
) {
  if (!span?.visibleMembers || !cell.blockId) return false;
  const visible = displayedTableMembers(span, cell.blockId);
  const i = visible.indexOf(cell.blockId);
  const next = i >= 0 && visible[i + direction];

  if (!next) return false;
  const member = memberAt(editor, table, span, next);

  if (!member) return false;
  Transforms.select(editor, direction > 0 ? Editor.start(editor, member[1]) : visibleEnd(editor, member[1]));
  return true;
}

function enterCell(editor: Editor, table: NodeEntry<Element>, cell: NodeEntry<Element>, direction: number) {
  const span = spanOf(table[0], cell[0]);
  const id = span?.visibleMembers?.at(direction > 0 ? 0 : -1);
  const target = span
    ? id ? memberAt(editor, table, span, id) : getCellAt(editor, table, span.anchorRow, span.anchorCol)
    : cell;

  if (!target) return false;
  const point = direction > 0 ? Editor.start(editor, target[1]) : visibleEnd(editor, target[1]);

  resetTableEntry(editor);
  Transforms.select(editor, point);
  ReactEditor.focus(editor as ReactEditor);
  return true;
}

function moveHorizontally(editor: Editor, direction: 1 | -1, tab: boolean) {
  const cell = findTableCell(editor);
  const table = findTable(editor);

  if (!cell || !table) return false;
  if (!tab && !(direction > 0 ? isCursorAtCellEnd : isCursorAtCellStart)(editor, cell)) return false;
  const pos = getCellPosition(editor, cell);

  if (!pos) return false;
  const rows = table[0].children as Element[];
  const span = spanOf(table[0], cell[0]);

  if (!tab && moveWithinSpan(editor, table, cell[0], span, direction)) return true;
  const from = span?.anchor ?? cell[0].blockId;
  const entry = entryRows.get(editor);
  let row = span?.anchorRow ?? pos.rowIndex;
  let col = span?.anchorCol ?? pos.colIndex;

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
    if (!enterCell(editor, table, next, direction)) break;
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

// A held key moves the caret of the browser inside a cell before the editor hears of it.
function isInOuterLine(editor: Editor, cell: Path, direction: 1 | -1, browserCaret?: Point) {
  const edge = direction > 0 ? visibleEnd(editor, cell) : Editor.start(editor, cell);
  const caret = browserCaret && Path.isAncestor(cell, browserCaret.path) ? browserCaret : editor.selection?.anchor;

  return !!caret && Path.equals(Path.parent(visiblePoint(editor, cell, caret).path), Path.parent(edge.path));
}

/** Arrow Up in the first block of a page leads to the title. In a table, only the first line of a cell may lead there. */
export function isBelowFirstLine(editor: Editor, browserCaret?: Point): boolean {
  const cell = findTableCell(editor);

  return !!cell && Path.isAncestor([0, 0], cell[1]) && !isInOuterLine(editor, cell[1], -1, browserCaret);
}

function moveVertically(editor: Editor, direction: 1 | -1, browserCaret?: Point) {
  const cell = findTableCell(editor);
  const table = findTable(editor);
  const { selection } = editor;

  if (!cell || !table || !selection || !Range.isCollapsed(selection)) return false;
  // The browser moves the caret between the lines of a cell, also between nested ones.
  if (!isInOuterLine(editor, cell[1], direction, browserCaret)) return false;
  const span = spanOf(table[0], cell[0]);

  if (moveWithinSpan(editor, table, cell[0], span, direction)) return true;
  const row = span?.anchorRow ?? cell[1][table[1].length];
  const col = span?.anchorCol ?? cell[1][table[1].length + 1];
  const next = getCellAt(editor, table, row + (direction > 0 ? span?.rows ?? 1 : -1), col);

  return !!next && enterCell(editor, table, next, direction);
}

export function handleArrowUp(editor: Editor, browserCaret?: Point): boolean {
  return moveVertically(editor, -1, browserCaret);
}

export function handleArrowDown(editor: Editor, browserCaret?: Point): boolean {
  return moveVertically(editor, 1, browserCaret);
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
