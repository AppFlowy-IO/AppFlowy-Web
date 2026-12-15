import { createContext, type Dispatch, type SetStateAction, useContext, useEffect } from 'react';

import type { RuleAction } from '@/application/services/js-services/http/automation-api';

/** Share the labels already resolved by each action editor with the visible consent footer. */
export const BulkTargets = createContext<Dispatch<SetStateAction<Map<RuleAction, string>>> | undefined>(undefined);

export const PendingRuleFields = createContext<Dispatch<SetStateAction<number>> | undefined>(undefined);

/** A local draft must be applied or discarded before its enclosing rule can be saved. */
export function usePendingRuleField(pending: boolean) {
  const update = useContext(PendingRuleFields);

  useEffect(() => {
    if (!pending || !update) return;
    update((count) => count + 1);
    return () => update((count) => count - 1);
  }, [pending, update]);
}
