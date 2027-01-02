import { determineErrorType, ErrorType } from '@/application/utils/error-utils';
import { onMeetingFocus } from '@/components/app/hooks/meeting-focus';
import { isUnsupportedRouteError } from '@/utils/errors';

export function subscribeOnline(refresh: () => void) {
  window.addEventListener('online', refresh);
  window.addEventListener('offline', refresh);
  return () => {
    window.removeEventListener('online', refresh);
    window.removeEventListener('offline', refresh);
  };
}

export const isOnline = () => navigator.onLine !== false;

const retryDelays = [1_000, 4_000, 8_000];

function retryMode(error: unknown) {
  if (isUnsupportedRouteError(error)) return 'stop';
  const { type, httpStatus, sourceDomain } = determineErrorType(error);

  if (
    type === ErrorType.NetworkError ||
    type === ErrorType.Timeout ||
    type === ErrorType.ServerError ||
    type === ErrorType.RateLimited ||
    (type === ErrorType.Unknown &&
      (httpStatus === 408 || httpStatus === 429 || (httpStatus !== undefined && httpStatus >= 500 && httpStatus < 600)))
  ) return 'backoff';

  // Some clients report a plain Error without a transport status. Leave
  // these idle until focus, reconnection or a fresh sync provides a reason to retry.
  if (sourceDomain === 'client' && error instanceof Error && error.name !== 'AbortError') return 'resume';
  return 'stop';
}

// Search, source metadata and first-open setup are independent of the
// aggregate's sync loop. Retry idempotent requests while their effect is live.
export function startMeetingRequest<T>(
  load: (signal: AbortSignal) => Promise<T>,
  success: (value: T) => void,
  failure: (error: unknown, retryable: boolean) => void,
  retryWindow = { until: 0 }
) {
  const controller = new AbortController();
  const { signal } = controller;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopFocus: (() => void) | undefined;

  function stopWaiting() {
    clearTimeout(timer);
    timer = undefined;
    stopFocus?.();
    stopFocus = undefined;
    window.removeEventListener('online', run);
  }

  function run() {
    if (signal.aborted) return;
    const remaining = retryWindow.until - Date.now();

    if (remaining > 0) {
      clearTimeout(timer);
      timer = setTimeout(run, remaining);
      return;
    }

    if (navigator.onLine === false) {
      window.addEventListener('online', run);
      return;
    }

    stopWaiting();
    void load(signal).then(
      (value) => {
        if (!signal.aborted) success(value);
      },
      (error: unknown) => {
        if (signal.aborted) return;
        const mode = retryMode(error);

        // Once the timed attempts run out, wait for a focus or reconnect.
        const delay = mode === 'backoff' ? retryDelays[attempt++] : undefined;
        const seconds = (error as { retryAfterSecs?: number })?.retryAfterSecs;
        const minimum = seconds && seconds > 0 ? seconds * 1000 : 0;

        if (mode !== 'stop') retryWindow.until = Date.now() + minimum;
        failure(error, mode !== 'stop');
        if (signal.aborted || mode === 'stop') return;
        stopFocus = onMeetingFocus(run);
        window.addEventListener('online', run);
        if (delay !== undefined) timer = setTimeout(run, Math.max(delay, minimum));
      }
    );
  }

  run();
  return () => {
    controller.abort();
    stopWaiting();
  };
}
