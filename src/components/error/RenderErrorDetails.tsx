import i18n from 'i18next';

import { reactErrorCode } from '@/application/errors/error-message';

import { copyErrorDetails } from './copy-error-details';

export function RenderErrorDetails({ error }: { error: unknown }) {
  const reactCode = reactErrorCode(error);

  return (
    <div className='mt-2 flex items-center gap-3'>
      {reactCode && <code>React #{reactCode}</code>}
      <button type='button' className='text-text-action underline' onClick={() => copyErrorDetails(error)}>
        {i18n.isInitialized ? i18n.t('error.copyDetails', 'Copy error details') : 'Copy error details'}
      </button>
    </div>
  );
}
