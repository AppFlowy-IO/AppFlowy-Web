import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';

import type { JobStatus, PresentationScope } from './server-contract';

/** Closing the panel ends its observer. Only the Cancel action should stop the worker. */
export const DETACH_SLIDE_OBSERVER = Symbol('detach slide observer');

type Receipt = { jobId: string; requestId: string; requestHash: string; savedAt: number };
const inFlight = new Map<string, Promise<JobStatus>>();
const memory = new Map<string, Receipt>();
const retention = 24 * 60 * 60 * 1000;

function storageKey(scope: PresentationScope) {
  const { userId } = captureTokenSession();

  return userId ? `appflowy.presentation.slide-job.${userId}.${scope.workspaceId}.${scope.pageId}` : undefined;
}

function read(key: string): Receipt | undefined {
  let record = memory.get(key);

  try {
    record = JSON.parse(sessionStorage.getItem(key) ?? 'null') ?? record;
  } catch {
    // The same tab can still reconnect if browser storage is unavailable.
  }

  if (!record) return undefined;
  if (typeof record.jobId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(record.jobId) ||
    typeof record.requestId !== 'string' || typeof record.requestHash !== 'string' ||
    !/^[a-z0-9]+$/.test(record.requestHash) || typeof record.savedAt !== 'number' ||
    Date.now() - record.savedAt > retention) {
    memory.delete(key);
    try { sessionStorage.removeItem(key); } catch { /* Browser storage unavailable. */ }

    return undefined;
  }

  return record;
}

/** A reopen can race the initial POST. Share the admission, then keep only opaque IDs. */
export function trackSlideSubmission(scope: PresentationScope, post: Promise<JobStatus>, requestId: string, requestHash: string) {
  const key = storageKey(scope);

  if (!key) return post;
  const session = captureTokenSession();
  const accepting = post.then((job) => {
    if (isTokenSessionCurrent(session) && inFlight.get(key) === accepting) {
      const record = { jobId: job.id, requestId, requestHash, savedAt: Date.now() };

      try {
        sessionStorage.setItem(key, JSON.stringify(record));
        memory.delete(key);
      } catch {
        memory.set(key, record);
      }
    }

    return job;
  }).finally(() => {
    if (inFlight.get(key) === accepting) inFlight.delete(key);
  });

  inFlight.set(key, accepting);
  return accepting;
}

export interface PendingSlides {
  stage: 'submitting' | 'checking';
  receipt: Promise<Receipt | undefined>;
}

export function pendingSlides(scope: PresentationScope): PendingSlides | undefined {
  const key = storageKey(scope);

  if (!key) return;
  const accepting = inFlight.get(key);

  if (accepting) return { stage: 'submitting', receipt: accepting.then(() => read(key)) };
  const record = read(key);

  return record && { stage: 'checking', receipt: Promise.resolve(record) };
}

/** A late observer must never clear a newer job on the same page. */
export function forgetSlides(scope: PresentationScope, jobId: string) {
  const key = storageKey(scope);

  if (!key || read(key)?.jobId !== jobId) return;
  memory.delete(key);
  try { sessionStorage.removeItem(key); } catch { /* Browser storage unavailable. */ }
}
