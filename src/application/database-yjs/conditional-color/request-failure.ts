/** What to do after the server did not do what it was asked, for the requests about colors. */
import { ERROR_CODE } from '@/application/constants';
import type { APIError } from '@/application/services/js-services/http/core';

export type NextStep =
  /** Send the same again, after `seconds` if the server said how long it is busy. */
  | { type: 'wait'; seconds?: number }
  /** Send it in smaller parts. */
  | { type: 'split' }
  /** The same request would fail again. */
  | { type: 'give_up' };

const BUSY_CODES: ReadonlySet<number> = new Set([
  ERROR_CODE.RETRY_LATER,
  ERROR_CODE.TOO_MANY_REQUESTS,
  ERROR_CODE.SERVICE_TEMPORARY_UNAVAILABLE,
  ERROR_CODE.REQUEST_TIMEOUT,
]);

/** Statuses below 500 of a request that may work the next time. */
const PASSING_STATUSES: ReadonlySet<number> = new Set([408, 429]);

/** Whether the error is an answer of the server with one of these codes, and not an HTTP status of the same number. */
export function isServerCode(error: APIError, ...codes: number[]): boolean {
  return error.sourceDomain === 'appflowy.server' && codes.includes(error.code);
}

export function nextStepAfter(error: APIError): NextStep {
  const { code, sourceDomain, httpStatus, retryAfterSecs } = error;

  if (sourceDomain !== 'appflowy.server') {
    // Nobody can tell whether the request arrived. They are all made so that they can be repeated.
    const isPassing = httpStatus === undefined || httpStatus >= 500 || PASSING_STATUSES.has(httpStatus);

    if (isPassing) return { type: 'wait', seconds: retryAfterSecs };
    return { type: httpStatus === 413 ? 'split' : 'give_up' };
  }

  if (BUSY_CODES.has(code)) return { type: 'wait', seconds: retryAfterSecs };
  return { type: code === ERROR_CODE.PAYLOAD_TOO_LARGE ? 'split' : 'give_up' };
}

const PAUSES_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000];

/** The pause before a request is sent again: longer every time, and not the same for everybody. */
export function retryPauseMs(attempt: number, seconds?: number): number {
  const pause = seconds ? seconds * 1_000 : PAUSES_MS[Math.min(attempt, PAUSES_MS.length - 1)];

  return Math.round(pause * (1 + Math.random() / 2));
}
