import { useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { ChatContext, useChatContext } from '@/components/chat/chat/context';
import { RemovableMention } from '@/components/chat/components/chat-input/removable-mention';
import { chatMentionTargetKey } from '@/components/chat/lib/mention-refusals';
import type { MessageMention } from '@/components/chat/lib/question-draft';
import type { ChatProps } from '@/components/chat/types';
import type { ChatMentionTarget } from '@/components/chat/types/mention';
import { Separator } from '@/components/ui/separator';

const HEADING = 'px-3.5 pb-1 pt-2.5 text-xs font-medium text-text-secondary';

interface MessageMentionsProps {
  /** The pages and people of the message that is being written. At least one. */
  mentions: readonly MessageMention[];
  onRemove: (target: ChatMentionTarget) => void;
  /** Closes the popover, and runs `action` once the popover has handed the keyboard back. */
  onLeave: (action: () => void) => void;
}

/**
 * What a message with mentions adds to the sources popover: the group "This message", with every
 * page and person the message mentions and a button that takes each out of it, and the heading
 * "This chat" for the saved sources that follow. A page that the message carries from the reader's
 * last question says so.
 *
 * The pages here are read for this message alone. They are no sources of the chat, and nothing in
 * this group saves one.
 */
export function MessageMentions({ mentions, onRemove, onLeave }: MessageMentionsProps) {
  const { t } = useTranslation();
  const chat = useChatContext();
  const headingId = useId();
  const { onOpenView } = chat;
  // A page opens beside the chat, where this popover would cover it and keep the keyboard. So a
  // page that is opened from the list closes the popover first.
  const listChat = useMemo<ChatProps>(
    () =>
      onOpenView
        ? { ...chat, onOpenView: (viewId, rowId) => onLeave(() => onOpenView(viewId, rowId)) }
        : chat,
    [chat, onOpenView, onLeave]
  );

  return (
    <>
      <div id={headingId} className={HEADING}>
        {t('chat.sourcesChip.thisMessage')}
      </div>
      <ChatContext.Provider value={listChat}>
        <ul
          aria-labelledby={headingId}
          data-testid='chat-related-views-message'
          className='appflowy-scrollbar flex max-h-[140px] shrink-0 flex-col overflow-y-auto px-2 pb-2'
        >
          {mentions.map(({ target, label, carried }) => (
            <li
              key={chatMentionTargetKey(target)}
              data-carried={carried || undefined}
              className='flex min-h-[28px] flex-col justify-center px-1.5 py-0.5'
            >
              <RemovableMention
                className='justify-between gap-2 text-sm'
                target={target}
                label={label}
                onRemove={() => onRemove(target)}
              />
              {carried && <span className='text-xs text-text-secondary'>{t('chat.mentions.fromLastQuestion')}</span>}
            </li>
          ))}
        </ul>
      </ChatContext.Provider>
      <Separator />
      <div className={HEADING}>{t('chat.sourcesChip.thisChat')}</div>
    </>
  );
}
