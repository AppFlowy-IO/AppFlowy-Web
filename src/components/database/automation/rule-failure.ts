import { ERROR_CODE } from '@/application/constants';
import { isRuleConflict } from '@/application/services/js-services/http/automation-api';
import { getAPIErrorCode, getErrorMessage, isAPIErrorCode } from '@/utils/errors';

/** `text` is a key of the editor's texts, `reason` the app's public text for the error. */
export type RuleFailure<T extends string> = { text: T | 'conflict' | 'ruleGone'; reason?: string };

/** The server does not know the automation. For a schedule it answers the same until one is saved. */
export function isRuleGone(error: unknown): boolean {
  return isAPIErrorCode(error, ERROR_CODE.RECORD_NOT_FOUND);
}

/** Says why a change was not accepted. `text` is what to say when nothing better is known. */
export function ruleFailure<T extends string>(error: unknown, text: T): RuleFailure<T> {
  if (isRuleConflict(error)) return { text: 'conflict' };
  if (isRuleGone(error)) return { text: 'ruleGone' };
  const code = getAPIErrorCode(error);

  // The server uses this code for whatever is wrong with an automation, so its public text explains nothing.
  if (code === undefined || code === ERROR_CODE.INVALID_REQUEST) return { text };
  return { text, reason: getErrorMessage(error) };
}
