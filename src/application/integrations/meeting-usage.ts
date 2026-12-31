import { readErrorIdentity } from '@/application/errors/error-message';
import { reportMeetingDuration } from '@/application/services/js-services/http/meeting-api';

class UsageNotDispatched extends Error {}

export async function submitMeetingUsage(workspaceId: string, seconds: number) {
  if (navigator.onLine === false) throw new UsageNotDispatched('Offline');
  return reportMeetingDuration(workspaceId, seconds);
}

// This endpoint adds seconds and has no idempotency key. Losing the reply
// does not tell us whether the server already applied the charge.
export function usageReportOutcome(error: unknown) {
  if (error instanceof UsageNotDispatched) return 'retry';
  const { httpStatus, transportFailure } = readErrorIdentity(error);

  if (transportFailure) return 'unknown';
  if (httpStatus === 429 || httpStatus === 503) return 'retry';
  if (httpStatus && httpStatus >= 400 && httpStatus < 500 && httpStatus !== 408) return 'refused';
  return 'unknown';
}
