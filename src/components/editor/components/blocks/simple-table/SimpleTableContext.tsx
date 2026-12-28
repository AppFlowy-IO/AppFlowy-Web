import { createContext, useContext } from 'react';

import { SimpleTableNode } from '@/components/editor/editor.type';

import type { TableSpan } from './SimpleTable.merge';

// A table can be mounted in multiple editors or previews. Keep the portal
// targets local to this instance, notifying only the member whose slot changed.
export function createMemberHosts() {
  const hosts = new Map<string, HTMLDivElement>();
  const listeners = new Map<string, () => void>();

  return {
    get: (id: string) => hosts.get(id) ?? null,
    set(id: string, host: HTMLDivElement | null) {
      if (host) hosts.set(id, host);
      else hosts.delete(id);
      listeners.get(id)?.();
    },
    subscribe(id: string, listener: () => void) {
      listeners.set(id, listener);
      return () => { listeners.delete(id); };
    },
  };
}

export type MemberHosts = ReturnType<typeof createMemberHosts>;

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
  memberHosts?: MemberHosts;
  activeBlankMember?: string;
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

/** What rows and cells read. The table node is not a part of it, because that is a new object after every letter. */
export interface SimpleTableCellContextValue
  extends Omit<SimpleTableContextValue, 'tableNode' | 'rowCount' | 'columnCount' | 'setInteraction'> {
  tableId: string;
  data: SimpleTableNode['data'];
}

export const SimpleTableCellContext = createContext<SimpleTableCellContextValue | null>(null);

export function useSimpleTableCellContext() {
  return useContext(SimpleTableCellContext);
}
