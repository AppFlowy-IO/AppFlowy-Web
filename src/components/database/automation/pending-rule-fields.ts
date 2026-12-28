import { createContext, type Dispatch, type SetStateAction, useContext, useEffect } from 'react';

import type { RuleAction } from '@/application/services/js-services/http/automation-api';

/**
 * Share the labels already resolved by each action editor with the visible consent footer. A label is
 * empty if the target database has no such property, option or linked rows as the action names.
 */
export const BulkTargets = createContext<Dispatch<SetStateAction<Map<RuleAction, string>>> | undefined>(undefined);

export const PendingRuleFields = createContext<Dispatch<SetStateAction<number>> | undefined>(undefined);

/**
 * A local draft must be applied or discarded before its enclosing rule can be saved. The footer leads to the element
 * of the draft that has the attribute `data-unfinished`.
 */
export function usePendingRuleField(pending: boolean) {
  const update = useContext(PendingRuleFields);

  useEffect(() => {
    if (!pending || !update) return;
    update((count) => count + 1);
    return () => update((count) => count - 1);
  }, [pending, update]);
}
