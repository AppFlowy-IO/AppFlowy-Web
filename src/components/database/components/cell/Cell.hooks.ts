import { useMemo, useRef } from 'react';

import { getTypeOptions } from '@/application/database-yjs';
import { useFieldSelector } from '@/application/database-yjs/selector';

export function useFieldTypeOption (fieldId: string) {
  const { field, clock } = useFieldSelector(fieldId);

  return useMemo(() => {
    return getTypeOptions(field);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field, clock]);
}

/**
 * Whether an open cell came back with its row, for example when the user scrolls. Its editor gets the focus again, but
 * must leave the page where it is. A cell that the user opens has been there before.
 */
export function useCameBackOpen(editing?: boolean) {
  const cameBack = useRef(Boolean(editing));

  if (!editing) cameBack.current = false;
  return cameBack.current;
}
