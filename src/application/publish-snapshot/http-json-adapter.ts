import { APIResponse, executeAPIRequest, getAxios } from '@/application/services/js-services/http/core';
import { quoteRowAuthors } from '@/application/user-uid';

import {
  createJsonPublishSnapshotDataSource,
  JsonPublishSnapshotDataSource,
  type FetchPublishedPageSnapshot,
} from './json-api-adapter';
import type { PublishedPageSnapshotPayload } from './types';

export function getPublishedPageSnapshotEndpoint(namespace: string, publishName: string): string {
  return `/api/workspace/v2/published/${encodeURIComponent(namespace)}/${encodeURIComponent(publishName)}/snapshot`;
}

/** Like the default of axios, except that the authors of rows keep all digits of their ids. */
function parseSnapshotResponse(data: unknown): unknown {
  if (typeof data !== 'string') return data;

  try {
    return JSON.parse(quoteRowAuthors(data));
  } catch {
    // The page of a proxy, for example. The status tells what is wrong.
    return data;
  }
}

export async function fetchPublishedPageSnapshot(
  namespace: string,
  publishName: string
): Promise<PublishedPageSnapshotPayload> {
  const url = getPublishedPageSnapshotEndpoint(namespace, publishName);

  return executeAPIRequest<PublishedPageSnapshotPayload>(() =>
    getAxios()?.get<APIResponse<PublishedPageSnapshotPayload>>(url, { transformResponse: [parseSnapshotResponse] })
  );
}

export function createHttpJsonPublishSnapshotDataSource(
  fetchPage: FetchPublishedPageSnapshot = fetchPublishedPageSnapshot
): JsonPublishSnapshotDataSource {
  return createJsonPublishSnapshotDataSource(fetchPage);
}
