import * as random from 'lib0/random';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import useWebSocket from 'react-use-websocket';

import { WEB_CLIENT_REPORTED_VERSION } from '@/application/compatibility/client-version';
import { CollabSendWindow, RealtimeBackpressureError } from '@/application/realtime/send-window';
import { isAuthRefreshFailure } from '@/application/services/js-services/http/auth-refresh-error';
import { defaultConfig } from '@/application/services/js-services/http/cloud-config';
import { refreshToken } from '@/application/services/js-services/http/gotrue';
import { captureTokenSession, getTokenParsed, invalidToken, isTokenSessionCurrent } from '@/application/session/token';
import { messages } from '@/proto/messages';
import { Log } from '@/utils/log';


// WebSocket close code enum
enum CloseCode {
  NormalClose = 1000,
  EndpointLeft = 1001,
  ProtocolError = 1002,
  UnsupportedDataType = 1003,
  Reserved = 1004,
  NoStatusCode = 1005,
  AbnormalClose = 1006,
  InvalidFramePayloadData = 1007,
  PolicyViolation = 1008,
  MessageTooBig = 1009,
  ClientExpectedServerToNegotiateOneOrMoreExtensions = 1010,
  ServerEncounteredAnUnexpectedCondition = 1011,
  TLSHandshakeFailed = 1015,
}

const RECONNECT_ATTEMPTS = 30; // Match desktop: 30 attempts for resilience
const RECONNECT_INTERVAL = 5000; // Match desktop: 5s initial delay
const MAX_RECONNECT_DELAY = 180000; // 3 minutes max (match desktop)
const FIRST_ATTEMPT_MAX_DELAY = 5000; // Random 5-10s before first attempt (thundering herd prevention)
const JITTER_FACTOR = 0.3; // 30% jitter to prevent thundering herd
const SLOW_POLL_INTERVAL = 60000; // 60s slow-poll after exhausting fast attempts
const RECONNECT_NONCE_COOLDOWN = 5000; // 5s minimum between nonce-based reconnections
const WS_READY_STATE_CONNECTING = 0;
const WS_READY_STATE_OPEN = 1;
const WS_READY_STATE_CLOSED = 3;

type ReconnectAuthStatus = 'ready' | 'auth-failed' | 'transient-failed';

export type AppflowyWebSocketType = {
  /**
   * The last received message from the WebSocket.
   * It is decoded from the binary format to a `messages.Message` object.
   */
  lastMessage: messages.Message | null;
  /**
   * Function to send a message through the WebSocket.
   * The message is encoded to binary format before sending.
   * @param msg - The message to send, in the format of `messages.IMessage`.
   * @param keep - Should the message be cached if the WebSocket is not open? (default: true)
   */
  sendMessage: (msg: messages.IMessage, keep?: boolean) => void;
  canSendUpdate?: (objectId?: string) => boolean;
  subscribeSendReady?: (listener: () => void) => () => void;
  /**
   * The current ready state of the WebSocket.
   * It can be one of the following values:
   * - 0: CONNECTING
   * - 1: OPEN
   * - 2: CLOSING
   * - 3: CLOSED
   */
  readyState: number;
  /**
   * The options used to create the WebSocket connection.
   */
  options: Options;

  /**
   * The number of reconnect attempts.
   */
  reconnectAttempt: number;
  /**
   * Function to manually trigger a reconnection.
   */
  reconnect: () => void;
};

export interface Options {
  /**
   * UUID v4 representing the unique identifier of currently opened workspace.
   */
  workspaceId: string;
  /**
   * WebSocket server URL to connect to. Should start with `ws://` or `wss://`.
   */
  url?: string;
  /**
   * Client ID is a unique identifier for the client. This can be used as `Y.Doc`
   * client ID. Must not be shared between browser tabs or different clients.
   * It is used to identify the client in the WebSocket connection.
   * If not provided, a random uint32 will be generated.
   */
  clientId?: number;
  /**
   * Unique device identifier. If not provided, a random UUID v4 will be generated.
   */
  deviceId?: string;
  /**
   * Token used for authentication. If not provided, the token will be fetched from the session.
   */
  token?: string;
  /** Whether this tab currently owns the workspace WebSocket. */
  connect?: boolean;
  /** Keep the elected cross-tab socket alive while its owner tab is hidden. */
  reconnectWhenHidden?: boolean;
  /** Opt in only when the Web server-info response advertises UpdateAck support. */
  supportsUpdateAck?: boolean;
}

export const useAppflowyWebSocket = (options: Options): AppflowyWebSocketType => {
  const wsUrl = options.url || defaultConfig.wsURL;
  const shouldConnect = options.connect ?? true;
  const shouldConnectRef = useRef(shouldConnect);
  // Stable across re-renders: generate once via lazy initializer, not on every render.
  const [clientId] = useState(() => options.clientId || random.uint32());
  const [deviceId] = useState(() => options.deviceId || random.uuidv4());

  useLayoutEffect(() => {
    shouldConnectRef.current = shouldConnect;
  }, [shouldConnect]);

  useEffect(() => {
    if (!shouldConnect) return;

    Log.debug('🔗 Start WebSocket connection', {
      url: wsUrl,
      workspaceId: options.workspaceId,
      deviceId,
    });
  }, [wsUrl, options.workspaceId, deviceId, shouldConnect]);

  // Reconnect nonce: changing this forces react-use-websocket to close the old
  // connection and open a new one, without reloading the page.
  const [reconnectNonce, setReconnectNonce] = useState(0);
  // react-use-websocket invokes URL functions for the initial connection and
  // every automatic retry. Reading the token here keeps the hook input stable
  // during normal renders while ensuring each actual connection uses the
  // freshest session token.
  const socketUrl = useCallback(() => {
    const token = options.token || getTokenParsed()?.access_token;
    const baseUrl = `${wsUrl}/${options.workspaceId}/?clientId=${clientId}&deviceId=${deviceId}&token=${token}&cv=${encodeURIComponent(WEB_CLIENT_REPORTED_VERSION)}&cp=web`;

    return reconnectNonce > 0 ? `${baseUrl}&_rc=${reconnectNonce}` : baseUrl;
  }, [wsUrl, options.workspaceId, options.token, clientId, deviceId, reconnectNonce]);

  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [retryScheduled, setRetryScheduled] = useState(false);
  const slowPollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastNonceBumpRef = useRef(0);
  const lastCloseCodeRef = useRef<number | null>(null);
  // The socket that opened last. A nonce reconnect changes the URL, and react-use-websocket closes
  // the replaced shared socket without detaching its close handler: that close can arrive here
  // after the successor opened, and must not stop the successor's sending.
  const openSocketRef = useRef<WebSocket | null>(null);
  const retryScheduledRef = useRef(false);
  const isMountedRef = useRef(true);

  const setAutomaticRetryScheduled = useCallback((scheduled: boolean) => {
    retryScheduledRef.current = scheduled;
    setRetryScheduled(scheduled);
  }, []);

  const clearSlowPollRecovery = useCallback(() => {
    if (slowPollTimerRef.current) {
      clearInterval(slowPollTimerRef.current);
      slowPollTimerRef.current = null;
    }
  }, []);

  // Throttled nonce bump to prevent rapid-fire reconnections on flaky networks.
  // Every nonce bump resets react-use-websocket's internal retry counter, so
  // unbounded bumps (e.g. from rapid online/offline toggles) would bypass backoff entirely.
  const bumpReconnectNonce = useCallback(() => {
    const now = Date.now();

    if (now - lastNonceBumpRef.current < RECONNECT_NONCE_COOLDOWN) {
      Log.debug('Reconnect nonce bump throttled (cooldown active)');
      return;
    }

    lastNonceBumpRef.current = now;
    setReconnectNonce((n) => n + 1);
  }, []);

  const ensureFreshTokenForReconnect = useCallback(async (): Promise<ReconnectAuthStatus> => {
    // If token is explicitly provided by caller, we can't refresh it from session state.
    if (options.token) return 'ready';

    const tokenData = getTokenParsed();

    if (!tokenData) return 'auth-failed';

    const nowUnix = Math.floor(Date.now() / 1000);
    const isExpired = tokenData.expires_at <= nowUnix;

    if (!isExpired) return 'ready';

    if (!tokenData.refresh_token) {
      return 'auth-failed';
    }

    // GoTrue already shares refresh work by refresh token. A hook-local promise
    // would let a new login accidentally join the previous login's rejection.
    try {
      const newToken = await refreshToken(tokenData.refresh_token);

      return newToken?.access_token ? 'ready' : 'transient-failed';
    } catch (e) {
      if (isAuthRefreshFailure(e)) {
        Log.warn('Token refresh rejected during WebSocket reconnect');
        return 'auth-failed';
      }

      Log.warn('Transient token refresh failure during WebSocket reconnect');
      return 'transient-failed';
    }
  }, [options.token]);

  const triggerNonceReconnect = useCallback(
    (reason: string, resetRecovery = false) => {
      void (async () => {
        const session = captureTokenSession();
        const authStatus = await ensureFreshTokenForReconnect();

        // Refresh can settle after unmount or after a different login replaces
        // this one. Neither its failure nor its success belongs to that login.
        if (!isMountedRef.current || (!options.token && !isTokenSessionCurrent(session))) return;

        if (authStatus !== 'ready') {
          if (authStatus === 'auth-failed') {
            Log.warn(`WebSocket reconnect auth check failed (${reason}), forcing re-auth flow`);
            if (!options.token) {
              invalidToken();
            }

            if (typeof window !== 'undefined') {
              window.location.reload();
            }
          } else {
            Log.warn(`WebSocket reconnect auth check hit transient failure (${reason}), preserving session`);
          }

          return;
        }

        if (resetRecovery) {
          clearSlowPollRecovery();
        }

        bumpReconnectNonce();
      })();
    },
    [ensureFreshTokenForReconnect, clearSlowPollRecovery, bumpReconnectNonce, options.token]
  );

  // Ref always holds the latest triggerNonceReconnect so long-lived callbacks
  // (setInterval in onReconnectStop, event listeners) never capture a stale version.
  const triggerNonceReconnectRef = useRef(triggerNonceReconnect);

  triggerNonceReconnectRef.current = triggerNonceReconnect;

  const rawSendRef = useRef<(message: messages.IMessage, keep: boolean) => void>(() => {
    throw new Error('WebSocket sender is not initialized');
  });
  const decodedMessages = useMemo(() => new WeakMap<MessageEvent, messages.Message>(), []);
  const sendWindow = useMemo(() => new CollabSendWindow({
    send: (message, keep) => rawSendRef.current(message, keep),
    onUpdateStalled: () => {
      Log.warn('[sync] Workspace send window stalled', { workspaceId: options.workspaceId, clientId, deviceId });
      // share=true returns a protected WebSocket proxy whose close() is a no-op.
      // Replacing the URL through the existing recovery path closes it via its owner.
      triggerNonceReconnectRef.current('update-response-timeout', true);
    },
    onManifestTimeout: (objectId) => Log.warn('[sync] Manifest response timed out', { objectId }),
  }), [options.workspaceId, clientId, deviceId]);

  const { lastMessage, sendMessage, readyState, getWebSocket } = useWebSocket(
    socketUrl,
    {
      share: true,
      heartbeat: {
        message: 'echo',
        returnMessage: 'echo',
        timeout: 90000, // 90s: more tolerant of slow/congested networks (was 45s)
        interval: 30000, // Match desktop: 30s ping interval (balances NAT keep-alive with power efficiency)
      },
      // Reconnect configuration
      shouldReconnect: (closeEvent) => {
        Log.info('Connection closed, code:', closeEvent.code);

        // Normal close — intentional disconnect, don't reconnect
        if (closeEvent.code === CloseCode.NormalClose) {
          Log.debug('Normal close, no reconnect');
          setAutomaticRetryScheduled(false);
          return false;
        }

        if (!shouldConnect) {
          setAutomaticRetryScheduled(false);
          return false;
        }

        // Don't waste reconnect attempts when the browser is offline.
        // The 'online' event listener will trigger reconnection when network returns.
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          Log.debug('Browser is offline, deferring reconnect to online event');
          setAutomaticRetryScheduled(false);
          return false;
        }

        // Per-tab fallback sockets pause in the background. A lock-elected
        // workspace socket stays alive because it also serves visible followers.
        if (!options.reconnectWhenHidden && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          Log.debug('Tab is hidden, deferring reconnect to visibility change');
          setAutomaticRetryScheduled(false);
          return false;
        }

        return true;
      },

      reconnectAttempts: RECONNECT_ATTEMPTS,

      // Exponential backoff reconnect interval with jitter (match desktop PR #294)
      reconnectInterval: (attemptNumber) => {
        setAutomaticRetryScheduled(true);
        setReconnectAttempt(attemptNumber);

        // First attempt: random 5-10s delay (thundering herd prevention)
        if (attemptNumber === 0) {
          const firstDelay = 5000 + Math.random() * FIRST_ATTEMPT_MAX_DELAY;

          Log.info(`Reconnect attempt ${attemptNumber}, first attempt delay ${Math.round(firstDelay)}ms`);

          return firstDelay;
        }

        // Exponential backoff with 2x multiplier (was 1.5x)
        const baseDelay = RECONNECT_INTERVAL * Math.pow(2, attemptNumber - 1);
        const cappedDelay = Math.min(baseDelay, MAX_RECONNECT_DELAY);

        // Add 30% jitter to prevent thundering herd
        const jitter = cappedDelay * JITTER_FACTOR * (Math.random() * 2 - 1);
        const finalDelay = Math.max(0, cappedDelay + jitter);

        Log.info(`Reconnect attempt ${attemptNumber}, delay ${Math.round(finalDelay)}ms (base: ${cappedDelay}ms)`);
        return finalDelay;
      },

      // Connection event callback
      onOpen: (event) => {
        Log.info('✅ WebSocket connection opened');
        openSocketRef.current = event.target as WebSocket | null;
        sendWindow.setConnection(true, options.supportsUpdateAck === true);
        setAutomaticRetryScheduled(false);
        setReconnectAttempt(0);
        lastCloseCodeRef.current = null;
        clearSlowPollRecovery();

        const websocket = getWebSocket() as WebSocket | null;

        if (websocket && websocket.binaryType !== 'arraybuffer') {
          websocket.binaryType = 'arraybuffer';
        }
      },

      onClose: (event) => {
        const openSocket = openSocketRef.current;

        if (openSocket && event.target !== openSocket && openSocket.readyState === WS_READY_STATE_OPEN) {
          Log.debug('Replaced WebSocket closed after its successor opened', { code: event.code });
          return;
        }

        sendWindow.disconnect();
        lastCloseCodeRef.current = event.code;
        Log.info('❌ WebSocket connection closed', { code: event.code, wasClean: event.wasClean });
      },

      // React can coalesce lastMessage renders. Retire every transport ACK in the socket
      // callback, before React scheduling, so a burst cannot leak send-window reservations.
      onMessage: (event) => {
        if (typeof event.data === 'string') return;
        try {
          const decoded = messages.Message.decode(new Uint8Array(event.data));

          decodedMessages.set(event, decoded);
          if (decoded.collabMessage) sendWindow.receive(decoded.collabMessage);
        } catch (error) {
          Log.warn('[sync] Could not process realtime flow-control response', error);
        }
      },

      onError: () => {
        Log.error('❌ WebSocket error', { deviceId });
      },

      onReconnectStop: (numAttempts) => {
        Log.info('❌ Reconnect stopped after', numAttempts, 'attempts. Starting slow-poll recovery.');
        setAutomaticRetryScheduled(false);

        // Start slow-poll: every 60s, check if we're online and try to reconnect.
        // Uses triggerNonceReconnectRef to avoid capturing a stale closure.
        if (!slowPollTimerRef.current) {
          slowPollTimerRef.current = setInterval(() => {
            if (navigator.onLine && (options.reconnectWhenHidden || document.visibilityState === 'visible')) {
              Log.info('Slow-poll: transport eligible, attempting graceful reconnect');
              triggerNonceReconnectRef.current('slow-poll', true);
            }
          }, SLOW_POLL_INTERVAL);
        }
      },
    },
    shouldConnect
  );

  const hasOpenSocket = useCallback(
    () => shouldConnectRef.current && getWebSocket()?.readyState === WS_READY_STATE_OPEN,
    [getWebSocket]
  );

  useLayoutEffect(() => {
    rawSendRef.current = (message, keep) => {
      const protobufMessage = messages.Message.encode(message).finish();

      if (!keep && message.collabMessage?.update) {
        // The shared socket proxy cannot send directly. Its library sender
        // silently skips a closing socket, even while React still reports OPEN.
        if (hasOpenSocket()) {
          sendMessage(protobufMessage, false);
          if (hasOpenSocket()) return;
        }

        // An uncertain handoff is safe to replay: Yjs updates are idempotent.
        throw new RealtimeBackpressureError();
      }

      sendMessage(protobufMessage, shouldConnectRef.current ? keep : false);
    };

    sendWindow.setConnection(shouldConnect && readyState === WS_READY_STATE_OPEN, options.supportsUpdateAck === true);
  }, [sendMessage, hasOpenSocket, sendWindow, shouldConnect, readyState, options.supportsUpdateAck]);

  useLayoutEffect(() => () => sendWindow.disconnect(), [sendWindow]);

  const tryDeferredReconnect = useCallback(
    (reason: 'online' | 'visibility') => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      if (!options.reconnectWhenHidden && typeof document !== 'undefined' && document.visibilityState === 'hidden')
        return;
      if (!shouldConnect) return;
      if (readyState !== WS_READY_STATE_CLOSED) return;
      if (lastCloseCodeRef.current === CloseCode.NormalClose) return;
      if (retryScheduledRef.current) return;

      Log.info(`Deferred reconnect trigger (${reason}), attempting graceful reconnect`);
      triggerNonceReconnect(`deferred-${reason}`, true);
    },
    [readyState, triggerNonceReconnect, shouldConnect, options.reconnectWhenHidden]
  );

  // Listen for browser online/visibility events to recover when reconnect was deferred.
  useEffect(() => {
    if (!shouldConnect) return;

    const handleOnline = () => {
      tryDeferredReconnect('online');
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        tryDeferredReconnect('visibility');
      }
    };

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);

      if (slowPollTimerRef.current) {
        clearInterval(slowPollTimerRef.current);
        slowPollTimerRef.current = null;
      }
    };
  }, [tryDeferredReconnect, shouldConnect]);

  useEffect(() => {
    if (shouldConnect) return;

    setAutomaticRetryScheduled(false);
    clearSlowPollRecovery();
  }, [shouldConnect, setAutomaticRetryScheduled, clearSlowPollRecovery]);

  // Mark unmounted so async callbacks (triggerNonceReconnect) can bail out.
  useEffect(() => {
    isMountedRef.current = true;

    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const sendProtobufMessage = useCallback(
    (message: messages.IMessage, keep = true): void => {
      Log.debug('sending sync message:', message);

      if (!shouldConnectRef.current) {
        rawSendRef.current(message, keep);
        return;
      }

      sendWindow.send(message, keep);
    },
    [sendWindow]
  );

  const canSendUpdate = useCallback(
    (objectId?: string) => hasOpenSocket() && sendWindow.canSendUpdate(objectId),
    [hasOpenSocket, sendWindow]
  );
  const subscribeSendReady = useCallback((listener: () => void) => sendWindow.subscribeReady(listener), [sendWindow]);

  const manualReconnect = useCallback(() => {
    if (!shouldConnect || readyState !== WS_READY_STATE_CLOSED) return;
    if (retryScheduledRef.current) {
      Log.debug('Manual reconnect ignored because an automatic retry is already scheduled');
      return;
    }

    Log.debug('Manual reconnect triggered — graceful reconnection (no page reload)');
    // Manual reconnect should override previous close-code suppression.
    lastCloseCodeRef.current = null;
    // Manual reconnect starts a new reconnect cycle, so stop slow-poll recovery first.
    // Bump the nonce to force a new WebSocket URL, causing react-use-websocket
    // to close the old connection and open a fresh one without page reload.
    triggerNonceReconnect('manual', true);
  }, [triggerNonceReconnect, shouldConnect, readyState]);

  const lastProtobufMessage = useMemo(
    () => (lastMessage ? decodedMessages.get(lastMessage) ?? messages.Message.decode(new Uint8Array(lastMessage.data)) : null),
    [lastMessage, decodedMessages]
  );

  // Depend on the primitive fields, not the options object identity: callers
  // typically pass an inline object literal, which would defeat the memo.
  const resolvedOptions = useMemo<Options>(
    () => ({
      workspaceId: options.workspaceId,
      token: options.token,
      url: wsUrl,
      clientId,
      deviceId,
      connect: shouldConnect,
      reconnectWhenHidden: options.reconnectWhenHidden,
    }),
    [options.workspaceId, options.token, options.reconnectWhenHidden, wsUrl, clientId, deviceId, shouldConnect]
  );

  const effectiveReadyState =
    retryScheduled && readyState === WS_READY_STATE_CLOSED ? WS_READY_STATE_CONNECTING : readyState;

  // Memoized so consumers (and context values built from this) only re-render
  // when something actually changed, not on every render of the host component.
  return useMemo(
    () => ({
      lastMessage: lastProtobufMessage,
      sendMessage: sendProtobufMessage,
      canSendUpdate,
      subscribeSendReady,
      readyState: effectiveReadyState,
      options: resolvedOptions,
      reconnectAttempt,
      reconnect: manualReconnect,
    }),
    [lastProtobufMessage, sendProtobufMessage, canSendUpdate, subscribeSendReady, effectiveReadyState, resolvedOptions, reconnectAttempt, manualReconnect]
  );
};
