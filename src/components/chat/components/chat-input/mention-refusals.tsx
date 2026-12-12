import { useTranslation } from 'react-i18next';

import { ReactComponent as WarningIcon } from '@/assets/icons/warning.svg';
import { CHAT_MENTION_REFUSAL_TEXT, chatMentionTargetKey } from '@/components/chat/lib/mention-refusals';
import type { RefusedQuestionMention } from '@/components/chat/lib/question-draft';
import type { ChatMentionTarget } from '@/components/chat/types/mention';
import { Button } from '@/components/ui/button';

/**
 * Says, under the message box, why the server did not take a question: one line for each page or
 * person it refused that the box still mentions, with a button that takes the mention out.
 */
export function MentionRefusals({
  refused,
  onRemove,
}: {
  refused: readonly RefusedQuestionMention[];
  onRemove: (target: ChatMentionTarget) => void;
}) {
  const { t } = useTranslation();

  if (refused.length === 0) return null;

  return (
    // The alert holds the list, so that the reasons are still read as a list of them.
    <div role='alert'>
      <ul data-testid='chat-input-mention-refusals' className='flex flex-col gap-1 px-1.5 pb-1 text-xs'>
        {refused.map(({ target, label, reason }) => (
          <li
            key={chatMentionTargetKey(target)}
            data-reason={reason}
            className='flex items-center gap-1.5 text-text-secondary'
          >
            <WarningIcon aria-hidden='true' className='h-4 w-4 shrink-0 text-icon-warning-thick' />
            <span className='min-w-0 flex-1 break-words'>
              <span className='font-medium text-text-primary'>@{label}</span> {t(CHAT_MENTION_REFUSAL_TEXT[reason])}
            </span>
            <Button
              variant='ghost'
              size='sm'
              className='h-6 shrink-0 px-2 text-xs'
              // React escapes the label where it is written. Escaped twice, "R&D" would read "R&amp;D".
              aria-label={t('chat.mentions.removeNamed', { name: label, interpolation: { escapeValue: false } })}
              // The click keeps the caret in the box.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onRemove(target)}
            >
              {t('chat.mentions.remove')}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
