import { createContext } from 'react';

export interface RowPeekActions {
  previous?: () => void;
  next?: () => void;
}

// A host spanning several databases owns the order of its own rows. A nested
// row outside that order keeps the navigation supplied by its database.
export interface RowPeekOrder {
  actions(rowId: string): RowPeekActions | undefined;
}

export const RowPeekOrderContext = createContext<RowPeekOrder | undefined>(undefined);
