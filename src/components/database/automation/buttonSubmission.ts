import { isRuleConflict, type ButtonInvocation } from '@/application/services/js-services/http/automation-api';

type Outcome = 'queued' | 'conflict' | 'retry';

export type ButtonSubmission = {
  request: ButtonInvocation;
  hasOpenTarget: boolean;
  outcome: Promise<Outcome>;
  failedAt?: number;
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
          if (isRuleConflict(error)) {
            releaseButtonSubmission(cell, submission);
            return 'conflict';
          }

          submission.failedAt = Date.now();
          return 'retry';
        }
      ),
  };

  if (cell) unresolved.set(cell, submission);
  return submission;
}
