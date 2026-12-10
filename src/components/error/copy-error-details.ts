import i18n from 'i18next';
import { toast } from 'sonner';

import { userErrorSupportDetails } from '@/application/errors/error-message';
import { copyTextToClipboard } from '@/utils/copy';

/** Copy what support needs to look up `error`, and say whether that worked. */
export async function copyErrorDetails(error: unknown): Promise<void> {
  try {
    await copyTextToClipboard(userErrorSupportDetails(error));
    toast.success(i18n.isInitialized ? i18n.t('chat.success.copied') : 'Copied to clipboard');
  } catch {
    toast.error(i18n.isInitialized ? i18n.t('chat.errors.copied') : 'Error copying to clipboard');
  }
}
