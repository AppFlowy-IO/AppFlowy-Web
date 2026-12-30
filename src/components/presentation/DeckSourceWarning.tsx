import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as CloseIcon } from '@/assets/icons/close.svg';
import { ReactComponent as WarningIcon } from '@/assets/icons/warning.svg';
import { Button } from '@/components/ui/button';

// Cloud scenes carry prose, without warning codes. Only these two messages include
// regeneration instructions. Keep any other coverage details exactly as received.
const omittedImages = 'Some source images are missing from the slides. Regenerate and specify which images to show.';
const uncitedView = 'At least one database view has no cells cited in this deck. Regenerate and specify which rows or columns to include.';

interface DeckSourceWarningProps {
  page?: 'changed' | 'other-page';
  warnings?: string[];
  canRegenerate: boolean;
  onDismiss: () => void;
}

export default function DeckSourceWarning({ page, warnings, canRegenerate, onDismiss }: DeckSourceWarningProps) {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) return null;

  const remaining = new Set(warnings);
  const images = remaining.delete(omittedImages);
  const database = remaining.delete(uncitedView);
  const parts: string[] = [];

  if (page === 'other-page') parts.push(t('presentation.deck.otherPage'));
  if (page === 'changed' && images) {
    parts.push(t('presentation.deck.pageChangedWithImages'));
  } else if (page === 'changed') {
    parts.push(t('presentation.deck.pageChanged'));
  } else if (images) {
    parts.push(t('presentation.deck.imagesOmitted'));
  }

  if (database) parts.push(t('presentation.deck.viewUncited'));
  parts.push(...remaining);

  if (canRegenerate) {
    if (database && images) parts.push(t('presentation.deck.regenerateImagesAndData'));
    else if (database) parts.push(t('presentation.deck.regenerateData'));
    else if (images && page === 'changed') parts.push(t('presentation.deck.regenerateLatestImages'));
    else if (images) parts.push(t('presentation.deck.regenerateImages'));
    else if (page === 'changed') parts.push(t('presentation.deck.regeneratePage'));
  }

  return (
    <div className='ps-notice mb-0 shrink-0 items-start bg-fill-warning-light py-2 text-text-primary'>
      <WarningIcon aria-hidden='true' className='mt-0.5 h-5 w-5 shrink-0 text-icon-warning-thick' />
      <div role='status' aria-atomic='true' className='max-h-32 min-w-0 flex-1 overflow-y-auto break-words py-0.5 text-sm'>
        {parts.join(' ')}
      </div>
      <Button
        type='button'
        variant='ghost'
        size='icon-sm'
        aria-label={t('presentation.deck.dismissWarning')}
        className='focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-theme-thick'
        onClick={() => {
          setDismissed(true);
          onDismiss();
        }}
      >
        <CloseIcon aria-hidden='true' className='h-5 w-5' />
      </Button>
    </div>
  );
}
