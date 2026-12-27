import { act, renderHook } from '@testing-library/react';
import * as Y from 'yjs';

import { bindSyncContext, handleMessage, SyncContext } from '@/application/services/js-services/sync-protocol';
import { enqueueOutboxUpdate } from '@/application/sync-outbox';
import { Types, YDoc, YjsEditorKey } from '@/application/types';

import { useSyncRefs } from '../syncRefs';
import { useSyncContextLifecycle } from '../useSyncContextLifecycle';

jest.mock('@/application/sync-outbox', () => ({
  waitForDrain: async () => true, deleteOutboxByObjectId: async () => undefined,
  enqueueOutboxUpdate: jest.fn(async () => true), shouldRouteUpdateThroughOutbox: () => false,
}));

const objectId = '11111111-1111-4111-8111-111111111111';

beforeEach(() => { jest.clearAllMocks(); });

test('initial/reconnect manifests wait for verification and obsolete contexts cannot emit after it', async () => {
  let permit!: (value: boolean) => void;
  const pending = new Promise<boolean>((resolve) => { permit = resolve; });
  const beforeSend = jest.fn(() => pending);
  const send = jest.fn();
  const broadcast = jest.fn();
  const { result } = renderHook(() => {
    const refs = useSyncRefs();

    return useSyncContextLifecycle(refs, send, broadcast, undefined, undefined, beforeSend);
  });
  const oldDoc = new Y.Doc({ guid: objectId });
  const newDoc = new Y.Doc({ guid: objectId });

  act(() => { result.current.registerSyncContext({ doc: oldDoc, collabType: Types.Database }); });
  expect(send).not.toHaveBeenCalled();
  act(() => { result.current.registerSyncContext({ doc: newDoc, collabType: Types.Database }); });
  await act(async () => permit(true));
  expect(beforeSend).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledTimes(1);
  expect(broadcast).toHaveBeenCalledTimes(1);
  oldDoc.destroy();
  newDoc.destroy();
});

test.each([Types.Database, Types.DatabaseRow])(
  'retired editor callbacks cannot send updates or enqueue edits after replacing collab type %s',
  async (collabType) => {
    let permit!: (value: boolean) => void;
    const pending = new Promise<boolean>((resolve) => { permit = resolve; });
    const beforeSend = jest.fn(() => pending);
    const send = jest.fn();
    const broadcast = jest.fn();
    const { result, unmount } = renderHook(() => {
      const refs = useSyncRefs();

      return useSyncContextLifecycle(refs, send, broadcast, undefined, undefined, beforeSend);
    });
    const oldDoc: YDoc = new Y.Doc({ guid: objectId });
    const newDoc: YDoc = new Y.Doc({ guid: objectId });

    oldDoc.databaseRestoreId = 'old-generation';
    oldDoc.getMap(YjsEditorKey.data_section).set('title', 'retired content');
    newDoc.databaseRestoreId = 'restored-generation';
    newDoc.getMap(YjsEditorKey.data_section).set('title', 'restored content');
    let oldContext!: SyncContext;
    let newContext!: SyncContext;
    const request = { objectId, collabType, syncRequest: { stateVector: Uint8Array.of(0) } };

    act(() => {
      oldContext = result.current.registerSyncContext({ doc: oldDoc, collabType });
      handleMessage(oldContext, request);
      newContext = result.current.registerSyncContext({ doc: newDoc, collabType });
    });
    // Even an earlier authority read that resumes with true cannot send the retired reply.
    await act(async () => permit(true));
    expect(send.mock.calls.every(([message]) => !message.collabMessage.update)).toBe(true);
    expect(broadcast.mock.calls.every(([message]) => !message.collabMessage.update)).toBe(true);
    // The initial active context may persist its captured generation; the outbox
    // owns restore verification before sending. A retired callback may not enqueue more.
    expect(enqueueOutboxUpdate).toHaveBeenCalledTimes(1);
    expect(enqueueOutboxUpdate).toHaveBeenCalledWith(expect.objectContaining({
      objectId, collabType, databaseRestoreId: 'old-generation',
    }), { broadcast: false, source: 'manifest' });
    jest.mocked(enqueueOutboxUpdate).mockClear();
    send.mockClear();
    broadcast.mockClear();

    await act(async () => {
      bindSyncContext(oldContext);
      handleMessage(oldContext, request);
      oldDoc.getMap(YjsEditorKey.data_section).set('title', 'late stale editor edit');
    });
    expect(send).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
    expect(enqueueOutboxUpdate).not.toHaveBeenCalled();

    await act(async () => {
      handleMessage(newContext, request);
      newDoc.getMap(YjsEditorKey.data_section).set('title', 'fresh edit');
    });
    expect(send).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
    expect(enqueueOutboxUpdate).toHaveBeenCalledTimes(2);
    expect(enqueueOutboxUpdate).toHaveBeenCalledWith(expect.objectContaining({
      objectId, collabType, databaseRestoreId: 'restored-generation',
    }));
    expect(enqueueOutboxUpdate).toHaveBeenCalledWith(expect.objectContaining({
      objectId, collabType, databaseRestoreId: 'restored-generation',
    }), { broadcast: false, source: 'manifest' });
    oldDoc.destroy();
    newDoc.destroy();
    unmount();
  }
);

test.each(['offline', 'read-only', 'reset'] as const)(
  'a recovery waiting for restore authority rechecks %s before sending', async (transition) => {
    jest.useFakeTimers();
    const beforeSend = jest.fn(async () => true);
    const send = jest.fn();
    const broadcast = jest.fn();
    let online = true;
    const { result, unmount } = renderHook(() => {
      const refs = useSyncRefs();

      return {
        refs,
        ...useSyncContextLifecycle(refs, send, broadcast, undefined, undefined, beforeSend, undefined, () => online),
      };
    });
    const doc: YDoc = new Y.Doc({ guid: objectId });

    doc.databaseRestoreId = '11111111-1111-4111-8111-111111111111';
    doc.getMap('root').set('title', 'retained upload');
    let context!: SyncContext;
    let permit!: (allowed: boolean) => void;

    try {
      await act(async () => {
        context = result.current.registerSyncContext({ doc, collabType: Types.DatabaseRow });
        handleMessage(context, { objectId, syncRequest: { stateVector: Uint8Array.of(0) } });
      });
      send.mockClear();
      broadcast.mockClear();
      beforeSend.mockClear();
      beforeSend.mockReturnValue(new Promise((resolve) => { permit = resolve; }));
      await act(async () => { await jest.advanceTimersByTimeAsync(10 * 60_000); });
      // A slow authority check must not accumulate one in-flight promise per retry.
      expect(beforeSend).toHaveBeenCalledTimes(1);
      expect(beforeSend).toHaveBeenCalledWith(objectId, Types.DatabaseRow, doc.databaseRestoreId);
      if (transition === 'offline') online = false;
      if (transition === 'reset') result.current.refs.resettingObjectIds.current.add(objectId);
      if (transition === 'read-only') {
        handleMessage(context, { objectId, accessChanged: { canRead: true, canWrite: false } });
      }

      await act(async () => permit(true));
      expect(send).not.toHaveBeenCalled();
      expect(broadcast).not.toHaveBeenCalled();
    } finally {
      doc.destroy();
      unmount();
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  }
);

test('a replaced document stays in sync until all owners have left, also those of the old one', () => {
  jest.useFakeTimers();
  const { result, unmount } = renderHook(() => {
    const refs = useSyncRefs();

    return { refs, ...useSyncContextLifecycle(refs, jest.fn(), jest.fn()) };
  });
  const { refs, registerSyncContext, scheduleDeferredCleanup } = result.current;
  const restoredDoc = new Y.Doc({ guid: objectId });
  const syncedDoc = () => refs.registeredContexts.current.get(objectId)?.doc;
  const leave = () => {
    scheduleDeferredCleanup(objectId);
    jest.advanceTimersByTime(60_000);
  };

  try {
    // Something opens the database while it is being restored. After that, the page gets the restored document.
    registerSyncContext({ doc: new Y.Doc({ guid: objectId }), collabType: Types.Database });
    registerSyncContext({ doc: restoredDoc, collabType: Types.Database });
    leave();
    expect(syncedDoc()).toBe(restoredDoc);
    leave();
    expect(syncedDoc()).toBeUndefined();
  } finally {
    unmount();
    jest.clearAllTimers();
    jest.useRealTimers();
  }
});
