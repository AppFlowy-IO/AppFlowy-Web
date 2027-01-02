import EventEmitter from 'events';

import { act, renderHook, waitFor } from '@testing-library/react';

import { APP_EVENTS, ERROR_CODE } from '@/application/constants';
import type { MeetingNotePage } from '@/application/integrations/meeting-rows';
import { captureTokenSession } from '@/application/session/token';

import { useMeetingPages, type MeetingReadMode } from '../useMeetingPages';

const mockEvents = new EventEmitter();
const mockGet = jest.fn();
const session = { generation: 1, userId: 'account' };

jest.unmock('lodash-es/isEqual');
jest.mock('@/components/app/app.hooks', () => ({ useEventEmitterOptional: () => mockEvents }));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: jest.fn(),
  isTokenSessionCurrent: (value: typeof session) =>
    value.generation === mockSession().generation && value.userId === mockSession().userId,
}));
jest.mock('@/application/services/js-services/http/core', () => ({
  getAxios: () => ({ get: mockGet }),
  executeAPIRequest: (request: () => unknown) => request(),
}));

function mockSession() {
  return captureTokenSession();
}

function page(id: string, cursor: string | null = null) {
  return { items: [{ row_id: id }], next_cursor: cursor, has_more: !!cursor };
}

beforeEach(() => {
  jest.mocked(captureTokenSession).mockReturnValue(session);
  mockGet.mockReset();
});

afterEach(() => {
  expect(mockEvents.listenerCount(APP_EVENTS.PERMISSION_CHANGED)).toBe(0);
  expect(mockEvents.listenerCount(APP_EVENTS.TRASH_UPDATED)).toBe(0);
});

it('waits for synced links, fetches one page per scroll and revalidates the loaded chain from the head', async () => {
  mockGet
    .mockResolvedValueOnce(page('first', 'cursor'))
    .mockResolvedValueOnce(page('second'))
    .mockResolvedValueOnce(page('new', 'replacement'))
    .mockResolvedValueOnce(page('first'));

  const { result, rerender } = renderHook((mode: MeetingReadMode) => useMeetingPages(mode, 'work', { db: 'tab' }), {
    initialProps: 'waiting' as MeetingReadMode,
  });

  expect(result.current?.loading).toBe(true);
  expect(result.current?.loadingMore).toBe(false);
  expect(mockGet).not.toHaveBeenCalled();
  rerender('paged');
  await waitFor(() => expect(result.current?.items).toEqual(page('first').items));
  expect(mockGet).toHaveBeenCalledTimes(1);
  expect(mockGet).toHaveBeenCalledWith(
    '/api/workspace/work/aggregate-databases/meeting_notes/rows',
    expect.objectContaining({
      params: { limit: 100, cursor: undefined },
      sessionResponseCache: true,
      authSessionWitness: session,
    })
  );
  act(() => {
    result.current?.more();
    result.current?.more();
  });
  expect(result.current?.loadingMore).toBe(true);
  await waitFor(() => expect(result.current?.items).toEqual([{ row_id: 'first' }, { row_id: 'second' }]));
  expect(result.current?.loadingMore).toBe(false);
  expect(mockGet).toHaveBeenCalledTimes(2);
  expect(mockGet.mock.calls[1][1].params).toEqual({ limit: 100, cursor: 'cursor' });
  act(() => result.current?.more());
  expect(mockGet).toHaveBeenCalledTimes(2);
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
  expect(result.current?.loading).toBe(true);
  expect(result.current?.loadingMore).toBe(false);
  await waitFor(() => expect(result.current?.items).toEqual([{ row_id: 'new' }, { row_id: 'first' }]));
  expect(mockGet.mock.calls.map(([, options]) => options.params.cursor)).toEqual([
    undefined,
    'cursor',
    undefined,
    'replacement',
  ]);
});

it('drops old responses and rows immediately when links, permission or login change', async () => {
  let complete!: (value: Partial<MeetingNotePage>) => void;

  mockGet
    .mockResolvedValueOnce(page('before', 'old'))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      })
    )
    .mockResolvedValueOnce(page('selected'))
    .mockResolvedValueOnce(page('revoked'))
    .mockResolvedValueOnce(page('new login'));
  const { result, rerender } = renderHook(
    (selected: string[]) => useMeetingPages('paged', 'work', { a: 'x', b: 'y' }, selected),
    {
      initialProps: ['a', 'b'],
    }
  );

  await waitFor(() => expect(result.current?.cursor).toBe('old'));
  act(() => result.current?.more());
  rerender(['b']);
  expect(result.current?.items).toEqual([]);
  expect(mockGet.mock.calls[1][1].signal.aborted).toBe(true);
  await waitFor(() => expect(result.current?.items).toEqual(page('selected').items));
  await act(async () => complete({ items: [], next_cursor: 'old' }));
  expect(result.current?.items).toEqual(page('selected').items);
  act(() => {
    mockEvents.emit(APP_EVENTS.PERMISSION_CHANGED);
  });
  expect(result.current?.items).toEqual([]);
  await waitFor(() => expect(result.current?.items).toEqual(page('revoked').items));
  jest.mocked(captureTokenSession).mockReturnValue({ userId: 'other', generation: 2 });
  rerender(['b']);
  expect(result.current?.items).toEqual([]);
  await waitFor(() => expect(result.current?.items).toEqual(page('new login').items));
  rerender([]);
  expect(result.current).toBeUndefined();
  expect(mockGet).toHaveBeenCalledTimes(5);
});

it('restarts after a rejected cursor, but never switches to local rows on permission denial', async () => {
  mockGet
    .mockResolvedValueOnce(page('old', 'stale'))
    .mockRejectedValueOnce({ code: ERROR_CODE.INVALID_REQUEST, httpStatus: 400 })
    .mockResolvedValueOnce(page('new'))
    .mockRejectedValueOnce({ httpStatus: 403 });
  const { result } = renderHook(() => useMeetingPages('paged', 'work', { a: 'tab' }));

  await waitFor(() => expect(result.current?.cursor).toBe('stale'));
  act(() => result.current?.more());
  await waitFor(() => expect(result.current?.items).toEqual(page('new').items));
  expect(mockGet.mock.calls.map(([, options]) => options.params.cursor)).toEqual([undefined, 'stale', undefined]);
  act(() => result.current?.refresh());
  await waitFor(() => expect(result.current?.failed).toBe(true));
  expect(result.current?.items).toEqual([]);
});

it('falls back to local sources for older servers and never requests a page in local mode', async () => {
  mockGet.mockRejectedValueOnce({ httpStatus: 405 });
  const { result, rerender } = renderHook((mode: MeetingReadMode) => useMeetingPages(mode, 'work', { a: 'tab' }), {
    initialProps: 'local' as MeetingReadMode,
  });

  expect(mockGet).not.toHaveBeenCalled();
  expect(result.current).toBeUndefined();
  rerender('paged');
  await waitFor(() => expect(result.current).toBeUndefined());
  expect(mockGet).toHaveBeenCalledTimes(1);
});

it('keeps unchanged pages stable and removes the entire tail if the next refresh is shorter', async () => {
  const first = page('newer', 'next');
  const second = page('older');

  mockGet
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second)
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(second)
    .mockResolvedValueOnce(page('renamed'));
  const { result } = renderHook(() => useMeetingPages('paged', 'work', { a: 'tab' }));

  await waitFor(() => expect(result.current?.cursor).toBe('next'));
  act(() => result.current?.more());
  await waitFor(() => expect(result.current?.items).toHaveLength(2));
  const displayed = result.current?.items;

  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await waitFor(() => expect(result.current?.loading).toBe(false));
  expect(mockGet).toHaveBeenCalledTimes(4);
  expect(result.current?.items).toBe(displayed);
  act(() => result.current?.refresh());
  await waitFor(() => expect(result.current?.items).toEqual(page('renamed').items));
  expect(result.current?.cursor).toBeUndefined();
  expect(mockGet).toHaveBeenCalledTimes(5);
});

it('rechecks all loaded pages when one of three linked sources is trashed, restored and then purged', async () => {
  const links = { a: 'tab-a', b: 'tab-b', c: 'tab-c' };
  const rows = (id: keyof typeof links, cursor: string | null = null) => ({
    ...page(id, cursor),
    items: [{ database_id: id, view_id: links[id], row_id: id }],
  });
  const head = rows('a', 'after-a');
  const middle = rows('b', 'after-b');
  const tail = rows('c');
  let visible = true;

  mockGet.mockImplementation(async (_url, { params: { cursor } }) => {
    if (!cursor) return head;
    return cursor === 'after-a' && visible ? middle : tail;
  });
  const { result } = renderHook(() => useMeetingPages('paged', 'work', links));
  const ids = () => result.current?.items.map((row) => row.database_id);
  const trash = (workspaceId: string, inTrash: boolean) => {
    act(() => {
      mockEvents.emit(APP_EVENTS.TRASH_UPDATED, { workspaceId, trashItems: inTrash ? [{ view_id: 'tab-b' }] : [] });
    });
  };

  await waitFor(() => expect(ids()).toEqual(['a']));
  act(() => result.current?.more());
  await waitFor(() => expect(ids()).toEqual(['a', 'b']));
  act(() => result.current?.more());
  await waitFor(() => expect(ids()).toEqual(['a', 'b', 'c']));
  trash('other', true);
  expect(mockGet).toHaveBeenCalledTimes(3);
  visible = false;
  trash('work', true);
  await waitFor(() => expect(ids()).toEqual(['a', 'c']));
  expect(result.current?.cursor).toBeUndefined();
  visible = true;
  trash('work', false);
  await waitFor(() => expect(ids()).toEqual(['a', 'b']));
  act(() => result.current?.more());
  await waitFor(() => expect(ids()).toEqual(['a', 'b', 'c']));
  visible = false;
  trash('work', false);
  await waitFor(() => expect(ids()).toEqual(['a', 'c']));
  expect(links).toEqual({ a: 'tab-a', b: 'tab-b', c: 'tab-c' });
});

it('ignores a late continuation from before a remote trash notification', async () => {
  let complete!: (value: ReturnType<typeof page>) => void;

  mockGet
    .mockResolvedValueOnce(page('first', 'old'))
    .mockReturnValueOnce(new Promise((resolve) => { complete = resolve; }))
    .mockResolvedValueOnce(page('remaining'));
  const { result } = renderHook(() => useMeetingPages('paged', 'work', { a: 'tab-a', b: 'tab-b' }));

  await waitFor(() => expect(result.current?.cursor).toBe('old'));
  act(() => result.current?.more());
  act(() => {
    mockEvents.emit(APP_EVENTS.TRASH_UPDATED, { workspaceId: 'work', trashItems: [{ view_id: 'tab-b' }] });
  });
  expect(mockGet.mock.calls[1][1].signal.aborted).toBe(true);
  await waitFor(() => expect(result.current?.items).toEqual(page('remaining').items));
  await act(async () => complete(page('deleted')));
  expect(result.current?.items).toEqual(page('remaining').items);
  expect(result.current?.loadingMore).toBe(false);
  expect(mockGet.mock.calls.map(([, options]) => options.params.cursor)).toEqual([undefined, 'old', undefined]);
});

it('stops the spinner after a failed continuation and retries that cursor while retaining previous rows', async () => {
  mockGet
    .mockResolvedValueOnce(page('first', 'opaque'))
    .mockRejectedValueOnce({ httpStatus: 503 })
    .mockResolvedValueOnce(page('second'));
  const { result } = renderHook(() => useMeetingPages('paged', 'work', { a: 'tab' }));

  await waitFor(() => expect(result.current?.cursor).toBe('opaque'));
  act(() => result.current?.more());
  expect(result.current?.loadingMore).toBe(true);
  await waitFor(() => expect(result.current?.failed).toBe(true));
  expect(result.current?.items).toEqual(page('first').items);
  expect(result.current?.loadingMore).toBe(false);
  act(() => result.current?.retry());
  expect(result.current?.loadingMore).toBe(true);
  await waitFor(() => expect(result.current?.items).toEqual([...page('first').items, ...page('second').items]));
  expect(result.current?.loadingMore).toBe(false);
  expect(mockGet.mock.calls.map(([, options]) => options.params.cursor)).toEqual([undefined, 'opaque', 'opaque']);
});

describe('background page checks', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const advance = (ms: number) => act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

  it('coalesces trash updates during the initial read and does not show superseded rows', async () => {
    let first!: (value: ReturnType<typeof page>) => void;
    let second!: (value: ReturnType<typeof page>) => void;

    mockGet
      .mockReturnValueOnce(new Promise((resolve) => { first = resolve; }))
      .mockReturnValueOnce(new Promise((resolve) => { second = resolve; }));
    const { result } = renderHook(() => useMeetingPages('paged', 'work', { a: 'tab-a', b: 'tab-b' }));

    act(() => {
      mockEvents.emit(APP_EVENTS.TRASH_UPDATED, { workspaceId: 'work', trashItems: [] });
      mockEvents.emit(APP_EVENTS.TRASH_UPDATED, { workspaceId: 'work', trashItems: [{ view_id: 'tab-b' }] });
    });
    expect(mockGet).toHaveBeenCalledTimes(1);
    await act(async () => first(page('deleted')));
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(result.current?.items).toEqual([]);
    await act(async () => second(page('remaining')));
    expect(result.current?.items).toEqual(page('remaining').items);
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('finishes a slow refresh and rechecks once after a burst of trash updates', async () => {
    let finishTail!: (value: ReturnType<typeof page>) => void;
    let finishRecheck!: (value: ReturnType<typeof page>) => void;
    const trash = () => {
      mockEvents.emit(APP_EVENTS.TRASH_UPDATED, { workspaceId: 'work', trashItems: [] });
    };

    mockGet
      .mockResolvedValueOnce(page('first', 'older'))
      .mockResolvedValueOnce(page('second'))
      .mockResolvedValueOnce(page('renamed', 'older'))
      .mockReturnValueOnce(new Promise((resolve) => { finishTail = resolve; }))
      .mockReturnValueOnce(new Promise((resolve) => { finishRecheck = resolve; }))
      .mockResolvedValueOnce(page('latest'));
    const { result } = renderHook(() => useMeetingPages('paged', 'work', { a: 'tab-a', b: 'tab-b' }));

    await advance(0);
    act(() => result.current?.more());
    await advance(0);
    act(trash);
    await advance(0);
    expect(mockGet).toHaveBeenCalledTimes(4);
    act(() => {
      for (let i = 0; i < 10; i++) trash();
    });
    expect(mockGet.mock.calls[3][1].signal.aborted).toBe(false);
    expect(mockGet).toHaveBeenCalledTimes(4);
    await act(async () => finishTail(page('updated')));
    expect(result.current?.items.map((row) => row.row_id)).toEqual(['renamed', 'updated']);
    expect(mockGet).toHaveBeenCalledTimes(5);
    await act(async () => finishRecheck(page('renamed', 'older')));
    expect(result.current?.items.map((row) => row.row_id)).toEqual(['renamed', 'latest']);
    expect(result.current?.loading).toBe(false);
    expect(mockGet.mock.calls.map(([, options]) => options.params.cursor)).toEqual([
      undefined, 'older', undefined, 'older', undefined, 'older',
    ]);
  });

  it('respects Retry-After when trash changes during a throttled continuation', async () => {
    mockGet
      .mockResolvedValueOnce(page('first', 'older'))
      .mockRejectedValueOnce({ httpStatus: 429, retryAfterSecs: 30 })
      .mockResolvedValueOnce(page('remaining'));
    const { result } = renderHook(() => useMeetingPages('paged', 'work', { a: 'tab-a', b: 'tab-b' }));

    await advance(0);
    act(() => result.current?.more());
    await advance(0);
    act(() => {
      mockEvents.emit(APP_EVENTS.TRASH_UPDATED, { workspaceId: 'work', trashItems: [{ view_id: 'tab-b' }] });
    });
    await advance(29_999);
    expect(mockGet).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(mockGet.mock.calls.map(([, options]) => options.params.cursor)).toEqual([undefined, 'older', undefined]);
    expect(result.current?.items).toEqual(page('remaining').items);
  });

  it('keeps the throttled continuation through focus, visibility, manual refresh and polling', async () => {
    mockGet
      .mockResolvedValueOnce(page('first', 'older'))
      .mockRejectedValueOnce({ httpStatus: 429, retryAfterSecs: 120 })
      .mockResolvedValueOnce(page('second'));
    const { result } = renderHook(() => useMeetingPages('paged', 'work', { a: 'tab' }));

    await advance(0);
    act(() => result.current?.more());
    await advance(1000);
    expect(result.current?.failed).toBe(true);
    act(() => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('online'));
      result.current?.refresh();
      result.current?.retry();
    });
    await advance(118_999);
    expect(mockGet).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(mockGet.mock.calls.map(([, options]) => options.params.cursor)).toEqual([undefined, 'older', 'older']);
    expect(result.current?.items).toHaveLength(2);
  });

  it('keeps the server deadline across controller replacement while clearing revoked rows', async () => {
    mockGet
      .mockResolvedValueOnce(page('private'))
      .mockRejectedValueOnce({ httpStatus: 503, retryAfterSecs: 60 })
      .mockResolvedValue(page('current'));
    const { result, rerender } = renderHook((tab) => useMeetingPages('paged', 'work', { a: tab }), {
      initialProps: 'first',
    });

    await advance(0);
    act(() => result.current?.refresh());
    await advance(1000);
    act(() => { mockEvents.emit(APP_EVENTS.PERMISSION_CHANGED); });
    expect(result.current?.items).toEqual([]);
    rerender('second');
    await advance(58_999);
    expect(mockGet).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(result.current?.items).toEqual(page('current').items);
    expect(mockGet).toHaveBeenCalledTimes(3);
  });

  it('checks two pages per tick on a long list and discards incompatible continuations', async () => {
    const pages = Array.from({ length: 33 }, (_, i) => page(String(i), i < 32 ? String(i + 1) : null));

    mockGet.mockImplementation((_url, options) => {
      const index = Number(options.params.cursor ?? 0);

      // The first page has been evicted from the 32-entry HTTP cache.
      return Promise.resolve(index === 0 ? page('0', '1') : pages[index]);
    });
    const { result } = renderHook(() => useMeetingPages('paged', 'work', { a: 'tab' }));

    await advance(0);
    for (let i = 1; i < pages.length; i++) {
      act(() => result.current?.more());
      await advance(0);
    }

    const items = result.current?.items;

    expect(items).toHaveLength(33);
    mockGet.mockClear();
    await advance(60_000);
    expect(mockGet.mock.calls.map(([, options]) => options.params.cursor)).toEqual([undefined, '32', undefined, '31']);
    expect(result.current?.items).toBe(items);
    pages[30] = page('new boundary', 'different');
    act(() => { window.dispatchEvent(new Event('focus')); });
    await advance(0);
    expect(result.current?.items).toEqual(pages.slice(0, 31).flatMap((p) => p.items));
    expect(result.current?.cursor).toBe('different');
  });
});
