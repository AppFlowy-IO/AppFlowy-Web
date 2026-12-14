import { act, renderHook, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';

import { RealtimeBackpressureError } from '@/application/realtime/send-window';
import { getServerInfo } from '@/application/services/js-services/http/auth-api';
import { refreshToken } from '@/application/services/js-services/http/gotrue';
import { getTokenParsed, invalidToken } from '@/application/session/token';
import { messages } from '@/proto/messages';

import { useAppflowyWebSocket, Options } from '../useAppflowyWebSocket';

// Stable return value: useWebSocket must hand back the same object/functions
// across renders, like the real library does for an unchanged connection.
const stableSendMessage = jest.fn();
const nativeSocket: { readyState: number } = { readyState: WebSocket.OPEN };
const stableGetWebSocket = jest.fn(() => nativeSocket);
let mockReadyState = 1;
let mockSessionGeneration = 0;
const mockUseWebSocket = jest.fn(() => ({
  lastMessage: null,
  sendMessage: stableSendMessage,
  readyState: mockReadyState,
  getWebSocket: stableGetWebSocket,
}));

jest.mock('react-use-websocket', () => ({
  __esModule: true,
  default: (...args: unknown[]) => mockUseWebSocket(...(args as [])),
}));

jest.mock('@/application/services/js-services/http/auth-api', () => ({
  getServerInfo: jest.fn().mockResolvedValue({}),
}));

jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ generation: mockSessionGeneration }),
  getTokenParsed: jest.fn(),
  invalidToken: jest.fn(),
  isTokenSessionCurrent: (session: { generation: number }) => session.generation === mockSessionGeneration,
}));

jest.mock('@/application/services/js-services/http/gotrue', () => ({
  refreshToken: jest.fn(),
}));

const mockGetTokenParsed = getTokenParsed as jest.Mock;

const futureExpiry = () => Math.floor(Date.now() / 1000) + 3600;

const setStoredToken = (accessToken: string) => {
  mockGetTokenParsed.mockReturnValue({
    access_token: accessToken,
    refresh_token: 'refresh-token',
    expires_at: futureExpiry(),
  });
};

type SocketUrl = string | (() => string | Promise<string>);

const lastSocketInput = (): SocketUrl => {
  const calls = mockUseWebSocket.mock.calls as unknown as [SocketUrl][];

  return calls[calls.length - 1][0];
};

const resolveLastSocketUrl = async (): Promise<string> => {
  const input = lastSocketInput();

  return typeof input === 'function' ? input() : input;
};

const lastSocketOptions = () => {
  const calls = mockUseWebSocket.mock.calls as unknown as [
    string,
    {
      shouldReconnect?: (event: CloseEvent) => boolean;
      reconnectInterval?: (attemptNumber: number) => number;
      onMessage?: (event: MessageEvent) => void;
      onOpen?: (event: Event) => void;
      onClose?: (event: CloseEvent) => void;
    }
  ][];

  return calls[calls.length - 1][1];
};

const baseOptions: Options = {
  workspaceId: 'workspace-1',
  clientId: 7,
  deviceId: 'device-1',
};

describe('useAppflowyWebSocket', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockReadyState = 1;
    nativeSocket.readyState = WebSocket.OPEN;
    mockSessionGeneration = 0;
    setStoredToken('token-A');
  });

  it('connects with the session token in the socket URL', async () => {
    renderHook(() => useAppflowyWebSocket(baseOptions));

    expect(await resolveLastSocketUrl()).toContain('token=token-A');
    expect(await resolveLastSocketUrl()).toContain('/workspace-1/');
    expect(new URL(await resolveLastSocketUrl()).searchParams.has('server_restore_id')).toBe(false);
    expect(getServerInfo).not.toHaveBeenCalled();
  });

  it('consumes every ACK in a socket burst even when React has no lastMessage render', () => {
    const { result, unmount } = renderHook(() => useAppflowyWebSocket({ ...baseOptions, supportsUpdateAck: true }));
    const update = (objectId: string) => ({ collabMessage: { objectId, update: { payload: new Uint8Array([1]) } } });

    for (let i = 0; i < 32; i += 1) result.current.sendMessage(update(`doc-${i}`));
    expect(() => result.current.sendMessage(update('waiting'))).toThrow('send window is full');
    act(() => {
      for (let i = 0; i < 32; i += 1) {
        const frame = messages.Message.encode({ collabMessage: { objectId: `doc-${i}`, updateAck: {} } }).finish();

        lastSocketOptions().onMessage?.(new MessageEvent('message', { data: Uint8Array.from(frame).buffer }));
      }
    });
    expect(result.current.lastMessage).toBeNull();
    expect(result.current.canSendUpdate?.('waiting')).toBe(true);
    for (let i = 0; i < 32; i += 1) result.current.sendMessage(update(`next-${i}`));
    expect(stableSendMessage).toHaveBeenCalledTimes(64);
    unmount();
  });

  it.each([true, false])('refuses a durable update when the native socket closes before send (ACKs %s)', (supportsUpdateAck) => {
    const { result } = renderHook(() => useAppflowyWebSocket({ ...baseOptions, supportsUpdateAck }));
    const update = { collabMessage: { objectId: 'doc', update: { payload: new Uint8Array([1]) } } };

    expect(result.current.canSendUpdate?.('doc')).toBe(true);
    nativeSocket.readyState = WebSocket.CLOSING;
    expect(result.current.readyState).toBe(WebSocket.OPEN);
    expect(() => result.current.sendMessage(update, false)).toThrow(RealtimeBackpressureError);
    expect(result.current.canSendUpdate?.('doc')).toBe(false);
    expect(stableSendMessage).not.toHaveBeenCalled();

    // Expose a writable socket without resetting the send window to detect a leaked slot.
    nativeSocket.readyState = WebSocket.OPEN;
    expect(result.current.canSendUpdate?.('doc')).toBe(true);
    result.current.sendMessage(update, false);
    expect(stableSendMessage).toHaveBeenCalledTimes(1);
    expect(stableSendMessage).toHaveBeenCalledWith(expect.anything(), false);
  });

  it('retains a durable update if its socket starts closing during handoff', () => {
    const { result } = renderHook(() => useAppflowyWebSocket({ ...baseOptions, supportsUpdateAck: true }));
    const update = { collabMessage: { objectId: 'doc', update: { payload: new Uint8Array([1]) } } };

    stableSendMessage.mockImplementationOnce(() => { nativeSocket.readyState = WebSocket.CLOSING; });
    expect(() => result.current.sendMessage(update, false)).toThrow(RealtimeBackpressureError);
    expect(stableSendMessage).toHaveBeenCalledTimes(1);
    nativeSocket.readyState = WebSocket.OPEN;
    expect(result.current.canSendUpdate?.('doc')).toBe(true);
  });

  it('recovers a stalled shared socket through its owner rather than calling the protected proxy', async () => {
    jest.useFakeTimers();
    const { result, unmount } = renderHook(() => useAppflowyWebSocket({ ...baseOptions, supportsUpdateAck: true }));

    try {
      result.current.sendMessage({ collabMessage: { objectId: 'stalled', update: { payload: new Uint8Array([1]) } } });
      await act(async () => { jest.advanceTimersByTime(30_000); });
      expect(await resolveLastSocketUrl()).toContain('_rc=1');
      expect(result.current.canSendUpdate?.('successor')).toBe(false);
    } finally {
      unmount();
      jest.useRealTimers();
    }
  });

  // A nonce reconnect changes the URL; react-use-websocket then closes the replaced shared socket
  // without detaching its close handler, so that close can arrive after the successor opened.
  it('keeps the live socket sending when the replaced socket closes after its successor opened', () => {
    const { result, unmount } = renderHook(() => useAppflowyWebSocket({ ...baseOptions, supportsUpdateAck: true }));
    const replaced = { readyState: WebSocket.OPEN };
    const live = { readyState: WebSocket.OPEN };
    const update = (objectId: string) => ({ collabMessage: { objectId, update: { payload: new Uint8Array([1]) } } });

    act(() => lastSocketOptions().onOpen?.({ target: replaced } as unknown as Event));
    act(() => lastSocketOptions().onOpen?.({ target: live } as unknown as Event));
    replaced.readyState = WebSocket.CLOSED;
    act(() => lastSocketOptions().onClose?.({ target: replaced, code: 1005, wasClean: true } as unknown as CloseEvent));

    expect(result.current.canSendUpdate?.('doc')).toBe(true);
    result.current.sendMessage(update('doc'));
    expect(stableSendMessage).toHaveBeenCalledTimes(1);

    // The live socket's own close still stops sending.
    live.readyState = WebSocket.CLOSED;
    act(() => lastSocketOptions().onClose?.({ target: live, code: 1006, wasClean: false } as unknown as CloseEvent));
    expect(result.current.canSendUpdate?.('next')).toBe(false);
    unmount();
  });

  // In a server shutdown the successor is closing too: the replaced socket's close still stops sending.
  it('stops sending when the replaced socket closes while its successor is closing', () => {
    const { result, unmount } = renderHook(() => useAppflowyWebSocket({ ...baseOptions, supportsUpdateAck: true }));
    const replaced = { readyState: WebSocket.OPEN };
    const live = { readyState: WebSocket.OPEN };

    act(() => lastSocketOptions().onOpen?.({ target: replaced } as unknown as Event));
    act(() => lastSocketOptions().onOpen?.({ target: live } as unknown as Event));
    replaced.readyState = WebSocket.CLOSED;
    live.readyState = WebSocket.CLOSING;
    act(() => lastSocketOptions().onClose?.({ target: replaced, code: 1005, wasClean: true } as unknown as CloseEvent));

    expect(result.current.canSendUpdate?.('doc')).toBe(false);
    unmount();
  });

  it('keeps the send window usable after StrictMode replays effect cleanup', () => {
    const { result, unmount } = renderHook(
      () => useAppflowyWebSocket({ ...baseOptions, supportsUpdateAck: true }),
      { wrapper: StrictMode }
    );

    result.current.sendMessage({ collabMessage: { objectId: 'doc', update: { payload: new Uint8Array([1]) } } });
    expect(stableSendMessage).toHaveBeenCalledTimes(1);
    expect(result.current.canSendUpdate?.('doc')).toBe(false);
    unmount();
  });

  // A token rotation must not replace the URL callback during a live session,
  // but the next actual connection attempt must read the rotated token.
  it('keeps the socket input stable while resolving the freshest token', async () => {
    const { rerender } = renderHook(() => useAppflowyWebSocket(baseOptions));

    const initialInput = lastSocketInput();

    setStoredToken('token-B');
    rerender();

    expect(lastSocketInput()).toBe(initialInput);
    expect(await resolveLastSocketUrl()).toContain('token=token-B');
  });

  // Guards the load-bearing counterpart of the test above: an explicit
  // reconnect MUST pick up the freshest stored token, since the old one may
  // have been rotated or expired while the socket was down.
  it('uses the freshest stored token when a reconnect is triggered', async () => {
    mockReadyState = 3;
    const { result } = renderHook(() => useAppflowyWebSocket(baseOptions));

    setStoredToken('token-B');

    act(() => {
      result.current.reconnect();
    });

    await waitFor(async () => {
      expect(await resolveLastSocketUrl()).toContain('_rc=1');
    });

    expect(await resolveLastSocketUrl()).toContain('token=token-B');
  });

  it('preserves the session on an OAuth-shaped temporary refresh failure', async () => {
    mockReadyState = 3;
    mockGetTokenParsed.mockReturnValue({ access_token: 'token-A', refresh_token: 'refresh-a', expires_at: 1 });
    jest.mocked(refreshToken).mockRejectedValueOnce({
      response: { status: 503, data: { error_code: 'session_not_found' } },
    });
    const { result } = renderHook(() => useAppflowyWebSocket(baseOptions));

    await act(async () => { result.current.reconnect(); });

    expect(refreshToken).toHaveBeenCalledTimes(1);
    expect(invalidToken).not.toHaveBeenCalled();
    expect(await resolveLastSocketUrl()).not.toContain('_rc=');
  });

  it('ignores an old login rejection after another account signs in', async () => {
    mockReadyState = 3;
    mockGetTokenParsed.mockReturnValue({ access_token: 'token-A', refresh_token: 'refresh-a', expires_at: 1 });
    let rejectRefresh!: (reason: unknown) => void;

    jest.mocked(refreshToken).mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectRefresh = reject; }));
    const { result } = renderHook(() => useAppflowyWebSocket(baseOptions));

    act(() => { result.current.reconnect(); });
    expect(refreshToken).toHaveBeenCalledTimes(1);
    mockSessionGeneration += 1;
    setStoredToken('token-B');
    await act(async () => {
      rejectRefresh({ response: { status: 400, data: { error_code: 'session_not_found' } } });
    });

    expect(invalidToken).not.toHaveBeenCalled();
    expect(await resolveLastSocketUrl()).not.toContain('_rc=');
  });

  it('uses the freshest stored token when react-use-websocket schedules an automatic retry', async () => {
    renderHook(() => useAppflowyWebSocket(baseOptions));
    const initialInput = lastSocketInput();

    setStoredToken('token-B');

    act(() => {
      expect(lastSocketOptions().shouldReconnect?.({ code: 1006, reason: 'abnormal close' } as CloseEvent)).toBe(true);
    });

    expect(lastSocketInput()).toBe(initialInput);
    expect(await resolveLastSocketUrl()).toContain('token=token-B');
    expect(await resolveLastSocketUrl()).not.toContain('_rc=');
  });

  it('does not start a nonce reconnect while an automatic retry is pending', async () => {
    mockReadyState = 3;
    const { result } = renderHook(() => useAppflowyWebSocket(baseOptions));
    const socketOptions = lastSocketOptions();

    act(() => {
      expect(socketOptions.shouldReconnect?.({ code: 1006, reason: 'abnormal close' } as CloseEvent)).toBe(true);
      socketOptions.reconnectInterval?.(0);
    });

    act(() => {
      result.current.reconnect();
    });

    expect(await resolveLastSocketUrl()).not.toContain('_rc=');
  });

  it('does not let browser recovery events bypass a scheduled retry', async () => {
    mockReadyState = 3;
    renderHook(() => useAppflowyWebSocket(baseOptions));
    const socketOptions = lastSocketOptions();

    act(() => {
      expect(socketOptions.shouldReconnect?.({ code: 1006, reason: 'abnormal close' } as CloseEvent)).toBe(true);
      socketOptions.reconnectInterval?.(0);
      window.dispatchEvent(new Event('online'));
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(await resolveLastSocketUrl()).not.toContain('_rc=');
  });

  // Reproduces the per-message fan-out amplifier: the hook returned a fresh
  // object literal every render, so every consumer of the hook value (and the
  // SyncInternalContext built from it) re-rendered even when nothing changed.
  it('returns a referentially stable value across re-renders with equivalent options', () => {
    const { result, rerender } = renderHook(({ options }) => useAppflowyWebSocket(options), {
      initialProps: { options: { ...baseOptions } },
    });

    const first = result.current;

    // New options object with identical values, as produced by an inline
    // object literal in the calling component.
    rerender({ options: { ...baseOptions } });

    expect(result.current).toBe(first);
  });

  it('keeps sendMessage and reconnect referentially stable across re-renders', () => {
    const { result, rerender } = renderHook(({ options }) => useAppflowyWebSocket(options), {
      initialProps: { options: { ...baseOptions } },
    });

    const { sendMessage, reconnect } = result.current;

    rerender({ options: { ...baseOptions } });

    expect(result.current.sendMessage).toBe(sendMessage);
    expect(result.current.reconnect).toBe(reconnect);
  });

  it('does not open or buffer a websocket from a follower tab', () => {
    const { result } = renderHook(() => useAppflowyWebSocket({ ...baseOptions, connect: false }));

    act(() => {
      result.current.sendMessage({ collabMessage: {} }, true);
    });

    const calls = mockUseWebSocket.mock.calls as unknown as [SocketUrl, unknown, boolean][];

    expect(calls[calls.length - 1][2]).toBe(false);
    expect(stableSendMessage).toHaveBeenCalledWith(expect.anything(), false);
  });

  it('keeps retained senders stable and adopts the latest leadership buffering policy', () => {
    const { result, rerender } = renderHook(
      ({ connect }) => useAppflowyWebSocket({ ...baseOptions, connect }),
      { initialProps: { connect: false } }
    );
    const retainedSendMessage = result.current.sendMessage;

    act(() => {
      retainedSendMessage({ collabMessage: {} }, true);
    });
    expect(stableSendMessage).toHaveBeenLastCalledWith(expect.anything(), false);

    stableSendMessage.mockClear();
    rerender({ connect: true });

    expect(result.current.sendMessage).toBe(retainedSendMessage);
    act(() => {
      retainedSendMessage({ collabMessage: {} }, true);
    });
    expect(stableSendMessage).toHaveBeenCalledWith(expect.anything(), true);
  });
});
