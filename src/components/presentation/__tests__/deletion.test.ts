import type { AxiosRequestConfig } from 'axios';

import { deleteSlides, deleteTemplate, deletionProblem } from '../deletion';

const mockRequest = jest.fn();

jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => ({ request: mockRequest }) }));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ generation: 0, userId: 'member' }),
  isTokenSessionCurrent: () => true,
}));

const scope = { workspaceId: 'workspace' };
const known = { id: 'item/1', version: 3 };
const url = '/api/presentation/workspace/artifacts/item%2F1';
const answer = (data: unknown) => ({ status: 200, headers: {}, data: { code: 0, data } });
const refusal = (status: number, reason?: string) => ({
  isAxiosError: true,
  response: { status, headers: {}, data: reason ? { code: 1008, message: reason, reason, retryable: false } : '' },
});
/** What was asked for, without the address of the item. */
const requests = () => mockRequest.mock.calls.map(([{ method = 'GET', url: path, params }]: [AxiosRequestConfig]) =>
  [method, path!.replace(url, ''), params?.expectedVersion ?? params?.version].filter((part) => part !== undefined && part !== ''));

beforeEach(() => {
  mockRequest.mockReset();
  mockRequest.mockResolvedValue(answer({ deleted: true }));
});

describe.each([
  ['slides', deleteSlides, ['DELETE', '/versions/3']],
  ['template', deleteTemplate, ['DELETE', 3]],
] as const)('a deletion (%s)', (kind, remove, request) => {
  test('names the version', async () => {
    await expect(remove(scope, known)).resolves.toBeUndefined();
    expect(requests()).toEqual([request]);
  });

  test('is done when somebody else has deleted it before', async () => {
    mockRequest.mockRejectedValue(refusal(404, 'RESOURCE_NOT_FOUND'));
    await expect(remove(scope, known)).resolves.toBeUndefined();
    expect(requests()).toEqual([request]);
  });

  test.each([
    ['it is in use', refusal(409, 'ARTIFACT_IN_USE'), {
      slides: /^New slides are being made from this version, or it is being downloaded/,
      template: /^Slides use this template, so this server can’t delete it/,
    }],
    ['the member may not do it', refusal(403, 'SOURCE_ACCESS_DENIED'), {
      slides: /^You no longer have permission to delete these slides\. Ask a workspace owner/,
      template: /^You don’t have permission to delete this template\. Ask a workspace owner/,
    }],
    // A server without the route does not say that the item is gone.
    ['the server does not know the route', refusal(404), /^We couldn't find this content/],
    ['the server is busy', refusal(503, 'POOL_EXHAUSTED'), /^Something went wrong/],
    ['there is no connection', { isAxiosError: true }, /^We couldn’t connect to AppFlowy/],
  ])('fails with a reason when %s', async (_, failure, reason) => {
    mockRequest.mockRejectedValue(failure);
    const error = await remove(scope, known).catch((error: unknown) => error);

    expect(error).toBeInstanceOf(Error);
    expect(deletionProblem(error, kind)).toMatch(reason instanceof RegExp ? reason : reason[kind]);
    expect(requests()).toEqual([request]);
  });
});

describe('a template that somebody changed meanwhile', () => {
  /** A template with this version. Each change that follows happens after the present version was read. */
  function serve(present: number | undefined, ...changes: (number | undefined)[]) {
    mockRequest.mockImplementation(async ({ method, params }: AxiosRequestConfig) => {
      const version = present;

      if (version === undefined) throw refusal(404, 'RESOURCE_NOT_FOUND');
      if (method === 'DELETE') {
        if (params.expectedVersion !== version) throw refusal(409, 'OPERATION_CONFLICT');
        return answer({ deleted: true });
      }

      if (changes.length) present = changes.shift();
      return answer({ id: known.id, version, content: {} });
    });
  }

  test('is deleted with its present version', async () => {
    serve(5);
    await expect(deleteTemplate(scope, known)).resolves.toBeUndefined();
    expect(requests()).toEqual([['DELETE', 3], ['GET'], ['DELETE', 5]]);
  });

  test('can be gone when it is read again, or right after that', async () => {
    mockRequest.mockRejectedValueOnce(refusal(409, 'OPERATION_CONFLICT')).mockRejectedValue(refusal(404, 'RESOURCE_NOT_FOUND'));
    await expect(deleteTemplate(scope, known)).resolves.toBeUndefined();
    expect(requests()).toEqual([['DELETE', 3], ['GET']]);

    mockRequest.mockReset();
    serve(5, undefined);
    await expect(deleteTemplate(scope, known)).resolves.toBeUndefined();
    expect(requests()).toEqual([['DELETE', 3], ['GET'], ['DELETE', 5]]);
  });

  test('is read again only once, and the reader can try once more', async () => {
    serve(5, 6);
    const error = await deleteTemplate(scope, known).catch((error: unknown) => error);

    expect(deletionProblem(error, 'template')).toMatch(/^This item changed elsewhere/);
    expect(requests()).toEqual([['DELETE', 3], ['GET'], ['DELETE', 5]]);
    await expect(deleteTemplate(scope, known)).resolves.toBeUndefined();
  });

  test('stays if its present version cannot be read or deleted', async () => {
    mockRequest.mockRejectedValueOnce(refusal(409, 'OPERATION_CONFLICT')).mockRejectedValue(refusal(403, 'SOURCE_ACCESS_DENIED'));
    await expect(deleteTemplate(scope, known)).rejects.toMatchObject({ status: 403 });
    mockRequest.mockReset();
    mockRequest.mockRejectedValueOnce(refusal(409, 'OPERATION_CONFLICT'))
      .mockResolvedValueOnce(answer({ id: known.id, version: 5, content: {} }))
      .mockRejectedValue(refusal(409, 'ARTIFACT_IN_USE'));
    await expect(deleteTemplate(scope, known)).rejects.toMatchObject({ code: 'ARTIFACT_IN_USE' });
  });
});
