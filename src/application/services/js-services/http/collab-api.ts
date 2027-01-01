import { toBase64 } from 'lib0/buffer';
import * as Y from 'yjs';

import type { AtomicCreationOwner } from '@/application/atomic-creation/owner';
import { WEB_CLIENT_REPORTED_VERSION } from '@/application/compatibility/client-version';
import { ERROR_CODE } from '@/application/constants';
import { getOrCreateDeviceId } from '@/application/services/js-services/device-id';
import { RowDocumentSourcePayload, RowId, Types, User, View } from '@/application/types';
import { database_blob } from '@/proto/database_blob';
import { collab } from '@/proto/messages';
import { getErrorDiagnostic } from '@/utils/errors';
import { Log } from '@/utils/log';

import { awaitAtomicRequest, ownedRequestConfig } from './atomic-creation-api';
import { readBinaryErrorResponse } from './binary-error';
import { APIResponse, APIError, executeAPIRequest, executeAPIVoidRequest, getAxios, parseRetryAfterSecs } from './core';
import { getHistoryBytes } from './history-binary';

export interface CollabFullSyncBatchResult {
  objectId: string;
  collabType: Types;
  missingUpdate: Uint8Array;
  serverStateVector: Uint8Array;
  collabVersion?: string;
  messageId?: collab.IRid;
  error?: string;
}

export interface CollabFullSyncBatchOptions {
  /** Fence requests to the workspace/session that owns the creation operation. */
  atomicCreationOwner?: AtomicCreationOwner;
  /**
   * Marks a single oversized item for the server's bounded slow-sync lane.
   * Ordinary batch requests intentionally omit this header.
   */
  syncLane?: 'slow';
  /** Cancels an in-flight request when its owning workspace/session changes. */
  signal?: AbortSignal;
  /** Bounds ordinary requests that participate in a serialized workflow. */
  timeoutMs?: number;
}

/**
 * Read complete current states without entering the full-sync write/admission path.
 * Creation callers still validate source coverage and bracket these reads with
 * restore-generation checks. Keep fan-out bounded for template and row graphs.
 */
export async function readCollabStates(
  workspaceId: string,
  items: { objectId: string; collabType: Types }[],
  options: Pick<CollabFullSyncBatchOptions, 'atomicCreationOwner' | 'signal' | 'timeoutMs'> = {}
): Promise<CollabFullSyncBatchResult[]> {
  const owner = options.atomicCreationOwner;

  if (owner && owner.workspaceId !== workspaceId) throw new Error('Current collab read owner changed');
  throwIfAborted(options.signal);
  const deadline = Date.now() + (options.timeoutMs ?? 30_000);
  const results = new Array<CollabFullSyncBatchResult>(items.length);
  // The first failed read cancels its siblings instead of leaving them in flight.
  const controller = new AbortController();
  const signal = controller.signal;
  const cancel = () => controller.abort(options.signal?.reason);
  const bytes = (value: unknown): Uint8Array => {
    if (!Array.isArray(value) || !value.length || value.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 255)) {
      throw new Error('Invalid current collab encoding');
    }

    return new Uint8Array(value);
  };

  const read = async ({ objectId, collabType }: { objectId: string; collabType: Types }) => {
    throwIfAborted(signal);
    owner?.assertCurrent();
    const timeout = deadline - Date.now();

    if (timeout <= 0) throw new Error('Current collab read expired');
    // axios >= 1.19 infers a params type from this literal that the spread config cannot satisfy.
    const params: Record<string, unknown> = { collab_type: collabType };
    const state = await awaitAtomicRequest(executeAPIRequest<{
      object_id: string; doc_state: number[]; state_vector: number[]; version: number; collab_version?: string | null;
    }>(() => getAxios()?.get(`/api/workspace/v1/${workspaceId}/collab/${objectId}`, {
      ...(owner ? ownedRequestConfig(owner, signal) : { signal }),
      skipResponseCache: true,
      timeout,
      params,
      headers: { 'Cache-Control': 'no-cache' },
    }), { suppressResponseDataLogging: true }), signal);

    throwIfAborted(signal);
    owner?.assertCurrent();
    if (state.object_id !== objectId || (state.version !== 0 && state.version !== 1)) {
      throw new Error('Current collab identity or encoding changed');
    }

    let docState = bytes(state.doc_state);

    if (state.version === 1) {
      const decoded = new Y.Doc();

      try {
        Y.applyUpdateV2(decoded, docState);
        if (decoded.store.pendingStructs || decoded.store.pendingDs) throw new Error('Current collab history is incomplete');
        docState = Y.encodeStateAsUpdate(decoded);
      } finally {
        decoded.destroy();
      }
    }

    return {
      objectId, collabType,
      missingUpdate: docState,
      serverStateVector: bytes(state.state_vector),
      collabVersion: state.collab_version ?? undefined,
    };
  };

  let next = 0;
  // Keep four reads in flight; one slow object must not hold the other slots idle.
  const worker = async () => {
    while (next < items.length) {
      const index = next++;

      results[index] = await read(items[index]);
    }
  };

  options.signal?.addEventListener('abort', cancel, { once: true });
  try {
    await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
    return results;
  } catch (error) {
    controller.abort();
    throw error;
  } finally {
    options.signal?.removeEventListener('abort', cancel);
  }
}

export const SLOW_SYNC_PROBE_TIMEOUT_MS = 120_000;
const SLOW_SYNC_SERVER_PROCESSING_BUDGET_MS = 60_000;
const SLOW_SYNC_NETWORK_HEADROOM_MS = 30_000;
const SLOW_SYNC_MIN_UPLOAD_BITS_PER_SECOND = 1_500_000;
const SLOW_SYNC_PROTOBUF_HEADROOM_BYTES = 64 * 1024;

/**
 * Budget upload time at 1.5 Mbps, then leave the server's full processing
 * window plus transport/metadata headroom. The probe keeps its smaller fixed
 * timeout because it carries no document state.
 */
export function getSlowSyncUploadTimeoutMs(payloadBytes: number): number {
  const boundedPayloadBytes = Math.max(0, Number.isFinite(payloadBytes) ? payloadBytes : 0);
  const uploadMs = Math.ceil(
    ((boundedPayloadBytes + SLOW_SYNC_PROTOBUF_HEADROOM_BYTES) * 8 * 1_000) / SLOW_SYNC_MIN_UPLOAD_BITS_PER_SECOND
  );

  return Math.max(
    SLOW_SYNC_PROBE_TIMEOUT_MS,
    uploadMs + SLOW_SYNC_SERVER_PROCESSING_BUDGET_MS + SLOW_SYNC_NETWORK_HEADROOM_MS
  );
}

function canUseStreamingGzip(): boolean {
  return typeof globalThis.CompressionStream === 'function' && typeof globalThis.DecompressionStream === 'function';
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;

  const reason = (signal as AbortSignal & { reason?: unknown }).reason;

  if (reason !== undefined) throw reason;

  const error = new Error('The operation was aborted');

  error.name = 'AbortError';
  throw error;
}

async function transformGzip(
  payload: Uint8Array,
  mode: 'compress' | 'decompress',
  signal?: AbortSignal
): Promise<Uint8Array> {
  throwIfAborted(signal);
  if (payload.byteLength === 0) return payload;

  const transformer = mode === 'compress' ? new CompressionStream('gzip') : new DecompressionStream('gzip');
  // Copy into a plain ArrayBuffer so TypeScript and Blob do not have to account
  // for a SharedArrayBuffer-backed Uint8Array.
  const input = new Blob([payload.slice().buffer]).stream();
  const output = input.pipeThrough(transformer);
  const reader = output.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  const cancelReader = () => {
    void reader.cancel(signal?.reason).catch(() => undefined);
  };

  signal?.addEventListener('abort', cancelReader, { once: true });

  try {
    for (;;) {
      const { done, value } = await reader.read();

      throwIfAborted(signal);
      if (done) break;
      chunks.push(value);
      totalBytes += value.byteLength;
    }

    const result = new Uint8Array(totalBytes);
    let offset = 0;

    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.byteLength;
    }

    throwIfAborted(signal);
    return result;
  } finally {
    signal?.removeEventListener('abort', cancelReader);
    reader.releaseLock();
  }
}

async function decodeFullSyncResultPayload(
  payload: Uint8Array,
  compression: collab.PayloadCompressionType,
  signal?: AbortSignal
): Promise<Uint8Array> {
  throwIfAborted(signal);

  switch (compression) {
    case collab.PayloadCompressionType.COMPRESSION_NONE:
      return payload;
    case collab.PayloadCompressionType.COMPRESSION_GZIP:
      if (!canUseStreamingGzip()) {
        throw new Error('Server returned a gzip full-sync result, but this browser cannot decompress gzip streams');
      }

      return transformGzip(payload, 'decompress', signal);
    case collab.PayloadCompressionType.COMPRESSION_ZSTD:
      throw new Error('Server returned a zstd full-sync result, but the Web client has no zstd decoder');
    default:
      throw new Error(`Unsupported full-sync result compression: ${compression}`);
  }
}

export async function updateCollab(
  workspaceId: string,
  objectId: string,
  collabType: Types,
  docState: Uint8Array,
  context: {
    version_vector: number;
  }
) {
  const url = `/api/workspace/v1/${workspaceId}/collab/${objectId}/web-update`;
  const deviceId = getOrCreateDeviceId();

  await executeAPIVoidRequest(() =>
    getAxios()?.post<APIResponse>(
      url,
      {
        doc_state: Array.from(docState),
        collab_type: collabType,
      },
      {
        headers: {
          'client-version': WEB_CLIENT_REPORTED_VERSION,
          'x-platform': 'web',
          'device-id': deviceId,
        },
      }
    )
  );

  return context;
}

/**
 * Batch sync multiple collab documents to the server.
 * This is the same API that desktop uses before duplicating to ensure
 * the server has the latest state of all documents.
 *
 * @param workspaceId - The workspace ID
 * @param items - Array of collab items to sync, each containing objectId, collabType, stateVector, and docState
 * @returns The batch sync response containing results for each collab
 */
export async function collabFullSyncBatch(
  workspaceId: string,
  items: Array<{
    objectId: string;
    collabType: Types;
    stateVector: Uint8Array;
    docState: Uint8Array;
    collabVersion?: string | null;
    databaseRestoreId?: string;
  }>,
  options?: CollabFullSyncBatchOptions
): Promise<CollabFullSyncBatchResult[]> {
  const owner = options?.atomicCreationOwner;

  owner?.assertCurrent();
  if (owner && owner.workspaceId !== workspaceId) throw new Error('Atomic source read workspace changed');
  const url = `/api/workspace/v1/${workspaceId}/collab/full-sync/batch`;
  const streamingGzipAvailable = canUseStreamingGzip();
  const slowSyncPayloadBytes = items.reduce(
    (total, item) => total + item.stateVector.byteLength + item.docState.byteLength,
    0
  );

  if (options?.syncLane === 'slow' && !streamingGzipAvailable) {
    throw new Error('HTTP slow-sync requires browser gzip compression support');
  }

  if (options?.syncLane === 'slow' && items.length !== 1) {
    throw new Error('HTTP slow-sync requires exactly one collab item');
  }

  const compression =
    options?.syncLane === 'slow'
      ? collab.PayloadCompressionType.COMPRESSION_GZIP
      : collab.PayloadCompressionType.COMPRESSION_NONE;
  const preparedItems = await Promise.all(
    items.map(async (item) => {
      if (compression !== collab.PayloadCompressionType.COMPRESSION_GZIP) {
        return { ...item, compression };
      }

      const [stateVector, docState] = await Promise.all([
        transformGzip(item.stateVector, 'compress', options?.signal),
        transformGzip(item.docState, 'compress', options?.signal),
      ]);

      return { ...item, stateVector, docState, compression };
    })
  );

  // Build the protobuf request
  const request = collab.CollabBatchSyncRequest.create({
    items: preparedItems.map((item) => ({
      objectId: item.objectId,
      collabType: item.collabType,
      compression: item.compression,
      sv: item.stateVector,
      docState: item.docState,
      collabVersion: item.collabVersion ?? undefined,
      databaseRestoreId: item.databaseRestoreId,
    })),
    responseCompression: collab.PayloadCompressionType.COMPRESSION_NONE,
  });

  // Encode the request to binary
  const encoded = collab.CollabBatchSyncRequest.encode(request).finish();

  const deviceId = getOrCreateDeviceId();
  const axiosInstance = getAxios();
  const timeoutMs =
    options?.timeoutMs ?? (options?.syncLane === 'slow' ? getSlowSyncUploadTimeoutMs(slowSyncPayloadBytes) : owner ? 30_000 : undefined);

  // Send the request with protobuf content type.
  // Use validateStatus to prevent axios from throwing on 429/503 so we can
  // extract the Retry-After header and surface it to callers.
  const response = await awaitAtomicRequest(Promise.resolve(axiosInstance?.post(url, encoded, {
    ...(owner ? ownedRequestConfig(owner, options?.signal) : {}),
    headers: {
      'Content-Type': 'application/octet-stream',
      'client-version': WEB_CLIENT_REPORTED_VERSION,
      'x-platform': 'web',
      'device-id': deviceId,
      ...(options?.syncLane ? { 'x-appflowy-sync-lane': options.syncLane } : {}),
    },
    responseType: 'arraybuffer',
    signal: options?.signal,
    // A slow upload or its lightweight probe must not hold the serialized
    // workspace lane forever.
    ...(timeoutMs !== undefined ? { timeout: timeoutMs } : {}),
    // Axios' default transform sends typed-array `.buffer`, which can include
    // protobufjs' pooled zero padding beyond this Uint8Array view.
    transformRequest: [(data: Uint8Array) => data],
    validateStatus: (status) => status === 200 || status === 429 || status === 503,
  })), owner ? options?.signal : undefined);

  owner?.assertCurrent();
  if (!response) {
    const err = new Error('No response received from server');

    Object.assign(err, { code: -1 } satisfies Partial<APIError>);
    throw err;
  }

  if (response.status === 429 || response.status === 503) {
    const retryAfterSecs = parseRetryAfterSecs(response.headers);
    const err = new Error(`Batch sync rate-limited (${response.status})`);

    Object.assign(err, { code: response.status, retryAfterSecs } satisfies Partial<APIError>);
    throw err;
  }

  // Decode and check the response for errors
  const responseData = new Uint8Array(response.data);
  const batchResponse = collab.CollabBatchSyncResponse.decode(responseData);
  const results: CollabFullSyncBatchResult[] = [];

  // Check for any errors in the results
  for (const result of batchResponse.results) {
    if (result.error) {
      Log.warn('Collab sync error', {
        objectId: result.objectId,
        collabType: result.collabType,
        error: result.error,
      });
    }

    // Error results can use the request compression enum while carrying raw
    // default vectors. Preserve the explicit server error instead of masking
    // it with a decompression exception.
    const resultCompression = result.error
      ? collab.PayloadCompressionType.COMPRESSION_NONE
      : result.compression ?? collab.PayloadCompressionType.COMPRESSION_NONE;
    const [missingUpdate, serverStateVector] = await Promise.all([
      decodeFullSyncResultPayload(result.missingUpdate ?? new Uint8Array(), resultCompression, options?.signal),
      decodeFullSyncResultPayload(result.serverStateVector ?? new Uint8Array(), resultCompression, options?.signal),
    ]);

    results.push({
      objectId: result.objectId ?? '',
      collabType: result.collabType as Types,
      missingUpdate,
      serverStateVector,
      collabVersion: result.collabVersion || undefined,
      messageId: result.messageId ?? undefined,
      error: result.error || undefined,
    });
  }

  owner?.assertCurrent();
  return results;
}

/**
 * The database document as binary Yjs bytes, through its full-sync endpoint:
 * no update and no state vector make the call a read, which read access
 * allows, and the server compresses its answer as the request asks (gzip
 * where this browser can inflate it). The JSON route sends the same bytes as
 * a number array of about 3.3 bytes per byte, uncompressed.
 */
async function getDatabaseCollabBinary(workspaceId: string, databaseId: string, signal?: AbortSignal): Promise<Uint8Array> {
  const url = `/api/workspace/v1/${workspaceId}/collab/${databaseId}/full-sync`;
  const compression = canUseStreamingGzip()
    ? collab.PayloadCompressionType.COMPRESSION_GZIP
    : collab.PayloadCompressionType.COMPRESSION_NONE;
  // Empty fields are sent as they are, whatever the compression.
  const encoded = collab.CollabDocStateParams.encode(
    collab.CollabDocStateParams.create({ objectId: databaseId, collabType: Types.Database, compression })
  ).finish();
  const response = await getAxios()?.post<ArrayBuffer>(url, encoded, {
    signal,
    headers: {
      'Content-Type': 'application/octet-stream',
      'client-version': WEB_CLIENT_REPORTED_VERSION,
      'x-platform': 'web',
      'device-id': getOrCreateDeviceId(),
    },
    responseType: 'arraybuffer',
    // Send this view, not the pooled buffer behind it (see `collabFullSyncBatch`).
    transformRequest: [(data: Uint8Array) => data],
  });

  if (!response) throw new Error('No response received from server');
  // A read the server refuses (no access, retry later) answers HTTP 200 with a JSON error.
  if (String(response.headers?.['content-type'] ?? '').includes('json')) {
    throw new Error(`The database document read failed: ${new TextDecoder().decode(response.data)}`);
  }

  const body = new Uint8Array(response.data);
  const update =
    compression === collab.PayloadCompressionType.COMPRESSION_GZIP ? await transformGzip(body, 'decompress', signal) : body;

  // A database the server stores no document for answers with nothing; the JSON route reports it.
  if (update.byteLength === 0) throw new Error('The database document is empty');
  return update;
}

export async function getCollab(
  workspaceId: string,
  objectId: string,
  collabType: Types,
  rowDocumentSource?: RowDocumentSourcePayload,
  signal?: AbortSignal
) {
  if (collabType === Types.Database && !rowDocumentSource) {
    try {
      return { data: await getDatabaseCollabBinary(workspaceId, objectId, signal) };
    } catch (error) {
      throwIfAborted(signal);
      Log.debug('[getCollab] binary database document read failed; reading it as JSON', { objectId, error });
    }
  }

  const url = `/api/workspace/v1/${workspaceId}/collab/${objectId}`;

  const data = await executeAPIRequest<{
    doc_state: number[];
    object_id: string;
  }>(() =>
    getAxios()?.get<
      APIResponse<{
        doc_state: number[];
        object_id: string;
      }>
    >(url, {
      signal,
      params: {
        collab_type: collabType,
        ...(rowDocumentSource
          ? {
              database_id: rowDocumentSource.database_id,
              row_id: rowDocumentSource.row_id,
              row_document_id: objectId,
            }
          : {}),
      },
    })
  );

  return {
    data: new Uint8Array(data.doc_state),
  };
}

interface PageCollabResponse {
  view: View;
  data: {
    encoded_collab: number[];
    collab_version?: string | null;
    row_data: Record<RowId, number[]>;
    owner?: User;
    last_editor?: User;
  };
}

export async function getPageCollab(workspaceId: string, viewId: string, signal?: AbortSignal) {
  const url = `/api/workspace/${workspaceId}/page-view/${viewId}`;
  const response = await executeAPIRequest<PageCollabResponse>(() =>
    getAxios()?.get<APIResponse<PageCollabResponse>>(url, { signal })
  );
  const { encoded_collab, collab_version, row_data, owner, last_editor } = response.data;

  return {
    data: new Uint8Array(encoded_collab),
    ...(collab_version ? { collabVersion: collab_version } : {}),
    rows: row_data,
    owner,
    lastEditor: last_editor,
  };
}

const ROW_REGISTRATION_RETRY_DELAYS_MS = [250, 500, 1000, 2000];

export async function duplicateRowDocument(
  workspaceId: string,
  databaseId: string,
  sourceRowId: string,
  newRowId: string,
  clientDocStateB64?: string
): Promise<void> {
  const url = `/api/workspace/${workspaceId}/database/${databaseId}/row/${sourceRowId}/duplicate-document`;

  for (let attempt = 0; ; attempt++) {
    try {
      await executeAPIVoidRequest(() =>
        getAxios()?.post<APIResponse>(url, {
          new_row_id: newRowId,
          client_doc_state_b64: clientDocStateB64,
        })
      );
      return;
    } catch (error) {
      const apiError = error as APIError | null;
      const delay = ROW_REGISTRATION_RETRY_DELAYS_MS[attempt];

      // The sync batch can return before realtime sync registers the new row's
      // database membership in PostgreSQL.
      // This specific rejection happens before the server enqueues a copy, so
      // it is safe to retry while the new row's registration catches up.
      if (
        delay === undefined ||
        apiError?.code !== ERROR_CODE.INVALID_REQUEST ||
        !getErrorDiagnostic(apiError).includes(`new_row_id ${newRowId} does not belong to database ${databaseId}`)
      ) {
        throw error;
      }

      await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
  }
}

export async function databaseBlobDiff(
  workspaceId: string,
  databaseId: string,
  request: database_blob.IDatabaseBlobDiffRequest,
  signal?: AbortSignal
) {
  const axiosInstance = getAxios();

  if (!axiosInstance) {
    return Promise.reject({
      code: -1,
      message: 'API service not initialized',
    });
  }

  const url = `/api/workspace/${workspaceId}/database/${databaseId}/blob/diff`;
  const payload = database_blob.DatabaseBlobDiffRequest.encode(request).finish();

  const response = await axiosInstance.post<ArrayBuffer>(url, payload, {
    signal,
    responseType: 'arraybuffer',
    headers: {
      'Content-Type': 'application/octet-stream',
    },
    transformRequest: [(data) => data],
    validateStatus: (status) => status === 200 || status === 202,
  });

  // Cloud may return a JSON capacity or permission error with HTTP 200.
  const error = await readBinaryErrorResponse(response);

  if (error) throw error;
  return database_blob.DatabaseBlobDiffResponse.decode(new Uint8Array(response.data));
}

export type PageRestoreReason = 'repair' | 'history' | 'unknown';

/** A later history restore can target a previously repaired version. Always ask about the current reset. */
export async function getPageRestoreReason(
  workspaceId: string,
  objectId: string,
  version: string,
  signal: AbortSignal
): Promise<PageRestoreReason> {
  const url = `/api/workspace/${workspaceId}/collab/${objectId}/restore-reason/${version}`;
  const data = await executeAPIRequest<{ reason: unknown }>(() =>
    getAxios()?.get(url, {
      signal,
      timeout: 2000,
      skipTransportRetry: true,
      skipAuthRefresh: true,
      skipResponseCache: true,
      headers: { 'Cache-Control': 'no-cache' },
    })
  );

  return data?.reason === 'repair' || data?.reason === 'history' ? data.reason : 'unknown';
}

export async function getCollabVersions(workspaceId: string, objectId: string, since?: Date) {
  const url = `/api/workspace/${workspaceId}/collab/${objectId}/history`;
  const from = since?.getTime() || null;
  const data = await executeAPIRequest<
    Array<{
      version: string;
      parent: string | null;
      name: string | null;
      created_at: string;
      created_by: number | null;
      deleted_at?: string | null;
      // Backward compatibility for older server payloads.
      is_deleted?: boolean;
      editors: number[];
    }>
  >(() =>
    getAxios()?.get<
      APIResponse<
        Array<{
          version: string;
          parent: string | null;
          name: string | null;
          created_at: string;
          created_by: number | null;
          deleted_at?: string | null;
          // Backward compatibility for older server payloads.
          is_deleted?: boolean;
          editors: number[];
        }>
      >
    >(url, {
      params: {
        since: from,
      },
    })
  );

  return data.map((data) => {
    return {
      versionId: data.version,
      parentId: data.parent,
      name: data.name,
      createdAt: new Date(data.created_at),
      deletedAt: data.deleted_at ? new Date(data.deleted_at) : data.is_deleted ? new Date(0) : null,
      editors: data.editors,
    };
  });
}

export async function previewCollabVersion(workspaceId: string, objectId: string, version: string, collabType: Types) {
  const url = `/api/workspace/${workspaceId}/collab/${objectId}/history/${version}?collab_type=${collabType}`;

  return getHistoryBytes(url);
}

export async function createCollabVersion(
  workspaceId: string,
  objectId: string,
  collabType: Types,
  name: string,
  ySnapshot: Uint8Array
) {
  const snapshot = toBase64(ySnapshot);
  const url = `/api/workspace/${workspaceId}/collab/${objectId}/history`;

  return executeAPIRequest<string>(() =>
    getAxios()?.post<APIResponse<string>>(url, {
      snapshot,
      name,
      collab_type: collabType,
    })
  );
}

export async function deleteCollabVersion(workspaceId: string, objectId: string, version: string) {
  const url = `/api/workspace/${workspaceId}/collab/${objectId}/history`;

  return executeAPIVoidRequest(() =>
    getAxios()?.delete<APIResponse>(url, {
      data: JSON.stringify(version),
      headers: {
        'Content-Type': 'application/json',
      },
    })
  );
}

export async function revertCollabVersion(workspaceId: string, objectId: string, collabType: Types, version: string) {
  const url = `/api/workspace/${workspaceId}/collab/${objectId}/revert`;
  const data = await executeAPIRequest<{
    state_vector: number[];
    doc_state: number[];
    collab_version: string | null;
    version: number; // this is encoder version (lib0 v1 encoding is 0, while lib0 v2 encoding is 1, we only use 0 atm.)
  }>(() =>
    getAxios()?.post<
      APIResponse<{
        state_vector: number[];
        doc_state: number[];
        collab_version: string | null;
        version: number;
      }>
    >(url, {
      version,
      collab_type: collabType,
    })
  );

  return {
    stateVector: new Uint8Array(data.state_vector),
    docState: new Uint8Array(data.doc_state),
    version: data.collab_version,
  };
}
