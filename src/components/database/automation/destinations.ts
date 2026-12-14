import { ruleApi } from '@/application/services/js-services/http/automation-api';

/** Fail the lookup as a whole on a repeated cursor. An incomplete list can hide a saved target. */
export async function collectDestinations<T>(
  signal: AbortSignal,
  read: (cursor?: string) => Promise<{ items: T[]; next_cursor?: string }>
) {
  const seen = new Set<string>();
  const items: T[] = [];
  let cursor: string | undefined;

  while (!signal.aborted) {
    const page = await read(cursor);

    items.push(...page.items);
    cursor = page.next_cursor;
    if (!cursor) break;
    if (seen.has(cursor)) throw new Error('Repeated destination cursor');
    seen.add(cursor);
  }

  return items;
}

export async function activeWebhooks(workspace: string, signal: AbortSignal) {
  const endpoints = await collectDestinations(signal, (cursor) => ruleApi.webhooks(workspace, cursor, signal));

  return endpoints.filter((endpoint) => !endpoint.disabled);
}
