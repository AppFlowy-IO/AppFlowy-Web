import { memo, useId } from 'react';
import { useTranslation } from 'react-i18next';

import { RemovableMention } from './removable-mention';

interface CarriedPagesProps {
  /** The pages of the reader's last question that the next one carries. */
  viewIds: readonly string[];
  /** A question is being sent: what it carries is settled, so nothing can be taken out now. */
  disabled: boolean;
  onRemove: (viewId: string) => void;
}

/**
 * The pages that the next question carries from the reader's last one, above the message box:
 * "From your last question", and a chip for each page with a button that stops carrying it.
 *
 * Everything that goes with a question is on screen here before it is sent. The server reads
 * these pages again for the next question, and keeps nothing of them itself.
 */
export const CarriedPages = memo(function CarriedPages({ viewIds, disabled, onRemove }: CarriedPagesProps) {
  const { t } = useTranslation();
  const captionId = useId();

  if (viewIds.length === 0) return null;

  return (
    <div
      role='group'
      aria-labelledby={captionId}
      data-testid='chat-input-carried-pages'
      className='mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 px-2 text-sm'
    >
      <span id={captionId} className='text-xs text-text-secondary'>
        {t('chat.mentions.fromLastQuestion')}
      </span>
      {viewIds.map((viewId) => (
        <RemovableMention
          key={viewId}
          target={{ type: 'page', view_id: viewId }}
          label=''
          disabled={disabled}
          onRemove={() => onRemove(viewId)}
        />
      ))}
    </div>
  );
});
