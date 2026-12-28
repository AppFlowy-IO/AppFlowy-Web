/**
 * Yjs-level table structure operations for SimpleTable.
 *
 * All operations run inside Yjs transactions for atomicity and proper undo/redo.
 */

import type { Op } from 'quill-delta';
import { Editor, Element, Path, Point, Range, Text, Transforms } from 'slate';
import * as Y from 'yjs';

import {
  BlockData,
  BlockType,
  SimpleTableData,
  TableAlignType,
  YBlock,
  YBlocks,
  YChildrenMap,
  YDoc,
  YjsEditorKey,
  YMeta,
} from '@/application/types';
import { DEFAULT_COLUMN_WIDTH } from '@/components/editor/components/blocks/simple-table/const';
import {
  isSimpleTableCellNode,
  isSimpleTableRowNode,
} from '@/components/editor/components/blocks/simple-table/simple-table.utils';
import { canMergeTableCells } from '@/components/editor/components/blocks/simple-table/SimpleTable.merge';
import type { SimpleTableNode } from '@/components/editor/editor.type';

import { isEmbedBlockTypes } from '../command/const';
import { YHistoryEditor } from '../plugins/withHistory';
import { YjsEditor } from '../plugins/withYjs';

import { slateNodeToDeltaInsert } from './convert';
import { deleteSlateRangeInBlock } from './editor';
import { promoteLegacyText } from './promoteLegacyText';
import { remapColumnAttributes, remapRowAttributes } from './simple-table-attributes';
import { exceedsTablePasteLimit, mergedTextRanges } from './simple-table-range';
import {
  copyBlockText,
  createBlock,
  dataStringTOJson,
  deleteBlock,
  executeOperations,
  generateBlockId,
  getBlock,
  getBlockIndex,
  getChildrenArray,
  getDocument,
  getParent,
  getText,
  stripInlineCommentIdsFromDelta,
  updateBlockParent,
} from './yjs';

function getSharedRoot(editor: YjsEditor) {
  return editor.sharedRoot;
}

function getTableData(tableBlock: YBlock): Record<string, unknown> {
  return dataStringTOJson(tableBlock.get(YjsEditorKey.block_data)) as Record<string, unknown>;
}

function setTableData(tableBlock: YBlock, data: Record<string, unknown>) {
  tableBlock.set(YjsEditorKey.block_data, JSON.stringify(data));
}

function getColumnCount(sharedRoot: ReturnType<typeof getSharedRoot>, tableBlock: YBlock): number {
  const rows = getChildEntriesOfType(sharedRoot, tableBlock, BlockType.SimpleTableRowBlock);

  if (rows.length === 0) return 0;

  return getChildEntriesOfType(sharedRoot, rows[0].block, BlockType.SimpleTableCellBlock).length;
}

interface IndexedTableChild {
  id: string;
  block: YBlock;
  rawIndex: number;
}

function getChildEntriesOfType(
  sharedRoot: ReturnType<typeof getSharedRoot>,
  parentBlock: YBlock,
  type: BlockType
): IndexedTableChild[] {
  const children = getChildrenArray(parentBlock.get(YjsEditorKey.block_children), sharedRoot);

  if (!children) return [];

  const entries: IndexedTableChild[] = [];

  for (let rawIndex = 0; rawIndex < children.length; rawIndex++) {
    const id = children.get(rawIndex);
    const block = getBlock(id, sharedRoot);

    if (!block || block.get(YjsEditorKey.block_type) !== type) continue;

    entries.push({ id, block, rawIndex });
  }

  return entries;
}

// A menu or drag can outlive the layout it was opened on. Compare the immutable
// Slate snapshot with the live document after flushing edits, ignoring text edits.
export function isTableLayoutCurrent(editor: YjsEditor, snapshot: SimpleTableNode) {
  const root = editor.sharedRoot;
  const table = getBlock(snapshot.blockId, root);

  if (table?.get(YjsEditorKey.block_type) !== BlockType.SimpleTableBlock) return false;
  const rows = getChildEntriesOfType(root, table, BlockType.SimpleTableRowBlock);
  const expected = snapshot.children.filter(isSimpleTableRowNode);

  if (!rows.length || rows.length !== expected.length) return false;
  const seen = new Set<string>();

  return rows.every(({ block, id }, r) => {
    if (seen.has(id) || id !== expected[r].blockId) return false;
    seen.add(id);
    const cells = getChildEntriesOfType(root, block, BlockType.SimpleTableCellBlock);
    const children = expected[r].children.filter(isSimpleTableCellNode);

    if (!cells.length || cells.length !== children.length) return false;
    return cells.every((cell, c) => {
      if (seen.has(cell.id) || cell.id !== children[c].blockId) return false;
      seen.add(cell.id);
      return true;
    });
  });
}

// Older peers ignore child-array moves, and competing delete/insert pairs can
// duplicate IDs. Shared documents need a serialized writer before enabling drag.
export function canReorderTable(editor: YjsEditor) {
  const doc = editor.sharedRoot?.doc as YDoc | null;

  return !editor.readOnly && doc?.isIsolatedDraft === true;
}

function getRawInsertionIndex(entries: IndexedTableChild[], semanticIndex: number, rawLength: number) {
  if (entries.length === 0) return rawLength;
  if (semanticIndex <= 0) return entries[0].rawIndex;
  if (semanticIndex >= entries.length) return entries[entries.length - 1].rawIndex + 1;

  return entries[semanticIndex].rawIndex;
}

/**
 * Create a pure container block WITHOUT a text node.
 * Used for SimpleTableBlock and SimpleTableRowBlock which are structural containers
 * and should NOT have their own text nodes (unlike paragraph/heading blocks).
 * Having a text node on a row block creates an extra Slate child at index 0,
 * which shifts cell indices and breaks column width/alignment lookups.
 */
function createContainerBlock(sharedRoot: ReturnType<typeof getSharedRoot>, ty: BlockType, data: object = {}): YBlock {
  const block = new Y.Map();
  const id = generateBlockId();

  block.set(YjsEditorKey.block_id, id);
  block.set(YjsEditorKey.block_type, ty);
  block.set(YjsEditorKey.block_children, id);
  block.set(YjsEditorKey.block_data, JSON.stringify(data));

  const document = getDocument(sharedRoot);
  const blocks = document.get(YjsEditorKey.blocks) as YBlocks;

  blocks.set(id, block);

  const meta = document.get(YjsEditorKey.meta) as YMeta;
  const childrenMap = meta.get(YjsEditorKey.children_map) as YChildrenMap;

  childrenMap.set(id, new Y.Array());

  return block as YBlock;
}

const TABLE_CONTAINER_TYPES = [
  BlockType.SimpleTableBlock,
  BlockType.SimpleTableRowBlock,
  BlockType.SimpleTableCellBlock,
];

type TextBlock = { data: Record<string, unknown>; delta: Op[] };

const hasOwnText = (type: BlockType) => !TABLE_CONTAINER_TYPES.includes(type) && !isEmbedBlockTypes(type);

// Match the Slate reader's precedence. Some older blocks have no Y.Text
// and store their only copy of the rich text in data.delta. Without both they are empty.
function readTextBlock(root: YjsEditor['sharedRoot'], block: YBlock): TextBlock | undefined {
  const { delta = [], ...data } = getTableData(block);
  const textId = block.get(YjsEditorKey.block_external_id);
  const text = textId && getText(textId, root);

  if (text) return { data, delta: text.toDelta() as Op[] };
  if (Array.isArray(delta) && delta.every(op => typeof op?.insert === 'string')) {
    return { data, delta: delta as Op[] };
  }
}

function copyTextBlock(
  root: YjsEditor['sharedRoot'],
  type: BlockType,
  { data, delta }: TextBlock,
  stripComments = false
) {
  const copy = createBlock(root, { ty: type, data });
  const text = getText(copy.get(YjsEditorKey.block_external_id), root);

  text.applyDelta(stripComments ? stripInlineCommentIdsFromDelta(delta) : delta);
  return copy;
}

// A damaged document can refer to a child that does not exist.
function getChildBlocks(root: YjsEditor['sharedRoot'], block: YBlock) {
  const children = getChildrenArray(block.get(YjsEditorKey.block_children), root)?.toArray() ?? [];

  return children.map(id => getBlock(id, root)).filter((child): child is YBlock => !!child);
}

// A copy creates blocks step by step. Know first that it can be completed.
function canCopy(root: YjsEditor['sharedRoot'], block: YBlock): boolean {
  return (!hasOwnText(block.get(YjsEditorKey.block_type)) || !!readTextBlock(root, block)) &&
    getChildBlocks(root, block).every(child => canCopy(root, child));
}

/**
 * Deep copy a table block, using createContainerBlock for table/row/cell blocks
 * to avoid creating unwanted text nodes that shift child indices.
 * Content blocks (paragraphs, etc.) inside cells are copied normally with text nodes.
 */
function deepCopyTableBlock(
  sharedRoot: ReturnType<typeof getSharedRoot>,
  sourceBlock: YBlock,
  stripInlineCommentIds = false
): string | null {
  try {
    const blockType = sourceBlock.get(YjsEditorKey.block_type);
    let newBlock: YBlock;

    if (hasOwnText(blockType)) {
      const block = readTextBlock(sharedRoot, sourceBlock);

      if (!block) return null;
      newBlock = copyTextBlock(sharedRoot, blockType, block, stripInlineCommentIds);
    } else {
      const data = getTableData(sourceBlock);
      const container = TABLE_CONTAINER_TYPES.includes(blockType);

      newBlock = container
        ? createContainerBlock(sharedRoot, blockType, data)
        : createBlock(sharedRoot, { ty: blockType, data });
      if (!container) copyBlockText(sharedRoot, sourceBlock, newBlock, stripInlineCommentIds);
    }

    // Recursively copy children
    const children = getChildBlocks(sharedRoot, sourceBlock);

    for (const [i, childBlock] of children.entries()) {
      const newChildId = deepCopyTableBlock(sharedRoot, childBlock, stripInlineCommentIds);

      if (!newChildId) return null;

      const newChild = getBlock(newChildId, sharedRoot);

      if (!newChild) return null;

      updateBlockParent(sharedRoot, newChild, newBlock, i);
    }

    if (blockType === BlockType.SimpleTableCellBlock && !children.length) {
      updateBlockParent(sharedRoot, createBlock(sharedRoot, { ty: BlockType.Paragraph, data: {} }), newBlock, 0);
    }

    return newBlock.get(YjsEditorKey.block_id);
  } catch (error) {
    console.error('Error in deepCopyTableBlock:', error);
    return null;
  }
}

/**
 * Create an empty cell block with a paragraph child.
 * The cell itself is a container (no text node).
 * The paragraph inside the cell HAS a text node for content editing.
 */
function createEmptyCell(sharedRoot: ReturnType<typeof getSharedRoot>): YBlock {
  const cell = createContainerBlock(sharedRoot, BlockType.SimpleTableCellBlock);

  const paragraph = createBlock(sharedRoot, {
    ty: BlockType.Paragraph,
    data: {},
  });

  updateBlockParent(sharedRoot, paragraph, cell, 0);

  return cell;
}

/**
 * Create a new row with the given number of empty cells.
 * The row is a container (no text node) — only cell children.
 */
function createEmptyRow(sharedRoot: ReturnType<typeof getSharedRoot>, colCount: number): YBlock {
  const row = createContainerBlock(sharedRoot, BlockType.SimpleTableRowBlock);

  for (let i = 0; i < colCount; i++) {
    const cell = createEmptyCell(sharedRoot);

    updateBlockParent(sharedRoot, cell, row, i);
  }

  return row;
}

type MergeMember = { block: YBlock; row: number; column: number };
type MergeGroup = { id: string; members: MergeMember[]; rows: number; columns: number };

function clearMerge(block: YBlock) {
  const data = getTableData(block);

  delete data.merge_id;
  delete data.merge_content;
  delete data.row_span;
  delete data.column_span;
  setTableData(block, data);
}

function emptyMember(root: YjsEditor['sharedRoot'], cell: YBlock) {
  const children = getChildrenArray(cell.get(YjsEditorKey.block_children), root);
  const paragraph = children.length === 1 && getBlock(children.get(0), root);

  if (!paragraph || paragraph.get(YjsEditorKey.block_type) !== BlockType.Paragraph ||
      getChildrenArray(paragraph.get(YjsEditorKey.block_children), root).length) return false;
  const text = getText(paragraph.get(YjsEditorKey.block_external_id), root);

  return text ? text.length === 0 : !!readTextBlock(root, paragraph)?.delta.every(op => op.insert === '');
}

// Keep validation read-only so a rejected merge or deletion cannot change
// unrelated stale groups or create an undo step.
function inspectMerges(root: YjsEditor['sharedRoot'], table: YBlock) {
  const groups = new Map<string, MergeMember[]>();
  const valid: MergeGroup[] = [];
  const stale: YBlock[] = [];

  getChildEntriesOfType(root, table, BlockType.SimpleTableRowBlock).forEach((row, r) => {
    getChildEntriesOfType(root, row.block, BlockType.SimpleTableCellBlock).forEach(({ block }, column) => {
      const data = getTableData(block);
      const id = data.merge_id;

      if (typeof id !== 'string' || !id) {
        if ('merge_id' in data || 'row_span' in data || 'column_span' in data || 'merge_content' in data) stale.push(block);
        return;
      }

      const members = groups.get(id) ?? [];

      members.push({ block, row: r, column });
      groups.set(id, members);
    });
  });
  for (const [id, members] of groups) {
    const first = members[0];
    const { row_span: rows, column_span: columns, merge_content: content } = getTableData(first.block);

    if ((content === undefined || content === 'members') && typeof rows === 'number' && typeof columns === 'number' &&
        Number.isSafeInteger(rows) && Number.isSafeInteger(columns) && rows > 0 && columns > 0 &&
        members.length > 1 && rows * columns === members.length &&
        members.every(({ block, row, column }, i) => {
          const data = getTableData(block);

          return row === first.row + Math.floor(i / columns) && column === first.column + i % columns &&
            (!i || (data.row_span === undefined && data.column_span === undefined &&
              data.merge_content === undefined && (content === 'members' || emptyMember(root, block))));
        })) {
      valid.push({ id, members, rows, columns });
    } else {
      members.forEach(({ block }) => stale.push(block));
    }
  }

  return { valid, stale };
}

function liveMerges(root: YjsEditor['sharedRoot'], table: YBlock) {
  const { valid, stale } = inspectMerges(root, table);

  stale.forEach(clearMerge);
  return valid;
}

function setSpan(cell: YBlock, rows: number, columns: number) {
  if (rows === 1 && columns === 1) clearMerge(cell);
  else setTableData(cell, { ...getTableData(cell), row_span: rows, column_span: columns });
}

// The duplicate is placed after its source. A whole span on one axis is an
// independent copy. A slice of a larger span adds empty covered cells only.
function extendMerges(
  root: YjsEditor['sharedRoot'], groups: MergeGroup[], axis: 'row' | 'column',
  index: number, added: YBlock[], duplicate = false
) {
  for (const { id, members, rows, columns } of groups) {
    const first = members[0];
    const size = axis === 'row' ? rows : columns;
    const offset = index - first[axis];

    if (offset < (duplicate ? 0 : 1) || offset >= size) continue;
    const start = axis === 'row' ? first.column : first.row;
    const cells = added.slice(start, start + (axis === 'row' ? columns : rows));

    if (duplicate && size === 1) {
      const fresh = generateBlockId();

      for (const cell of cells) setTableData(cell, { ...getTableData(cell), merge_id: fresh });
      continue;
    }

    setSpan(first.block, rows + Number(axis === 'row'), columns + Number(axis === 'column'));
    for (const cell of cells) {
      if (duplicate) writeCell(root, cell, '');
      const data = getTableData(cell);

      delete data.row_span;
      delete data.column_span;
      delete data.merge_content;
      setTableData(cell, { ...data, merge_id: id });
    }
  }
}

// Two peers can each promote an anchor or copy the same removed paragraphs
// into a survivor. Shared documents can have other writers even offline.
export function requiresUnmergeForDeletion(
  editor: YjsEditor,
  axis: 'row' | 'column',
  span: { rows: number; columns: number }
) {
  return (axis === 'row' ? span.rows : span.columns) > 1 && (editor.sharedRoot.doc as YDoc)?.isIsolatedDraft !== true;
}

// A structural delete removes some of the paragraphs shown in a merged cell.
// Copy only the disappearing members into their immediate neighbour, so the
// surviving paragraphs keep their IDs and the visible reading order is stable.
function preserveDeletedCells(root: YjsEditor['sharedRoot'], sources: YBlock[], target: YBlock, prepend: boolean) {
  const blocks = sources.flatMap(cell => emptyMember(root, cell) ? [] : getChildBlocks(root, cell));

  if (!blocks.length) return;
  const children = getChildrenArray(target.get(YjsEditorKey.block_children), root);
  const copies = blocks.map(block => {
    const copy = deepCopyTableBlock(root, block);

    if (!copy) throw new Error('Could not preserve merged cell content');
    return getBlock(copy, root);
  });

  if (emptyMember(root, target)) deleteBlock(root, children.get(0));
  const start = prepend ? 0 : children.length;

  copies.forEach((block, i) => updateBlockParent(root, block, target, start + i));
}

function shrinkMerges(editor: YjsEditor, table: YBlock, axis: 'row' | 'column', index: number) {
  const root = editor.sharedRoot;
  const { valid, stale } = inspectMerges(root, table);

  if (valid.some(group => requiresUnmergeForDeletion(editor, axis, group) && group.members.some((member, i) =>
    member[axis] === index && (i === 0 || !emptyMember(root, member.block))
  ))) {
    return false;
  }

  stale.forEach(clearMerge);
  for (const { members, rows, columns } of valid) {
    const first = members[0];
    const size = axis === 'row' ? rows : columns;
    const offset = index - first[axis];

    if (offset < 0 || offset >= size || size === 1) continue;
    const anchor = offset === 0 ? members[axis === 'row' ? columns : 1].block : first.block;

    if (getTableData(first.block).merge_content === 'members') {
      const prepend = offset === 0;

      if (axis === 'row') {
        const start = offset * columns;
        const removed = members.slice(start, start + columns).map(member => member.block);

        preserveDeletedCells(root, removed, members[prepend ? columns : start - 1].block, prepend);
      } else {
        for (let i = offset; i < members.length; i += columns) {
          preserveDeletedCells(root, [members[i].block], members[prepend ? i + 1 : i - 1].block, prepend);
        }
      }

      if (prepend) setTableData(anchor, { ...getTableData(anchor), merge_content: 'members' });
    } else if (anchor !== first.block) {
      preserveDeletedCells(root, [first.block], anchor, true);
    }

    setSpan(anchor, rows - Number(axis === 'row'), columns - Number(axis === 'column'));
  }

  return true;
}

// ============================================================================
// Row Operations
// ============================================================================

/**
 * Append a new row at the end of the table.
 */
export function addRowToTable(editor: YjsEditor, tableBlockId: string) {
  const sharedRoot = getSharedRoot(editor);
  const operations: (() => void)[] = [];

  operations.push(() => {
    const tableBlock = getBlock(tableBlockId, sharedRoot);

    if (!tableBlock) return;

    const colCount = getColumnCount(sharedRoot, tableBlock);
    const rowChildren = getChildrenArray(tableBlock.get(YjsEditorKey.block_children), sharedRoot);
    const rowEntries = getChildEntriesOfType(sharedRoot, tableBlock, BlockType.SimpleTableRowBlock);

    liveMerges(sharedRoot, tableBlock);
    const rawInsertIndex = getRawInsertionIndex(rowEntries, rowEntries.length, rowChildren?.length ?? 0);
    const newRow = createEmptyRow(sharedRoot, colCount);

    updateBlockParent(sharedRoot, newRow, tableBlock, rawInsertIndex);
  });

  executeOperations(sharedRoot, operations, 'addRowToTable');
}

/**
 * Insert a row at a specific index.
 */
export function insertRowAtIndex(editor: YjsEditor, tableBlockId: string, rowIndex: number) {
  const sharedRoot = getSharedRoot(editor);
  const operations: (() => void)[] = [];

  operations.push(() => {
    const tableBlock = getBlock(tableBlockId, sharedRoot);

    if (!tableBlock) return;

    const rowChildren = getChildrenArray(tableBlock.get(YjsEditorKey.block_children), sharedRoot);
    const rowEntries = getChildEntriesOfType(sharedRoot, tableBlock, BlockType.SimpleTableRowBlock);
    const colCount = getColumnCount(sharedRoot, tableBlock);
    const merges = liveMerges(sharedRoot, tableBlock);
    const newRow = createEmptyRow(sharedRoot, colCount);

    updateBlockParent(
      sharedRoot,
      newRow,
      tableBlock,
      getRawInsertionIndex(rowEntries, rowIndex, rowChildren?.length ?? 0)
    );

    // Remap row attributes
    extendMerges(sharedRoot, merges, 'row', rowIndex, getChildEntriesOfType(sharedRoot, newRow, BlockType.SimpleTableCellBlock).map(cell => cell.block));
    const data = getTableData(tableBlock);
    const newData = remapRowAttributes(data, 'insert', rowIndex);

    setTableData(tableBlock, newData);
  });

  executeOperations(sharedRoot, operations, 'insertRowAtIndex');
}

/**
 * Delete a row at a specific index. Guards against deleting the last row.
 */
export function deleteRow(editor: YjsEditor, tableBlockId: string, rowIndex: number) {
  const sharedRoot = getSharedRoot(editor);
  const operations: (() => void)[] = [];

  operations.push(() => {
    const tableBlock = getBlock(tableBlockId, sharedRoot);

    if (!tableBlock) return;

    const rowEntries = getChildEntriesOfType(sharedRoot, tableBlock, BlockType.SimpleTableRowBlock);
    const rowCount = rowEntries.length;

    if (rowCount <= 1) return; // Don't delete the last row

    const rowEntry = rowEntries[rowIndex];

    if (!rowEntry) return;

    if (!shrinkMerges(editor, tableBlock, 'row', rowIndex)) return;
    deleteBlock(sharedRoot, rowEntry.id);

    // Remap row attributes
    const data = getTableData(tableBlock);
    const newData = remapRowAttributes(data, 'delete', rowIndex);

    setTableData(tableBlock, newData);
  });

  executeOperations(sharedRoot, operations, 'deleteRow');
}

/**
 * Duplicate a row at a specific index.
 */
export function duplicateRow(editor: YjsEditor, tableBlockId: string, rowIndex: number) {
  const sharedRoot = getSharedRoot(editor);
  const operations: (() => void)[] = [];

  operations.push(() => {
    const tableBlock = getBlock(tableBlockId, sharedRoot);

    if (!tableBlock) return;

    const rowEntries = getChildEntriesOfType(sharedRoot, tableBlock, BlockType.SimpleTableRowBlock);
    const rowEntry = rowEntries[rowIndex];

    if (!rowEntry) return;

    const sourceRow = rowEntry.block;

    if (!sourceRow || !canCopy(sharedRoot, sourceRow)) return;

    const merges = liveMerges(sharedRoot, tableBlock);
    const newRowId = deepCopyTableBlock(sharedRoot, sourceRow, true);

    if (!newRowId) return;

    const newRow = getBlock(newRowId, sharedRoot);

    if (!newRow) return;

    updateBlockParent(sharedRoot, newRow, tableBlock, rowEntry.rawIndex + 1);

    // Remap row attributes
    extendMerges(sharedRoot, merges, 'row', rowIndex, getChildEntriesOfType(sharedRoot, newRow, BlockType.SimpleTableCellBlock).map(cell => cell.block), true);
    const data = getTableData(tableBlock);
    const newData = remapRowAttributes(data, 'duplicate', rowIndex);

    setTableData(tableBlock, newData);
  });

  executeOperations(sharedRoot, operations, 'duplicateRow');
}

// ============================================================================
// Column Operations
// ============================================================================

/**
 * Append a new column at the end of the table.
 * Sets the new column's width to match existing columns (uses first column's width or DEFAULT_COLUMN_WIDTH).
 */
export function addColumnToTable(editor: YjsEditor, tableBlockId: string) {
  const sharedRoot = getSharedRoot(editor);
  const operations: (() => void)[] = [];

  operations.push(() => {
    const tableBlock = getBlock(tableBlockId, sharedRoot);

    if (!tableBlock) return;

    const colCount = getColumnCount(sharedRoot, tableBlock);
    const rowEntries = getChildEntriesOfType(sharedRoot, tableBlock, BlockType.SimpleTableRowBlock);

    liveMerges(sharedRoot, tableBlock);
    for (const rowEntry of rowEntries) {
      const row = rowEntry.block;
      const cellChildren = getChildrenArray(row.get(YjsEditorKey.block_children), sharedRoot);
      const cellEntries = getChildEntriesOfType(sharedRoot, row, BlockType.SimpleTableCellBlock);
      const rawInsertIndex = getRawInsertionIndex(cellEntries, cellEntries.length, cellChildren?.length ?? 0);
      const cell = createEmptyCell(sharedRoot);

      updateBlockParent(sharedRoot, cell, row, rawInsertIndex);
    }

    // Set the new column's width to match existing columns
    const data = getTableData(tableBlock);
    const columnWidths = (data.column_widths || {}) as Record<string, number>;
    // Use the first column's width as reference, or DEFAULT_COLUMN_WIDTH
    const refWidth = columnWidths['0'] || DEFAULT_COLUMN_WIDTH;

    columnWidths[String(colCount)] = refWidth;
    data.column_widths = columnWidths;
    setTableData(tableBlock, data);
  });

  executeOperations(sharedRoot, operations, 'addColumnToTable');
}

/**
 * Insert a column at a specific index.
 */
export function insertColumnAtIndex(editor: YjsEditor, tableBlockId: string, colIndex: number) {
  const sharedRoot = getSharedRoot(editor);
  const operations: (() => void)[] = [];

  operations.push(() => {
    const tableBlock = getBlock(tableBlockId, sharedRoot);

    if (!tableBlock) return;

    const rowEntries = getChildEntriesOfType(sharedRoot, tableBlock, BlockType.SimpleTableRowBlock);

    const merges = liveMerges(sharedRoot, tableBlock);
    const added: YBlock[] = [];

    for (const rowEntry of rowEntries) {
      const row = rowEntry.block;
      const cellChildren = getChildrenArray(row.get(YjsEditorKey.block_children), sharedRoot);
      const cellEntries = getChildEntriesOfType(sharedRoot, row, BlockType.SimpleTableCellBlock);
      const cell = createEmptyCell(sharedRoot);

      added.push(cell);
      updateBlockParent(sharedRoot, cell, row, getRawInsertionIndex(cellEntries, colIndex, cellChildren?.length ?? 0));
    }

    // Remap column attributes
    extendMerges(sharedRoot, merges, 'column', colIndex, added);
    const data = getTableData(tableBlock);
    const newData = remapColumnAttributes(data, 'insert', colIndex);

    // Set new column's width to match existing pattern
    const columnWidths = (newData.column_widths || {}) as Record<string, number>;
    const refWidth = columnWidths[String(colIndex > 0 ? colIndex - 1 : colIndex + 1)] || DEFAULT_COLUMN_WIDTH;

    columnWidths[String(colIndex)] = refWidth;
    newData.column_widths = columnWidths;

    setTableData(tableBlock, newData);
  });

  executeOperations(sharedRoot, operations, 'insertColumnAtIndex');
}

/**
 * Delete a column at a specific index. Guards against deleting the last column.
 */
export function deleteColumn(editor: YjsEditor, tableBlockId: string, colIndex: number) {
  const sharedRoot = getSharedRoot(editor);
  const operations: (() => void)[] = [];

  operations.push(() => {
    const tableBlock = getBlock(tableBlockId, sharedRoot);

    if (!tableBlock) return;

    const colCount = getColumnCount(sharedRoot, tableBlock);

    if (colCount <= 1) return; // Don't delete the last column

    const rowEntries = getChildEntriesOfType(sharedRoot, tableBlock, BlockType.SimpleTableRowBlock);

    if (!shrinkMerges(editor, tableBlock, 'column', colIndex)) return;
    for (const rowEntry of rowEntries) {
      const cellEntry = getChildEntriesOfType(sharedRoot, rowEntry.block, BlockType.SimpleTableCellBlock)[colIndex];

      if (!cellEntry) continue;

      deleteBlock(sharedRoot, cellEntry.id);
    }

    // Remap column attributes
    const data = getTableData(tableBlock);
    const newData = remapColumnAttributes(data, 'delete', colIndex);

    setTableData(tableBlock, newData);
  });

  executeOperations(sharedRoot, operations, 'deleteColumn');
}

/**
 * Duplicate a column at a specific index.
 */
export function duplicateColumn(editor: YjsEditor, tableBlockId: string, colIndex: number) {
  const sharedRoot = getSharedRoot(editor);
  const operations: (() => void)[] = [];

  operations.push(() => {
    const tableBlock = getBlock(tableBlockId, sharedRoot);

    if (!tableBlock) return;

    const rowEntries = getChildEntriesOfType(sharedRoot, tableBlock, BlockType.SimpleTableRowBlock);
    const cellEntries = rowEntries.map(row =>
      getChildEntriesOfType(sharedRoot, row.block, BlockType.SimpleTableCellBlock)[colIndex]);

    if (cellEntries.some(cell => cell && !canCopy(sharedRoot, cell.block))) return;

    const merges = liveMerges(sharedRoot, tableBlock);
    const added: YBlock[] = [];
    const insertions: (() => void)[] = [];

    for (const [r, rowEntry] of rowEntries.entries()) {
      const cellEntry = cellEntries[r];

      if (!cellEntry) continue;
      const newCellId = deepCopyTableBlock(sharedRoot, cellEntry.block, true);
      const newCell = newCellId && getBlock(newCellId, sharedRoot);

      if (!newCell) return;
      added[r] = newCell;
      insertions.push(() => updateBlockParent(sharedRoot, newCell, rowEntry.block, cellEntry.rawIndex + 1));
    }

    if (!insertions.length) return;
    insertions.forEach(insert => insert());
    extendMerges(sharedRoot, merges, 'column', colIndex, added, true);
    const data = getTableData(tableBlock);
    const newData = remapColumnAttributes(data, 'duplicate', colIndex);

    setTableData(tableBlock, newData);
  });

  executeOperations(sharedRoot, operations, 'duplicateColumn');
}

// ============================================================================
// Combined Operations
// ============================================================================

/**
 * Add both a row and a column.
 */
export function addRowAndColumnToTable(editor: YjsEditor, tableBlockId: string) {
  const sharedRoot = getSharedRoot(editor);
  const operations: (() => void)[] = [];

  operations.push(() => {
    const tableBlock = getBlock(tableBlockId, sharedRoot);

    if (!tableBlock) return;

    // First add column to all existing rows
    const rowEntries = getChildEntriesOfType(sharedRoot, tableBlock, BlockType.SimpleTableRowBlock);

    for (const rowEntry of rowEntries) {
      const row = rowEntry.block;
      const cellChildren = getChildrenArray(row.get(YjsEditorKey.block_children), sharedRoot);
      const cellEntries = getChildEntriesOfType(sharedRoot, row, BlockType.SimpleTableCellBlock);
      const rawInsertIndex = getRawInsertionIndex(cellEntries, cellEntries.length, cellChildren?.length ?? 0);
      const cell = createEmptyCell(sharedRoot);

      updateBlockParent(sharedRoot, cell, row, rawInsertIndex);
    }

    // Then add new row (with the new column count)
    const colCount = getColumnCount(sharedRoot, tableBlock);
    const rowChildren = getChildrenArray(tableBlock.get(YjsEditorKey.block_children), sharedRoot);
    const updatedRowEntries = getChildEntriesOfType(sharedRoot, tableBlock, BlockType.SimpleTableRowBlock);
    const rawInsertIndex = getRawInsertionIndex(updatedRowEntries, updatedRowEntries.length, rowChildren?.length ?? 0);
    const newRow = createEmptyRow(sharedRoot, colCount);

    updateBlockParent(sharedRoot, newRow, tableBlock, rawInsertIndex);
  });

  executeOperations(sharedRoot, operations, 'addRowAndColumnToTable');
}

// ============================================================================
// Content Operations
// ============================================================================

/**
 * Clear all content in cells of a specific row.
 */
export function clearRowContent(editor: YjsEditor, tableBlockId: string, rowIndex: number) {
  const sharedRoot = getSharedRoot(editor);
  const operations: (() => void)[] = [];

  operations.push(() => {
    const tableBlock = getBlock(tableBlockId, sharedRoot);

    if (!tableBlock) return;

    const rowEntry = getChildEntriesOfType(sharedRoot, tableBlock, BlockType.SimpleTableRowBlock)[rowIndex];

    if (!rowEntry) return;

    const cellEntries = getChildEntriesOfType(sharedRoot, rowEntry.block, BlockType.SimpleTableCellBlock);

    writeTableValues(sharedRoot, [tableBlock], new Map(cellEntries.map(({ block }) => [block, ''])));
  });

  executeOperations(sharedRoot, operations, 'clearRowContent');
}

/**
 * Clear all content in cells of a specific column.
 */
export function clearColumnContent(editor: YjsEditor, tableBlockId: string, colIndex: number) {
  const sharedRoot = getSharedRoot(editor);
  const operations: (() => void)[] = [];

  operations.push(() => {
    const tableBlock = getBlock(tableBlockId, sharedRoot);

    if (!tableBlock) return;

    const rowEntries = getChildEntriesOfType(sharedRoot, tableBlock, BlockType.SimpleTableRowBlock);

    const writes = new Map<YBlock, string>();

    for (const rowEntry of rowEntries) {
      const cellEntry = getChildEntriesOfType(sharedRoot, rowEntry.block, BlockType.SimpleTableCellBlock)[colIndex];

      if (cellEntry) writes.set(cellEntry.block, '');
    }

    writeTableValues(sharedRoot, [tableBlock], writes);
  });

  executeOperations(sharedRoot, operations, 'clearColumnContent');
}

// ============================================================================
// Reorder Operations
// ============================================================================

/**
 * Reorder a row from one index to another.
 */
export function reorderRow(editor: YjsEditor, tableBlockId: string, fromIndex: number, toIndex: number) {
  if (!canReorderTable(editor) || fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;

  const sharedRoot = getSharedRoot(editor);
  const operations: (() => void)[] = [];

  operations.push(() => {
    const tableBlock = getBlock(tableBlockId, sharedRoot);

    if (!tableBlock) return;

    const rowEntries = getChildEntriesOfType(sharedRoot, tableBlock, BlockType.SimpleTableRowBlock);

    if (fromIndex >= rowEntries.length || toIndex >= rowEntries.length) return;

    moveChild(sharedRoot, tableBlock, rowEntries, fromIndex, toIndex);

    liveMerges(sharedRoot, tableBlock);
    // Remap row attributes
    const data = getTableData(tableBlock);
    const newData = remapRowAttributes(data, 'reorder', fromIndex, toIndex);

    setTableData(tableBlock, newData);
  });

  executeOperations(sharedRoot, operations, 'reorderRow');
}

/**
 * Reorder a column from one index to another.
 */
export function reorderColumn(editor: YjsEditor, tableBlockId: string, fromIndex: number, toIndex: number) {
  if (!canReorderTable(editor) || fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;

  const sharedRoot = getSharedRoot(editor);
  const operations: (() => void)[] = [];

  operations.push(() => {
    const tableBlock = getBlock(tableBlockId, sharedRoot);

    if (!tableBlock) return;

    const rowEntries = getChildEntriesOfType(sharedRoot, tableBlock, BlockType.SimpleTableRowBlock);

    const cells = rowEntries.map(row => getChildEntriesOfType(sharedRoot, row.block, BlockType.SimpleTableCellBlock));

    if (cells.some(row => !row[fromIndex] || !row[toIndex])) return;
    rowEntries.forEach((row, i) => moveChild(sharedRoot, row.block, cells[i], fromIndex, toIndex));

    liveMerges(sharedRoot, tableBlock);
    // Remap column attributes
    const data = getTableData(tableBlock);
    const newData = remapColumnAttributes(data, 'reorder', fromIndex, toIndex);

    setTableData(tableBlock, newData);
  });

  executeOperations(sharedRoot, operations, 'reorderColumn');
}

// ============================================================================
// Table Style Operations
// ============================================================================

/**
 * Update the table's block data (column widths, colors, alignment, headers, etc.).
 */
export function updateTableData(editor: YjsEditor, tableBlockId: string, updates: Record<string, unknown>) {
  const sharedRoot = getSharedRoot(editor);
  const operations: (() => void)[] = [];

  operations.push(() => {
    const tableBlock = getBlock(tableBlockId, sharedRoot);

    if (!tableBlock) return;

    const data = getTableData(tableBlock);
    const newData = { ...data, ...updates };

    setTableData(tableBlock, newData);
  });

  executeOperations(sharedRoot, operations, 'updateTableData');
}

// ============================================================================
// Table Creation
// ============================================================================

/**
 * Create a new SimpleTable with given dimensions.
 * Returns the new table block's ID.
 */
export function createSimpleTable(
  editor: YjsEditor,
  parentBlockId: string,
  rows: number,
  cols: number,
  insertIndex?: number
): string | undefined {
  const sharedRoot = getSharedRoot(editor);
  let tableId: string | undefined;
  const operations: (() => void)[] = [];

  operations.push(() => {
    const parentBlock = getBlock(parentBlockId, sharedRoot);

    if (!parentBlock) return;

    const table = createContainerBlock(sharedRoot, BlockType.SimpleTableBlock);

    tableId = table.get(YjsEditorKey.block_id);

    for (let r = 0; r < rows; r++) {
      const row = createEmptyRow(sharedRoot, cols);

      updateBlockParent(sharedRoot, row, table, r);
    }

    const index = insertIndex ?? getChildrenArray(parentBlock.get(YjsEditorKey.block_children), sharedRoot)?.length ?? 0;

    updateBlockParent(sharedRoot, table, parentBlock, index);
  });

  executeOperations(sharedRoot, operations, 'createSimpleTable');

  return tableId;
}

type TableValue = string | Text[];

function hasText(value?: TableValue) {
  return typeof value === 'string' ? !!value : !!value?.some(leaf => leaf.text);
}

// Keep the cell identity and the original paragraph whenever possible. Removing
// table rows or cells for a text edit invalidates references and the grid shape.
function writeCell(root: YjsEditor['sharedRoot'], cell: YBlock, value: TableValue) {
  const children = getChildrenArray(cell.get(YjsEditorKey.block_children), root).toArray();
  const first = children.length ? getBlock(children[0], root) : undefined;
  let text = first && first.get(YjsEditorKey.block_type) === BlockType.Paragraph
    ? getText(first.get(YjsEditorKey.block_external_id), root) : undefined;

  for (const id of children.slice(text ? 1 : 0)) deleteBlock(root, id);
  // The lines below a paragraph can be nested in it.
  if (first && text) getChildBlocks(root, first).forEach(nested => deleteBlock(root, nested.get(YjsEditorKey.block_id)));
  if (!text) {
    const paragraph = createBlock(root, {ty: BlockType.Paragraph, data: {}});

    updateBlockParent(root, paragraph, cell, 0);
    text = getText(paragraph.get(YjsEditorKey.block_external_id), root);
  }

  if (text.length) text.delete(0, text.length);
  if (typeof value === 'string') {
    if (value) text.insert(0, value);
  } else {
    text.applyDelta(value.filter((leaf) => leaf.text).map(slateNodeToDeltaInsert));
  }
}

// Blank covered slots are padding. A nonempty write into one of them
// intentionally splits the rectangle, keeping the untouched cells in place.
function writeTableValues(
  root: YjsEditor['sharedRoot'], tables: Iterable<YBlock>, writes: Map<YBlock, TableValue>
) {
  for (const table of tables) {
    for (const { members } of liveMerges(root, table)) {
      const [anchor, ...covered] = members;
      const split = covered.some(({ block }) => hasText(writes.get(block)));

      if (split) {
        members.forEach(({ block }) => clearMerge(block));
        continue;
      }

      const replaceGroup = writes.has(anchor.block) && getTableData(anchor.block).merge_content === 'members';

      for (const { block } of covered) {
        if (replaceGroup) writes.set(block, '');
        else writes.delete(block);
      }
    }
  }

  writes.forEach((value, block) => writeCell(root, block, value));
}

/** Text for one cell of a merge replaces all of its content, unless only the `exact` cells may change. */
export function replaceTableCells(editor: YjsEditor, ids: string[], text: string, exact = false) {
  if (editor.readOnly) return;
  editor.flushLocalChanges();
  if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
  const root = editor.sharedRoot;
  const cells = ids.map(id => getBlock(id, root));

  if (cells.some(cell => cell?.get(YjsEditorKey.block_type) !== BlockType.SimpleTableCellBlock)) return;
  executeOperations(root, [() => {
    const tables = new Set<YBlock>();
    const writes = new Map<YBlock, string>();

    cells.forEach((cell, i) => {
      if (getTableData(cell).merge_id) {
        const row = getBlock(cell.get(YjsEditorKey.block_parent), root);
        const table = row && getBlock(row.get(YjsEditorKey.block_parent), root);

        if (table) tables.add(table);
      }

      writes.set(cell, i === 0 ? text : '');
    });
    if (!exact) return writeTableValues(root, tables, writes);
    // Cells that were not shown as merged stay separate when they become blank.
    tables.forEach((table) => liveMerges(root, table));
    writes.forEach((value, cell) => writeCell(root, cell, value));
  }], 'replaceTableCells');
}

/**
 * Removes the selected text of a merged cell and puts the caret where that text started. What remains of two members
 * is never joined. A paste passes the cells that it writes as `write`, so that both are one undo step.
 */
export function removeMergedText(editor: YjsEditor, write?: () => void): boolean {
  const { selection } = editor;
  const ranges = mergedTextRanges(editor);

  if (!selection || !ranges) return false;
  if (editor.readOnly) return true;
  // Pasted cells begin at the line where the selection starts, also when that line is empty.
  if (write && !ranges.some(({ anchor }) => Point.equals(anchor, Range.start(selection)))) {
    ranges.unshift(Editor.range(editor, Range.start(selection)));
  }

  // There is no line left when somebody else has emptied the selected ones.
  const first = ranges[0]?.anchor ?? Range.start(selection);
  const firstCell = Editor.above(editor, { at: first, match: isSimpleTableCellNode })?.[1] ?? [];

  editor.flushLocalChanges();
  if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
  const root = editor.sharedRoot;
  const operations: (() => void)[] = [];

  for (const range of ranges) {
    const [start, end] = Range.edges(range);
    const cell = Editor.above<Element>(editor, { at: start, match: isSimpleTableCellNode });

    if (!cell) continue;
    const [{ blockId }, path] = cell;
    const fromStart = Editor.isStart(editor, start, path);

    if (fromStart && Editor.isEnd(editor, end, path)) {
      operations.push(() => writeCell(root, getBlock(blockId as string, root), ''));
      continue;
    }

    // One end lies inside the cell. The rest of its block stays, and so do the parents of that block.
    const edge = fromStart ? end : start;
    const blocks = Editor.nodes<Element>(editor, {
      at: range,
      match: (node, at) => Element.isElement(node) && !!node.blockId && at.length > path.length,
    });

    for (const [block, at] of Array.from(blocks)) {
      const id = block.blockId as string;
      // Between a block and its caret is a text element, but not in an image.
      const isImage = Path.equals(at, Path.parent(edge.path));

      if (isImage || !Path.isAncestor(at, edge.path)) {
        operations.push(() => {
          const parent = getParent(id, root);

          // An empty line takes the place of an image where the selection starts, so that the caret has a line.
          if (parent && isImage && !fromStart) {
            const line = createBlock(root, { ty: BlockType.Paragraph, data: {} });

            updateBlockParent(root, line, parent, getBlockIndex(id, root));
          }

          deleteBlock(root, id);
        });
        continue;
      }

      const text = block.children[0];
      const selected = Element.isElement(text) && text.textId &&
        Range.intersection(range, Editor.range(editor, [...at, 0]));

      if (!selected || Range.isCollapsed(selected)) continue;
      if (text.textId === id) promoteLegacyText(root, id, block.data as BlockData);
      operations.push(() => deleteSlateRangeInBlock(root, editor, block, selected));
    }
  }

  if (write) operations.push(write);
  executeOperations(root, operations, 'removeMergedText');
  // Nothing is left behind the start of the selection in its line. Somebody else can have emptied that line before.
  Transforms.select(editor, Point.equals(first, Range.start(selection))
    ? Editor.end(editor, firstCell) : Editor.start(editor, firstCell));
  return true;
}

/**
 * Where values go that are pasted while a merged cell is edited. They are counted from its first cell, also when the
 * caret is in another line. The text of the covered cells looks like text of the same cell: when a value would replace
 * it, the values go to the cells that are shown next to the merged cell. Blank values do not count, a spreadsheet writes
 * them for the covered cells of its own merges. An undefined value leaves its cell as it is.
 */
function aroundMergedText(root: YjsEditor['sharedRoot'], table: YBlock, edited: YBlock, values: TableValue[][]) {
  const merge = inspectMerges(root, table).valid.find(({ members }) => members.some(({ block }) => block === edited));

  if (!merge) return;
  const { members: [anchor, ...covered], rows, columns } = merge;
  const hasCoveredText = anchor.block !== edited || covered.some(({ block }) => !emptyMember(root, block));
  const hitsMerge = values.slice(0, rows).some((row, r) =>
    row.slice(0, columns).some((value, c) => r + c > 0 && hasText(value)));
  let grid: (TableValue | undefined)[][] = values;

  if (hasCoveredText && hitsMerge) {
    const [first, ...below] = values.map(([value, ...others]) => [value, ...Array<undefined>(columns - 1), ...others]);

    grid = [first, ...Array.from({ length: rows - 1 }, () => []), ...below];
  }

  return { top: anchor.row, left: anchor.column, grid };
}

function insertValueAtCaret(editor: YjsEditor, value: TableValue) {
  if (typeof value === 'string') return editor.insertText(value);
  // Slate finds no place for the value when it removes selected text that goes over several lines of the cell.
  if (editor.selection && Range.isExpanded(editor.selection)) Transforms.delete(editor);
  if (value.length) Transforms.insertNodes(editor, value, { select: true });
}

export function pasteTableCells(
  editor: YjsEditor,
  cellId: string,
  values: TableValue[][],
  replaceFirst: boolean
): boolean | 'too-large' {
  if (editor.readOnly || !values.length) return false;
  // Multiple HTML tables become one rectangle. Check the combined grid and
  // the extra cells needed to extend every destination row before writing.
  const pastedWidth = values.reduce((max, cells) => Math.max(max, cells.length), 0);

  if (exceedsTablePasteLimit(pastedWidth, values.length)) return 'too-large';
  editor.flushLocalChanges();
  const root = editor.sharedRoot;
  const cell = getBlock(cellId, root);
  const row = cell && getBlock(cell.get(YjsEditorKey.block_parent), root);
  const tableId = row?.get(YjsEditorKey.block_parent);
  const table = tableId && getBlock(tableId, root);

  if (!table || table.get(YjsEditorKey.block_type) !== BlockType.SimpleTableBlock) return false;
  const rows = getChildEntriesOfType(root, table, BlockType.SimpleTableRowBlock);
  // Cells that replace a selection of several lines are counted from the line where it starts.
  const around = replaceFirst || mergedTextRanges(editor) ? undefined : aroundMergedText(root, table, cell, values);
  const { top, left, grid } = around ?? {
    top: rows.findIndex(entry => entry.block === row),
    left: getChildEntriesOfType(root, row, BlockType.SimpleTableCellBlock).findIndex(entry => entry.id === cellId),
    grid: values,
  };

  if (top < 0 || left < 0) return false;
  const width = grid.reduce((max, cells) => Math.max(max, left + cells.length), getColumnCount(root, table));
  const height = Math.max(rows.length, top + grid.length);

  if (exceedsTablePasteLimit(width, height)) {
    // An existing oversized grid can still accept a small edit in place.
    // Padding shorter rows also counts as growth, even if the first row fits.
    const needsPadding = ({ block }: IndexedTableChild) =>
      getChildEntriesOfType(root, block, BlockType.SimpleTableCellBlock).length < width;

    if (height > rows.length || rows.some(needsPadding)) return 'too-large';
  }

  // Grow and fill in one transaction so replicas and Undo see a complete rectangle.
  const write = () => {
    const targets = rows.map(entry => entry.block);
    const writes = new Map<YBlock, TableValue>();

    while (targets.length < top + grid.length) {
      const added = createEmptyRow(root, width);

      updateBlockParent(root, added, table, getChildrenArray(table.get(YjsEditorKey.block_children), root).length);
      targets.push(added);
    }

    targets.forEach((target, r) => {
      const cells = getChildEntriesOfType(root, target, BlockType.SimpleTableCellBlock).map(entry => entry.block);

      while (cells.length < width) {
        const added = createEmptyCell(root);

        updateBlockParent(root, added, target, getChildrenArray(target.get(YjsEditorKey.block_children), root).length);
        cells.push(added);
      }

      grid[r - top]?.forEach((value, c) => {
        if (value !== undefined && (r !== top || c !== 0 || replaceFirst)) writes.set(cells[left + c], value);
      });
    });
    writeTableValues(root, [table], writes);
  };

  if (replaceFirst || !removeMergedText(editor, write)) {
    if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
    executeOperations(root, [write], 'pasteTableCells');
  }

  // A normal paste into an editing cell inserts at its caret.
  if (!replaceFirst) {
    insertValueAtCaret(editor, values[0][0]);
    editor.flushLocalChanges();
  }

  if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
  return true;
}

// Only move the child ID in the parent array. Keep cell IDs, nested blocks and Y.Text intact.
function moveChild(
  root: YjsEditor['sharedRoot'],
  parent: YBlock,
  entries: IndexedTableChild[],
  from: number,
  to: number
) {
  const children = getChildrenArray(parent.get(YjsEditorKey.block_children), root);
  const source = entries[from];

  children.delete(source.rawIndex, 1);
  children.insert(entries[to].rawIndex, [source.id]);
}

export function resizeTableGrid(editor: YjsEditor, id: string, height: number, width: number) {
  if (editor.readOnly || !Number.isInteger(height) || !Number.isInteger(width) || height < 1 || width < 1) return;
  editor.flushLocalChanges();
  const root = editor.sharedRoot;
  const table = getBlock(id, root);

  if (table?.get(YjsEditorKey.block_type) !== BlockType.SimpleTableBlock) return;
  const rows = getChildEntriesOfType(root, table, BlockType.SimpleTableRowBlock);
  const cells = rows.map((row) => getChildEntriesOfType(root, row.block, BlockType.SimpleTableCellBlock));
  const count = cells[0]?.length;

  if (!count || cells.some((row) => row.length !== count)) return;
  // Recheck the live document on release, including non-text embeds and whitespace.
  for (const [r, row] of cells.entries()) {
    for (const [c, cell] of row.entries()) {
      if (r < height && c < width) continue;
      const children = getChildrenArray(cell.block.get(YjsEditorKey.block_children), root);
      const paragraph = children.length === 1 && getBlock(children.get(0), root);

      if (
        !paragraph ||
        paragraph.get(YjsEditorKey.block_type) !== BlockType.Paragraph ||
        getChildrenArray(paragraph.get(YjsEditorKey.block_children), root).length ||
        getText(paragraph.get(YjsEditorKey.block_external_id), root)?.length !== 0
      )
        return;
    }
  }

  executeOperations(
    root,
    [
      () => {
        let data = getTableData(table);

        for (const { members, rows: h, columns: w } of liveMerges(root, table)) {
          const first = members[0];
          const remainingRows = Math.min(h, height - first.row);
          const remainingCols = Math.min(w, width - first.column);

          if (remainingRows > 0 && remainingCols > 0 && (remainingRows !== h || remainingCols !== w)) {
            setSpan(first.block, remainingRows, remainingCols);
          }
        }

        for (let r = rows.length - 1; r >= height; r--) {
          deleteBlock(root, rows[r].id);
          data = remapRowAttributes(data, 'delete', r);
        }

        for (let c = count - 1; c >= width; c--) {
          for (const row of cells.slice(0, height)) deleteBlock(root, row[c].id);
          data = remapColumnAttributes(data, 'delete', c);
        }

        for (const row of rows.slice(0, height)) {
          for (let c = count; c < width; c++) {
            updateBlockParent(
              root,
              createEmptyCell(root),
              row.block,
              getChildrenArray(row.block.get(YjsEditorKey.block_children), root).length
            );
          }
        }

        for (let r = rows.length; r < height; r++) {
          updateBlockParent(
            root,
            createEmptyRow(root, width),
            table,
            getChildrenArray(table.get(YjsEditorKey.block_children), root).length
          );
        }

        if (height < rows.length || width < count) setTableData(table, data);
      },
    ],
    'resizeTableGrid'
  );
}

// Save the ordinary Flutter axis map and resolve only conflicting intersections.
// A second table-level index map would drift when Flutter reorders rows or columns.
export function alignTableAxis(
  editor: YjsEditor,
  id: string,
  axis: 'row' | 'column',
  index: number,
  align: TableAlignType
) {
  if (editor.readOnly) return;
  const root = editor.sharedRoot;
  const table = getBlock(id, root);

  if (table?.get(YjsEditorKey.block_type) !== BlockType.SimpleTableBlock) return;
  const rows = getChildEntriesOfType(root, table, BlockType.SimpleTableRowBlock);
  const data = getTableData(table) as SimpleTableData;
  const key = axis === 'row' ? 'row_aligns' : 'column_aligns';
  const value = align.toLowerCase();

  if (index < 0 || index >= (axis === 'row' ? rows.length : getColumnCount(root, table))) return;
  executeOperations(
    root,
    [
      () => {
        setTableData(table, { ...data, [key]: { ...data[key], [index]: value } });
        rows.forEach((row, r) => {
          if (axis === 'row' && r !== index) return;
          const cells = getChildEntriesOfType(root, row.block, BlockType.SimpleTableCellBlock);

          cells.forEach(({ block }, c) => {
            if (axis === 'column' && c !== index) return;
            const cell = getTableData(block);
            const stored = axis === 'row' ? data.column_aligns?.[c] : data.row_aligns?.[r];
            const other = typeof stored === 'string' ? stored.toLowerCase() : undefined;
            const conflict = other && other !== value;
            const rowOverride = axis === 'row' && conflict ? value + '/' + other : undefined;
            // Flutter used 'left' as the default, so an explicit choice needs a tie-breaker.
            const columnOverride = axis === 'column' && value === 'left' && conflict ? other + '/' + value : undefined;

            if (cell.row_align_override !== rowOverride || cell.column_align_override !== columnOverride) {
              setTableData(block, { ...cell, row_align_override: rowOverride, column_align_override: columnOverride });
            }
          });
        });
      },
    ],
    'alignTableAxis'
  );
}

// Only the layout is shared. Keeping every paragraph and Y.Text in its own
// cell lets an older or offline peer delete an axis without deleting the
// values on the other axis. Two simultaneous merges cannot duplicate text.
export function mergeTableCells(editor: YjsEditor, tableId: string, ids: string[][]): boolean {
  if (editor.readOnly || !YjsEditor.connected(editor)) return false;
  editor.flushLocalChanges();
  const root = editor.sharedRoot;
  const table = getBlock(tableId, root);

  if (!table || table.get(YjsEditorKey.block_type) !== BlockType.SimpleTableBlock) return false;
  const grid = getChildEntriesOfType(root, table, BlockType.SimpleTableRowBlock)
    .map(row => getChildEntriesOfType(root, row.block, BlockType.SimpleTableCellBlock).map(cell => cell.id));
  const { valid, stale } = inspectMerges(root, table);
  const merged = new Set(valid.flatMap(({ members }) => members.map(({ block }) => block.get(YjsEditorKey.block_id))));

  if (!canMergeTableCells(grid, merged, ids)) return false;
  const cells = ids.flat().map(id => getBlock(id, root));
  const group = generateBlockId();
  const anchor = cells[0];

  if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
  executeOperations(root, [() => {
    stale.forEach(clearMerge);
    setTableData(anchor, {
      ...getTableData(anchor),
      merge_id: group,
      merge_content: 'members',
      row_span: ids.length,
      column_span: ids[0].length,
    });
    for (const cell of cells.slice(1)) {
      setTableData(cell, { ...getTableData(cell), merge_id: group });
    }
  }], 'mergeTableCells');
  if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
  return true;
}

export function unmergeTableCells(editor: YjsEditor, tableId: string, cellId: string): boolean {
  if (editor.readOnly || !YjsEditor.connected(editor)) return false;
  editor.flushLocalChanges();
  const root = editor.sharedRoot;
  const table = getBlock(tableId, root);

  if (!table || table.get(YjsEditorKey.block_type) !== BlockType.SimpleTableBlock) return false;
  const cells = getChildEntriesOfType(root, table, BlockType.SimpleTableRowBlock)
    .flatMap(row => getChildEntriesOfType(root, row.block, BlockType.SimpleTableCellBlock));
  const target = cells.find(cell => cell.id === cellId);
  const group = target && getTableData(target.block).merge_id;

  if (typeof group !== 'string' || !group) return false;
  if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
  executeOperations(root, [() => {
    for (const cell of cells) {
      if (getTableData(cell.block).merge_id === group) clearMerge(cell.block);
    }
  }], 'unmergeTableCells');
  if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
  return true;
}
