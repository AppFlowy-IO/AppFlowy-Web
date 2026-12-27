import { Button } from '@/components/ui/button';

import { useFormShareContext } from './FormShareContext';
import { FormSharePopover } from './FormSharePopover';

/**
 * Toolbar entry point for the share popover. Sits next to the
 * Preview button at the top-right of the form-builder view.
 */
export function FormShareButton({ brokenQuestion }: { brokenQuestion?: number }) {
  const share = useFormShareContext();

  if (brokenQuestion) return null;
  const url = share.resolveShareUrl();

  return (
    <FormSharePopover
      trigger={
        <Button data-testid='form-share-button' size='sm' className='h-7 px-2 font-medium'>
          Share form
        </Button>
      }
      info={share.info}
      isLoading={share.isLoading}
      isSaving={share.isSaving}
      errorMessage={share.error}
      onRetry={share.retryBootstrap}
      onRetryMutation={share.retryMutation}
      canUpdateSettings={share.canUpdateSettings}
      setTier={share.setTier}
      setAnonymous={share.setAnonymous}
      url={url}
    />
  );
}
