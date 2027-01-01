import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { AuthService } from '@/application/services/domains';
import { Log } from '@/utils/log';
import {
  getServerInfoSnapshot,
  getServerHostingMode,
  isOfficialHostedServer,
  SERVER_INFO_LOADING,
  ServerInfoState,
  ServerHostingMode,
  subscribeToServerInfo,
  updateServerInfo,
} from '@/utils/server-info';

export const SERVER_INFO_REFRESH_INTERVAL_MS = 5 * 60_000;
const REVALIDATE_MIN_AGE_MS = 30_000;
const RETRY_SERVER_INFO = 'appflowy:retry-server-info';

/** Explicit retries use the auth layer's single, cancellable request loop. */
export function retryServerInfo() {
  window.dispatchEvent(new Event(RETRY_SERVER_INFO));
}

/** Reactive view of the same hosting decision used by non-React error handlers. */
export function useIsOfficialHosted(): boolean {
  return useSyncExternalStore(subscribeToServerInfo, isOfficialHostedServer, () => false);
}

export function useServerHostingMode(): ServerHostingMode {
  return useSyncExternalStore(subscribeToServerInfo, getServerHostingMode, () => 'unknown');
}

export function useIsSelfHosted(): boolean {
  return useServerHostingMode() === 'self-hosted';
}

/** Read capabilities without starting another refresh loop. */
export function useServerInfoState(): ServerInfoState {
  return useSyncExternalStore(subscribeToServerInfo, getServerInfoSnapshot, () => SERVER_INFO_LOADING);
}

/** One cancellable refresh loop owns server capabilities and compatibility metadata. */
export function useServerInfo(enabled: boolean, serverUrl: string): ServerInfoState {
  const getSnapshot = useCallback(
    () => (enabled ? getServerInfoSnapshot(serverUrl) : SERVER_INFO_LOADING),
    [enabled, serverUrl]
  );
  const snapshot = useSyncExternalStore(subscribeToServerInfo, getSnapshot, getSnapshot);

  useEffect(() => {
    if (!enabled) return;

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let lastAttemptAt = 0;
    let retryAttempt = 0;

    updateServerInfo(serverUrl, SERVER_INFO_LOADING);

    const refresh = async (manual = false) => {
      if (inFlight || controller.signal.aborted) return;
      if (!manual && retryAttempt > 0 && navigator.onLine === false) return;
      if (timer) clearTimeout(timer);
      inFlight = true;
      lastAttemptAt = Date.now();
      let nextDelay = SERVER_INFO_REFRESH_INTERVAL_MS;

      try {
        const info = await AuthService.getServerInfo(controller.signal);

        if (controller.signal.aborted) return;
        retryAttempt = 0;
        updateServerInfo(serverUrl, { status: 'available', info });
      } catch (error) {
        if (controller.signal.aborted) return;
        Log.error('[AppAuthLayer] Failed to load server info:', error);

        const unsupported = (error as { code?: number } | null)?.code === 404;

        // A missing endpoint confirms legacy capabilities; transient failures
        // cannot safely decide whether database restore fencing is required.
        // Neither failure can confirm a previous compatibility warning.
        updateServerInfo(serverUrl, { status: unsupported ? 'unsupported' : 'unavailable' });
        if (!unsupported) {
          nextDelay = Math.min(30_000, 1_000 * 2 ** retryAttempt);
          retryAttempt = Math.min(retryAttempt + 1, 5);
        }
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) timer = setTimeout(() => void refresh(), nextDelay);
      }
    };

    const retry = () => {
      if (inFlight || getServerInfoSnapshot(serverUrl).status === 'available') return;
      updateServerInfo(serverUrl, SERVER_INFO_LOADING);
      void refresh(true);
    };

    const revalidate = () => {
      if (Date.now() - lastAttemptAt >= REVALIDATE_MIN_AGE_MS) void refresh();
    };

    // A retry timer can expire offline before the normal revalidation interval elapses.
    const handleOnline = () => {
      if (retryAttempt > 0) void refresh();
      else revalidate();
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') revalidate();
    };

    void refresh();
    window.addEventListener(RETRY_SERVER_INFO, retry);
    window.addEventListener('online', handleOnline);
    window.addEventListener('focus', revalidate);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      controller.abort();
      updateServerInfo(serverUrl, SERVER_INFO_LOADING);
      if (timer) clearTimeout(timer);
      window.removeEventListener(RETRY_SERVER_INFO, retry);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('focus', revalidate);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [enabled, serverUrl]);

  return snapshot;
}
