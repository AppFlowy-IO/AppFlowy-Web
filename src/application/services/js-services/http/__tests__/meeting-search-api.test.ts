import { isTokenSessionCurrent } from '@/application/session/token';

import { executeAPIRequest, getAxios } from '../core';
import { searchMeetingRows } from '../meeting-search-api';

jest.mock('../core', () => ({
  getAxios: jest.fn(),
  executeAPIRequest: jest.fn((request: () => Promise<unknown>) => request()),
}));
jest.mock('@/application/session/token', () => ({ isTokenSessionCurrent: jest.fn() }));

const session = { userId: 'user', generation: 1 };
const post = jest.fn();
const load = (signal = new AbortController().signal) =>
  searchMeetingRows('work/space', 'budget', session, signal, 'meeting-notes:1');

beforeEach(() => {
  post.mockReset();
  jest.mocked(getAxios).mockReturnValue({ post } as never);
  jest.mocked(isTokenSessionCurrent).mockReturnValue(true);
});

it('searches only the meeting endpoint, follows server offsets across empty pages and deduplicates by source', async () => {
  const signal = new AbortController().signal;
  const hit = { database_id: 'a', row_id: 'one' };

  post
    .mockResolvedValueOnce({ items: [hit], next_offset: 100 })
    .mockResolvedValueOnce({ items: [], next_offset: 950 })
    .mockResolvedValueOnce({ items: [hit, { ...hit, database_id: 'b' }], next_offset: null });
  expect(await load(signal)).toEqual(new Map([['a', new Set(['one'])], ['b', new Set(['one'])]]));
  expect(post.mock.calls.map(([path, body]) => [path, body])).toEqual([
    ['/api/search/work%2Fspace/meetings', { query: 'budget', offset: 0, limit: 100 }],
    ['/api/search/work%2Fspace/meetings', { query: 'budget', offset: 100, limit: 100 }],
    ['/api/search/work%2Fspace/meetings', { query: 'budget', offset: 950, limit: 50 }],
  ]);
  expect(post.mock.calls[0][2].signal).toBe(signal);
  expect(post.mock.calls[0][2].authSessionWitness).toBe(session);
  expect(post.mock.calls[2][2].headers).toEqual({
    'x-request-time': expect.any(String),
    'x-request-stream-id': 'meeting-notes:1',
  });
  expect(executeAPIRequest).toHaveBeenLastCalledWith(expect.any(Function), { suppressResponseDataLogging: true });
});

it.each([{ next_offset: 0 }, { next_offset: 1000 }, { next_offset: 0.1 }, { items: [{ row_id: 'one' }] }])(
  'rejects an invalid meeting page %# without a wider search',
  async (invalid) => {
    post.mockResolvedValueOnce({ items: [], ...invalid });
    await expect(load()).rejects.toThrow();
    expect(post).toHaveBeenCalledTimes(1);
  }
);

it('stops paging if the login changes during a request', async () => {
  post.mockImplementationOnce(async () => {
    jest.mocked(isTokenSessionCurrent).mockReturnValue(false);
    return { items: [], next_offset: 100 };
  });
  await expect(load()).rejects.toThrow('session changed');
  expect(post).toHaveBeenCalledTimes(1);
});
