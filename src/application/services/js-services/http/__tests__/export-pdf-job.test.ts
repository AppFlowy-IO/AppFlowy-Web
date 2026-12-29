import { Blob as NodeBlob } from 'node:buffer';

import { AxiosError } from 'axios';

import type * as ExportApi from '../export-api';

const mockGetAxios = jest.fn();

jest.mock('@/application/services/js-services/http/core', () => {
  const actual = jest.requireActual('@/application/services/js-services/http/core');

  return {
    ...actual,
    getAxios: () => mockGetAxios(),
    // The real one also needs an initialized client; this keeps its contract: the
    // data of a `code: 0` envelope, or the error of any other answer.
    executeAPIRequest: async (request: () => Promise<{ data: { code: number; data?: unknown } }>) => {
      let response;

      try {
        response = await request();
      } catch (error) {
        throw actual.handleAPIError(error);
      }

      if (response.data.code !== 0) throw actual.handleAPIResponseError(response);
      return response.data.data;
    },
  };
});

// jsdom's Blob cannot be read as text in this Node version; the export reads the
// body of a 202 answer and of JSON errors that way.
const Blob = NodeBlob as unknown as typeof globalThis.Blob;

const WORKSPACE = 'workspace-1';
const VIEW = 'view-1';

function job(state: string, extra: Partial<ExportApi.PdfExportJob> = {}): ExportApi.PdfExportJob {
  return {
    job_id: 'job-1',
    view_id: VIEW,
    state,
    file_name: 'Big table.pdf',
    content_type: 'application/pdf',
    created_at_ms: 1,
    expires_at_ms: 2,
    ...extra,
  };
}

function fileAnswer(name?: string) {
  return {
    status: 200,
    data: new Blob(['%PDF-1.7'], { type: 'application/pdf' }),
    headers: {
      'content-type': 'application/pdf',
      ...(name && { 'content-disposition': `attachment; filename="${name}"` }),
    },
  };
}

function jobAnswer(value: ExportApi.PdfExportJob) {
  return { status: 200, data: { code: 0, data: value, message: 'Operation completed successfully.' }, headers: {} };
}

/** A fresh copy of the module: it remembers, for the page's life, whether it may ask for jobs. */
function loadExportApi(): typeof ExportApi {
  let api: typeof ExportApi | undefined;

  jest.isolateModules(() => {
    api = jest.requireActual('../export-api');
  });
  return api!;
}

describe('requestViewPdf', () => {
  it.each([
    ['application/zip', 'zip'],
    ['application/zip; charset=binary', 'zip'],
    ['application/pdf', 'pdf'],
  ])('uses %s when the browser hides the suggested filename', async (type, extension) => {
    const data = new Blob([], { type });
    const post = jest.fn().mockResolvedValue({ status: 200, data, headers: { 'content-type': type } });

    mockGetAxios.mockReturnValue({ post });
    const result = await loadExportApi().requestViewPdf(WORKSPACE, VIEW);

    expect(result).toMatchObject({ kind: 'file', filename: `export-${VIEW}.${extension}` });
  });

  it('offers to take a job and returns the file of an export rendered in the request', async () => {
    const post = jest.fn().mockResolvedValue(fileAnswer('Notes.pdf'));

    mockGetAxios.mockReturnValue({ post });
    const answer = await loadExportApi().requestViewPdf(WORKSPACE, VIEW);

    expect(answer).toEqual({ kind: 'file', blob: expect.any(Blob), filename: 'Notes.pdf' });
    expect(post).toHaveBeenCalledWith(
      `/api/export/view/${WORKSPACE}/${VIEW}/pdf`,
      undefined,
      expect.objectContaining({ headers: { Prefer: 'respond-async' }, responseType: 'blob' })
    );
  });

  it('returns the job of an export that a Worker renders', async () => {
    const accepted = job('queued');
    const post = jest.fn().mockResolvedValue({
      status: 202,
      data: new Blob([JSON.stringify({ code: 0, data: accepted, message: 'ok' })], { type: 'application/json' }),
      headers: { 'content-type': 'application/json' },
    });

    mockGetAxios.mockReturnValue({ post });
    const answer = await loadExportApi().requestViewPdf(WORKSPACE, VIEW, { pageSize: 'a3' });

    expect(answer).toEqual({ kind: 'job', job: accepted });
    expect(post.mock.calls[0][2].params).toMatchObject({ page_size: 'a3', include_nested: true });
  });

  it('asks for the file without a job, from then on, once a request offering one got no answer', async () => {
    const noAnswer = new AxiosError('Network Error', 'ERR_NETWORK');
    const post = jest
      .fn()
      .mockRejectedValueOnce(noAnswer)
      .mockResolvedValue(fileAnswer('Notes.pdf'));

    mockGetAxios.mockReturnValue({ post });
    const api = loadExportApi();

    await expect(api.requestViewPdf(WORKSPACE, VIEW)).resolves.toMatchObject({ kind: 'file' });
    await expect(api.requestViewPdf(WORKSPACE, VIEW)).resolves.toMatchObject({ kind: 'file' });

    expect(post).toHaveBeenCalledTimes(3);
    expect(post.mock.calls[0][2].headers).toEqual({ Prefer: 'respond-async' });
    expect(post.mock.calls[1][2].headers).toBeUndefined();
    expect(post.mock.calls[2][2].headers).toBeUndefined();
  });

  it('does not ask again without a job when the server refused the export', async () => {
    const refused = new AxiosError('Request failed', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 403,
      statusText: 'Forbidden',
      data: { code: 1012, message: 'Not allowed' },
      headers: {},
      config: {} as never,
    });
    const post = jest.fn().mockRejectedValue(refused);

    mockGetAxios.mockReturnValue({ post });

    await expect(loadExportApi().requestViewPdf(WORKSPACE, VIEW)).rejects.toMatchObject({ httpStatus: 403 });
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('waitForPdfExportJob', () => {
  it('uses the ZIP extension when the job and response omit a name', async () => {
    const data = new Blob(['PK'], { type: 'application/zip' });
    const get = jest.fn().mockResolvedValue({ status: 200, data, headers: {} });

    mockGetAxios.mockReturnValue({ get });
    const result = await loadExportApi().waitForPdfExportJob(WORKSPACE, job('ready', { file_name: '' }));

    expect(result).toEqual({ blob: data, filename: 'export-view-1.zip' });
  });

  it('waits for the job, reports each new state and downloads its file under the job name', async () => {
    const states = ['running', 'running', 'ready'];
    const get = jest.fn(async (url: string) =>
      url.endsWith('/file') ? fileAnswer() : jobAnswer(job(states.shift()!))
    );
    const onUpdate = jest.fn();

    mockGetAxios.mockReturnValue({ get });
    const result = await loadExportApi().waitForPdfExportJob(WORKSPACE, job('queued'), { onUpdate });

    expect(result).toEqual({ blob: expect.any(Blob), filename: 'Big table.pdf' });
    expect(onUpdate.mock.calls.map(([update]) => update.state)).toEqual(['running', 'ready']);
    // Each look asks the server to answer when the job ends, within 25 seconds.
    expect(get).toHaveBeenCalledWith(
      `/api/export/pdf-jobs/${WORKSPACE}/job-1`,
      expect.objectContaining({ params: { wait_secs: 25 } })
    );
    expect(get).toHaveBeenLastCalledWith(
      `/api/export/pdf-jobs/${WORKSPACE}/job-1/file`,
      expect.objectContaining({ responseType: 'blob' })
    );
  });

  it('ends with the reason of a job that has no file, without asking for one', async () => {
    const get = jest.fn(async () => jobAnswer(job('failed', { failure: 'too_large' })));

    mockGetAxios.mockReturnValue({ get });
    const api = loadExportApi();
    const failure = await api.waitForPdfExportJob(WORKSPACE, job('running')).catch((error: unknown) => error);

    expect(api.isPdfExportJobError(failure)).toBe(true);
    expect(failure).toMatchObject({ pdfExportFailure: 'too_large' });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('cancels the job on the server when the wait is given up', async () => {
    const controller = new AbortController();
    const get = jest.fn(
      (_url: string, config: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          config.signal.addEventListener('abort', () => reject(new AxiosError('canceled', 'ERR_CANCELED')));
        })
    );
    const del = jest.fn().mockResolvedValue(jobAnswer(job('failed', { failure: 'cancelled' })));

    mockGetAxios.mockReturnValue({ get, delete: del });
    const api = loadExportApi();
    const waiting = api.waitForPdfExportJob(WORKSPACE, job('running'), { signal: controller.signal });

    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();

    const error = await waiting.catch((reason: unknown) => reason);

    expect(api.isAbortError(error)).toBe(true);
    expect(del).toHaveBeenCalledWith(`/api/export/pdf-jobs/${WORKSPACE}/job-1`);
  });

  it('looks again after a failure on the way, and gives up at a refusal', async () => {
    const unavailable = new AxiosError('Service Unavailable', 'ERR_BAD_RESPONSE', undefined, undefined, {
      status: 503,
      statusText: 'Service Unavailable',
      data: {},
      headers: {},
      config: {} as never,
    });
    const notFound = new AxiosError('Not Found', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 404,
      statusText: 'Not Found',
      data: { code: 1024, message: 'No such PDF export job' },
      headers: {},
      config: {} as never,
    });
    const get = jest.fn().mockRejectedValueOnce(unavailable).mockRejectedValueOnce(notFound);

    mockGetAxios.mockReturnValue({ get });

    await expect(loadExportApi().waitForPdfExportJob(WORKSPACE, job('running'))).rejects.toMatchObject({
      httpStatus: 404,
    });
    expect(get).toHaveBeenCalledTimes(2);
  });
});
