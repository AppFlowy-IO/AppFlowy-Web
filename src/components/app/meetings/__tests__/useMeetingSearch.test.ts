import { act, renderHook, waitFor } from '@testing-library/react';

import { type MeetingMatches, searchMeetingRows } from '@/application/services/domains/search';
import { captureTokenSession } from '@/application/session/token';

import { useMeetingSearch } from '../useMeetingSearch';

jest.mock('@/application/services/domains/search', () => ({ searchMeetingRows: jest.fn() }));
jest.mock('@/application/session/token', () => ({ captureTokenSession: jest.fn() }));

const search = jest.mocked(searchMeetingRows);
const session = { userId: 'one', generation: 1 };
const matches = new Map([['a', new Set(['row'])]]);

beforeEach(() => {
  jest.mocked(captureTokenSession).mockReturnValue(session);
  search.mockReset().mockResolvedValue(matches);
});

it('cancels obsolete work and drops earlier matches when a query, source, workspace or login changes', async () => {
  let finish!: (value: MeetingMatches) => void;

  search.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const { result, rerender } = renderHook(
    ([workspace, term, scope]) => useMeetingSearch(workspace, term, scope, true),
    { initialProps: ['ws', 'old', 'a'] }
  );
  const signal = search.mock.calls[0][3];

  rerender(['ws', 'new', 'a']);
  expect(signal.aborted).toBe(true);
  await waitFor(() => expect(result.current.matches).toBe(matches));
  await act(async () => finish(new Map([['a', new Set(['stale'])]])));
  expect(result.current.matches).toBe(matches);
  rerender(['ws', 'new', 'b']);
  expect(result.current.matches).toBeUndefined();
  await waitFor(() => expect(result.current.matches).toBe(matches));
  rerender(['other', 'new', 'b']);
  expect(result.current.matches).toBeUndefined();
  await waitFor(() => expect(result.current.matches).toBe(matches));
  jest.mocked(captureTokenSession).mockReturnValue({ userId: 'two', generation: 2 });
  rerender(['other', 'new', 'b']);
  expect(result.current.matches).toBeUndefined();
  rerender(['other', 'new', '']);
  expect(result.current.matches).toBeUndefined();
  expect(result.current.loading).toBe(false);
});

it('keeps blank, over-limit and unlinked searches local and preserves hits across layout edits', async () => {
  const { result, rerender } = renderHook(
    ({ query, scope, synced }) => useMeetingSearch('ws', query, scope, synced),
    { initialProps: { query: ' ', scope: 'a', synced: true } }
  );

  rerender({ query: '文'.repeat(1400), scope: 'a', synced: true });
  rerender({ query: 'budget', scope: '', synced: true });
  rerender({ query: 'budget', scope: 'a', synced: false });
  expect(search).not.toHaveBeenCalled();
  rerender({ query: 'budget', scope: 'a', synced: true });
  await waitFor(() => expect(result.current.matches).toBe(matches));
  rerender({ query: 'budget', scope: 'a', synced: false });
  expect(result.current.matches).toBe(matches);
  rerender({ query: 'budget', scope: 'a', synced: true });
  expect(search).toHaveBeenCalledTimes(1);
});

it('keeps searches local while offline and runs the current search on reconnection', async () => {
  const online = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const { result, unmount } = renderHook(() => useMeetingSearch('ws', 'budget', 'a', true));

  try {
    expect(search).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
    online.mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(result.current.matches).toBe(matches));
    online.mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(result.current.matches).toBeUndefined();
  } finally {
    unmount();
    online.mockRestore();
  }
});

it('recovers the same search on focus and after a new sync without retrying successful hits', async () => {
  search.mockRejectedValueOnce({ sourceDomain: 'transport', transportFailure: 'timeout' })
    .mockRejectedValueOnce({ httpStatus: 503 });
  const { result, rerender } = renderHook((synced) => useMeetingSearch('ws', 'budget', 'a', synced), {
    initialProps: true,
  });

  await waitFor(() => expect(result.current.error).toBeTruthy());
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(search).toHaveBeenCalledTimes(2);
  rerender(false);
  act(() => { window.dispatchEvent(new Event('online')); });
  expect(search).toHaveBeenCalledTimes(2);
  rerender(true);
  await waitFor(() => expect(result.current.matches).toBe(matches));
  expect(result.current.error).toBeUndefined();
  act(() => { window.dispatchEvent(new Event('focus')); });
  expect(search).toHaveBeenCalledTimes(3);
});

it('revalidates an unclassified search failure on focus without polling it', async () => {
  search.mockRejectedValueOnce(new Error('temporary timeout'));
  const { result } = renderHook(() => useMeetingSearch('ws', 'budget', 'a', true));

  await waitFor(() => expect(result.current.error).toBeTruthy());
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(result.current.matches).toBe(matches);
  expect(search).toHaveBeenCalledTimes(2);
});

it('bounds timed retries, respects Retry-After and cancels retries for replaced queries', async () => {
  jest.useFakeTimers();
  try {
    search.mockRejectedValueOnce({ httpStatus: 429, retryAfterSecs: 3 }).mockRejectedValue({ httpStatus: 408 });
    const { result, rerender, unmount } = renderHook((query) => useMeetingSearch('ws', query, 'a', true), {
      initialProps: 'one',
    });

    await act(async () => { await jest.advanceTimersByTimeAsync(2000); });
    act(() => { window.dispatchEvent(new Event('focus')); });
    expect(search).toHaveBeenCalledTimes(1);
    await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
    expect(search).toHaveBeenCalledTimes(4);
    expect(result.current.error).toBeTruthy();
    rerender('two');
    await act(async () => { await jest.advanceTimersByTimeAsync(100); });
    search.mockResolvedValue(matches);
    rerender('three');
    await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
    expect(result.current.matches).toBe(matches);
    expect(search.mock.calls.map(([, query]) => query)).toEqual(['one', 'one', 'one', 'one', 'two', 'three']);
    unmount();
  } finally {
    jest.useRealTimers();
  }
});

it.each([403, 404])('leaves permanent search errors alone after HTTP %i', async (httpStatus) => {
  search.mockRejectedValueOnce({ httpStatus });
  const { result } = renderHook(() => useMeetingSearch('ws', 'budget', 'a', true));

  await waitFor(() => expect(result.current.loading).toBe(false));
  act(() => { window.dispatchEvent(new Event('focus')); });
  expect(search).toHaveBeenCalledTimes(1);
  if (httpStatus === 404) expect(result.current.error).toBeUndefined();
  else expect(result.current.error).toBeTruthy();
});
