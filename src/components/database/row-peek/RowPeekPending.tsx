import { useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as CloseIcon } from '@/assets/icons/double_arrow_right.svg';
import DocumentSkeleton from '@/components/_shared/skeleton/DocumentSkeleton';
import { Button } from '@/components/ui/button';

import { useRowPeekCanShow } from './RowPeekLayout';
import { RowPeekLoading } from './RowPeekLoading';
import { useRowPeekEscape } from './RowPeekNavigation';
import { RowPeekSurface } from './RowPeekSurface';
import './row-peek.css';

// A row opened outside its database can be waiting on both permissions and
// the database document. Keep the same width and close action throughout.
export function RowPeekPending({ onClose, failed }: { onClose: () => void; failed?: boolean }) {
  const { t } = useTranslation();
  const content = useRef<HTMLDivElement>(null);
  const side = useRowPeekCanShow();

  useRowPeekEscape(true, content, onClose);

  return (
    <RowPeekSurface mode='side' open onClose={onClose} closeImmediately={onClose} prepare={async () => true}>
      <div ref={content} className='row-peek h-full overflow-hidden' data-peek-mode={side ? 'side' : 'center'} aria-busy={!failed}>
        <div className='row-peek-header'>
          <Button variant='ghost' size='icon' className='row-peek-icon-button' aria-label={t('button.close')} onClick={onClose}>
            <CloseIcon className='h-5 w-5' />
          </Button>
        </div>
        {failed ? (
          <p role='alert' className='px-10 py-4 text-sm text-text-secondary'>{t('chat.openPagePreviewFailedToast')}</p>
        ) : (
          <RowPeekLoading fallback={<DocumentSkeleton />} />
        )}
      </div>
    </RowPeekSurface>
  );
}
