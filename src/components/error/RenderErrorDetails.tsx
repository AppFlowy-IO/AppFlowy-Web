import i18n from 'i18next';
import { toast } from 'sonner';

import { userErrorSupportDetails } from '@/application/errors/error-message';
import { copyTextToClipboard } from '@/utils/copy';

export function RenderErrorDetails({ error }: { error: unknown }) {
  const reactCode = error instanceof Error && /^Minified React error #([1-9]\d{0,4});/.exec(error.message)?.[1];
  const copy = async () => {
    try {
      await copyTextToClipboard(userErrorSupportDetails(error));
      toast.success(i18n.isInitialized ? i18n.t('chat.success.copied') : 'Copied to clipboard');
    } catch {
      toast.error(i18n.isInitialized ? i18n.t('chat.errors.copied') : 'Error copying to clipboard');
    }
  };

  return (
    <div className='mt-2 flex items-center gap-3'>
      {reactCode && <code>React #{reactCode}</code>}
      <button type='button' className='text-text-action underline' onClick={copy}>
        {i18n.isInitialized ? i18n.t('error.copyDetails', 'Copy error details') : 'Copy error details'}
      </button>
    </div>
  );
}
