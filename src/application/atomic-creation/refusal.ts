import { ERROR_CODE } from '@/application/constants';
import { db } from '@/application/db';
import { readErrorIdentity } from '@/application/errors/error-message';
import { serverErrorCodes } from '@/application/errors/shared-error-codes';
import { getAPIErrorCode } from '@/utils/errors';
import { Log } from '@/utils/log';

import { AtomicCreationPendingError } from './journal';

const TIMEOUT_CODES: ReadonlySet<number> = new Set([
  serverErrorCodes.ActionTimeout,
  serverErrorCodes.RequestTimeout,
  serverErrorCodes.LockTimeout,
]);

/** Answers about the request itself, and not about how the server is doing: the same request is refused every time. */
const FINAL_CODES: ReadonlySet<number | undefined> = new Set([
  ERROR_CODE.NOT_HAS_PERMISSION,
  ERROR_CODE.INVALID_REQUEST,
  ERROR_CODE.RECORD_NOT_FOUND,
  ERROR_CODE.RECORD_DELETED,
  ERROR_CODE.RECORD_ALREADY_EXISTS,
  ERROR_CODE.FEATURE_NOT_AVAILABLE,
  ERROR_CODE.INVALID_SUBSCRIPTION_PLAN,
  ERROR_CODE.STORAGE_SPACE_NOT_ENOUGH,
  ERROR_CODE.FILE_STORAGE_LIMIT_EXCEEDED,
]);

/** The server's answer when it created nothing. A timeout or a lost reply is none: the creation may still take place. */
function refusalOf(error: unknown): unknown {
  if (!(error instanceof AtomicCreationPendingError) || error.committed) return undefined;
  const { code = 0, sourceDomain } = readErrorIdentity(error.cause);
  const isAnswer = sourceDomain === 'http'
    ? code >= 400 && code < 500 && code !== 408
    : sourceDomain === 'appflowy.server' && !TIMEOUT_CODES.has(code);

  return isAnswer ? error.cause : undefined;
}

/** What to tell the person about a creation that failed: the reason that the server gave, if there is one. */
export function creationFailureReason(error: unknown): unknown {
  return refusalOf(error) ?? error;
}

/** Nothing was created, because the person may see this database but not change it. */
export function isCreationForbidden(error: unknown): boolean {
  return getAPIErrorCode(refusalOf(error)) === ERROR_CODE.NOT_HAS_PERMISSION;
}

/** Forget a request that was refused for good, so that the next attempt asks for the view as it is by then. */
export async function discardRefusedCreation(error: unknown): Promise<void> {
  if (!(error instanceof AtomicCreationPendingError) || !FINAL_CODES.has(getAPIErrorCode(refusalOf(error)))) return;
  const { recordId, requestId } = error;

  try {
    await db.transaction('rw', db.atomic_creation, async () => {
      const record = await db.atomic_creation.get(recordId);

      if (record?.requestId === requestId && record.state === 'pending') await db.atomic_creation.delete(recordId);
    });
  } catch (cleanupError) {
    Log.warn('[AtomicCreation] could not discard a refused request', cleanupError);
  }
}
