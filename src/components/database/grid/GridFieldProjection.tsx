import { type ReactNode, useMemo } from 'react';

import { FieldVisibility } from '@/application/database-yjs/database.type';
import { DatabaseFieldProjectionContext, projectDatabaseFields } from '@/application/database-yjs/field-projection';
import { type Column, useFieldsSelector } from '@/application/database-yjs/selector';

const allVisibilities = [FieldVisibility.AlwaysShown, FieldVisibility.HideWhenEmpty, FieldVisibility.AlwaysHidden];

// Select once above the toolbar, grouping and row search so all three use the same IDs as the cells.
export function GridFieldProjection({ select, children }: { select: (fields: Column[]) => Column[]; children: ReactNode }) {
  const fields = useFieldsSelector(allVisibilities);
  const projection = useMemo(() => projectDatabaseFields(select(fields)), [fields, select]);

  return <DatabaseFieldProjectionContext.Provider value={projection}>{children}</DatabaseFieldProjectionContext.Provider>;
}
