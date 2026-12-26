import { createContext, useContext } from 'react';

import { SimpleTableNode } from '@/components/editor/editor.type';

import type { TableSpan } from './SimpleTable.merge';

export interface SimpleTableCellPosition {
  row: number;
  col: number;
}

export type TableInteraction = 'drag' | null | {
  axis: 'cell' | 'row' | 'column';
  table: SimpleTableNode;
  index: number;
  column?: number;
  range?: string[][];
};

export interface SimpleTableContextValue {
  tableNode: SimpleTableNode;
  spans?: ReadonlyMap<string, TableSpan>;
  highlights?: Map<string, string>;
  cellPositionById: Map<string, SimpleTableCellPosition>;
  rowCount: number;
  columnCount: number;
  readOnly: boolean;
  setHoveringCell: (cell: { row: number; col: number } | null) => void;
  interaction: TableInteraction;
  setInteraction: React.Dispatch<React.SetStateAction<TableInteraction>>;
}

export const SimpleTableContext = createContext<SimpleTableContextValue | null>(null);

export function useSimpleTableContext() {
  return useContext(SimpleTableContext);
}
