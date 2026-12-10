import { useCallback, useEffect, useRef, useState } from 'react';

import { checkImage, CheckImageErrorKind, CheckImageResult } from '@/utils/image';
import { Log } from '@/utils/log';

/**
 * Polling state machine. Fetch success stays in loading until the rendered
 * `<img>` has decoded; its native onLoad transitions to ready.
 */
export type LoadPhase = 'loading' | 'pending' | 'failed' | 'ready';

/**
 * Backoff schedules (ms). Total wall-clock budget is ~5 minutes — long
 * enough to outlast a slow upload pipeline, short enough that the user
 * notices when something is actually broken.
 */
const FAST_BACKOFF_MS = [500, 1000, 2000, 4000, 8000];
const SLOW_BACKOFF_MS = [2000, 5000, 10000, 20000, 40000, 80000];
const MAX_BUDGET_MS = 5 * 60 * 1000;

/**
 * After this elapsed time without success, the UI promotes "loading"
 * to "pending" — a softer state that says "we're still waiting" rather
 * than "this failed." Prevents users from interpreting a slow optimistic
 * upload as a broken image.
 */
const PENDING_AFTER_MS = 10_000;

export interface UseImageWithRetryOptions {
  /**
   * Replaces the slow schedule for 404 responses. AI-generated images are
   * written to storage after their chat answer ends, so a steady short cadence
   * shows them seconds after they exist instead of after the next long backoff.
   */
  notFoundBackoffMs?: number[];
}

function backoffSchedule(kind: CheckImageErrorKind | undefined, options?: UseImageWithRetryOptions): number[] {
  switch (kind) {
    case 'not-ready':
    case 'no-auth':
    case 'auth-rejected':
      return FAST_BACKOFF_MS;
    case 'forbidden':
      return []; // terminal — don't retry
    case 'not-found':
      return options?.notFoundBackoffMs ?? SLOW_BACKOFF_MS;
    case 'server-error':
    case 'network':
    case 'format':
    default:
      return SLOW_BACKOFF_MS;
  }
}

function jitter(ms: number): number {
  // ±20% jitter so a hundred clients don't synchronize retries on the same
  // edge cache miss / origin warm-up.
  return Math.round(ms * (0.8 + Math.random() * 0.4));
}

/**
 * Holds the latest value of `value` in a ref. Lets event handlers and async
 * loops read the current value without subscribing — keeping their identity
 * stable across renders. Equivalent to Vercel's `advanced-use-latest` pattern.
 */
function useLatest<T>(value: T) {
  const ref = useRef(value);

  useEffect(() => {
    ref.current = value;
  });
  return ref;
}

export interface UseImageWithRetryResult {
  /** URL to put on the rendered `<img src>`. Empty until the fetch succeeds. */
  src: string;
  /** Fetch/decode phase. Only the rendered `<img>` can mark it ready. */
  phase: LoadPhase;
  /** True once the `<img>` has actually painted. Use to gate visibility. */
  isImageReady: boolean;
  /** Last error result, useful for distinguishing forbidden vs. generic failure. */
  lastError: CheckImageResult | null;
  /** Force a re-fetch (e.g. from a manual "Retry" button). */
  retry: () => void;
  /** Attach to the rendered `<img>`'s onLoad. */
  onImageLoaded: () => void;
  /** Attach to the rendered `<img>`'s onError. */
  onImageError: () => void;
}

/**
 * Fetch an image URL with status-aware exponential backoff, surface a state
 * machine the renderer can consume, and clean up after itself on unmount /
 * URL change / manual retry.
 *
 * Why this is a hook, not inline in `Img.tsx`:
 *   - The state machine is non-trivial (phases × abort controllers ×
 *     timers × refs to dodge stale closures). Keeping it outside the
 *     render function makes both the orchestration and the JSX readable
 *     in isolation.
 *   - Unit-testable with React Testing Library + a `fetch` mock; the JSX
 *     stays focused on accessibility / styling.
 */
export function useImageWithRetry(
  url: string,
  onReady?: () => void,
  options?: UseImageWithRetryOptions
): UseImageWithRetryResult {
  const [phase, setPhase] = useState<LoadPhase>('loading');
  const [src, setSrc] = useState('');
  const [lastError, setLastError] = useState<CheckImageResult | null>(null);

  // Refs let event handlers and async loops read the latest values without
  // subscribing — keeps `runCheck`'s identity stable so its useEffect
  // doesn't tear down on every parent render.
  const onReadyRef = useLatest(onReady);
  const optionsRef = useLatest(options);
  const urlRef = useLatest(url);
  const phaseRef = useLatest(phase);
  const currentUrlRef = useRef('');
  const notifiedUrlRef = useRef('');
  // Only fetched blob URLs belong to this hook. Upload previews are borrowed
  // from FileHandler and can still be in use by another image or the gallery.
  const ownedBlobUrlRef = useRef('');
  const controllersRef = useRef<Set<AbortController>>(new Set());
  const timersRef = useRef<Set<number>>(new Set());

  const scheduleTimer = useCallback((cb: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current.delete(id);
      cb();
    }, ms);

    timersRef.current.add(id);
    return id;
  }, []);

  const cancelAllInflight = useCallback(() => {
    controllersRef.current.forEach((c) => c.abort());
    controllersRef.current.clear();
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current.clear();
  }, []);

  const revokePreviousBlob = useCallback(() => {
    if (ownedBlobUrlRef.current) URL.revokeObjectURL(ownedBlobUrlRef.current);
    ownedBlobUrlRef.current = '';
    currentUrlRef.current = '';
  }, []);

  const runCheck = useCallback(
    async (targetUrl: string) => {
      cancelAllInflight();
      notifiedUrlRef.current = '';

      if (!targetUrl) {
        setSrc('');
        setPhase('loading');
        setLastError(null);
        return;
      }

      const controller = new AbortController();

      controllersRef.current.add(controller);

      const startedAt = Date.now();
      let attempt = 0;
      // Not-found and transient failures each spend their own schedule: a generated image is
      // missing until it is written, and a 5xx or network error meanwhile must not end polling.
      const scheduleAttempts = { notFound: 0, transient: 0 };
      // Tracks whether this run has completed (success or terminal failure).
      // The pending-promotion timer checks this so we don't briefly flash the
      // "still uploading…" UI between fetch success and <img> decode.
      let settled = false;
      // Latest non-ok result, read by the pending-promotion timer below. Only an
      // explicit "upload pipeline still in flight" signal (425/503 → 'not-ready')
      // should surface the "Waiting for upload to finish…" copy. A slow or failing
      // *remote* image is not an upload, so it must stay in 'loading'.
      let latestResult: CheckImageResult | null = null;

      setPhase('loading');
      setLastError(null);

      // Promote loading → pending only when the server says the upload is still
      // finishing. Otherwise keep the plain loading spinner — a slow or broken
      // remote/external image must not be mislabeled as "waiting for upload".
      scheduleTimer(() => {
        if (controller.signal.aborted || settled) return;
        if (latestResult?.errorKind !== 'not-ready') return;
        setPhase((p) => (p === 'loading' ? 'pending' : p));
      }, PENDING_AFTER_MS);

      // Cancellable delay between retries. Resolves early if aborted so we
      // don't block on a 60-second sleep after the user navigates away.
      const sleep = (ms: number) =>
        new Promise<void>((resolve) => {
          const onAbort = () => {
            window.clearTimeout(id);
            timersRef.current.delete(id);
            resolve();
          };

          const id = scheduleTimer(() => {
            controller.signal.removeEventListener('abort', onAbort);
            resolve();
          }, ms);

          controller.signal.addEventListener('abort', onAbort, { once: true });
        });

      // eslint-disable-next-line no-constant-condition
      while (true) {
        if (controller.signal.aborted) return;

        let result: CheckImageResult;

        try {
          result = await checkImage(targetUrl, {
            retry: attempt > 0,
            signal: controller.signal,
          });
        } catch (err) {
          Log.warn('[useImageWithRetry] checkImage threw', err);
          result = {
            ok: false,
            status: 0,
            statusText: 'Exception',
            errorKind: 'network',
          };
        }

        if (controller.signal.aborted) {
          if (result.ok && result.validatedUrl !== targetUrl && result.validatedUrl?.startsWith('blob:')) {
            URL.revokeObjectURL(result.validatedUrl);
          }

          return;
        }

        if (result.ok) {
          const newUrl = result.validatedUrl || '';

          if (ownedBlobUrlRef.current && ownedBlobUrlRef.current !== newUrl)
            URL.revokeObjectURL(ownedBlobUrlRef.current);

          ownedBlobUrlRef.current = newUrl !== targetUrl && newUrl.startsWith('blob:') ? newUrl : '';
          currentUrlRef.current = newUrl;
          setSrc(newUrl);
          setLastError(null);
          // Stay in 'loading' until <img> fires onLoad. That keeps the
          // spinner up across the decode.
          setPhase('loading');
          settled = true;
          controllersRef.current.delete(controller);
          return;
        }

        setLastError(result);
        latestResult = result;

        const schedule = backoffSchedule(result.errorKind, optionsRef.current);
        const budget = result.errorKind === 'not-found' ? 'notFound' : 'transient';
        const exhausted = scheduleAttempts[budget] >= schedule.length;
        const elapsed = Date.now() - startedAt;

        if (exhausted || elapsed > MAX_BUDGET_MS) {
          setPhase('failed');
          settled = true;
          controllersRef.current.delete(controller);
          return;
        }

        // If the upload pipeline reports "not ready" only after we've already
        // waited past the threshold, surface the "Waiting for upload to finish…"
        // copy now — the one-shot timer above may have fired earlier without it.
        if (result.errorKind === 'not-ready' && elapsed >= PENDING_AFTER_MS) {
          setPhase((p) => (p === 'loading' ? 'pending' : p));
        }

        await sleep(jitter(schedule[scheduleAttempts[budget]]));
        scheduleAttempts[budget] += 1;
        attempt += 1;
      }
    },
    // optionsRef is a stable ref; listing it satisfies the linter without re-creating runCheck.
    [cancelAllInflight, scheduleTimer, optionsRef]
  );

  // Kick off (or restart) the check whenever the URL changes.
  useEffect(() => {
    void runCheck(url);

    return () => {
      cancelAllInflight();
      revokePreviousBlob();
    };
  }, [url, runCheck, cancelAllInflight, revokePreviousBlob]);

  // Re-check when the tab regains focus and we're currently failed/pending.
  // Attached ONCE; reads via refs so we don't churn listeners on every state change.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (phaseRef.current === 'failed' || phaseRef.current === 'pending') {
        void runCheck(urlRef.current);
      }
    };

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
    // Refs have stable identity, including them just satisfies the linter.
  }, [runCheck, phaseRef, urlRef]);

  const retry = useCallback(() => {
    void runCheck(urlRef.current);
  }, [runCheck, urlRef]);

  const onImageLoaded = useCallback(() => {
    if (!currentUrlRef.current) return;
    setPhase('ready');
    setLastError(null);
    // Notify the parent once the bytes are visible, not just downloaded.
    if (notifiedUrlRef.current !== currentUrlRef.current) {
      notifiedUrlRef.current = currentUrlRef.current;
      onReadyRef.current?.();
    }
  }, [onReadyRef]);

  const onImageError = useCallback(() => {
    // Only treat errors as terminal once we've handed the <img> a real source.
    if (!currentUrlRef.current) return;
    // The browser couldn't decode the bytes we gave it (rare — corrupted
    // blob, format mismatch). Treat as a format error and stop retrying.
    setLastError({
      ok: false,
      status: 0,
      statusText: 'Decode failed',
      errorKind: 'format',
    });
    setPhase('failed');
  }, []);

  return {
    src,
    phase,
    isImageReady: phase === 'ready',
    lastError,
    retry,
    onImageLoaded,
    onImageError,
  };
}
