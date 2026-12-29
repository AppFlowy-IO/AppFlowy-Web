import EventEmitter from 'events';

import { act, renderHook } from '@testing-library/react';
import { createElement, type PropsWithChildren } from 'react';

import { APP_EVENTS } from '@/application/constants';
import { notifyConnectionsChanged } from '@/application/integrations/connection-events';
import { listMeetingNotes, type MeetingNotePage } from '@/application/integrations/meeting-history';
import { saveGoTrueAuth } from '@/application/session/token';
import { AppEventEmitterContext } from '@/components/app/contexts/AppEventEmitterContext';

import { MeetingHistoryPreview, useMeetingHistoryPreview } from '../meeting-history-preview';
import { useMeetingHistory } from '../useMeetingHistory';

jest.mock('@/application/integrations/meeting-history', () => ({ listMeetingNotes: jest.fn() }));

const list = jest.mocked(listMeetingNotes);
const initialProps: Parameters<typeof useMeetingHistory>[0] = {
  workspaceId: 'work',
  supported: true,
  refresh: 0,
  query: '',
  order: 'newest',
};
const note = {
  meeting_id: 'one',
  title: 'Planning',
  filing_label: 'Team',
  started_at_ms: 100,
  target: { document_id: 'doc', view_id: 'view', block_id: 'block' },
};

async function advance(ms = 0) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  list.mockReset();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('recent meeting preview', () => {
  function signIn() {
    saveGoTrueAuth(
      JSON.stringify({ access_token: 'test', refresh_token: 'test', expires_at: 2000000000, user: { id: 'user' } })
    );
  }

  function sidebar() {
    const events = new EventEmitter();
    const owner = renderHook(() => useMeetingHistoryPreview('work', 'user', true), {
      wrapper: ({ children }) => createElement(AppEventEmitterContext.Provider, { value: events }, children),
    });
    const open = () =>
      renderHook(useMeetingHistory, {
        initialProps,
        wrapper: ({ children }) =>
          createElement(MeetingHistoryPreview.Provider, { value: owner.result.current }, children),
      });

    return { open, events, owner };
  }

  beforeEach(signIn);
  afterEach(() => localStorage.removeItem('token'));

  it('keeps a complete upcoming schedule separately and expires old occurrences before the next fetch', async () => {
    const { owner, events } = sidebar();
    const preview = owner.result.current!;
    const start = Date.now() + 30_000;
    const invite = {
      id: 'one', workspaceId: 'work', connectionId: 'calendar', summary: 'Standup',
      start, end: start + 30_000, meetUrl: 'https://meet.google.com/abc-defg-hij', attendees: [],
    };
    const schedule = { events: [invite], connected: true, incomplete: false, sources: [] };

    preview.replaceUpcoming(schedule);
    preview.clear();
    expect(preview.readUpcoming('other')).toBeUndefined();
    expect(preview.readUpcoming('work')).toMatchObject({ cached: true, events: [invite] });
    await advance(60_000);
    expect(preview.readUpcoming('work')?.events).toEqual([]);
    await advance(240_000);
    expect(preview.readUpcoming('work')).toBeUndefined();

    preview.replaceUpcoming(schedule);
    preview.replaceUpcoming({ ...schedule, incomplete: true });
    expect(preview.readUpcoming('work')).toBeUndefined();
    preview.replaceUpcoming(schedule);
    notifyConnectionsChanged('work');
    expect(preview.readUpcoming('work')).toBeUndefined();
    preview.replaceUpcoming(schedule);
    events.emit(APP_EVENTS.UPCOMING_EVENTS_CHANGED, { workspaceId: 'work', eventsJson: '[]' });
    expect(preview.readUpcoming('work')).toBeUndefined();
    preview.replaceUpcoming(schedule);
    signIn();
    expect(preview.readUpcoming('work')).toBeUndefined();
  });

  it('only previews page one without its cursor and replaces it with the new response', async () => {
    const older = { ...note, meeting_id: 'past' };
    const fresh = { ...note, meeting_id: 'fresh' };
    const { open } = sidebar();

    list
      .mockResolvedValueOnce({ items: [note], next_cursor: 'old' })
      .mockResolvedValueOnce({ items: [older] })
      .mockResolvedValueOnce({ items: [fresh] });
    const first = open();

    await advance();
    act(first.result.current.loadMore);
    await advance();
    expect(first.result.current.notes).toEqual([note, older]);
    first.unmount();
    const second = open();

    expect(second.result.current).toMatchObject({ notes: [note], refreshing: true, hasMore: false });
    await advance();
    expect(list.mock.calls.map((args) => args[4])).toEqual([undefined, 'old', undefined]);
    expect(second.result.current).toMatchObject({ notes: [fresh], refreshing: false });
  });

  it.each([{ query: 'saved' }, { location: '' }, { order: 'oldest' as const }])(
    'does not display or replace recent notes for %j',
    async (change) => {
      const { open } = sidebar();

      list.mockResolvedValueOnce({ items: [note] }).mockResolvedValueOnce({ items: [{ ...note, title: 'Other' }] });
      const first = open();

      await advance();
      first.rerender({ ...initialProps, ...change });
      expect(first.result.current.notes).toEqual([]);
      await advance(250);
      expect(first.result.current.notes[0].title).toBe('Other');
      first.unmount();
      expect(open().result.current.notes).toEqual([note]);
    }
  );

  it.each(['logout and sign in', 'permission change', 'expiration', 'denied refresh'])(
    'discards private rows on %s',
    async (change) => {
      const { open, events } = sidebar();

      list.mockResolvedValueOnce({ items: [note] });
      const first = open();

      await advance();
      expect(first.result.current.notes).toEqual([note]);
      first.unmount();

      if (change === 'logout and sign in') signIn();
      if (change === 'permission change') {
        act(() => {
          events.emit(APP_EVENTS.VIEW_ACCESS_REVOKED);
        });
      }

      if (change === 'expiration') await advance(5 * 60_000);
      if (change === 'denied refresh') {
        list.mockRejectedValueOnce({ code: 403 });
        const denied = open();

        await advance();
        expect(denied.result.current).toMatchObject({ notes: [], failed: true });
        denied.unmount();
      }

      expect(open().result.current.notes).toEqual([]);
    }
  );
});

it('debounces search and keeps the same filters across empty scans and overlapping pages', async () => {
  const second = { ...note, meeting_id: 'two' };

  list
    .mockResolvedValueOnce({ items: [], next_cursor: 'a' })
    .mockResolvedValueOnce({ items: [note], next_cursor: 'b' })
    .mockResolvedValueOnce({ items: [note, second] });
  const { result, rerender } = renderHook(useMeetingHistory, { initialProps });

  rerender({ ...initialProps, query: 'pla' });
  await advance(200);
  rerender({ ...initialProps, query: ' plan ', location: 'Team', order: 'oldest' });
  await advance(249);
  expect(list).not.toHaveBeenCalled();
  await advance(1);
  expect(result.current).toMatchObject({ notes: [], hasMore: true, loading: false });
  act(() => {
    result.current.loadMore();
    result.current.loadMore();
  });
  await advance();
  act(result.current.loadMore);
  expect(result.current).toMatchObject({ notes: [note], loading: true });
  await advance();
  expect(result.current).toMatchObject({ notes: [note, second], hasMore: false, loading: false });
  expect(list.mock.calls).toEqual(
    [undefined, 'a', 'b'].map((cursor) => ['work', expect.any(AbortSignal), 'plan', 'oldest', cursor, 'Team'])
  );
});

it.each([{ refresh: 1 }, { order: 'oldest' as const }, { location: '' }, { query: 'review' }, { workspaceId: 'new' }])(
  'aborts pagination and starts at page one after a change to %j',
  async (change) => {
    let finish!: (page: MeetingNotePage) => void;

    list
      .mockResolvedValueOnce({ items: [note], next_cursor: 'more' })
      .mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
      .mockResolvedValueOnce({ items: [] });
    const { result, rerender } = renderHook(useMeetingHistory, { initialProps });

    await advance();
    act(result.current.loadMore);
    await advance();
    const signal = list.mock.calls[1][1];
    const options = { ...initialProps, ...change };

    rerender(options);
    expect(signal.aborted).toBe(true);
    expect(result.current).toMatchObject({ notes: [], loading: true });
    await advance(250);
    await act(async () => finish({ items: [note] }));
    expect(result.current).toMatchObject({ notes: [], loading: false, failed: false });
    expect(list).toHaveBeenCalledTimes(3);
    expect(list).toHaveBeenLastCalledWith(
      options.workspaceId,
      expect.any(AbortSignal),
      options.query,
      options.order,
      undefined,
      options.location
    );
  }
);

it('clears history when support disappears and does not reuse it when support returns', async () => {
  list.mockResolvedValueOnce({ items: [note], next_cursor: 'more' }).mockResolvedValueOnce({ items: [] });
  const { result, rerender } = renderHook(useMeetingHistory, { initialProps });

  await advance();
  expect(result.current.notes).toEqual([note]);
  rerender({ ...initialProps, supported: false });
  expect(result.current).toMatchObject({ notes: [], hasMore: false, loading: false, failed: false });
  await advance();
  expect(list).toHaveBeenCalledTimes(1);
  rerender(initialProps);
  expect(result.current.notes).toEqual([]);
  await advance();
  expect(list).toHaveBeenCalledTimes(2);
});

it('rejects cursor cycles, clears previous pages on access failure and retries from the start', async () => {
  list
    .mockResolvedValueOnce({ items: [note], next_cursor: 'a' })
    .mockResolvedValueOnce({ items: [], next_cursor: 'b' })
    .mockResolvedValueOnce({ items: [], next_cursor: 'a' })
    .mockResolvedValueOnce({ items: [note], next_cursor: 'a' })
    .mockRejectedValueOnce(new Error('Access denied'));
  const { result } = renderHook(useMeetingHistory, { initialProps });

  await advance();
  act(result.current.loadMore);
  await advance();
  act(result.current.loadMore);
  await advance();
  expect(result.current).toMatchObject({ notes: [], failed: true, hasMore: false, loading: false });
  act(result.current.retry);
  await advance();
  expect(result.current).toMatchObject({ notes: [note], failed: false, hasMore: true });
  act(result.current.loadMore);
  await advance();
  expect(result.current).toMatchObject({ notes: [], failed: true, hasMore: false, loading: false });
  expect(list.mock.calls.map((args) => args[4])).toEqual([undefined, 'a', 'b', undefined, 'a']);
});

it('refreshes only this workspace, collapses bursts and drops an in-flight page on reconnect', async () => {
  const bus = new EventEmitter();
  const wrapper = ({ children }: PropsWithChildren) =>
    createElement(AppEventEmitterContext.Provider, { value: bus }, children);
  const created = { ...note, meeting_id: 'web' };

  list
    .mockResolvedValueOnce({ items: [note], next_cursor: 'old' })
    .mockReturnValueOnce(new Promise(() => undefined))
    .mockResolvedValueOnce({ items: [created, note] })
    .mockResolvedValueOnce({ items: [created] });

  const { result, unmount } = renderHook(useMeetingHistory, {
    wrapper,
    initialProps: { ...initialProps, location: 'Team' },
  });

  await advance();
  bus.emit(APP_EVENTS.MEETING_HISTORY_CHANGED, 'other');
  await advance(250);
  expect(list).toHaveBeenCalledTimes(1);
  act(result.current.loadMore);
  await advance();
  const pending = list.mock.calls[1][1];

  bus.emit(APP_EVENTS.MEETING_HISTORY_CHANGED, 'work');
  bus.emit(APP_EVENTS.MEETING_HISTORY_CHANGED, 'work');
  await advance(200);
  await advance();
  expect(pending.aborted).toBe(true);
  expect(list).toHaveBeenCalledTimes(3);
  expect(list).toHaveBeenLastCalledWith('work', expect.any(AbortSignal), '', 'newest', undefined, 'Team');
  expect(result.current.notes).toEqual([created, note]);

  bus.emit(APP_EVENTS.WEBSOCKET_STATUS, 3);
  bus.emit(APP_EVENTS.WEBSOCKET_STATUS, 1);
  await advance(200);
  await advance();
  expect(result.current.notes).toEqual([created]);
  bus.emit(APP_EVENTS.MEETING_HISTORY_CHANGED, 'work');
  unmount();
  await advance(250);
  expect(list).toHaveBeenCalledTimes(4);
  expect(bus.listenerCount(APP_EVENTS.MEETING_HISTORY_CHANGED)).toBe(0);
});

it('recovers a missed history notification without a reconnect and stops when closed', async () => {
  const bus = new EventEmitter();
  const wrapper = ({ children }: PropsWithChildren) =>
    createElement(AppEventEmitterContext.Provider, { value: bus }, children);

  list.mockResolvedValueOnce({ items: [note] }).mockResolvedValueOnce({ items: [] });
  const { result, unmount } = renderHook(useMeetingHistory, { initialProps, wrapper });

  await advance();
  expect(result.current.notes).toEqual([note]);
  await advance(120_200);
  await advance();
  expect(list).toHaveBeenCalledTimes(2);
  expect(result.current.notes).toEqual([]);
  expect(result.current.failed).toBe(false);
  unmount();
  await advance(120_200);
  expect(list).toHaveBeenCalledTimes(2);
});

describe('background checks', () => {
  const second = { ...note, meeting_id: 'two' };
  const third = { ...note, meeting_id: 'three' };
  const cursors = () => list.mock.calls.map((args) => args[4]);

  async function openTwoPages(props = initialProps) {
    list
      .mockResolvedValueOnce({ items: [note], next_cursor: 'a' })
      .mockResolvedValueOnce({ items: [second], next_cursor: 'b' });
    const view = renderHook(useMeetingHistory, { initialProps: props });

    await advance(250);
    act(view.result.current.loadMore);
    await advance();
    expect(view.result.current).toMatchObject({ notes: [note, second], hasMore: true });
    return view;
  }

  it.each([{}, { location: 'Team' }, { query: 'plan' }, { order: 'oldest' as const }])(
    'keeps the rows on screen and reads every open page again for %j',
    async (change) => {
      const props = { ...initialProps, ...change };
      const { result, rerender } = await openTwoPages(props);

      list
        .mockResolvedValueOnce({ items: [third, note], next_cursor: 'c' })
        .mockResolvedValueOnce({ items: [second], next_cursor: 'd' });
      rerender({ ...props, revalidate: 1 });
      expect(result.current).toMatchObject({ notes: [note, second], hasMore: true, loading: false });
      await advance();
      expect(result.current).toMatchObject({ notes: [third, note, second], hasMore: true, loading: false });
      expect(cursors()).toEqual([undefined, 'a', undefined, 'c']);
    }
  );

  it('does not lose a page requested during or just before a check', async () => {
    const { result, rerender } = await openTwoPages();

    list.mockReturnValue(new Promise(() => undefined));
    rerender({ ...initialProps, revalidate: 1 });
    await advance();
    act(result.current.loadMore);
    expect(result.current).toMatchObject({ notes: [note, second], hasMore: false, loading: true });
    rerender({ ...initialProps, revalidate: 2 });
    list
      .mockReset()
      .mockResolvedValueOnce({ items: [note], next_cursor: 'a' })
      .mockResolvedValueOnce({ items: [second], next_cursor: 'b' })
      .mockResolvedValueOnce({ items: [third] });
    await advance();
    expect(result.current).toMatchObject({ notes: [note, second, third], hasMore: false, loading: false });
  });

  it('removes deleted notes and forgets every row when access fails', async () => {
    const { result, rerender } = await openTwoPages();

    list.mockResolvedValueOnce({ items: [second] });
    rerender({ ...initialProps, revalidate: 1 });
    await advance();
    expect(result.current).toMatchObject({ notes: [second], hasMore: false });
    list.mockRejectedValueOnce(new Error('Access denied'));
    rerender({ ...initialProps, revalidate: 2 });
    await advance();
    expect(result.current).toMatchObject({ notes: [], failed: true, loading: false });
    list.mockReturnValueOnce(new Promise(() => undefined));
    rerender({ ...initialProps, revalidate: 3 });
    expect(result.current).toMatchObject({ notes: [], failed: false, loading: true });
  });
});

it('ignores spaces around the search text', async () => {
  list.mockResolvedValueOnce({ items: [note] });
  const { result, rerender } = renderHook(useMeetingHistory, { initialProps: { ...initialProps, query: 'plan' } });

  await advance(250);
  rerender({ ...initialProps, query: 'plan ' });
  expect(result.current).toMatchObject({ notes: [note], loading: false });
  await advance(250);
  expect(list).toHaveBeenCalledTimes(1);
});
