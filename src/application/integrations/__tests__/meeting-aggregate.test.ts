import 'fake-indexeddb/auto';
import { deserialize, serialize } from 'v8';

import { act, renderHook, waitFor } from '@testing-library/react';
import { toBase64 } from 'lib0/buffer';
import * as Y from 'yjs';

import { executeAPIRequest } from '@/application/services/js-services/http/core';
import { emit, EventType } from '@/application/session/event';

import { linkMeetingDatabase, useMeetingAggregate } from '../meeting-aggregate';
import { editAggregate, mergeAggregate, readAggregate } from '../meeting-aggregate-state';

jest.unmock('lodash-es');
const mockGet = jest.fn();
const mockPut = jest.fn();
let mockLogin = { userId: 'user', generation: 1 };
let mockServer = 'https://cloud.example';
let mockWorkspace: string | null = null;

jest.mock('@/application/services/js-services/http/core', () => ({
  executeAPIRequest: jest.fn((request) => request()),
  getAxios: () => ({ get: mockGet, put: mockPut }),
}));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => mockLogin,
  isTokenSessionCurrent: (session: typeof mockLogin) =>
    session.generation === mockLogin.generation && session.userId === mockLogin.userId,
}));
jest.mock('@/application/sync-outbox', () => ({
  getCurrentOutboxSession: () => mockWorkspace && { workspaceId: mockWorkspace, userId: mockLogin.userId },
}));
jest.mock('@/utils/cloud-base-url', () => ({ getCloudBaseURL: () => mockServer }));

const database = '4f26227d-b27e-46fb-b555-837fa9185a84';
const view = 'c89bd092-b529-4b0e-b00e-22594343ba9c';
const link = { [database]: view };
const initial = editAggregate(undefined, { sources: link, settings: { group: 'month' } })!;

beforeAll(() => {
  if (!globalThis.structuredClone) globalThis.structuredClone = <T>(value: T) => deserialize(serialize(value)) as T;
});

beforeEach(() => {
  mockServer = 'https://cloud.example';
  mockLogin = { userId: 'user', generation: 1 };
  mockWorkspace = null;
  jest.clearAllMocks();
  mockGet.mockReset().mockResolvedValue('');
  mockPut.mockReset().mockImplementation((_path, body: string) => Promise.resolve(JSON.parse(body)));
});

it('waits until active, then reads the private aggregate without provisioning or writing', async () => {
  const { result, rerender } = renderHook((active) => useMeetingAggregate('fresh', active), { initialProps: false });

  expect(result.current.ready).toBe(false);
  expect(mockGet).not.toHaveBeenCalled();
  rerender(true);
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(mockGet).toHaveBeenCalledWith(
    '/api/workspace/fresh/aggregate-databases/meeting_notes',
    expect.objectContaining({ skipResponseCache: true, authSessionWitness: mockLogin })
  );
  expect(executeAPIRequest).toHaveBeenCalledWith(expect.any(Function), { suppressResponseDataLogging: true });
  expect(result.current.failed).toBe(false);
  expect(result.current.synced).toBe(true);
  expect(mockPut).not.toHaveBeenCalled();
});

it('keeps the same React snapshot when a background refresh has no changes', async () => {
  mockGet.mockResolvedValue(initial);
  const { result } = renderHook(() => useMeetingAggregate('unchanged', true));

  await waitFor(() => expect(result.current.synced).toBe(true));
  const previous = result.current;

  // Queue a second refresh so its GET witnesses completion of the first merge.
  act(() => {
    window.dispatchEvent(new Event('focus'));
    result.current.retry();
  });
  await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(3));
  expect(result.current).toBe(previous);
});

it('applies consecutive relative edits to the latest saved state before React receives a snapshot', async () => {
  mockGet.mockResolvedValue(initial);
  const { result } = renderHook(() => useMeetingAggregate('relative-edits', true));

  await waitFor(() => expect(result.current.synced).toBe(true));
  const { update } = result.current;

  for (const column of ['attendees', 'filedIn']) {
    update(({ settings }) => ({ settings: { columns: [...(settings.columns ?? ['title']), column] } }));
  }

  await waitFor(() => expect(mockPut).toHaveBeenCalledTimes(1));
  expect(readAggregate(JSON.parse(mockPut.mock.calls[0][1])).settings).toEqual({
    group: 'month', columns: ['title', 'attendees', 'filedIn'],
  });
});

it('does not confirm an empty cached snapshot before the remote link is merged and displayed', async () => {
  const cached = editAggregate(undefined, { settings: { group: 'month' } })!;
  let release!: (value: string) => void;

  mockGet.mockResolvedValueOnce(cached).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      })
  );
  const first = renderHook(() => useMeetingAggregate('pending-get', true));

  await waitFor(() => expect(first.result.current.synced).toBe(true));
  first.unmount();
  const { result } = renderHook(() => useMeetingAggregate('pending-get', true));

  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(result.current.snapshot.sources).toEqual({});
  expect(result.current.synced).toBe(false);
  release(initial);
  await waitFor(() => expect(result.current.synced).toBe(true));
  expect(result.current.snapshot.sources).toEqual(link);
});

it('broadcasts sparse settings and link edits locally before the first upload completes', async () => {
  mockGet.mockResolvedValue(initial);
  const { result } = renderHook(() => useMeetingAggregate('mounted', true));
  const second = renderHook(() => useMeetingAggregate('mounted', true));

  await waitFor(() => expect(second.result.current.snapshot.sources).toEqual(link));
  await waitFor(() => expect(result.current.snapshot.settings.group).toBe('month'));
  result.current.update({ settings: { group: null, selected: [] }, widths: { title: 310 } });
  await linkMeetingDatabase('mounted', view, database);
  await waitFor(() =>
    expect(second.result.current.snapshot).toEqual({
      settings: { selected: [] },
      widths: { title: 310 },
      sources: { ...link, [view]: database },
      filters: {},
    })
  );
  await waitFor(() => expect(mockPut).toHaveBeenCalledTimes(1));
  expect(readAggregate(JSON.parse(mockPut.mock.calls[0][1]))).toEqual(second.result.current.snapshot);
});

it('persists links without a mounted reader, then replays the unacknowledged state on open', async () => {
  mockPut.mockRejectedValueOnce(new Error('offline'));
  await linkMeetingDatabase('offline', database, view);
  await waitFor(() => expect(mockPut).toHaveBeenCalledTimes(1));
  const { result } = renderHook(() => useMeetingAggregate('offline', true));

  await waitFor(() => expect(result.current.snapshot.sources).toEqual(link));
  await waitFor(() => expect(mockPut).toHaveBeenCalledTimes(2));
  expect(mockPut.mock.calls[0][1]).toEqual(mockPut.mock.calls[1][1]);
  expect(mockGet).not.toHaveBeenCalled();
});

it('merges a concurrent remote filter and preserves a second edit during an in-flight PUT', async () => {
  let release!: (value: string) => void;

  mockGet.mockResolvedValue(initial);
  mockPut.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      })
  );
  const { result } = renderHook(() => useMeetingAggregate('race', true));

  await waitFor(() => expect(result.current.snapshot.settings.group).toBe('month'));
  result.current.update({ widths: { title: 401 } });
  await waitFor(() => expect(mockPut).toHaveBeenCalledTimes(1));
  result.current.update({ settings: { group: null }, widths: { title: 425 } });
  await waitFor(() => expect(result.current.snapshot.widths.title).toBe(425));
  release(editAggregate(JSON.parse(mockPut.mock.calls[0][1]), { filters: { title: 'remote' } })!);
  await waitFor(() => expect(mockPut).toHaveBeenCalledTimes(2));
  expect(readAggregate(JSON.parse(mockPut.mock.calls[1][1]))).toEqual({
    sources: link,
    settings: {},
    widths: { title: 425 },
    filters: { title: 'remote' },
  });
});

it('keeps new links unsynced until their own upload is acknowledged', async () => {
  mockGet.mockResolvedValue(initial);
  const acknowledgements: Array<() => void> = [];

  mockPut.mockImplementation((_path, body: string) => new Promise((resolve) => {
    acknowledgements.push(() => resolve(JSON.parse(body)));
  }));
  const { result } = renderHook(() => useMeetingAggregate('pending-link', true));

  await waitFor(() => expect(result.current.synced).toBe(true));
  const before = result.current.snapshot;

  result.current.update({ widths: { title: 408 } });
  await waitFor(() => expect(acknowledgements).toHaveLength(1));
  expect(result.current.snapshot.settings).toBe(before.settings);
  expect(result.current.snapshot.filters).toBe(before.filters);
  expect(result.current.snapshot.sources).toBe(before.sources);

  await linkMeetingDatabase('pending-link', view, database);
  await waitFor(() => expect(result.current.snapshot.sources[view]).toBe(database));
  acknowledgements[0]();
  await waitFor(() => expect(acknowledgements).toHaveLength(2));
  expect(result.current.synced).toBe(false);
  acknowledgements[1]();
  await waitFor(() => expect(result.current.synced).toBe(true));
});

it('rejects an empty acknowledgement and retries the same pending state', async () => {
  mockPut.mockResolvedValueOnce('');
  const { result } = renderHook(() => useMeetingAggregate('empty-ack', true));

  await waitFor(() => expect(result.current.ready).toBe(true));
  result.current.update({ settings: { columns: ['title', 'filedIn'] } });
  await waitFor(() => expect(result.current.failed).toBe(true));
  result.current.retry();
  await waitFor(() => expect(result.current.failed).toBe(false));
  expect(mockPut).toHaveBeenCalledTimes(2);
  expect(mockPut.mock.calls[0][1]).toBe(mockPut.mock.calls[1][1]);
});

it('separates cache by login, server and workspace and fences stale callbacks', async () => {
  mockGet.mockResolvedValueOnce(initial);
  const { result, rerender } = renderHook((workspaceId) => useMeetingAggregate(workspaceId, true), {
    initialProps: 'first',
  });

  await waitFor(() => expect(result.current.snapshot.sources).toEqual(link));
  const old = result.current;

  rerender('other');
  expect(result.current.snapshot.sources).toEqual({});
  await waitFor(() => expect(result.current.ready).toBe(true));
  old.update({ filters: { title: 'stale' } });
  mockLogin = { userId: 'another', generation: 2 };
  act(() => emit(EventType.SESSION_REFRESH));
  rerender('first');
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(result.current.snapshot.sources).toEqual({});
  mockServer = 'https://another.example';
  mockLogin = { userId: 'user', generation: 3 };
  rerender('first');
  await waitFor(() => expect(result.current.ready).toBe(true));
  expect(result.current.snapshot.sources).toEqual({});
  mockWorkspace = 'other';
  await expect(linkMeetingDatabase('first', database, view)).rejects.toThrow('workspace changed');
  expect(mockPut).not.toHaveBeenCalled();
});

it('stops automatic retries on an old backend yet permits a manual retry', async () => {
  mockGet.mockRejectedValueOnce({ httpStatus: 404 }).mockResolvedValueOnce(initial);
  const { result } = renderHook(() => useMeetingAggregate('old-backend', true));

  await waitFor(() => expect(result.current.failed).toBe(true));
  window.dispatchEvent(new Event('focus'));
  result.current.retry();
  await waitFor(() => expect(result.current.snapshot.sources).toEqual(link));
  expect(mockGet).toHaveBeenCalledTimes(2);
});

it('rejects foreign kinds, oversized updates and embedded row orders before they enter the replica', () => {
  const doc = new Y.Doc();

  doc.getMap('aggregate').set('kind', 'different');
  expect(() => mergeAggregate(initial, toBase64(Y.encodeStateAsUpdate(doc)))).toThrow();
  doc.getMap('aggregate').set('kind', 'meeting_notes');
  doc.getArray('row_orders').push([{ id: view }]);
  expect(() => mergeAggregate(initial, toBase64(Y.encodeStateAsUpdate(doc)))).toThrow();
  expect(() => editAggregate(initial, { widths: { title: 0 } })).toThrow();
  expect(() => editAggregate(initial, { filters: { title: 'x'.repeat(262144) } })).toThrow();
  expect(editAggregate(initial, { settings: { group: 'month' } })).toBe(initial);
});

it('bounds Yjs history for repeated width edits and keeps concurrent replicas independent', () => {
  const editor = {};
  let state = initial;

  for (let width = 100; width < 700; width++) {
    state = editAggregate(state, { widths: { title: width } }, editor)!;
  }

  expect(state.length).toBeLessThan(initial.length + 500);
  const remote = editAggregate(initial, { widths: { date: 220 } }, {})!;
  const merged = mergeAggregate(state, remote);

  expect(readAggregate(merged).widths).toEqual({ title: 699, date: 220 });
  expect(() => editAggregate(merged, { widths: { title: -1 } }, editor)).toThrow();
  const corrected = editAggregate(merged, { widths: { date: 225 } }, editor)!;

  expect(readAggregate(corrected).widths).toEqual({ title: 699, date: 225 });
});

// Emitted by collab::aggregate_database::AggregateDatabase::encode_v1 after
// changing these properties on a fresh MeetingNotes document.
it('reads an actual Rust Yrs snapshot and preserves unrelated settings when edited in Web', () => {
  const rust =
    'AgPeiJGnAgAoAQhzZXR0aW5ncwVncm91cAF3BW1vbnRoKAEGd2lkdGhzBXRpdGxlAXxDoUAAKAEHZmlsdGVycwdmaWxlZEluAXcHcHJpdmF0ZQHp1/ZHACgBCWFnZ3JlZ2F0ZQRraW5kAXcNbWVldGluZ19ub3RlcwA=';
  const web = editAggregate(rust, { sources: link, settings: { group: null, selected: [] } })!;

  expect(readAggregate(rust).settings).toEqual({ group: 'month' });
  expect(readAggregate(mergeAggregate(web, rust))).toEqual({
    sources: link,
    settings: { selected: [] },
    widths: { title: 322.5 },
    filters: { filedIn: 'private' },
  });
});
