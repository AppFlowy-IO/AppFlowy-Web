import { act, renderHook } from '@testing-library/react';

import { useMeetingQuery } from '../useMeetingQuery';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/i18n/useAppLocale', () => ({ useAppLocale: () => 'en' }));

const snapshot = { sources: {}, settings: {}, widths: {}, filters: {} };
const rows = Array.from({ length: 500 }, (_, i) => ({
  databaseId: 'db',
  viewId: 'view',
  rowId: String(i),
  title: 'Meeting ' + i,
  createdTime: i,
  filedIn: 'Location',
  attendees: [],
  canTrash: false,
}));

it('moves unchanged notes to Yesterday at local midnight and catches up when a suspended tab wakes', () => {
  jest.useFakeTimers();
  try {
    jest.setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
    const notes = [{ ...rows[0], createdTime: Date.now() }];
    const { result, unmount } = renderHook(() => useMeetingQuery(notes, snapshot, ''));

    expect(result.current.groups?.[0].id).toBe('today');
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(result.current.groups?.[0].id).toBe('yesterday');
    expect(result.current.groups?.[0].rows).toEqual(notes);
    act(() => {
      jest.setSystemTime(new Date(2027, 0, 2, 9));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current.groups?.[0].id).toBe('2026-12');
    unmount();
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

it('finishes grouping overlapping pages even when a row moved across the cursor', () => {
  const entries = [rows[0], { ...rows[0], databaseId: 'other', viewId: 'tab2' }];
  const { result } = renderHook(() => useMeetingQuery(entries, snapshot, ''));

  expect(result.current.groups?.[0].rows).toEqual([rows[0]]);
  expect(result.current.grouping).toBe(false);
});

it('keeps the last ordering with current rows and drops removed or relinked rows before the worker replies', () => {
  const original = global.Worker;
  const worker = { postMessage: jest.fn(), terminate: jest.fn() } as unknown as Worker;

  jest.useFakeTimers();
  global.Worker = jest.fn().mockImplementation(() => worker);
  try {
    const { result, rerender, unmount } = renderHook((batch) => useMeetingQuery(batch, snapshot, ''), {
      initialProps: rows,
    });

    act(() => { jest.advanceTimersByTime(55); });
    act(() => {
      worker.onmessage?.(new MessageEvent('message', { data: [{ id: 'all', indices: [2, 1, 0] }] }));
    });
    expect(result.current.grouping).toBe(false);
    const updated = { ...rows[2], title: 'Edited title', canTrash: true };
    const relinked = { ...rows[1], viewId: 'another view' };
    const added = { ...rows[0], rowId: 'new' };

    rerender([added, relinked, updated, ...rows.slice(3)]);
    expect(result.current.grouping).toBe(true);
    expect(result.current.groups?.[0].rows).toEqual([updated]);
    rerender([added, relinked, { ...updated, databaseId: 'different' }, ...rows.slice(3)]);
    expect(result.current.groups).toBeUndefined();
    unmount();
  } finally {
    global.Worker = original;
    jest.useRealTimers();
  }
});

it('cancels a stale worker and projects the current result onto original records only', () => {
  const original = global.Worker;
  const workers: Worker[] = [];

  jest.useFakeTimers();
  global.Worker = jest.fn().mockImplementation(() => {
    const worker = { postMessage: jest.fn(), terminate: jest.fn() } as unknown as Worker;

    workers.push(worker);
    return worker;
  });
  try {
    const { result, rerender, unmount } = renderHook(
      ({ search, width }) => useMeetingQuery(rows, { ...snapshot, widths: { title: width } }, search),
      { initialProps: { search: '', width: 320 } }
    );

    act(() => {
      jest.advanceTimersByTime(55);
    });
    expect(workers[0].postMessage).toHaveBeenCalledTimes(1);
    rerender({ search: 'meeting 2', width: 320 });
    expect(workers[0].terminate).toHaveBeenCalled();
    expect(result.current.groups).toBeUndefined();
    act(() => {
      jest.advanceTimersByTime(55);
    });
    act(() => {
      workers[1].onmessage?.(new MessageEvent('message', { data: [{ indices: [2], id: 'all', label: '', rank: 0 }] }));
    });
    expect(result.current.groups?.[0].rows[0]).toBe(rows[2]);
    const groups = result.current;

    rerender({ search: 'meeting 2', width: 400 });
    expect(result.current).toBe(groups);
    act(() => {
      jest.advanceTimersByTime(55);
    });
    expect(workers).toHaveLength(2);
    rerender({ search: 'another search', width: 400 });
    expect(result.current.groups).toBeUndefined();
    unmount();
    act(() => {
      jest.advanceTimersByTime(55);
    });
    expect(workers).toHaveLength(2);
  } finally {
    global.Worker = original;
    jest.useRealTimers();
  }
});
