// @ts-expect-error no bun
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
import { fetch } from 'bun';

import { baseURL } from './config';

export type SnapshotFetchResult =
  | { ok: true; snapshot: unknown }
  | { ok: false; reason: 'timeout' | 'http_error' | 'api_error' | 'network_error' | 'invalid_json' | 'resource_limit' };

type ReadFailure = 'timeout' | 'http_error' | 'invalid_json' | 'resource_limit';

export class PublishReadError extends Error {
  constructor(readonly reason: ReadFailure, readonly status?: number) {
    super(status ? `HTTP error! Status: ${status}` : reason);
  }
}

// Larger published pages can still load through the normal client. Route lookups
// need only a namespace and publish name, and many of them can run per page.
const MAX_PAGE_BYTES = 4 * 1024 * 1024;
const MAX_ROUTE_BYTES = 64 * 1024;
const MAX_JSON_VALUES = 100_000;
const MAX_JSON_DEPTH = 128;

function validateJsonBudget(body: unknown) {
  let remaining = MAX_JSON_VALUES;
  const visit = (value: unknown, depth: number): void => {
    if (--remaining < 0 || depth > MAX_JSON_DEPTH) throw new PublishReadError('resource_limit');
    if (value === null || typeof value !== 'object') return;
    for (const key in value) {
      if (Object.prototype.hasOwnProperty.call(value, key)) visit((value as Record<string, unknown>)[key], depth + 1);
    }
  };

  visit(body, 0);
}

async function readPublishJson(url: string, maxBytes: number, signal: AbortSignal) {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const cancelBody = () => { void reader?.cancel().catch(() => undefined); };

  let rejectDeadline: (error: PublishReadError) => void;
  const deadline = new Promise<never>((_, reject) => { rejectDeadline = reject; });
  const onAbort = () => {
    cancelBody();
    rejectDeadline(new PublishReadError('timeout'));
  };

  if (signal.aborted) throw new PublishReadError('timeout');
  signal.addEventListener('abort', onAbort, { once: true });
  const read = async () => {
    const response: Response = await fetch(url, { verbose: false, signal });

    // Fetch implementations can still deliver headers after cancellation.
    if (signal.aborted || !response.ok || Number(response.headers.get('content-length')) > maxBytes) {
      void response.body?.cancel().catch(() => undefined);
      if (signal.aborted) throw new PublishReadError('timeout');
      if (!response.ok) throw new PublishReadError('http_error', response.status);
      throw new PublishReadError('resource_limit');
    }

    reader = response.body?.getReader();
    if (!reader) throw new PublishReadError('invalid_json');
    const decoder = new TextDecoder();
    let json = '';
    let bytes = 0;

    try {
      for (;;) {
        const { done, value } = await reader.read();

        if (signal.aborted) throw new PublishReadError('timeout');
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxBytes) {
          cancelBody();
          throw new PublishReadError('resource_limit');
        }

        json += decoder.decode(value, { stream: true });
      }

      const body = JSON.parse(json + decoder.decode());

      validateJsonBudget(body);
      return body;
    } catch (error) {
      if (error instanceof PublishReadError) throw error;
      throw new PublishReadError('invalid_json');
    } finally {
      reader.releaseLock();
    }
  };

  try {
    return await Promise.race([read(), deadline]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

export const fetchPublishMetadata = (namespace: string, publishName: string | undefined, timeoutMs: number) => {
  const encodedNamespace = encodeURIComponent(namespace);
  const url = publishName
    ? `${baseURL}/api/workspace/v1/published/${encodedNamespace}/${encodeURIComponent(publishName)}`
    : `${baseURL}/api/workspace/published/${encodedNamespace}`;

  return readPublishJson(url, MAX_PAGE_BYTES, AbortSignal.timeout(timeoutMs));
};

export const fetchPublishSnapshot = async (
  namespace: string,
  publishName: string,
  timeoutMs: number
): Promise<SnapshotFetchResult> => {
  const url = `${baseURL}/api/workspace/v2/published/${encodeURIComponent(namespace)}/${encodeURIComponent(publishName)}/snapshot`;

  try {
    const body = await readPublishJson(url, MAX_PAGE_BYTES, AbortSignal.timeout(timeoutMs));

    return body?.code === 0 ? { ok: true, snapshot: body.data } : { ok: false, reason: 'api_error' };
  } catch (error) {
    return { ok: false, reason: error instanceof PublishReadError ? error.reason : 'network_error' };
  }
};

export type PublishedViewRoute = { namespace: string; publishName: string };

/**
 * Looks up where a view is published, so a server-rendered page can link to
 * its published sub-pages and page mentions. The client does the same lookup
 * when a reader clicks the link.
 *
 * Anonymous, like the other published endpoints. The response also carries
 * the publisher's email; only `namespace` and `publish_name` are read, and the
 * body is never logged.
 *
 * @param viewId - The view to look up.
 * @param signal - Aborts the request when the caller's deadline passes.
 * @returns The route, or null when the view is not published (the API
 *   answers `code != 0` or a 4xx). Throws on network errors and 5xx, which are
 *   transient and must not be cached as "not published".
 */
export const fetchPublishedViewRoute = async (
  viewId: string,
  signal: AbortSignal
): Promise<PublishedViewRoute | null> => {
  const url = `${baseURL}/api/workspace/v1/published-info/${encodeURIComponent(viewId)}`;
  let body;

  try {
    body = await readPublishJson(url, MAX_ROUTE_BYTES, signal);
  } catch (error) {
    if (error instanceof PublishReadError && error.reason === 'http_error' && error.status && error.status < 500) return null;
    throw error;
  }

  const data = body?.code === 0 ? body.data : undefined;

  if (
    !data ||
    typeof data.namespace !== 'string' ||
    data.namespace.length === 0 ||
    typeof data.publish_name !== 'string' ||
    data.publish_name.length === 0 ||
    // Defensive: never link to a page the API reports as unpublished.
    (data.unpublished_timestamp !== null && data.unpublished_timestamp !== undefined)
  ) {
    return null;
  }

  return { namespace: data.namespace, publishName: data.publish_name };
};
