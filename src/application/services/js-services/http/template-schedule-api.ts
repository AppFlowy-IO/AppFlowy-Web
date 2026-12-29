import type { AtomicCreationOwner } from '@/application/atomic-creation/owner';

import { atomicRead, ownedRequestConfig } from './atomic-creation-api';
import { APIResponse, executeAPIRequest, getAxios } from './core';

export async function templateScheduleRequest(
  owner: AtomicCreationOwner,
  databaseId: string,
  templateId: string,
  signal: AbortSignal,
  change?: { view_id: string; settings: string }
): Promise<string> {
  const path =
    '/api/workspace/' +
    encodeURIComponent(owner.workspaceId) +
    '/v2/database/' +
    encodeURIComponent(databaseId) +
    '/row-template/' +
    encodeURIComponent(templateId) +
    '/schedule';

  owner.assertCurrent();
  const result =
    change === undefined
      ? await atomicRead<string>(owner, path, undefined, signal)
      : await executeAPIRequest<string>(
          () => getAxios()?.put<APIResponse<string>>(path, change, ownedRequestConfig(owner, signal)),
          { suppressResponseDataLogging: true }
        );

  owner.assertCurrent();
  if (typeof result !== 'string') throw new Error('Invalid template schedule response');
  return result;
}
