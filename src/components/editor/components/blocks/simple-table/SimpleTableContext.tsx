import { createContext, useContext } from 'react';

import { SimpleTableNode } from '@/components/editor/editor.type';

export interface SimpleTableCellPosition {
  row: number;
  col: number;
}

export type TableInteraction = 'cell' | 'row' | 'column' | 'drag' | null;

export interface SimpleTableContextValue {
  tableNode: SimpleTableNode;
  highlights?: Map<string, string>;
  cellPositionById: Map<string, SimpleTableCellPosition>;
  rowCount: number;
  columnCount: number;
  isHoveringTable: boolean;
  hoveringCell: { row: number; col: number } | null;
  readOnly: boolean;
  setHoveringCell: (cell: { row: number; col: number } | null) => void;
  interaction: TableInteraction;
  setInteraction: React.Dispatch<React.SetStateAction<TableInteraction>>;
}

export const SimpleTableContext = createContext<SimpleTableContextValue | null>(null);

export function useSimpleTableContext() {
  return useContext(SimpleTableContext);
}
