import type { AxiosRequestConfig } from 'axios';

import {
  deleteSlides, deletionProblem, findSlideHistory, readSlideHistory, withoutDeleted, type SlideHistoryRows,
} from '../slide-history';

import type { SlideHistoryEntry } from '../server-contract';

const mockRequest = jest.fn();

jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => ({ request: mockRequest }) }));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ generation: 0, userId: 'member' }),
  isTokenSessionCurrent: () => true,
}));

const scope = { workspaceId: 'workspace', pageId: 'page' };
const signal = new AbortController().signal;
const refusal = (status: number, reason?: string) => ({
  isAxiosError: true,
  response: { status, headers: {}, data: reason ? { code: 1008, message: reason, reason, retryable: false } : '' },
});

/** A page with this many results. The server reads `limit` of them and leaves out what the member cannot read. */
function serve(total: number, unreadable: number[] = [], prefix = 'cursor') {
  mockRequest.mockImplementation(async ({ params }: AxiosRequestConfig) => {
    if (params.after && !params.after.startsWith(prefix)) throw refusal(400, 'INVALID_CURSOR');
    const start = params.after ? Number(params.after.slice(prefix.length)) : 0;
    const read = Array.from({ length: total }, (_, index) => index).slice(start, start + params.limit);
    const items = read.filter((index) => !unreadable.includes(index)).map((index): SlideHistoryEntry => ({
      id: 'deck', version: total - index, latest: !index, title: 'Harbour café', slideCount: 7, pageIds: ['page'],
      edit: false, own: true, createdAt: '2026-12-23T14:05:00Z',
    }));

    return { status: 200, headers: {}, data: { code: 0, data: { items, nextCursor: read.length === params.limit ? `${prefix}${start + params.limit}` : null } } };
  });
}

const versions = ({ entries }: SlideHistoryRows) => entries.map((entry) => entry.version);
const requests = () => mockRequest.mock.calls.splice(0).map(([config]) => config.params);
const range = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, index) => from - index);

beforeEach(() => mockRequest.mockReset());

describe('the first entries of a page', () => {
  test('are the newest two', async () => {
    serve(40);
    expect(await findSlideHistory(scope, signal)).toEqual([expect.objectContaining({ version: 40 }), expect.objectContaining({ version: 39 })]);
    expect(mockRequest).toHaveBeenCalledWith(expect.objectContaining({
      url: '/api/presentation/workspace/slides/history', params: { pageId: 'page', after: undefined, limit: 2 }, signal,
    }));
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });

  test('can be a single one', async () => {
    serve(1);
    expect(await findSlideHistory(scope, signal)).toEqual([expect.objectContaining({ version: 1 })]);
    serve(0);
    expect(await findSlideHistory(scope, signal)).toBeUndefined();
    expect(mockRequest).toHaveBeenCalledTimes(2);
  });

  test('entries that the member cannot read count neither as a result nor as the end', async () => {
    serve(5, [0, 1, 2]);
    expect(await findSlideHistory(scope, signal)).toHaveLength(2);
    expect(requests()).toEqual([
      { pageId: 'page', after: undefined, limit: 2 },
      { pageId: 'page', after: 'cursor2', limit: 100 },
    ]);
    // One that the member can read is enough.
    serve(5, [0]);
    expect(await findSlideHistory(scope, signal)).toHaveLength(1);
    expect(requests()).toHaveLength(1);
    serve(5, range(4, 0));
    expect(await findSlideHistory(scope, signal)).toBeUndefined();
  });

  test('a server without the route has no history, while any other failure leaves it open', async () => {
    mockRequest.mockRejectedValue(refusal(404));
    expect(await findSlideHistory(scope, signal)).toBeUndefined();
    for (const failure of [refusal(503), refusal(500, 'STORE_FAILED'), { isAxiosError: true }]) {
      mockRequest.mockRejectedValue(failure);
      expect(await findSlideHistory(scope, signal)).toEqual([]);
    }
  });

  test('an answer that nobody waits for any more tells nothing', async () => {
    const closed = new AbortController();

    mockRequest.mockImplementation(async () => {
      closed.abort();
      throw refusal(404);
    });
    await expect(findSlideHistory(scope, closed.signal)).rejects.toThrow();
  });
});

describe('the rows of the list', () => {
  test('come in steps of 30 up to the end', async () => {
    serve(62);
    let rows = await readSlideHistory(scope, signal);

    expect(versions(rows)).toEqual(range(62, 33));
    rows = await readSlideHistory(scope, signal, rows);
    expect(versions(rows)).toEqual(range(62, 3));
    rows = await readSlideHistory(scope, signal, rows);
    expect(versions(rows)).toEqual(range(62, 1));
    expect(rows.after).toBeUndefined();
    expect(requests()).toEqual([undefined, 'cursor30', 'cursor60'].map((after) => ({ pageId: 'page', after, limit: 30 })));
  });

  test('go on after a step in which the member can read nothing', async () => {
    serve(70, range(59, 0));
    expect(versions(await readSlideHistory(scope, signal))).toEqual(range(10, 1));
    expect(mockRequest).toHaveBeenCalledTimes(3);
    serve(30, range(29, 0));
    expect(await readSlideHistory(scope, signal)).toEqual({ entries: [], after: undefined });
  });

  test('start again from the top when the cursor has expired', async () => {
    serve(40);
    const rows = await readSlideHistory(scope, signal);

    serve(41, [], 'later');
    const again = await readSlideHistory(scope, signal, rows);

    expect(versions(again)).toEqual(range(41, 12));
    expect(versions(await readSlideHistory(scope, signal, again))).toEqual(range(41, 1));
  });

  test('do not start again without end', async () => {
    serve(40);
    const rows = await readSlideHistory(scope, signal);

    requests();
    // Every cursor is refused, and the member can read nothing on the first page.
    mockRequest.mockImplementation(async ({ params }: AxiosRequestConfig) => {
      if (mockRequest.mock.calls.length > 9) throw refusal(503);
      if (params.after) throw refusal(400, 'INVALID_CURSOR');
      return { status: 200, headers: {}, data: { code: 0, data: { items: [], nextCursor: 'refused' } } };
    });
    await expect(readSlideHistory(scope, signal, rows)).rejects.toMatchObject({ code: 'INVALID_CURSOR' });
    expect(requests().map(({ after }) => after)).toEqual(['cursor30', undefined, 'refused']);
  });

  test('report any other failure', async () => {
    serve(40);
    const rows = await readSlideHistory(scope, signal);

    mockRequest.mockRejectedValue(refusal(503));
    await expect(readSlideHistory(scope, signal, rows)).rejects.toMatchObject({ status: 503 });
    await expect(readSlideHistory(scope, signal)).rejects.toMatchObject({ status: 503 });
  });
});

describe('a deletion', () => {
  const version = { id: 'deck/1', version: 3 };

  test('names the version', async () => {
    mockRequest.mockResolvedValue({ status: 200, headers: {}, data: { code: 0, data: { deleted: true } } });
    await deleteSlides(scope, version);
    expect(mockRequest.mock.calls).toEqual([[expect.objectContaining({
      method: 'DELETE', url: '/api/presentation/workspace/artifacts/deck%2F1/versions/3',
    })]]);
  });

  test('is done when somebody else has deleted the version before', async () => {
    mockRequest.mockRejectedValue(refusal(404, 'RESOURCE_NOT_FOUND'));
    await expect(deleteSlides(scope, version)).resolves.toBeUndefined();
  });

  test.each([
    ['the version is in use', refusal(409, 'ARTIFACT_IN_USE'), /^New slides are being made from this version, or it is being downloaded/],
    ['the member may not do it any more', refusal(403, 'SOURCE_ACCESS_DENIED'), /^Only the member who made these slides or a workspace owner/],
    // A server without the route does not say that the version is gone.
    ['the server does not know the route', refusal(404), /^We couldn't find this content/],
    ['the server is busy', refusal(503, 'POOL_EXHAUSTED'), /^Something went wrong/],
    ['there is no connection', { isAxiosError: true }, /^We couldn’t connect to AppFlowy/],
  ])('fails with a reason when %s', async (_, failure, reason) => {
    mockRequest.mockRejectedValue(failure);
    const error = await deleteSlides(scope, version).catch((error: unknown) => error);

    expect(error).toBeInstanceOf(Error);
    expect(deletionProblem(error)).toMatch(reason);
  });
});

describe('the rows without the deleted versions', () => {
  const entry = (id: string, version: number, latest = false) => ({ id, version, latest }) as SlideHistoryEntry;
  const left = (rows: SlideHistoryEntry[], ...deleted: SlideHistoryEntry[]) =>
    withoutDeleted(rows, deleted).map(({ id, version, latest }) => `${id}${version}${latest ? ' latest' : ''}`);
  const rows = [entry('a', 5, true), entry('b', 2, true), entry('a', 4), entry('b', 1), entry('a', 2)];

  test('are the same rows after any other deletion', () => {
    expect(withoutDeleted(rows, [])).toBe(rows);
    expect(left(rows, entry('a', 4))).toEqual(['a5 latest', 'b2 latest', 'b1', 'a2']);
    // The latest version can be one that the member cannot read. The server does not list it then.
    expect(left([entry('a', 4), entry('a', 2)], entry('a', 4))).toEqual(['a2']);
  });

  test('name the version before the latest one as the latest of its deck', () => {
    expect(left(rows, entry('a', 5, true))).toEqual(['b2 latest', 'a4 latest', 'b1', 'a2']);
    expect(left(rows, entry('b', 2, true), entry('b', 1, true))).toEqual(['a5 latest', 'a4', 'a2']);
    // One after the other, whichever goes first.
    expect(left(rows, entry('a', 5, true), entry('a', 4, true))).toEqual(['b2 latest', 'b1', 'a2 latest']);
    expect(left(rows, entry('a', 4), entry('a', 5, true))).toEqual(['b2 latest', 'b1', 'a2 latest']);
  });

  test('stay as the server sends them after the deletion', () => {
    // Somebody has made version 6 meanwhile, which this member cannot read.
    expect(left([entry('a', 4), entry('a', 2)], entry('a', 5, true))).toEqual(['a4', 'a2']);
  });
});
