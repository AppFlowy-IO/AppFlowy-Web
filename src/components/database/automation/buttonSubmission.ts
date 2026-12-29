import { ERROR_CODE } from '@/application/constants';
import { isRuleConflict, type ButtonInvocation } from '@/application/services/js-services/http/automation-api';
import { isAPIErrorCode } from '@/utils/errors';

type Outcome = 'queued' | 'conflict' | 'connection' | 'retry';

// Cloud checks replay first, then rejects an unavailable connector before admitting a run.
// Other permission errors may hide an existing receipt and must keep the original request.
function connectionRejected(error: unknown) {
  if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 1012) return false;
  const message =
    'diagnosticMessage' in error ? error.diagnosticMessage : 'message' in error ? error.message : undefined;

  return message === 'button connection unavailable';
}

export type ButtonSubmission = {
  request: ButtonInvocation;
  hasOpenTarget: boolean;
  outcome: Promise<Outcome>;
  failedAt?: number;
  /** The last answer was that there are too many runs. The same request can be sent again later. */
  limited?: boolean;
};

// The dialog and even the grid cell can unmount before Cloud acknowledges the POST.
// Keep only unresolved requests, in memory and scoped to the server, account and cell.
const unresolved = new Map<string, ButtonSubmission>();

export function pendingButtonSubmission(cell: string) {
  // Match Desktop's retry window for abandoned requests. Never expire a live POST.
  const cutoff = Date.now() - 60 * 60 * 1000;

  for (const [key, attempt] of unresolved) {
    if (attempt.failedAt !== undefined && attempt.failedAt < cutoff) unresolved.delete(key);
  }

  return unresolved.get(cell);
}

export function releaseButtonSubmission(cell: string | undefined, submission: ButtonSubmission) {
  if (cell && unresolved.get(cell) === submission) unresolved.delete(cell);
}

export function submitButton(
  cell: string | undefined,
  request: ButtonInvocation,
  hasOpenTarget: boolean,
  send: () => Promise<string>
): ButtonSubmission {
  const previous = cell && unresolved.get(cell);

  // Only an explicit retry with the original immutable request may replace a failed attempt.
  if (previous && (previous.failedAt === undefined || previous.request !== request)) return previous;
  const submission: ButtonSubmission = {
    request,
    hasOpenTarget,
    outcome: Promise.resolve()
      .then(send)
      .then<Outcome, Outcome>(
        () => {
          releaseButtonSubmission(cell, submission);
          return 'queued';
        },
        (error) => {
          if (connectionRejected(error)) {
            releaseButtonSubmission(cell, submission);
            return 'connection';
          }

          // Cloud looks for the run before the rule, so its own "not found" proves that nothing ran.
          if (isRuleConflict(error) || isAPIErrorCode(error, ERROR_CODE.RECORD_NOT_FOUND)) {
            releaseButtonSubmission(cell, submission);
            return 'conflict';
          }

          submission.failedAt = Date.now();
          submission.limited = isAPIErrorCode(error, ERROR_CODE.TOO_MANY_REQUESTS);
          // Cloud can say this before it looks for an earlier run, so only the first answer proves that nothing ran.
          if (submission.limited && !previous) releaseButtonSubmission(cell, submission);
          return 'retry';
        }
      ),
  };

  if (cell) unresolved.set(cell, submission);
  return submission;
}
