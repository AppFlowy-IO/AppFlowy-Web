import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as CloseIcon } from '@/assets/icons/close.svg';
import { useChatContext } from '@/components/chat/chat/context';
import type { ChatMentionTarget } from '@/components/chat/types/mention';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface RemovableMentionProps {
  target: ChatMentionTarget;
  /** What the message box shows for it: the label with its '@'. A page that is only carried has none. */
  label: string;
  /** The button is shown and does nothing. */
  disabled?: boolean;
  onRemove: () => void;
  className?: string;
}

/**
 * A page or person that the message being written mentions, with a button that takes it out of
 * the message.
 *
 * The app around the chat draws the page or person, as it does in a sent question
 * (`renderQuestionMention`): it knows the name this reader may see now. In an app that draws no
 * mentions, the label of the message box stands in for it.
 *
 * The button is named by what it removes: "Remove", then what the app shows for the page or person.
 */
export function RemovableMention({ target, label, disabled, onRemove, className }: RemovableMentionProps) {
  const { t } = useTranslation();
  const { renderQuestionMention } = useChatContext();
  const nameId = useId();
  const buttonId = useId();

  return (
    <span
      data-testid='chat-message-mention'
      data-mention-kind={target.type}
      className={cn('flex min-w-0 items-center gap-0.5', className)}
    >
      <span id={nameId} className='flex min-w-0 items-center'>
        {renderQuestionMention ? (
          renderQuestionMention({ mention: target, label })
        ) : (
          <span className='truncate'>{label}</span>
        )}
      </span>
      <Button
        id={buttonId}
        type='button'
        variant='ghost'
        size='icon-sm'
        disabled={disabled}
        aria-label={t('chat.mentions.remove')}
        aria-labelledby={`${buttonId} ${nameId}`}
        className={cn(
          'h-5 w-5 shrink-0 !rounded-100 text-icon-secondary hover:text-icon-primary [&_svg]:h-3.5 [&_svg]:w-3.5',
          // The app's button draws no ring of its own, and this one is reached with Tab.
          'focus-visible:ring-1 focus-visible:ring-border-theme-thick'
        )}
        // A press takes no focus: the caret stays in the message box, and a list keeps its place.
        onMouseDown={(event) => event.preventDefault()}
        onClick={onRemove}
      >
        <CloseIcon aria-hidden='true' />
      </Button>
    </span>
  );
}
