import { Element, Node as SlateNode, Text } from 'slate';

import { BlockType, YjsEditorKey } from '@/application/types';
import { isSimpleTableCellNode, isSimpleTableRowNode } from '@/components/editor/components/blocks/simple-table/simple-table.utils';
import { mergedTableCells } from '@/components/editor/components/blocks/simple-table/SimpleTable.merge';
import type { SimpleTableNode } from '@/components/editor/editor.type';

const TABLE_BLOCK_TYPES = new Set<string>([
  BlockType.SimpleTableBlock,
  BlockType.SimpleTableRowBlock,
  BlockType.SimpleTableCellBlock,
]);

export function containsSimpleTableBlocks(nodes: SlateNode[]): boolean {
  return nodes.some(containsSimpleTableBlock);
}

/** A tab separates two cells, but not in text that was copied in this app, like code. */
export function hasTabSeparatedCells(text: string, copied?: SlateNode[]) {
  return text.includes('\t') && (!copied || containsSimpleTableBlocks(copied));
}

export function extractTSVFromTableFragment(nodes: SlateNode[]): string | null {
  const rows: string[][] = [];

  for (const node of nodes) {
    if (!Element.isElement(node)) continue;

    if (node.type === BlockType.SimpleTableBlock) {
      rows.push(...extractRowsFromTable(node));
    } else if (node.type === BlockType.SimpleTableRowBlock) {
      const row = extractCellsFromRow(node);

      if (row.length > 0) rows.push(row);
    } else if (node.type === BlockType.SimpleTableCellBlock) {
      rows.push([SlateNode.string(node)]);
    } else {
      rows.push([SlateNode.string(node)]);
    }
  }

  return rows.length > 0 ? rows.map((row) => row.join('\t')).join('\n') : null;
}

function containsSimpleTableBlock(node: SlateNode): boolean {
  if (!Element.isElement(node)) return false;
  if (TABLE_BLOCK_TYPES.has(node.type as string)) return true;

  return node.children.some(containsSimpleTableBlock);
}

function extractRowsFromTable(table: Element): string[][] {
  const rows: string[][] = [];
  const merged = mergedClipboardBlocks(table);

  for (const row of table.children) {
    if (!Element.isElement(row) || row.type !== BlockType.SimpleTableRowBlock) continue;

    const cells = extractCellsFromRow(row, merged);

    if (cells.length > 0) rows.push(cells);
  }

  return rows;
}

function extractCellsFromRow(row: Element, merged?: Map<Element, Element['children']>): string[] {
  const cells: string[] = [];

  for (const cell of row.children) {
    if (!Element.isElement(cell) || cell.type !== BlockType.SimpleTableCellBlock) continue;

    const blocks = merged?.get(cell);

    const value = blocks
      ?.filter(child => !Element.isElement(child) || child.type !== YjsEditorKey.text)
      .map(SlateNode.string)
      .join('\n');

    cells.push(value ?? SlateNode.string(cell));
  }

  return cells;
}

// Desktop fragments omit block IDs, and IDs supplied by the clipboard need
// not be unique. Validate spans using temporary keys without rewriting the
// native fragment that a paste outside an existing grid will insert.
function mergedClipboardBlocks(table: Element) {
  const result = new Map<Element, Element['children']>();

  if (!table.children.some(row => isSimpleTableRowNode(row) && row.children.some(
    cell => isSimpleTableCellNode(cell) && cell.data?.merge_content === 'members'
  ))) return result;

  const members = new Map<string, Element>();
  const children = table.children.map(row => {
    if (!isSimpleTableRowNode(row)) return row;
    const cells = row.children.map(cell => {
      if (!isSimpleTableCellNode(cell) || !cell.data?.merge_id) return cell;
      const blockId = String(members.size);

      members.set(blockId, cell);
      return { ...cell, blockId };
    });

    return { ...row, children: cells };
  });
  const spans = mergedTableCells({ ...table, children } as SimpleTableNode);

  for (const [id, cell] of members) {
    const span = spans.get(id);

    if (!span?.visibleMembers) continue;
    result.set(cell, span.anchor === id ? span.visibleMembers.flatMap(key => members.get(key)?.children ?? []) : []);
  }

  return result;
}

// A paste into an existing grid transfers text runs only. Keep cell layout,
// axis settings and block identities owned by the destination.
export function tableTextRuns(nodes: SlateNode[]): Text[][][] | undefined {
  if (nodes.length !== 1) return;
  const [table] = nodes;

  if (!Element.isElement(table) || table.type !== BlockType.SimpleTableBlock) return;
  const merged = mergedClipboardBlocks(table);
  const result: Text[][][] = [];

  for (const row of table.children) {
    if (!Element.isElement(row)) return;
    if (row.type === YjsEditorKey.text) continue;
    if (row.type !== BlockType.SimpleTableRowBlock) return;
    const cells: Text[][] = [];

    for (const cell of row.children) {
      if (!Element.isElement(cell)) return;
      if (cell.type === YjsEditorKey.text) continue;
      if (cell.type !== BlockType.SimpleTableCellBlock) return;
      const runs: Text[] = [];
      let first = true;

      for (const block of merged.get(cell) ?? cell.children) {
        if (!Element.isElement(block)) return;
        if (block.type === YjsEditorKey.text) continue;
        // Let the portable HTML reader handle nested lists and non-text blocks.
        // Legacy inline deltas can have an empty Slate leaf after the text wrapper.
        if (block.type !== BlockType.Paragraph || !block.children.every(child =>
          Element.isElement(child) ? child.type === YjsEditorKey.text : child.text === ''
        )) return;
        if (!first) runs.push({ text: '\n' });
        first = false;
        for (const [leaf] of SlateNode.texts(block)) {
          if (leaf.text) runs.push(leaf);
        }
      }

      cells.push(runs);
    }

    if (!cells.length || (result.length && cells.length !== result[0].length)) return;
    result.push(cells);
  }

  return result.length ? result : undefined;
}
