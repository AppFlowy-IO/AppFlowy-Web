import { Element, Node as SlateNode, Text } from 'slate';

import { BlockType, YjsEditorKey } from '@/application/types';

const TABLE_BLOCK_TYPES = new Set<string>([
  BlockType.SimpleTableBlock,
  BlockType.SimpleTableRowBlock,
  BlockType.SimpleTableCellBlock,
]);

export function containsSimpleTableBlocks(nodes: SlateNode[]): boolean {
  return nodes.some(containsSimpleTableBlock);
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

  for (const row of table.children) {
    if (!Element.isElement(row) || row.type !== BlockType.SimpleTableRowBlock) continue;

    const cells = extractCellsFromRow(row);

    if (cells.length > 0) rows.push(cells);
  }

  return rows;
}

function extractCellsFromRow(row: Element): string[] {
  const cells: string[] = [];

  for (const cell of row.children) {
    if (!Element.isElement(cell) || cell.type !== BlockType.SimpleTableCellBlock) continue;

    cells.push(SlateNode.string(cell));
  }

  return cells;
}

// A paste into an existing grid transfers text runs only. Keep cell layout,
// axis settings and block identities owned by the destination.
export function tableTextRuns(nodes: SlateNode[]): Text[][][] | undefined {
  if (nodes.length !== 1) return;
  const [table] = nodes;

  if (!Element.isElement(table) || table.type !== BlockType.SimpleTableBlock) return;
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

      for (const block of cell.children) {
        if (!Element.isElement(block)) return;
        if (block.type === YjsEditorKey.text) continue;
        // Let the portable HTML reader handle nested lists and non-text blocks.
        if (block.type !== BlockType.Paragraph ||
            !block.children.every(child => Element.isElement(child) && child.type === YjsEditorKey.text)) return;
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
