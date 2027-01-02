import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TextDecoder, TextEncoder } from 'util';

import { WEB_CLIENT_VERSION } from '@/application/compatibility/client-version';
import {
  AccessLevel,
  AuthProvider,
  SpaceInvitePolicy,
  SpaceMemberRole,
  SpaceSidebarEditPolicy,
  SpaceVisibility,
  Types,
} from '@/application/types';

const mockAxiosInstance = {
  interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
  get: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  patch: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  post: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  put: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  delete: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
};

const mockAxiosCreate = jest.fn(() => mockAxiosInstance);
const mockVerifyAndRefreshGoTrueToken = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockCaptureTokenSession = jest.fn(() => ({ generation: 1, userId: null }));
const mockGetTokenParsed = jest.fn(() => null as { user?: { id?: string } } | null);

jest.mock('axios', () => ({
  __esModule: true,
  default: {
    create: mockAxiosCreate,
    getUri: jest.requireActual<typeof import('axios')>('axios').default.getUri,
    isAxiosError: (error: unknown) => Boolean((error as { isAxiosError?: boolean })?.isAxiosError),
  },
  create: mockAxiosCreate,
  isAxiosError: (error: unknown) => Boolean((error as { isAxiosError?: boolean })?.isAxiosError),
}));

jest.mock('@/application/services/js-services/http/gotrue', () => ({
  initGrantService: jest.fn(),
  refreshToken: jest.fn(),
  verifyAndRefreshGoTrueToken: mockVerifyAndRefreshGoTrueToken,
}));

jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => mockCaptureTokenSession(),
  isTokenSessionCurrent: ({ generation }: { generation: number }) => generation !== 0,
  getTokenParsed: () => mockGetTokenParsed(),
  invalidToken: jest.fn(),
}));

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: jest.fn((key: string, defaultValue: string | undefined) =>
    key === 'APPFLOWY_BASE_URL' ? 'https://test.appflowy.cloud' : defaultValue),
  isLocalDevelopment: () => false,
}));

jest.mock('@/assets/icons/check_circle.svg', () => ({}), { virtual: true });
jest.mock('@/assets/icons/close.svg', () => ({}), { virtual: true });
jest.mock('@/assets/icons/error.svg', () => ({}), { virtual: true });
jest.mock('@/assets/icons/warning.svg', () => ({}), { virtual: true });

const baseConfig = {
  baseURL: 'https://api.example.com',
  gotrueURL: 'https://auth.example.com',
  wsURL: 'wss://ws.example.com',
};

describe('http_api client (unit)', () => {
  beforeEach(async () => {
    jest.resetModules();
    localStorage.clear();
    mockAxiosCreate.mockClear();
    mockAxiosInstance.interceptors.request.use.mockReset();
    mockAxiosInstance.interceptors.response.use.mockReset();
    mockAxiosInstance.get.mockReset();
    mockAxiosInstance.patch.mockReset();
    mockAxiosInstance.post.mockReset();
    mockVerifyAndRefreshGoTrueToken.mockReset();
    mockAxiosInstance.put.mockReset();
    mockAxiosInstance.delete.mockReset();
    mockGetTokenParsed.mockReset();
    mockGetTokenParsed.mockReturnValue(null);
    const { updateServerInfo } = await import('@/utils/server-info');

    updateServerInfo('https://test.appflowy.cloud', {
      status: 'available', info: { enable_page_history: true, self_hosted: false },
    });
  });

  it('keeps Pro guidance for JSON envelope and HTTP plan rejections', async () => {
    const core = await import('../core');
    core.initAPIService(baseConfig);
    const payload = { code: 1076, message: 'Form limit reached', retry_after_secs: 5 };
    const expected = {
      code: 1076,
      message: expect.stringContaining('Upgrade this workspace to Pro to use this feature or increase its limits.'),
      retryAfterSecs: 5,
    };

    mockAxiosInstance.post.mockResolvedValue({ status: 200, data: payload });
    await expect(core.executeAPIRequest(() => core.getAxios()?.post('/form'))).rejects.toMatchObject({ ...expected, sourceDomain: 'appflowy.server', diagnosticMessage: payload.message });
    await expect(core.executeAPIVoidRequest(() => core.getAxios()?.post('/publish'))).rejects.toMatchObject({ ...expected, sourceDomain: 'appflowy.server', diagnosticMessage: payload.message });

    mockAxiosInstance.post.mockRejectedValue({
      isAxiosError: true,
      response: { status: 403, data: payload, headers: { 'retry-after': '5' } },
    });
    await expect(core.executeAPIRequest(() => core.getAxios()?.post('/space'))).rejects.toMatchObject({
      ...expected,
      httpStatus: 403,
    });
  });

  it.each([200, 400, 503])('retains future Cloud codes and public metadata under HTTP %s', async (status) => {
    const core = await import('../core');
    core.initAPIService(baseConfig);
    const payload = {
      code: 9001,
      message: 'SQLSTATE: private database diagnostic',
      user_error: { schema_version: 1, reason: 'NEW_CONDITION', message: 'Contact the workspace owner.' },
      retry_after_secs: 17,
    };
    const response = { status, data: payload, headers: { 'x-request-id': 'future-123' } };

    if (status === 200) mockAxiosInstance.post.mockResolvedValue(response);
    else mockAxiosInstance.post.mockRejectedValue({ isAxiosError: true, response });

    for (const execute of [core.executeAPIRequest, core.executeAPIVoidRequest]) {
      await expect(execute(() => core.getAxios()?.post('/future'))).rejects.toMatchObject({
        code: 9001,
        sourceDomain: 'appflowy.server',
        httpStatus: status,
        diagnosticMessage: payload.message,
        message: 'Error 9001: Contact the workspace owner.',
        user_error: payload.user_error,
        retryAfterSecs: 17,
        requestId: 'future-123',
      });
    }
  });

  it.each([undefined, { schema_version: 2, reason: 'FUTURE', message: 'private diagnostic' }])(
    'keeps legacy/future failures generic when optional metadata is unsupported: %j', async (user_error) => {
      const core = await import('../core');
      core.initAPIService(baseConfig);
      mockAxiosInstance.post.mockResolvedValue({
        status: 200, data: { code: 9001, message: 'private diagnostic', user_error },
      });

      await expect(core.executeAPIRequest(() => core.getAxios()?.post('/future'))).rejects.toMatchObject({
        code: 9001, diagnosticMessage: 'private diagnostic',
        message: 'Error 9001: Something went wrong. Contact support if this keeps happening.',
      });
    }
  );

  it('preserves diagnostics across repeated normalization without duplicating upgrade guidance', async () => {
    const { handleAPIError } = await import('../core');
    const original = { code: 1037, message: 'private quota diagnostic' };
    const normalized = handleAPIError(original);

    expect(handleAPIError(normalized)).toEqual(normalized);
    expect(original.message).toBe('private quota diagnostic');
    expect(normalized.diagnosticMessage).toBe(original.message);
    expect(normalized.message).toContain('file');
    expect(normalized.message.match(/Upgrade/g)).toHaveLength(1);
  });

  it.each([429, 503, 1017])('retains non-enumerable Error diagnostics and retry metadata for code %s', async (code) => {
    const { handleAPIError } = await import('../core');
    const { getErrorDiagnostic } = await import('@/utils/errors');
    const original = Object.assign(new Error(`Batch sync rate-limited (${code})`), {
      code, retryAfterSecs: 17, requestId: 'batch-sync-123',
    });
    const normalized = handleAPIError(original);

    expect(normalized).toMatchObject({ code, retryAfterSecs: 17, requestId: 'batch-sync-123' });
    expect(getErrorDiagnostic(normalized)).toBe(original.message);
    expect(normalized.message).not.toContain(original.message);
    expect(handleAPIError(normalized)).toEqual(normalized);
    expect(original.message).toBe(`Batch sync rate-limited (${code})`);
  });

  it('retains an explicitly empty non-enumerable diagnostic instead of generated display text', async () => {
    const { handleAPIError } = await import('../core');
    const { getErrorDiagnostic } = await import('@/utils/errors');
    const original = Object.assign(new Error('space must keep at least one explicit owner'), { code: 1008 });

    Object.defineProperty(original, 'diagnosticMessage', { value: '', enumerable: false });
    const normalized = handleAPIError(original);

    expect(getErrorDiagnostic(normalized)).toBe('');
    expect(normalized.message).not.toContain('Choose another owner');
    expect(getErrorDiagnostic(handleAPIError(normalized))).toBe('');
  });

  it('preserves explicit client validation guidance through repeated HTTP normalization', async () => {
    const { handleAPIError } = await import('../core');
    const { ClientValidationError, clientValidationMessages } = await import('@/application/errors/client-validation-error');
    const { getErrorDiagnostic, getErrorMessage } = await import('@/utils/errors');
    const error = new ClientValidationError('FORM_DEEP_DUPLICATE_UNAVAILABLE');
    const normalized = handleAPIError(error);

    expect(getErrorMessage(error)).toBe(clientValidationMessages.FORM_DEEP_DUPLICATE_UNAVAILABLE);
    expect(normalized.sourceDomain).toBe('client');
    expect(getErrorMessage(normalized)).toContain(clientValidationMessages.FORM_DEEP_DUPLICATE_UNAVAILABLE);
    expect(getErrorDiagnostic(normalized)).toBe(error.message);
    expect(handleAPIError(normalized)).toEqual(normalized);
    expect(getErrorMessage(new Error(error.message))).not.toContain(error.message);
  });

  it.each([
    { error: { code: -1, sourceDomain: 'appflowy.server', message: 'Unhandled' }, retries: false },
    { error: { code: 503, sourceDomain: 'appflowy.server', message: 'Future Cloud code' }, retries: false },
    { error: { isAxiosError: true, code: 'ERR_CANCELED', message: 'cancelled' }, retries: false },
    { error: { isAxiosError: true, code: 'ERR_NETWORK', message: 'offline' }, retries: true },
    { error: { code: 1017, httpStatus: 503, sourceDomain: 'appflowy.server', message: 'Internal' }, retries: true },
  ])('keeps retry classification separate from presentation: $error', async ({ error, retries }) => {
    const { withRetry } = await import('../core');
    const operation = jest.fn<() => Promise<string>>().mockRejectedValueOnce(error).mockResolvedValue('ok');
    const result = withRetry(operation, { delays: [0] });

    if (retries) await expect(result).resolves.toBe('ok');
    else await expect(result).rejects.toBe(error);
    expect(operation).toHaveBeenCalledTimes(retries ? 2 : 1);
  });

  it.each(['https://selfhost.example.com', 'http://localhost:8000'])(
    'preserves self-hosted limit errors from envelopes, HTTP errors and uploads on %s', async (baseUrl) => {
      const { getConfigValue } = await import('@/utils/runtime-config');

      jest.mocked(getConfigValue).mockImplementation((key, fallback) => key === 'APPFLOWY_BASE_URL' ? baseUrl : fallback);
      const { updateServerInfo } = await import('@/utils/server-info');

      updateServerInfo(baseUrl, { status: 'available', info: { enable_page_history: true, self_hosted: true } });
      const core = await import('../core');
      const { uploadFile } = await import('../file-api');

      core.initAPIService({ ...baseConfig, baseURL: baseUrl });
      const payload = { code: 1037, message: 'private quota diagnostic',
        user_error: { schema_version: 1, reason: 'ADMIN_UPLOAD_LIMIT', message: 'Your administrator limits files to 100 MB' },
      };
      const expected = { code: 1037, message: 'Error 1037: Your administrator limits files to 100 MB', diagnosticMessage: payload.message, user_error: payload.user_error };

      mockAxiosInstance.post.mockResolvedValue({ status: 200, data: payload });
      await expect(core.executeAPIRequest(() => core.getAxios()?.post('/upload'))).rejects.toMatchObject(expected);
      await expect(core.executeAPIVoidRequest(() => core.getAxios()?.post('/upload'))).rejects.toMatchObject(expected);

      mockAxiosInstance.put.mockRejectedValue({ isAxiosError: true, response: { status: 413, data: payload } });
      await expect(uploadFile('workspace-id', 'view-id', new File(['abc'], 'test.txt'))).rejects.toMatchObject(expected);

      mockAxiosInstance.put.mockRejectedValue({ isAxiosError: true, response: { status: 413, data: '' } });
      await expect(uploadFile('workspace-id', 'view-id', new File(['abc'], 'test.txt'))).rejects.toMatchObject({
        message: 'File size is too large.',
      });
    }
  );

  it.each([200, 403])('rejects a JSON plan error returned as a PDF Blob with HTTP %s', async (status) => {
    const core = await import('../core');
    const { getViewPdfBlob } = await import('../export-api');
    core.initAPIService(baseConfig);
    const json = JSON.stringify({ code: 1076, message: 'Linked pages require a subscription' });
    const blob = new Blob([json], { type: 'application/json' });

    // jsdom's Blob predates the browser Blob.text API.
    Object.defineProperty(blob, 'text', { value: async () => json });
    const response = { status, data: blob, headers: { 'content-type': 'application/json' } };

    if (status === 200) mockAxiosInstance.post.mockResolvedValue(response);
    else mockAxiosInstance.post.mockRejectedValue({ isAxiosError: true, response });

    await expect(getViewPdfBlob('workspace-id', 'view-id')).rejects.toMatchObject({
      code: 1076,
      message: expect.stringContaining('Upgrade this workspace to Pro to use this feature or increase its limits.'),
    });
  });

  it('keeps PDF downloads intact and never buffers their contents as error text', async () => {
    const core = await import('../core');
    const { getViewPdfBlob } = await import('../export-api');
    core.initAPIService(baseConfig);
    const blob = new Blob(['%PDF-1.7'], { type: 'application/pdf' });
    const readText = jest.fn();

    Object.defineProperty(blob, 'text', { value: readText });
    mockAxiosInstance.post.mockResolvedValue({
      status: 200,
      data: blob,
      headers: { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="page.pdf"' },
    });
    await expect(getViewPdfBlob('workspace-id', 'view-id')).resolves.toEqual({ blob, filename: 'page.pdf' });
    expect(readText).not.toHaveBeenCalled();
  });

  it('sends database paper options only when the caller chooses them', async () => {
    const core = await import('../core');
    const { getViewPdfBlob } = await import('../export-api');
    core.initAPIService(baseConfig);
    mockAxiosInstance.post.mockResolvedValue({
      status: 200,
      data: new Blob(['%PDF-1.7'], { type: 'application/pdf' }),
      headers: { 'content-type': 'application/pdf' },
    });

    await getViewPdfBlob('workspace-id', 'document-view');
    await getViewPdfBlob('workspace-id', 'board-view', { includeNested: false, pageSize: 'a3', landscape: true });

    const [documentCall, databaseCall] = mockAxiosInstance.post.mock.calls;

    expect(documentCall[0]).toBe('/api/export/view/workspace-id/document-view/pdf');
    expect(documentCall[2].params).not.toHaveProperty('page_size');
    expect(documentCall[2].params).not.toHaveProperty('landscape');
    expect(databaseCall[0]).toBe('/api/export/view/workspace-id/board-view/pdf');
    expect(databaseCall[2].params).toMatchObject({ include_nested: false, page_size: 'a3', landscape: true });
  });

  it.each([200, 400, 503])('preserves Cloud errors returned as history ArrayBuffers under HTTP %s', async (status) => {
    global.TextDecoder = TextDecoder as typeof global.TextDecoder;
    const core = await import('../core');
    const { previewDatabaseVersion, getDatabaseHistoryRows } = await import('../database-history-api');

    core.initAPIService(baseConfig);
    for (const user_error of [undefined, { schema_version: 1, reason: 'EXPORT_BUSY', message: 'Wait for the current export.', locale: 'en' }]) {
      const payload = { code: 1073, message: 'Private database history diagnostic', user_error, retry_after_secs: 17 };
      const response = { status, data: new Uint8Array(new TextEncoder().encode(JSON.stringify(payload))).buffer,
        headers: { 'content-type': 'application/json', 'x-request-id': 'history-123', 'retry-after': '11' } };

      if (status === 200) mockAxiosInstance.get.mockResolvedValue(response);
      else mockAxiosInstance.get.mockRejectedValue({ isAxiosError: true, response });

      for (const request of [previewDatabaseVersion, getDatabaseHistoryRows]) {
        await expect(request('workspace', 'database', 'version')).rejects.toMatchObject({
          code: 1073, sourceDomain: 'appflowy.server', httpStatus: status,
          diagnosticMessage: payload.message, requestId: 'history-123', retryAfterSecs: 11,
          message: user_error?.message ?? 'Other exports are in progress. Wait for one to finish.',
          ...(user_error ? { user_error } : {}),
        });
      }
    }
  });

  it.each([200, 400])('normalizes binary publishing failures under HTTP %s', async (status) => {
    global.TextEncoder = TextEncoder;
    const core = await import('../core');
    const { publishCollabs } = await import('../publish-api');

    core.initAPIService(baseConfig);
    for (const user_error of [undefined, { schema_version: 1, reason: 'EXPORT_BUSY', message: 'Wait for the current export.', locale: 'en' }]) {
      const payload = { code: 1073, message: 'Private publication diagnostic', user_error };
      const response = { status, data: payload, headers: { 'x-request-id': 'publish-123' } };

      if (status === 200) mockAxiosInstance.post.mockResolvedValue(response);
      else mockAxiosInstance.post.mockRejectedValue({ isAxiosError: true, response });
      await expect(publishCollabs('workspace', [])).rejects.toMatchObject({
        code: 1073, httpStatus: status, requestId: 'publish-123', diagnosticMessage: payload.message,
        message: user_error?.message ?? 'Other exports are in progress. Wait for one to finish.',
      });
    }
  });

  it('keeps history binary success and bare HTTP failures compatible', async () => {
    const core = await import('../core');
    const { previewDatabaseVersion } = await import('../database-history-api');

    core.initAPIService(baseConfig);
    const bytes = new Uint8Array([1, 2, 3]);

    mockAxiosInstance.get.mockResolvedValue({ status: 200, data: bytes.buffer,
      headers: { 'content-type': 'application/octet-stream' } });
    await expect(previewDatabaseVersion('w', 'd', 'v')).resolves.toEqual(bytes);

    const error = { isAxiosError: true, response: { status: 404, data: new Uint8Array(new TextEncoder().encode('Not Found')).buffer,
      headers: { 'content-type': 'text/plain', 'x-request-id': 'legacy-404' } } };

    mockAxiosInstance.get.mockRejectedValue(error);
    await expect(previewDatabaseVersion('w', 'd', 'v')).rejects.toEqual(core.handleAPIError(error));
  });

  it('rejects malformed or oversized JSON on binary endpoints without buffering large bodies', async () => {
    const core = await import('../core');
    const { getViewPdfBlob } = await import('../export-api');

    core.initAPIService(baseConfig);
    const malformed = new Blob(['{not json'], { type: 'application/json' });
    const oversized = new Blob(['x'.repeat(64 * 1024 + 1)], { type: 'application/json' });
    const readOversized = jest.fn();

    Object.defineProperty(malformed, 'text', { value: async () => '{not json' });
    Object.defineProperty(oversized, 'text', { value: readOversized });
    for (const blob of [malformed, oversized]) {
      mockAxiosInstance.post.mockResolvedValue({ status: 200, data: blob, headers: { 'content-type': 'application/json' } });
      await expect(getViewPdfBlob('workspace', 'view')).rejects.toMatchObject({
        code: -1, message: 'Error -1: Something went wrong. Contact support if this keeps happening.',
      });
    }

    expect(readOversized).not.toHaveBeenCalled();
  });

  it('retains response references and retry metadata when a PDF export returns a JSON error', async () => {
    const core = await import('../core');
    const { getViewPdfBlob } = await import('../export-api');

    core.initAPIService(baseConfig);
    const json = JSON.stringify({ code: 1073, message: 'Private export diagnostic',
      user_error: { schema_version: 1, reason: 'EXPORT_BUSY', message: 'Wait for the current export.', locale: 'en' } });
    const blob = new Blob([json], { type: 'application/json' });

    Object.defineProperty(blob, 'text', { value: async () => json });
    mockAxiosInstance.post.mockRejectedValue({ isAxiosError: true, response: {
      status: 503, data: blob,
      headers: { 'content-type': 'application/json', 'x-request-id': 'pdf-123', 'retry-after': '11' },
    } });
    await expect(getViewPdfBlob('workspace', 'view')).rejects.toMatchObject({
      code: 1073, httpStatus: 503, requestId: 'pdf-123', retryAfterSecs: 11,
      message: 'Wait for the current export.', diagnosticMessage: 'Private export diagnostic',
    });
  });

  it('preserves single-upload upgrade errors in successful HTTP envelopes', async () => {
    const core = await import('../core');
    const { uploadFile } = await import('../file-api');
    core.initAPIService(baseConfig);
    mockAxiosInstance.put.mockResolvedValue({ status: 200, data: { code: 1037, message: 'Single Upload Limit Exceeded' } });

    await expect(uploadFile('workspace-id', 'view-id', new File(['abc'], 'test.txt'))).rejects.toMatchObject({
      code: 1037,
      message: expect.stringContaining('Upgrade this workspace to Pro to use this feature or increase its limits.'),
    });
  });

  it('surfaces multipart creation plan errors without uploading any parts', async () => {
    const core = await import('../core');
    const { uploadFileMultipart } = await import('../multipart-upload');
    core.initAPIService(baseConfig);
    mockAxiosInstance.post.mockResolvedValue({ status: 200, data: { code: 1037, message: 'Single Upload Limit Exceeded' } });

    await expect(uploadFileMultipart({
      workspaceId: 'workspace-id', viewId: 'view-id', file: new File(['abc'], 'test.txt'),
    })).rejects.toMatchObject({
      code: 1037,
      message: expect.stringContaining('Upgrade this workspace to Pro to use this feature or increase its limits.'),
    });
    expect(mockAxiosInstance.put).not.toHaveBeenCalled();
  });

  it.each([
    { phase: 'part', hosted: true },
    { phase: 'completion', hosted: true },
    { phase: 'part', hosted: false },
    { phase: 'completion', hosted: false },
  ])('surfaces multipart $phase quota denials without retrying them (cloud: $hosted)', async ({ phase, hosted }) => {
    if (!hosted) {
      const { getConfigValue } = await import('@/utils/runtime-config');

      jest.mocked(getConfigValue).mockImplementation((key, fallback) =>
        key === 'APPFLOWY_BASE_URL' ? 'https://selfhost.example.com' : fallback);
      const { updateServerInfo } = await import('@/utils/server-info');

      updateServerInfo('https://selfhost.example.com', { status: 'available', info: { enable_page_history: true, self_hosted: true } });
    }
    const core = await import('../core');
    const { uploadFileMultipart } = await import('../multipart-upload');
    core.initAPIService(baseConfig);
    const file = new File(['abc'], 'test.txt');
    const chunk = new Blob(['abc']);

    Object.defineProperty(chunk, 'arrayBuffer', { value: async () => new ArrayBuffer(3) });
    jest.spyOn(file, 'slice').mockReturnValue(chunk);
    mockAxiosInstance.post.mockResolvedValue({ data: { code: 0, data: { upload_id: 'upload-id', file_id: 'file-id' } } });
    mockAxiosInstance.get.mockResolvedValue({ data: { code: 0, data: { parts: [] } } });
    if (phase === 'completion') {
      mockAxiosInstance.put.mockResolvedValueOnce({ data: { code: 0, data: { e_tag: 'etag', part_num: 1 } } });
    }

    mockAxiosInstance.put.mockResolvedValueOnce({ data: { code: 1028, message: 'Storage limit reached' } });

    await expect(uploadFileMultipart({ workspaceId: 'workspace-id', viewId: 'view-id', file })).rejects.toMatchObject({
      code: 1028,
      message: hosted ? expect.stringContaining('Upgrade this workspace to Pro to use this feature or increase its limits.') : 'This workspace has reached its storage limit.',
      diagnosticMessage: 'Storage limit reached',
    });
    expect(mockAxiosInstance.put).toHaveBeenCalledTimes(phase === 'part' ? 1 : 2);
  });

  it('initializes axios instance once with provided config', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);

    expect(mockAxiosCreate).toHaveBeenCalledTimes(1);
    expect(mockAxiosCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: baseConfig.baseURL,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    expect(module.getAxiosInstance()).toBe(mockAxiosInstance);

    // Subsequent init calls should no-op
    module.initAPIService({ ...baseConfig, baseURL: 'https://ignored.example.com' });
    expect(mockAxiosCreate).toHaveBeenCalledTimes(1);
  });

  it('fetches row documents with their parent database context', async () => {
    const module = await import('../http_api');

    module.initAPIService(baseConfig);
    mockAxiosInstance.get.mockResolvedValueOnce({
      data: {
        code: 0,
        data: {
          doc_state: [1, 2, 3],
          object_id: 'document-1',
        },
      },
    });

    await expect(
      module.getCollab('workspace-1', 'document-1', Types.Document, {
        database_id: 'database-1',
        database_view_id: 'database-view-1',
        row_id: 'row-1',
      })
    ).resolves.toEqual({ data: new Uint8Array([1, 2, 3]) });
    expect(mockAxiosInstance.get).toHaveBeenCalledWith('/api/workspace/v1/workspace-1/collab/document-1', {
      params: {
        collab_type: Types.Document,
        database_id: 'database-1',
        row_id: 'row-1',
        row_document_id: 'document-1',
      },
    });
  });

  it('re-exports space-group ACL update and revoke clients', async () => {
    const module = await import('../http_api');

    module.initAPIService(baseConfig);
    const payload = {
      role: SpaceMemberRole.Owner,
      access_level: AccessLevel.FullAccess,
    };
    const updatedGroup = {
      group_id: 'group-1',
      name: 'Engineering',
      role: SpaceMemberRole.Owner,
      access_level: AccessLevel.FullAccess,
      member_count: 2,
      source: 'manual',
    };

    mockAxiosInstance.patch.mockResolvedValueOnce({
      data: { code: 0, data: updatedGroup },
    });
    mockAxiosInstance.delete.mockResolvedValueOnce({
      status: 200,
      data: { code: 0 },
    });

    await expect(module.updateSpaceGroupPermission('workspace-1', 'space-1', 'group-1', payload)).resolves.toEqual(
      updatedGroup
    );
    expect(mockAxiosInstance.patch).toHaveBeenCalledWith(
      '/api/workspace/workspace-1/spaces/space-1/group/group-1',
      payload
    );

    await expect(module.removeSpaceGroupPermission('workspace-1', 'space-1', 'group-1')).resolves.toBeUndefined();
    expect(mockAxiosInstance.delete).toHaveBeenCalledWith('/api/workspace/workspace-1/spaces/space-1/group/group-1');
  });

  it('grants a workspace group on a space through the space group route', async () => {
    const module = await import('../http_api');

    module.initAPIService(baseConfig);
    const payload = {
      role: SpaceMemberRole.Member,
      access_level: AccessLevel.ReadAndWrite,
    };
    const grantedGroup = {
      group_id: 'group-1',
      name: 'Engineering',
      role: SpaceMemberRole.Member,
      access_level: AccessLevel.ReadAndWrite,
      member_count: 12,
      source: 'manual',
    };

    mockAxiosInstance.post.mockResolvedValueOnce({
      data: { code: 0, data: grantedGroup },
    });

    await expect(module.addSpaceGroupPermission('workspace-1', 'space-1', 'group-1', payload)).resolves.toEqual(
      grantedGroup
    );
    expect(mockAxiosInstance.post).toHaveBeenCalledWith(
      '/api/workspace/workspace-1/spaces/space-1/group/group-1',
      payload
    );
  });

  it('keeps a body that is not JSON untouched while preserving exact uids on real payloads', async () => {
    const module = await import('../http_api');
    const { parseResponseWithExactUid } = await import('../workspace-api');

    module.initAPIService(baseConfig);
    mockAxiosInstance.get.mockResolvedValueOnce({
      data: { code: 0, data: { members: [], groups: [] } },
    });

    await module.getSpaceMembers('workspace-1', 'space-1');

    const [, config] = mockAxiosInstance.get.mock.calls[0] as [string, { transformResponse: [(data: unknown) => unknown] }];
    const [transform] = config.transformResponse;

    // A 304 Not Modified arrives with an empty body before the ETag replay
    // interceptor runs; the transform must not throw on it.
    expect(transform('')).toBe('');
    expect(transform('   ')).toBe('   ');
    expect(transform(undefined)).toBeUndefined();
    // Nor on the text of a 401 or of a proxy: the interceptors must see the status.
    expect(transform('Unauthorized')).toBe('Unauthorized');
    expect(transform('<html><h1>502 Bad Gateway</h1></html>')).toBe('<html><h1>502 Bad Gateway</h1></html>');
    expect(transform).toBe(parseResponseWithExactUid);
    // Oversized uids survive as strings instead of losing precision.
    expect(transform('{"members":[{"uid":3456789012345678901,"email":"a@b.c"}]}')).toEqual({
      members: [{ uid: '3456789012345678901', email: 'a@b.c' }],
    });
  });

  it('keeps the exact uid of the person who verified a page', async () => {
    const { initAPIService } = await import('../http_api');
    const api = await import('../page-verification-api');
    const { parseResponseWithExactUid } = await import('../workspace-api');
    const expected = expect.objectContaining({ transformResponse: [parseResponseWithExactUid] });

    initAPIService(baseConfig);
    for (const method of ['get', 'post', 'put', 'delete'] as const) {
      mockAxiosInstance[method].mockResolvedValueOnce({ data: { code: 0, data: {} } });
    }

    await api.getPageVerification('workspace', 'page');
    await api.batchPageVerification('workspace', ['page']);
    await api.verifyPage('workspace', 'page', { kind: 'indefinitely' });
    await api.removePageVerification('workspace', 'page');
    expect(mockAxiosInstance.get).toHaveBeenLastCalledWith(expect.any(String), expected);
    expect(mockAxiosInstance.post).toHaveBeenLastCalledWith(expect.any(String), expect.anything(), expected);
    expect(mockAxiosInstance.put).toHaveBeenLastCalledWith(expect.any(String), expect.anything(), expected);
    expect(mockAxiosInstance.delete).toHaveBeenLastCalledWith(expect.any(String), expected);
  });

  it('re-exports the atomic structured space update client', async () => {
    const module = await import('../http_api');

    module.initAPIService(baseConfig);
    const payload = {
      name: 'Private space',
      space_icon: 'lock',
      space_icon_color: '#123456',
      permission: {
        visibility: SpaceVisibility.Private,
        owner_access_level: AccessLevel.FullAccess,
        member_default_access_level: AccessLevel.ReadAndWrite,
        invite_policy: SpaceInvitePolicy.OwnersOnly,
        sidebar_edit_policy: SpaceSidebarEditPolicy.OwnersOnly,
        invite_link_enabled: false,
        security: {
          disable_guests: false,
          disable_public_links: false,
          disable_export: false,
        },
      },
    };

    mockAxiosInstance.patch.mockResolvedValueOnce({
      data: { code: 0, data: { view_id: 'space-1' } },
    });

    await expect(module.updateStructuredSpace('workspace-1', 'space-1', payload)).resolves.toEqual({
      view_id: 'space-1',
    });
    expect(mockAxiosInstance.patch).toHaveBeenCalledTimes(1);
    expect(mockAxiosInstance.patch).toHaveBeenCalledWith('/api/workspace/workspace-1/spaces/space-1', payload);
    expect(mockAxiosInstance.patch.mock.calls[0][0]).not.toBe('/api/workspace/workspace-1/space/space-1');
    expect(mockAxiosInstance.patch.mock.calls[0][1]).not.toHaveProperty('space_permission');
    expect(mockAxiosInstance.patch.mock.calls[0][1].permission).not.toHaveProperty('everyone_else_access_level');
  });

  it('lists structured spaces with their permission settings', async () => {
    const module = await import('../http_api');

    module.initAPIService(baseConfig);
    const spaces = {
      spaces: [
        {
          space_id: 'space-public',
          name: 'General',
          permission: {
            visibility: SpaceVisibility.Public,
            owner_access_level: AccessLevel.FullAccess,
            member_default_access_level: AccessLevel.ReadAndWrite,
            invite_policy: SpaceInvitePolicy.OwnersOnly,
            sidebar_edit_policy: SpaceSidebarEditPolicy.OwnersOnly,
            invite_link_enabled: false,
            security: {
              disable_guests: false,
              disable_public_links: false,
              disable_export: false,
            },
          },
          current_user_access_level: AccessLevel.FullAccess,
          explicit_member_count: 1,
          is_explicit_member: true,
          can_leave: false,
        },
      ],
    };

    mockAxiosInstance.get.mockResolvedValueOnce({ data: { code: 0, data: spaces } });

    await expect(module.getSpaces('workspace-1')).resolves.toEqual(spaces);
    expect(mockAxiosInstance.get).toHaveBeenCalledWith('/api/workspace/workspace-1/spaces');
  });

  it('gets only the group grants owned by a view', async () => {
    const module = await import('../http_api');

    module.initAPIService(baseConfig);
    const directGroup = {
      group_id: 'group-1',
      name: 'Engineering',
      access_level: AccessLevel.ReadOnly,
      member_count: 2,
      source: 'direct',
    };

    mockAxiosInstance.get.mockResolvedValueOnce({
      data: { code: 0, data: { groups: [directGroup] } },
    });

    await expect(module.getSharedGroups('workspace-1', 'page-1')).resolves.toEqual([directGroup]);
    expect(mockAxiosInstance.get).toHaveBeenCalledWith('/api/workspace/workspace-1/views/page-1/group');
  });

  it('maps auth providers from API response', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);

    mockAxiosInstance.get.mockResolvedValueOnce({
      data: {
        code: 0,
        data: {
          count: 3,
          providers: ['google', 'apple', 'ldap'],
          signup_disabled: false,
          mailer_autoconfirm: true,
          ldap_providers: [
            { id: 'corp-directory-id', name: '  Corporate Directory  ' },
            { id: 'partner-directory-id', name: 'Partners' },
            // Duplicate ids cannot become duplicate React keys or choices.
            { id: 'corp-directory-id', name: 'Duplicate' },
            { id: '   ', name: 'Missing id' },
          ],
        },
      },
    });

    const { providers, ldapProviders } = await module.getAuthProviders();
    expect(providers).toEqual([AuthProvider.GOOGLE, AuthProvider.APPLE, AuthProvider.LDAP]);
    expect(ldapProviders).toEqual([
      { id: 'corp-directory-id', name: 'Corporate Directory' },
      { id: 'partner-directory-id', name: 'Partners' },
    ]);
    expect(mockAxiosInstance.get).toHaveBeenCalledWith('/api/server-info/auth-providers');
  });

  it('passes custom providers through and leaves a blank name blank', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);

    mockAxiosInstance.get.mockResolvedValueOnce({
      data: {
        code: 0,
        data: {
          count: 3,
          providers: ['google', 'custom:okta-prod', 'custom:keycloak'],
          signup_disabled: false,
          mailer_autoconfirm: true,
          custom_providers: [
            { identifier: 'custom:okta-prod', name: '  Okta Production  ' },
            // A blank name must not be backfilled with the identifier — the
            // caller derives a nicer label from it than "custom:keycloak".
            { identifier: 'custom:keycloak', name: '   ' },
            // Not advertised in `providers`, so it is carried but unused.
            { identifier: 'not-custom', name: 'Ignored' },
          ],
        },
      },
    });

    const { providers, customProviders, ldapProviders } = await module.getAuthProviders();

    expect(providers).toEqual([AuthProvider.GOOGLE, 'custom:okta-prod', 'custom:keycloak']);
    expect(customProviders).toEqual([
      { identifier: 'custom:okta-prod', name: 'Okta Production' },
      { identifier: 'custom:keycloak', name: '' },
    ]);
    expect(ldapProviders).toEqual([]);
  });

  it('drops a bare custom prefix and deduplicates repeated providers', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);

    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    mockAxiosInstance.get.mockResolvedValueOnce({
      data: {
        code: 0,
        data: {
          count: 5,
          // `custom:` names no provider, and the repeats would collide as React
          // keys once each entry becomes a login button.
          providers: ['google', 'custom:', 'custom:okta', 'google', 'custom:okta'],
          signup_disabled: false,
          mailer_autoconfirm: true,
          custom_providers: [
            { identifier: 'custom:', name: 'Nameless' },
            { identifier: 'custom:okta', name: 'Okta' },
          ],
        },
      },
    });

    const { providers, customProviders } = await module.getAuthProviders();

    expect(providers).toEqual([AuthProvider.GOOGLE, 'custom:okta']);
    expect(customProviders).toEqual([{ identifier: 'custom:okta', name: 'Okta' }]);
    expect(warnSpy).toHaveBeenCalledWith('Unknown auth provider from server: custom:');
    warnSpy.mockRestore();
  });

  it('returns bootstrap data without acting on a server restore identifier', async () => {
    const module = await import('../http_api');

    module.initAPIService(baseConfig);
    const id = '11111111-1111-4111-8111-111111111111';
    const storageKey = 'af_server_restore:v1:https://test.appflowy.cloud';
    const previousId = '00000000-0000-0000-0000-000000000000';

    localStorage.setItem(storageKey, previousId);
    mockAxiosInstance.get.mockResolvedValue({ data: {
      code: 0, data: { version: '0.19.0', server_restore_id: id, enable_page_history: true },
    } });

    await expect(module.getServerInfo()).resolves.toMatchObject({ version: '0.19.0', enable_page_history: true });
    expect(localStorage.getItem(storageKey)).toBe(previousId);
    expect(mockAxiosInstance.get).toHaveBeenCalledTimes(1);
  });

  it('bounds and cancels server-info requests while identifying the web platform and bundle version', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);
    const abortController = new AbortController();

    mockAxiosInstance.get.mockResolvedValueOnce({
      data: {
        code: 0,
        data: {
          enable_page_history: true,
          ai_enabled: true,
          version: '0.18.0',
          min_web_client_version: '0.17.1',
        },
      },
    });

    await expect(module.getServerInfo(abortController.signal)).resolves.toEqual({
      enable_page_history: true,
      ai_enabled: true,
      version: '0.18.0',
      min_web_client_version: '0.17.1',
    });
    expect(mockAxiosInstance.get).toHaveBeenCalledTimes(1);
    expect(mockAxiosInstance.get).toHaveBeenCalledWith('/api/server-info', {
      headers: {
        'x-platform': 'web',
        'client-version': WEB_CLIENT_VERSION,
      },
      signal: abortController.signal,
      timeout: 10_000,
    });
  });

  it('recovers a legacy server version without importing native-client flags or floors', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);
    const controller = new AbortController();
    const webInfo = { enable_page_history: true, ai_enabled: true };

    mockAxiosInstance.get
      .mockResolvedValueOnce({ data: { code: 0, data: webInfo } })
      .mockResolvedValueOnce({ data: { code: 0, data: {
        version: '0.17.0', enable_page_history: false, ai_enabled: false, min_client_version: '0.14.1',
      } } });

    await expect(module.getServerInfo(controller.signal)).resolves.toEqual({ ...webInfo, version: '0.17.0' });
    expect(mockAxiosInstance.get).toHaveBeenLastCalledWith('/api/server-info', {
      headers: { 'x-platform': 'app' }, timeout: 10_000, signal: controller.signal,
    });
  });

  it('keeps web capabilities and unknown compatibility when the legacy version request fails', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);
    const webInfo = { enable_page_history: true, ai_enabled: false };

    mockAxiosInstance.get
      .mockResolvedValueOnce({ data: { code: 0, data: webInfo } })
      .mockRejectedValueOnce(new Error('legacy endpoint unavailable'));

    await expect(module.getServerInfo()).resolves.toEqual(webInfo);
  });

  it('does not log LDAP session tokens from the response envelope', async () => {
    const module = await import('../http_api');
    const auth = await import('../auth-api');
    module.initAPIService(baseConfig);

    const tokens = {
      access_token: 'secret-access-token',
      refresh_token: 'secret-refresh-token',
    };
    const debugSpy = jest.spyOn(console, 'debug').mockImplementation(() => undefined);
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => undefined);

    mockAxiosInstance.post.mockResolvedValueOnce({
      data: {
        code: 0,
        message: 'OK',
        data: tokens,
      },
      config: {
        baseURL: baseConfig.baseURL,
        method: 'post',
        url: '/api/auth/ldap/login',
      },
    });
    mockVerifyAndRefreshGoTrueToken.mockResolvedValueOnce(undefined);

    await auth.signInWithLdap('alice', 'alice-secret-pw');

    expect(mockCaptureTokenSession.mock.invocationCallOrder.at(-1)).toBeLessThan(mockAxiosInstance.post.mock.invocationCallOrder.at(-1)!);

    const requestLog = debugSpy.mock.calls.find(([message]) => message === '[executeAPIRequest]');

    expect(requestLog?.[1]).toEqual(
      expect.objectContaining({
        method: 'POST',
        url: `${baseConfig.baseURL}/api/auth/ldap/login`,
        response_code: 0,
      })
    );
    expect(requestLog?.[1]).not.toHaveProperty('response_data');
    expect(JSON.stringify(debugSpy.mock.calls)).not.toContain(tokens.access_token);
    expect(JSON.stringify(debugSpy.mock.calls)).not.toContain(tokens.refresh_token);
    expect(mockAxiosInstance.post).toHaveBeenCalledWith('/api/auth/ldap/login', {
      username: 'alice',
      password: 'alice-secret-pw',
    }, { skipSessionAuth: true });
    expect(mockVerifyAndRefreshGoTrueToken).toHaveBeenCalledWith({
      session: { generation: 1, userId: null },
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      logContext: 'signInWithLdap',
    });

    debugSpy.mockRestore();
    infoSpy.mockRestore();
  });

  it('routes LDAP credentials to the selected connection', async () => {
    const module = await import('../http_api');
    const auth = await import('../auth-api');
    module.initAPIService(baseConfig);

    mockAxiosInstance.post.mockResolvedValueOnce({
      data: {
        code: 0,
        data: {
          access_token: 'access-token',
          refresh_token: 'refresh-token',
        },
      },
    });
    mockVerifyAndRefreshGoTrueToken.mockResolvedValueOnce(undefined);

    await auth.signInWithLdap('alice@example.com', 'alice-secret-pw', 'corp-directory-id');

    expect(mockAxiosInstance.post).toHaveBeenCalledWith('/api/auth/ldap/login', {
      username: 'alice@example.com',
      password: 'alice-secret-pw',
      connection_id: 'corp-directory-id',
    }, { skipSessionAuth: true });
  });

  it('keeps failed response bodies, request data and query strings out of default logs', async () => {
    const core = await import('../core');
    core.initAPIService(baseConfig);
    const debugSpy = jest.spyOn(console, 'debug').mockImplementation(() => undefined);
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const config = { method: 'post', url: '/export?query=private-query', data: 'private-request' };

    try {
      mockAxiosInstance.post.mockResolvedValueOnce({
        status: 200, config,
        data: { code: 1073, message: 'private-diagnostic', data: 'private-data', request_id: 'export-1' },
      });
      await expect(core.executeAPIRequest(() => core.getAxios()?.post('/export'))).rejects.toMatchObject({
        code: 1073, diagnosticMessage: 'private-diagnostic', requestId: 'export-1', httpStatus: 200,
      });
      expect(debugSpy).toHaveBeenCalledWith('[executeAPIRequest]', {
        method: 'POST', url: '/export', response_code: 1073,
      });

      mockAxiosInstance.post.mockResolvedValueOnce({ status: 204, config, data: undefined });
      await expect(core.executeAPIRequest(() => core.getAxios()?.post('/export'))).rejects.toMatchObject({ code: -1 });
      expect(errorSpy).toHaveBeenCalledWith('[executeAPIRequest] No response data received', { method: 'POST', status: 204 });
      expect(JSON.stringify([...debugSpy.mock.calls, ...errorSpy.mock.calls])).not.toContain('private-');
    } finally {
      debugSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('does not log LDAP credentials when a response has no body', async () => {
    const module = await import('../http_api');
    const auth = await import('../auth-api');
    module.initAPIService(baseConfig);

    const credentials = {
      username: 'alice',
      password: 'alice-secret-pw',
    };
    const debugSpy = jest.spyOn(console, 'debug').mockImplementation(() => undefined);
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => undefined);

    mockAxiosInstance.post.mockResolvedValueOnce({
      data: undefined,
      status: 204,
      statusText: 'No Content',
      config: {
        baseURL: baseConfig.baseURL,
        data: JSON.stringify(credentials),
        method: 'post',
        url: '/api/auth/ldap/login',
      },
    });

    await expect(auth.signInWithLdap(credentials.username, credentials.password)).rejects.toMatchObject({
      code: -1,
      diagnosticMessage: 'No response data received',
      message: 'Error -1: Something went wrong. Contact support if this keeps happening.',
    });

    const serializedLogs = JSON.stringify([...debugSpy.mock.calls, ...errorSpy.mock.calls]);

    expect(serializedLogs).not.toContain(credentials.username);
    expect(serializedLogs).not.toContain(credentials.password);
    expect(errorSpy).toHaveBeenCalledWith('[executeAPIRequest] No response data received', {
      method: 'POST',
      status: 204,
    });
    expect(mockVerifyAndRefreshGoTrueToken).not.toHaveBeenCalled();

    debugSpy.mockRestore();
    errorSpy.mockRestore();
    infoSpy.mockRestore();
  });

  it('falls back to password provider when API responds with error', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);

    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    mockAxiosInstance.get.mockResolvedValueOnce({
      data: {
        code: 400,
        message: 'Invalid request',
      },
    });

    await expect(module.getAuthProviders()).resolves.toEqual({
      providers: [AuthProvider.PASSWORD],
      customProviders: [],
      ldapProviders: [],
    });
    expect(warnSpy).toHaveBeenCalledWith('Auth providers API returned error:', 'Invalid request');
    warnSpy.mockRestore();
  });

  it('returns default provider when transport fails', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);

    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    mockAxiosInstance.get.mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        data: { code: 401, message: 'Unauthorized' },
      },
    });

    await expect(module.getAuthProviders()).resolves.toEqual({
      providers: [AuthProvider.PASSWORD],
      customProviders: [],
      ldapProviders: [],
    });
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('does not call the legacy access-details endpoint after a v2 permission error', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);

    mockAxiosInstance.get.mockResolvedValueOnce({
      data: {
        code: 1012,
        message: 'Not enough permissions',
      },
    });

    await expect(module.getShareDetail('workspace-1', 'page-1', [])).rejects.toMatchObject({
      code: 1012,
    });
    expect(mockAxiosInstance.get).toHaveBeenCalledTimes(1);
    expect(mockAxiosInstance.post).not.toHaveBeenCalled();
  });

  it('does not retry AppFlowy permission codes as HTTP server errors', async () => {
    const { withRetry } = await import('../core');
    const request = jest.fn().mockRejectedValue({ code: 1012, message: 'Not enough permissions' });

    await expect(withRetry(request, { delays: [0, 0, 0] })).rejects.toMatchObject({ code: 1012 });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('still retries an HTTP 429 carrying an AppFlowy application code', async () => {
    const { withRetry } = await import('../core');
    const request = jest
      .fn()
      .mockRejectedValueOnce({
        isAxiosError: true,
        message: 'Busy',
        response: {
          status: 429,
          data: { code: 1079, message: 'Busy' },
          headers: {},
        },
      })
      .mockResolvedValueOnce('ok');

    await expect(withRetry(request, { delays: [0] })).resolves.toBe('ok');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('falls back to legacy access details when v2 is unsupported', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);
    const legacyDetails = { shared_with: [{ email: 'guest@appflowy.io' }] };

    mockAxiosInstance.get.mockRejectedValueOnce({
      isAxiosError: true,
      message: 'Not found',
      response: {
        status: 404,
        data: { message: 'Not found' },
        headers: {},
      },
    });
    mockAxiosInstance.post.mockResolvedValueOnce({ data: { code: 0, data: legacyDetails } });

    await expect(module.getShareDetail('workspace-1', 'page-1', ['parent-1'])).resolves.toEqual(legacyDetails);
    expect(mockAxiosInstance.post).toHaveBeenCalledWith(
      '/api/sharing/workspace/workspace-1/view/page-1/access-details',
      { ancestor_view_ids: ['parent-1'] }
    );
  });

  it('fetches fresh access details after workspace cache invalidation', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);
    const staleDetails = {
      shared_with: [{ email: 'removed@appflowy.io' }],
    };
    const freshDetails = { shared_with: [] };

    mockAxiosInstance.get
      .mockResolvedValueOnce({ data: { code: 0, data: staleDetails } })
      .mockResolvedValueOnce({ data: { code: 0, data: freshDetails } });

    await expect(module.getShareDetail('workspace-1', 'page-1', [])).resolves.toEqual(staleDetails);
    await expect(module.getShareDetail('workspace-1', 'page-1', [])).resolves.toEqual(staleDetails);
    expect(mockAxiosInstance.get).toHaveBeenCalledTimes(1);

    module.invalidateShareDetailCache('workspace-1');

    await expect(module.getShareDetail('workspace-1', 'page-1', [])).resolves.toEqual(freshDetails);
    expect(mockAxiosInstance.get).toHaveBeenCalledTimes(2);
  });

  it('does not reuse access details across an in-app account switch', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);
    const firstUserDetails = { shared_with: [{ email: 'first-user@appflowy.io' }] };
    const secondUserDetails = { shared_with: [{ email: 'second-user@appflowy.io' }] };

    mockAxiosInstance.get
      .mockResolvedValueOnce({ data: { code: 0, data: firstUserDetails } })
      .mockResolvedValueOnce({ data: { code: 0, data: secondUserDetails } });

    mockGetTokenParsed.mockReturnValueOnce({ user: { id: 'user-1' } });
    await expect(module.getShareDetail('workspace-1', 'page-1', [])).resolves.toEqual(firstUserDetails);

    mockGetTokenParsed.mockReturnValueOnce({ user: { id: 'user-2' } });
    await expect(module.getShareDetail('workspace-1', 'page-1', [])).resolves.toEqual(secondUserDetails);
    expect(mockAxiosInstance.get).toHaveBeenCalledTimes(2);
  });

  it('preserves the server retry hint on access-details errors', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);

    mockAxiosInstance.get.mockResolvedValueOnce({
      data: {
        code: 1079,
        message: 'Access details are refreshing',
        retry_after_secs: 3,
      },
    });

    await expect(module.getShareDetail('workspace-1', 'page-1', [])).rejects.toMatchObject({
      code: 1079,
      retryAfterSecs: 3,
    });
    expect(mockAxiosInstance.post).not.toHaveBeenCalled();
  });

  it('uses params-scoped ETag caching for access-details v2 GET requests', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);

    const requestInterceptor = mockAxiosInstance.interceptors.request.use.mock.calls[1][0] as (config: any) => any;
    const etagResponseInterceptor = mockAxiosInstance.interceptors.response.use.mock.calls[1];
    const responseSuccess = etagResponseInterceptor[0] as (response: any) => any;
    const responseError = etagResponseInterceptor[1] as (error: any) => any;
    const url = '/api/sharing/workspace/workspace-1/access-details/v2';
    const params = {
      page_id: 'page-1',
      type: 'page',
    };
    const cachedData = {
      code: 0,
      data: {
        shared_with: [],
      },
      message: 'ok',
    };

    const sentConfig = requestInterceptor({ method: 'get', url, params, headers: { set: jest.fn() } });

    responseSuccess({
      headers: {
        etag: 'W/"access-details-v2:test"',
      },
      config: sentConfig,
      data: cachedData,
    });

    const headers = {
      set: jest.fn(),
    };

    requestInterceptor({
      method: 'get',
      url,
      params,
      headers,
    });

    expect(headers.set).toHaveBeenCalledWith('If-None-Match', 'W/"access-details-v2:test"');

    const cachedResponse = await responseError({
      isAxiosError: true,
      config: sentConfig,
      response: {
        status: 304,
        data: undefined,
      },
    });

    expect(cachedResponse.status).toBe(200);
    expect(cachedResponse.data).toEqual(cachedData);
  });

  it('omits the event query and response from calendar request logs', async () => {
    const { initAPIService } = await import('../core');
    const { listCalendarEvents } = await import('../integration-api');

    initAPIService(baseConfig);
    const url = `${baseConfig.baseURL}/api/integrations/calendars/events`;
    const debug = jest.spyOn(console, 'debug').mockImplementation(() => undefined);

    try {
      mockAxiosInstance.get.mockResolvedValueOnce({
        config: { method: 'get' },
        request: { responseURL: `${url}?calendar_id=private-calendar&cursor=private-cursor` },
        data: { code: 0, data: { items: [{ id: 'private-invite' }] } },
      });
      await listCalendarEvents('work', 'outlook', 'private-calendar', 0, 60_000);
      expect(debug).toHaveBeenCalledWith('[executeAPIRequest]', { method: 'GET', url, response_code: 0 });
      expect(JSON.stringify(debug.mock.calls)).not.toContain('private-');
    } finally {
      debug.mockRestore();
    }
  });

  it('replays only the matching calendar page and drops data on logout or denied access', async () => {
    const { initAPIService, clearHttpResponseCaches } = await import('../core');

    initAPIService(baseConfig);
    const request = mockAxiosInstance.interceptors.request.use.mock.calls[1][0] as (config: any) => any;
    const [save, replay] = mockAxiosInstance.interceptors.response.use.mock.calls[1] as any;
    const page = (overrides: Record<string, string> = {}, userId = 'me', generation = 1) =>
      request({
        method: 'get',
        url: '/api/integrations/calendars/events',
        params: new URLSearchParams({
          workspace_id: 'work',
          connection_id: 'outlook',
          calendar_id: 'team+meetings@example.org',
          time_min: '1970-01-01T00:00:00.000Z',
          time_max: '1970-01-01T00:01:00.000Z',
          limit: '100',
          ...overrides,
        }),
        headers: {},
        sessionResponseCache: true,
        authSessionWitness: { userId, generation },
      });
    const data = { code: 0, data: { items: [{ title: 'Call' }], next_cursor: 'next' } };
    const etag = 'W/"calendar-page"';
    const store = () => save({ config: page(), headers: { etag }, data });
    const error = (status: number, tag = etag) => ({
      isAxiosError: true,
      config: page(),
      response: { status, headers: { etag: tag } },
    });

    store();
    expect(page().headers['If-None-Match']).toBe(etag);
    expect(await replay(error(304))).toMatchObject({ status: 200, data });
    for (const other of [
      page({}, 'someone'),
      page({}, 'me', 2),
      page({}, 'me', 0),
      page({ cursor: 'next' }),
      page({ time_min: '1970-01-01T00:00:10.000Z' }),
      page({ time_max: '1970-01-01T00:05:00.000Z' }),
      page({ workspace_id: 'another' }),
      page({ connection_id: 'icloud' }),
      page({ calendar_id: 'team meetings@example.org' }),
      page({ limit: '50' }),
    ]) {
      expect(other.headers['If-None-Match']).toBeUndefined();
    }
    await expect(replay(error(304, 'W/"other"'))).rejects.toBeDefined();
    await expect(replay(error(403))).rejects.toBeDefined();
    expect(page().headers['If-None-Match']).toBeUndefined();
    store();
    clearHttpResponseCaches();
    await expect(replay(error(304))).rejects.toBeDefined();
    store();
    const inFlight = error(304);
    const concurrent = error(304);
    const revoked = error(304);

    for (let index = 0; index < 40; index++) {
      save({ config: page({ cursor: 'page-' + index }), headers: { etag }, data });
    }
    expect(page().headers['If-None-Match']).toBeUndefined();
    save({ config: page({ cursor: 'unrelated' }), headers: { 'cache-control': 'no-store' }, data });
    expect(await replay(inFlight)).toMatchObject({ status: 200, data });
    await expect(replay({ ...error(403), config: page({ cursor: 'denied' }) })).rejects.toBeDefined();
    expect(await replay(concurrent)).toMatchObject({ status: 200, data });
    await expect(replay(error(403))).rejects.toBeDefined();
    await expect(replay(revoked)).rejects.toBeDefined();
    expect(page({ cursor: 'page-0' }).headers['If-None-Match']).toBeUndefined();
    expect(page({ cursor: 'page-39' }).headers['If-None-Match']).toBe(etag);
    const pending = { ...error(304), config: page({ cursor: 'page-39' }) };

    clearHttpResponseCaches();
    await expect(replay(pending)).rejects.toBeDefined();
    store();
    const privatePage = error(304);

    save({ config: page(), headers: { etag, 'cache-control': 'no-store' }, data });
    await expect(replay(privatePage)).rejects.toBeDefined();
  });

  it('revalidates Meeting Notes with a separate ETag per cursor and replays each 304 in order', async () => {
    const { initAPIService } = await import('../core');
    const { listMeetingNoteRows } = await import('@/application/integrations/meeting-rows');

    initAPIService(baseConfig);
    const request = mockAxiosInstance.interceptors.request.use.mock.calls[1][0] as (config: any) => any;
    const [save, replay] = mockAxiosInstance.interceptors.response.use.mock.calls[1] as any;
    const session = { generation: 1, userId: 'member' };
    const { signal } = new AbortController();
    const pages = [
      { items: [{ row_id: 'newer' }], next_cursor: 'opaque&token', has_more: true },
      { items: [{ row_id: 'older' }], next_cursor: null, has_more: false },
    ];
    const validators: string[] = [];

    mockAxiosInstance.get.mockImplementation(async (url, options) => {
      const config = request({ method: 'get', url, headers: {}, ...(options as object) });
      const index = config.params.cursor === pages[0].next_cursor ? 1 : 0;
      const headers = { etag: `W/"meeting-${index}"` };
      const validator = config.headers['If-None-Match'];

      if (validator) {
        validators.push(validator);
        return replay({ isAxiosError: true, config, response: { status: 304, headers } });
      }

      return save({ config, status: 200, headers, data: { code: 0, data: pages[index] } });
    });

    const load = async () => {
      const first = await listMeetingNoteRows('work', session, signal);
      const second = await listMeetingNoteRows('work', session, signal, first.next_cursor!);

      return [first, second];
    };

    expect(await load()).toEqual(pages);
    expect(validators).toEqual([]);
    expect(await load()).toEqual(pages);
    expect(validators).toEqual(['W/"meeting-0"', 'W/"meeting-1"']);
  });

  it('keeps native connection capabilities separate from cached web server info', async () => {
    const module = await import('../http_api');

    module.initAPIService(baseConfig);

    const requestInterceptor = mockAxiosInstance.interceptors.request.use.mock.calls[1][0] as (
      config: unknown
    ) => unknown;
    const responseSuccess = mockAxiosInstance.interceptors.response.use.mock.calls[1][0] as (
      response: unknown
    ) => unknown;
    const responseError = mockAxiosInstance.interceptors.response.use.mock.calls[1][1] as (
      error: unknown
    ) => Promise<{ data: unknown }>;
    const url = '/api/server-info';
    const variants = [
      { platform: 'web', data: { code: 0, data: { min_web_client_version: '0.17.0' } } },
      { platform: 'app', data: { code: 0, data: { connections: ['google-drive'] } } },
    ];

    for (const { platform, data } of variants) {
      responseSuccess({
        config: { method: 'get', url, headers: { 'x-platform': platform } },
        headers: { etag: `W/"${platform}"` },
        data,
      });
    }

    for (const { platform, data } of variants) {
      const headers = {
        get: (name: string) => (name === 'x-platform' ? platform : undefined),
        set: jest.fn(),
      };
      const config = { method: 'get', url, headers };

      requestInterceptor(config);
      expect(headers.set).toHaveBeenCalledWith('If-None-Match', `W/"${platform}"`);
      const response = await responseError({ isAxiosError: true, config, response: { status: 304 } });

      expect(response.data).toEqual(data);
    }
  });

  it('does not attach ETags to mutation POST requests', async () => {
    const module = await import('../http_api');
    module.initAPIService(baseConfig);

    const requestInterceptor = mockAxiosInstance.interceptors.request.use.mock.calls[1][0] as (config: any) => any;
    const headers = {
      set: jest.fn(),
    };

    requestInterceptor({
      method: 'post',
      url: '/api/sharing/workspace/workspace-1/view/page-1',
      data: {
        emails: ['user@appflowy.io'],
      },
      headers,
    });

    expect(headers.set).not.toHaveBeenCalled();
  });
});
