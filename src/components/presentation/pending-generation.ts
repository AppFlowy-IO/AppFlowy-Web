import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';

import type { GenerationRequest, JobStatus, PresentationScope } from './server-contract';

/** Closing the panel ends its observer. Only the Cancel action should stop the worker. */
export const DETACH_GENERATION_OBSERVER = Symbol('detach generation observer');

type Task = GenerationRequest['task'];
type Receipt = { jobId?: string; requestId?: string; requestHash?: string; setupHash?: string; savedAt: number };
const inFlight = new Map<string, Promise<JobStatus>>();
const memory = new Map<string, Receipt>();
const retention = 24 * 60 * 60 * 1000;
const identifier = /^[a-zA-Z0-9_-]{1,128}$/;

function storageKey(scope: PresentationScope, task: Task) {
  const { userId } = captureTokenSession();
  const kind = task === 'slides' ? 'slide' : 'mindmap';

  return userId ? `appflowy.presentation.${kind}-job.${userId}.${scope.workspaceId}.${scope.pageId}` : undefined;
}

function write(key: string, receipt?: Receipt) {
  memory.delete(key);
  try {
    if (receipt) sessionStorage.setItem(key, JSON.stringify(receipt));
    else sessionStorage.removeItem(key);
  } catch {
    if (receipt) memory.set(key, receipt);
  }
}

function read(key: string): Receipt | undefined {
  let record = memory.get(key);

  try {
    record ??= JSON.parse(sessionStorage.getItem(key) ?? 'null');
  } catch {
    // The same tab can still reconnect if browser storage is unavailable.
  }

  if (!record) return undefined;
  if ((record.jobId !== undefined && (typeof record.jobId !== 'string' || !identifier.test(record.jobId))) ||
    (!record.jobId && !record.requestId) ||
    (record.requestId !== undefined && (typeof record.requestId !== 'string' || !identifier.test(record.requestId))) ||
    (record.requestHash !== undefined && (typeof record.requestHash !== 'string' || !/^[a-z0-9]+$/.test(record.requestHash))) ||
    typeof record.savedAt !== 'number' || Date.now() - record.savedAt > retention) {
    write(key);
    return undefined;
  }

  return record;
}

/** A reload can destroy the entire JS context before admission responds. Save the
 * request identity immediately. Never persist instructions, source text or tokens. */
export function trackSubmission(
  scope: PresentationScope, task: Task, post: Promise<JobStatus>, requestId: string, requestHash: string, setupHash?: string,
) {
  const key = storageKey(scope, task);

  if (!key) return post;
  const session = captureTokenSession();
  const receipt = { requestId, requestHash, setupHash, savedAt: Date.now() };

  write(key, receipt);
  const accepting = post.then((job) => {
    if (isTokenSessionCurrent(session) && inFlight.get(key) === accepting) {
      write(key, { ...receipt, jobId: job.id });
    }

    return job;
  }, (error: unknown) => {
    // A lost map response may still have committed the job. Recover its ID by request.
    if (task === 'slides' && inFlight.get(key) === accepting && read(key)?.requestId === requestId) write(key);
    throw error;
  }).finally(() => {
    if (inFlight.get(key) === accepting) inFlight.delete(key);
  });

  inFlight.set(key, accepting);
  return accepting;
}

/** Keep elapsed generation time when the same job is reopened in this tab. */
export function slideSubmissionTime(scope: PresentationScope) {
  const key = storageKey(scope, 'slides');

  return key ? read(key)?.savedAt : undefined;
}

/** Recover a missed admission response using a read, never a second submission. */
export function generationLookup(scope: PresentationScope, task: Task) {
  const key = storageKey(scope, task);
  const record = key ? read(key) : undefined;

  return jobLookup(scope, task, record?.requestId);
}

export function jobLookup(scope: PresentationScope, task: Task, requestId?: string) {
  return task === 'slides'
    ? { sourcePageId: scope.pageId, slideRequestId: requestId }
    : { sourcePageId: scope.pageId, mindmapRequestId: requestId };
}

export interface PendingGeneration {
  stage: 'submitting' | 'checking';
  setupHash?: string;
  receipt: Promise<Receipt | undefined>;
}

export function pendingSlides(scope: PresentationScope, serverId?: string | null) {
  return pendingGeneration(scope, 'slides', serverId);
}

export function pendingMap(scope: PresentationScope, serverId?: string | null) {
  return pendingGeneration(scope, 'mindmap', serverId);
}

function pendingGeneration(scope: PresentationScope, task: Task, serverId?: string | null): PendingGeneration | undefined {
  const key = storageKey(scope, task);
  const accepting = key && inFlight.get(key);

  let record = key ? read(key) : undefined;

  if (accepting) return { stage: 'submitting', setupHash: record?.setupHash, receipt: accepting.then(() => read(key)) };
  if (!record?.jobId && serverId && identifier.test(serverId)) {
    // A receipt for this tab takes precedence over another tab's active job.
    record = { ...record, jobId: serverId, savedAt: record?.savedAt ?? Date.now() };
    if (key) write(key, record);
  }

  return record && { stage: 'checking', setupHash: record.setupHash, receipt: Promise.resolve(record) };
}

// A lookup that started for an earlier request must not adopt a newer job or
// overwrite its receipt, even when both requests used the same page.
export function rememberRecoveredJob(scope: PresentationScope, task: Task, requestId: string, jobId: string) {
  const key = storageKey(scope, task);
  const record = key ? read(key) : undefined;

  if (key && record?.requestId === requestId && !record.jobId && identifier.test(jobId))
    write(key, { ...record, jobId });
}

/** A late observer must never clear a newer job on the same page. */
export function forgetJob(scope: PresentationScope, task: Task, jobId: string) {
  const key = storageKey(scope, task);

  if (key && read(key)?.jobId === jobId) write(key);
}

export function forgetSubmission(scope: PresentationScope, task: Task, requestId: string) {
  const key = storageKey(scope, task);
  const record = key ? read(key) : undefined;

  if (key && record?.requestId === requestId && !record.jobId) write(key);
}

/** Only a reload while the panel was visible should reopen it automatically.
 * A deliberate close leaves the receipt available for the next manual open. */
export function markGenerationPanelForReload(scope: PresentationScope, task: Task) {
  const key = storageKey(scope, task);

  if (!key || !read(key)) return;
  try { sessionStorage.setItem(key + '.open', String(Date.now())); } catch { /* Optional UI state. */ }
}

export function restoreGenerationPanel(scope: PresentationScope, task: Task): boolean {
  const key = storageKey(scope, task);

  if (!key) return false;
  try {
    const when = Number(sessionStorage.getItem(key + '.open'));

    if (!when) return false;
    sessionStorage.removeItem(key + '.open');
    return Date.now() - when < 60_000 && !!read(key);
  } catch {
    return false;
  }
}
