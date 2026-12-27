import { ReactEditor } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { BlockType } from '@/application/types';

import { MIN_WIDTH } from './const';

type Edges = [start: number, end: number];

export function rowEdges(table: HTMLTableElement): Edges[] {
  return Array.from(table.rows, (row) => {
    const { top, bottom } = row.getBoundingClientRect();

    return [top, bottom];
  });
}

/** A merged cell covers several columns, and Safari does not measure a <col>. So divide the table by the column widths. */
export function columnEdges(table: HTMLTableElement): Edges[] {
  const { left, width } = table.getBoundingClientRect();
  const widths = Array.from(table.querySelectorAll('col'), (col) => parseFloat(col.style.width));
  const scale = width / widths.reduce((sum, value) => sum + value, 0);
  let end = left;

  return widths.map((value) => {
    const start = end;

    end += value * scale;
    return [start, end];
  });
}

export function resizeSimpleTable(editor: YjsEditor, blockId: string, mode: 'page' | 'even') {
  if (editor.readOnly) return;
  const entry = findSlateEntryByBlockId(editor, blockId);

  if (!entry || entry[0].type !== BlockType.SimpleTableBlock) return;
  const root = ReactEditor.toDOMNode(editor, entry[0]);
  const table = root.querySelector('table');
  const container = root.querySelector('.simple-table-scroll-container');
  const count = table?.querySelectorAll('tr:first-child > td').length ?? 0;
  const width = mode === 'page' ? container?.clientWidth : table?.getBoundingClientRect().width;

  if (!width || !count) return;
  const columnWidth = Math.max(MIN_WIDTH, Math.floor(width / count));
  const remainder = Math.max(0, Math.floor(width) - count * columnWidth);
  const columnWidths = Object.fromEntries(
    Array.from({ length: count }, (_, index) => [index, columnWidth + (index < remainder ? 1 : 0)])
  );

  CustomEditor.updateTableData(editor, blockId, { column_widths: columnWidths });
}
