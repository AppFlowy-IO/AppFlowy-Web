import axios, { type AxiosResponse } from 'axios';

import { getConfigValue } from '@/utils/runtime-config';

import { readBinaryErrorResponse } from './binary-error';
import {
  APIError,
  APIResponse,
  executeAPIRequest,
  getAxios,
  handleAPIError,
  handleAPIResponseError,
} from './core';

/** Paper sizes the server accepts for a standalone database PDF. */
export const DATABASE_PDF_PAGE_SIZES = ['a4', 'a3', 'letter', 'legal'] as const;

export type DatabasePdfPageSize = (typeof DATABASE_PDF_PAGE_SIZES)[number];

export interface ExportPdfOptions {
  includeNested?: boolean;
  includeDatabase?: boolean;
  includeImages?: boolean;
  maxDepth?: number;
  /**
   * Paper for a database view export; wide tables continue on more pages.
   * Documents ignore it. Omitted, the server uses A4.
   */
  pageSize?: DatabasePdfPageSize;
  /** Landscape paper for a database view export. Omitted, portrait. */
  landscape?: boolean;
}

export interface ExportPdfResult {
  blob: Blob;
  filename: string;
}

const DEFAULT_OPTIONS: Required<Omit<ExportPdfOptions, 'pageSize' | 'landscape'>> = {
  includeNested: true,
  includeDatabase: true,
  includeImages: true,
  maxDepth: 2,
};

interface CreateExportTaskRaw {
  task_id: string;
}

/**
 * Kick off a server-side backup of the whole workspace into a ZIP archive.
 *
 * This is asynchronous: the server builds the archive and emails the owner a
 * download link once it's ready. Only the workspace owner may call it. The
 * returned `taskId` identifies the export task.
 */
export async function exportWorkspace(workspaceId: string, includeFileAttachments = true): Promise<string> {
  const url = `/api/export/workspace/${encodeURIComponent(workspaceId)}`;

  const data = await executeAPIRequest<CreateExportTaskRaw>(() =>
    getAxios()?.post<APIResponse<CreateExportTaskRaw>>(
      url,
      { include_file_attachments: includeFileAttachments },
      {
        headers: {
          'X-Host': getConfigValue('APPFLOWY_BASE_URL', ''),
        },
      }
    )
  );

  return data.task_id;
}

/**
 * Where a PDF export job is. The server may add states: one this client does not
 * know reads as still under way.
 */
export type PdfExportJobState = 'queued' | 'running' | 'ready' | 'failed';

/** Why a PDF export job has no file. A reason this client does not know reads as a failure. */
export type PdfExportJobFailure = 'too_large' | 'render_failed' | 'parts_unavailable' | 'stalled' | 'cancelled';

/**
 * A PDF export that a Worker renders while its user goes on working. The server
 * answers an export with one, in place of the file, when the request accepts a
 * job and the export is too large to render inside the request.
 */
export interface PdfExportJob {
  job_id: string;
  /** The exported view. */
  view_id: string;
  /** A {@link PdfExportJobState}, or a state this client does not know yet. */
  state: string;
  /** Set once `state` is `failed`: a {@link PdfExportJobFailure}, or a reason this client does not know. */
  failure?: string;
  /** The view's title with `.pdf`, or `.zip` for an export of several PDFs. */
  file_name: string;
  content_type: string;
  /** The size of the file, once `state` is `ready`. */
  size_bytes?: number;
  created_at_ms: number;
  expires_at_ms: number;
}

/** What an export answered: its file, or the job that renders it. */
export type ViewPdfExport = ({ kind: 'file' } & ExportPdfResult) | { kind: 'job'; job: PdfExportJob };

/** A PDF export job that ended without a file. */
export interface PdfExportJobError extends APIError {
  pdfExportFailure: string;
}

export function isPdfExportJobError(error: unknown): error is PdfExportJobError {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as Partial<PdfExportJobError>).pdfExportFailure === 'string'
  );
}

export interface WaitForPdfExportJobOptions {
  /** Aborting gives the export up: the job is cancelled on the server. */
  signal?: AbortSignal;
  /** Called with the job each time its state changes. */
  onUpdate?: (job: PdfExportJob) => void;
}

/** How long one look at a job may wait for it to end. The server answers within 25 seconds. */
const PDF_EXPORT_JOB_WAIT_SECS = 25;
/** Looks at a job that may fail one after the other before the export is given up. */
const PDF_EXPORT_JOB_MAX_LOOK_FAILURES = 5;

/**
 * Whether an export may offer to take a job (`Prefer: respond-async`, RFC 7240).
 * Cloud and its nginx let the header through to browsers on another origin. A
 * proxy that does not makes the request fail before any answer, like a network
 * failure; the export then asks for the file, as it did before jobs, for the rest
 * of this page's life.
 */
let mayAcceptPdfExportJobs = true;

/**
 * Asks for a view's PDF. The server answers with the file when it renders the
 * export inside the request (a small export, or a server that renders every
 * export itself) and with a job when a Worker renders it. Follow a job with
 * {@link waitForPdfExportJob}.
 */
export async function requestViewPdf(
  workspaceId: string,
  viewId: string,
  opts: ExportPdfOptions = {}
): Promise<ViewPdfExport> {
  const url = `/api/export/view/${workspaceId}/${viewId}/pdf`;
  const merged = { ...DEFAULT_OPTIONS, ...opts };
  const params = {
    include_nested: merged.includeNested,
    include_database: merged.includeDatabase,
    include_images: merged.includeImages,
    max_depth: merged.maxDepth,
    // Sent only for database exports, so document requests stay unchanged.
    ...(merged.pageSize !== undefined && { page_size: merged.pageSize }),
    ...(merged.landscape !== undefined && { landscape: merged.landscape }),
  };

  try {
    const axiosInstance = getAxios();

    if (!axiosInstance) {
      const apiError: APIError = { code: -1, message: 'API service not initialized' };

      throw apiError;
    }

    const post = (acceptJob: boolean) =>
      axiosInstance.post<Blob>(url, undefined, {
        params,
        responseType: 'blob',
        validateStatus: (status) => status < 400,
        ...(acceptJob && { headers: { Prefer: 'respond-async' } }),
      });

    let response;

    if (mayAcceptPdfExportJobs) {
      try {
        response = await post(true);
      } catch (error) {
        if (!failedBeforeAnyAnswer(error)) throw error;
        mayAcceptPdfExportJobs = false;
        response = await post(false);
      }
    } else {
      response = await post(false);
    }

    if (!response?.data) {
      const apiError: APIError = { code: -1, message: 'No response data received' };

      throw apiError;
    }

    if (response.status === 202) {
      return { kind: 'job', job: await readPdfExportJob(response) };
    }

    // The gateway uses HTTP 200 JSON envelopes for some plan denials. A blob
    // response must be checked before it can be offered as a PDF download.
    const apiError = await readBinaryErrorResponse(response);

    if (apiError) throw apiError;

    return { kind: 'file', blob: response.data, filename: exportFilename(response, viewId) };
  } catch (error) {
    throw await exportRequestError(error);
  }
}

/**
 * Asks for a view's PDF and, when a Worker renders it, waits for the job and
 * downloads its file. `onJob` is told when the export became a job.
 */
export async function getViewPdfBlob(
  workspaceId: string,
  viewId: string,
  opts: ExportPdfOptions = {},
  { onJob, ...waitOptions }: WaitForPdfExportJobOptions & { onJob?: (job: PdfExportJob) => void } = {}
): Promise<ExportPdfResult> {
  const answer = await requestViewPdf(workspaceId, viewId, opts);

  if (answer.kind === 'file') return { blob: answer.blob, filename: answer.filename };
  onJob?.(answer.job);
  return waitForPdfExportJob(workspaceId, answer.job, waitOptions);
}

/**
 * Waits for a PDF export job to end and downloads its file. Each look asks the
 * server to answer when the job ends, within 25 seconds. A look that fails on
 * the way (network, timeout, a 5xx or 429 answer) is repeated after a growing
 * pause; one the server refuses ends the wait.
 */
export async function waitForPdfExportJob(
  workspaceId: string,
  job: PdfExportJob,
  { signal, onUpdate }: WaitForPdfExportJobOptions = {}
): Promise<ExportPdfResult> {
  let current = job;
  let failedLooks = 0;

  try {
    for (;;) {
      throwIfAborted(signal);
      if (current.state === 'ready') return await downloadPdfExportJob(workspaceId, current, signal);
      if (current.state === 'failed') throw pdfExportJobError(current);

      try {
        const next = await getPdfExportJob(workspaceId, current.job_id, { waitSecs: PDF_EXPORT_JOB_WAIT_SECS, signal });

        failedLooks = 0;
        if (next.state !== current.state) onUpdate?.(next);
        current = next;
      } catch (error) {
        throwIfAborted(signal);
        failedLooks += 1;
        if (!isPassingFailure(error) || failedLooks > PDF_EXPORT_JOB_MAX_LOOK_FAILURES) throw error;
        await pause(Math.min(1000 * 2 ** (failedLooks - 1), 15_000), signal);
      }
    }
  } catch (error) {
    if (signal?.aborted) {
      // The user gave the export up: the Worker need not finish it.
      void cancelPdfExportJob(workspaceId, current.job_id).catch(() => undefined);
      throw abortError();
    }

    throw error;
  }
}

/**
 * A PDF export job of the signed-in user. With `waitSecs` above zero the server
 * answers when the job is ready or failed, or after that many seconds.
 */
export async function getPdfExportJob(
  workspaceId: string,
  jobId: string,
  { waitSecs = 0, signal }: { waitSecs?: number; signal?: AbortSignal } = {}
): Promise<PdfExportJob> {
  const url = `/api/export/pdf-jobs/${workspaceId}/${jobId}`;

  return executeAPIRequest<PdfExportJob>(() =>
    getAxios()?.get<APIResponse<PdfExportJob>>(url, {
      params: { wait_secs: waitSecs },
      signal,
      // Longer than the server's wait, so that a waiting look is not cut off.
      timeout: (waitSecs + 30) * 1000,
    })
  );
}

/** Cancels a PDF export job and returns it as it is then. */
export async function cancelPdfExportJob(workspaceId: string, jobId: string): Promise<PdfExportJob> {
  const url = `/api/export/pdf-jobs/${workspaceId}/${jobId}`;

  return executeAPIRequest<PdfExportJob>(() => getAxios()?.delete<APIResponse<PdfExportJob>>(url));
}

/** The file of a ready PDF export job: a PDF, or a ZIP archive of PDFs. */
async function downloadPdfExportJob(
  workspaceId: string,
  job: PdfExportJob,
  signal?: AbortSignal
): Promise<ExportPdfResult> {
  const url = `/api/export/pdf-jobs/${workspaceId}/${job.job_id}/file`;

  try {
    const axiosInstance = getAxios();

    if (!axiosInstance) {
      const apiError: APIError = { code: -1, message: 'API service not initialized' };

      throw apiError;
    }

    const response = await axiosInstance.get<Blob>(url, {
      responseType: 'blob',
      validateStatus: (status) => status < 400,
      signal,
    });

    if (!response?.data) {
      const apiError: APIError = { code: -1, message: 'No response data received' };

      throw apiError;
    }

    const apiError = await readBinaryErrorResponse(response);

    if (apiError) throw apiError;

    return { blob: response.data, filename: exportFilename(response, job.view_id, job.file_name) };
  } catch (error) {
    throw await exportRequestError(error);
  }
}

function exportFilename(response: Pick<AxiosResponse<Blob>, 'data' | 'headers'>, viewId: string, jobName?: string) {
  const header = response.headers?.['content-disposition'] as string | undefined;
  const name = parseFilenameFromContentDisposition(header) || jobName;

  if (name) return name;

  // Cross-origin downloads can expose the content type but hide Content-Disposition.
  // Including linked pages can produce either a PDF or a ZIP.
  const type = response.data.type || response.headers?.['content-type'];
  const zip = typeof type === 'string' && /^application\/zip(?:\s*;|$)/i.test(type);

  return `export-${viewId}.${zip ? 'zip' : 'pdf'}`;
}

/** The job in a `202 Accepted` answer, which arrives as a blob because the request asked for one. */
async function readPdfExportJob(response: Pick<AxiosResponse<Blob>, 'data' | 'status' | 'headers'>) {
  let body: APIResponse<PdfExportJob> | undefined;

  try {
    body = JSON.parse(await response.data.text()) as APIResponse<PdfExportJob>;
  } catch {
    body = undefined;
  }

  if (!body || body.code !== 0 || !body.data?.job_id) {
    throw handleAPIResponseError({ data: body ?? {}, status: response.status, headers: response.headers });
  }

  return body.data;
}

function pdfExportJobError(job: PdfExportJob): PdfExportJobError {
  return {
    code: -1,
    sourceDomain: 'appflowy.server',
    message: `The PDF export ended without a file (${job.failure ?? 'unknown reason'})`,
    pdfExportFailure: job.failure ?? 'unknown',
  };
}

async function exportRequestError(error: unknown): Promise<unknown> {
  if (isPdfExportJobError(error) || isAbortError(error)) return error;
  if (axios.isAxiosError(error) && error.response?.data instanceof Blob) {
    const apiError = await readBinaryErrorResponse(error.response);

    if (apiError) return apiError;
  }

  return handleAPIError(error);
}

/** A request that got no answer at all: a refused CORS preflight looks like this. */
function failedBeforeAnyAnswer(error: unknown): boolean {
  return axios.isAxiosError(error) && !error.response && error.code === 'ERR_NETWORK';
}

/** A failure on the way, after which the same look may succeed. */
function isPassingFailure(error: unknown): boolean {
  const apiError = error as Partial<APIError> | undefined;
  const status = apiError?.httpStatus;

  if (apiError?.transportFailure) return true;
  return status === undefined || status === 429 || status >= 500;
}

function abortError(): Error {
  if (typeof DOMException !== 'undefined') return new DOMException('Aborted', 'AbortError');
  const error = new Error('Aborted');

  error.name = 'AbortError';
  return error;
}

export function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError();
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * The server names the export after the page, so a page whose title was cleared
 * arrives as a bare ".pdf" (which Chrome saves as "pdf.pdf"). Name it the way
 * the app shows such a page instead.
 */
export function withUntitledFallback(filename: string, untitledName: string): string {
  const extensionStart = filename.lastIndexOf('.');
  const stem = extensionStart >= 0 ? filename.slice(0, extensionStart) : filename;

  if (stem.trim()) return filename;

  return `${untitledName}${extensionStart >= 0 ? filename.slice(extensionStart) : ''}`;
}

/**
 * Replace the server's file stem with `stem`, keeping the server's extension
 * (the export may be a PDF or a ZIP). An empty stem keeps the server's name.
 */
export function withFileStem(filename: string, stem: string): string {
  if (!stem.trim()) return filename;
  const extensionStart = filename.lastIndexOf('.');

  return `${stem}${extensionStart >= 0 ? filename.slice(extensionStart) : ''}`;
}

/**
 * Parse RFC 6266 Content-Disposition. Prefers `filename*=UTF-8''...` when present
 * (handles non-ASCII titles), falls back to plain `filename="..."`.
 */
export function parseFilenameFromContentDisposition(header?: string): string | null {
  if (!header) return null;

  const extMatch = /filename\*\s*=\s*([^;]+)/i.exec(header);

  if (extMatch) {
    const raw = extMatch[1].trim();
    const parts = raw.split("''");

    if (parts.length === 2) {
      try {
        return decodeURIComponent(parts[1].replace(/^"|"$/g, ''));
      } catch {
        // fall through
      }
    }
  }

  const plainMatch = /filename\s*=\s*"?([^";]+)"?/i.exec(header);

  if (plainMatch) {
    return plainMatch[1].trim();
  }

  return null;
}
