import 'fake-indexeddb/auto';
import { deserialize, serialize } from 'node:v8';

import { act, renderHook, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

import { db } from '@/application/db';
import { initSync } from '@/application/services/js-services/sync-protocol';
import {
  clearDrainConfig, configureDrain, purgeAllOutbox, setCurrentSession, startDrainAll, waitForDrain,
} from '@/application/sync-outbox';
import { CollabOrigin, Types } from '@/application/types';
import { messages } from '@/proto/messages';

import { useAppflowyWebSocket } from '../useAppflowyWebSocket';

const nativeWebSocket = WebSocket;
const { CONNECTING, OPEN, CLOSING, CLOSED } = nativeWebSocket;

beforeAll(() => {
  Object.assign(globalThis, { structuredClone: (value: unknown) => deserialize(serialize(value)) });
});

afterEach(async () => {
  clearDrainConfig();
  await purgeAllOutbox();
  setCurrentSession(null);
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: nativeWebSocket });
});

it('replays the edit retained during socket shutdown alongside the other writer’s edit', async () => {
  const sockets: TestSocket[] = [];

  class TestSocket extends EventTarget {
    readyState: number = CONNECTING;
    onopen?: (event: Event) => void;
    send = jest.fn<void, [Uint8Array]>();

    constructor() {
      super();
      sockets.push(this);
    }

    close() {
      this.readyState = CLOSED;
      this.dispatchEvent(new Event('close'));
    }
  }

  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: TestSocket });

  const session = { workspaceId: 'workspace', userId: 'writer' };
  const options = { workspaceId: session.workspaceId, url: 'ws://example.invalid', token: 'test', supportsUpdateAck: true };
  const hook = renderHook(({ connect }) => useAppflowyWebSocket({ ...options, connect }), { initialProps: { connect: true } });
  const openSocket = async (index: number) => {
    await waitFor(() => expect(sockets[index]?.onopen).toBeDefined());
    act(() => {
      sockets[index].readyState = OPEN;
      sockets[index].onopen!(new Event('open'));
    });
    expect(hook.result.current.readyState).toBe(OPEN);
  };

  const writer = new Y.Doc({ guid: 'document' });
  const peer = new Y.Doc();
  const reader = new Y.Doc();

  writer.getText('body').insert(0, 'North. South.');
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(writer));
  Y.applyUpdate(reader, Y.encodeStateAsUpdate(writer));
  const sync = initSync({ doc: writer, collabType: Types.Document, emit: jest.fn() });

  try {
    await openSocket(0);
    setCurrentSession(session);
    configureDrain({
      ...session,
      isReady: () => hook.result.current.readyState === OPEN,
      canSendObject: (id) => hook.result.current.canSendUpdate!(id),
      send: (message) => hook.result.current.sendMessage(message, false),
    });
    startDrainAll();

    // The browser changes readyState before the close event reaches react-use-websocket.
    sockets[0].readyState = CLOSING;
    expect(hook.result.current.readyState).toBe(OPEN);
    writer.transact(() => writer.getText('body').insert(0, 'Amber '), CollabOrigin.Local);
    peer.getText('body').insert('North. '.length, 'Coral ');
    Y.applyUpdate(reader, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(reader)));

    expect(writer.getText('body').toString()).toBe('Amber North. South.');
    expect(reader.getText('body').toString()).toBe('North. Coral South.');
    expect(await waitForDrain([writer.guid], { timeoutMs: 0 })).toBe(false);
    expect(await db.sync_outbox.count()).toBe(1);
    expect(sockets[0].send).not.toHaveBeenCalled();

    hook.rerender({ connect: false });
    hook.rerender({ connect: true });
    await openSocket(1);
    startDrainAll();
    expect(await waitForDrain([writer.guid])).toBe(true);
    expect(sockets[1].send).toHaveBeenCalledTimes(1);
    const [frame] = sockets[1].send.mock.calls[0];
    const update = messages.Message.decode(frame).collabMessage;

    expect(update?.objectId).toBe(writer.guid);
    Y.applyUpdate(reader, update!.update!.payload!);
    expect(reader.getText('body').toString()).toBe('Amber North. Coral South.');
  } finally {
    hook.unmount();
    sync.cleanup();
    writer.destroy();
    peer.destroy();
    reader.destroy();
  }
});
