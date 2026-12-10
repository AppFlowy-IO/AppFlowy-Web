import { TFunction } from 'i18next';
import { toast } from 'sonner';

import { ERROR_CODE } from '@/application/constants';
import { DashboardWidgetCopyError } from '@/application/database-yjs/dashboard-copy-error';
import { readErrorIdentity, supportedPublicError } from '@/application/errors/error-message';
import { notify } from '@/components/_shared/notify';
import { getErrorMessage, isAPIErrorCode } from '@/utils/errors';
import { Log } from '@/utils/log';

import { copyErrorDetails } from './copy-error-details';

/** Long enough to read the toast and reach its button. */
const DETAILED_TOAST_MS = 10_000;

/** What the server publishes for a request it will not take, when it has nothing better: "This request isn't valid.". */
const GENERAL_REASON = 'REQUEST_PROBLEM';

/** A refusal whose public wording tells the user nothing. */
function isUnexplainedRefusal(error: unknown): boolean {
  const publicError = supportedPublicError(readErrorIdentity(error).user_error);

  return isAPIErrorCode(error, ERROR_CODE.INVALID_REQUEST) && (!publicError || publicError.reason === GENERAL_REASON);
}

/**
 * Say why a view could not be created, or a dashboard copied: which widget stopped it, and
 * what the server answered. The toast must not show the server's own words (see
 * `application/errors/README.md`), so it offers to copy them. `message` is the public wording
 * of `error`, shown alone when it says enough.
 */
export function notifyViewCreationError(error: unknown, t: TFunction, message = getErrorMessage(error)): void {
  const widgetName = error instanceof DashboardWidgetCopyError ? error.widgetName : undefined;
  const refused = isUnexplainedRefusal(error);

  if (widgetName === undefined && !refused) {
    notify.error(message);
    return;
  }

  const reason = refused ? t('error.requestRefused', { code: ERROR_CODE.INVALID_REQUEST }) : message;
  const title =
    widgetName === undefined
      ? reason
      : t('dashboard.widget.copyFailed', { name: widgetName, interpolation: { escapeValue: false } });

  Log.error(title, error);
  toast.error(title, {
    description: widgetName === undefined ? undefined : reason,
    duration: DETAILED_TOAST_MS,
    action: { label: t('error.copyDetails'), onClick: () => void copyErrorDetails(error) },
  });
}
