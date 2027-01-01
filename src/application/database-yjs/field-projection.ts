import { createContext, useContext } from 'react';

import type { Column } from './selector';

/** A host's local field selection. Saved filters and the Yjs schema keep their original identities. */
export function projectDatabaseFields(columns: Column[]) {
  const names = new Map(columns.map((column) => [column.fieldId, column.fieldName]));

  return { columns, names, ids: new Set(names.keys()) };
}

export const DatabaseFieldProjectionContext = createContext<ReturnType<typeof projectDatabaseFields> | undefined>(
  undefined
);

export function useProjectedFieldName(id?: string) {
  return useContext(DatabaseFieldProjectionContext)?.names.get(id ?? '');
}
