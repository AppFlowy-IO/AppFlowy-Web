import { v4 as uuid } from 'uuid';

import { isRuleConflict, ruleApi } from '@/application/services/js-services/http/automation-api';
import { configuredServerUrl } from '@/utils/server-info';

type ManualRun = {
  viewer: string;
  workspace: string;
  database: string;
  rule: string;
  revision: number;
  row: string;
  rowScope?: string;
};

// The editor can unmount before Cloud answers. Share the pending POST and keep
// only its id after a lost response, so reopening cannot enqueue a second run.
const pending = new Map<string, Promise<string>>();
const unresolved = new Map<string, { id: string; failedAt: number }>();

export function runManual({ viewer, workspace, database, rule, revision, row, rowScope }: ManualRun) {
  const key = JSON.stringify([configuredServerUrl(), viewer, workspace, database, rule, revision, row, rowScope]);
  const active = pending.get(key);

  if (active) return active;
  const cutoff = Date.now() - 60 * 60 * 1000;

  for (const [scope, attempt] of unresolved) {
    if (attempt.failedAt < cutoff) unresolved.delete(scope);
  }

  const id = unresolved.get(key)?.id || uuid();
  const scope: [] | [string] = rowScope ? [rowScope] : [];

  unresolved.delete(key);
  const result = ruleApi
    .run(workspace, database, rule, revision, row, id, ...scope)
    .catch((error) => {
      if (!isRuleConflict(error)) {
        if (unresolved.size >= 128) unresolved.delete(unresolved.keys().next().value);
        unresolved.set(key, { id, failedAt: Date.now() });
      }

      throw error;
    })
    .finally(() => pending.delete(key));

  pending.set(key, result);
  return result;
}
