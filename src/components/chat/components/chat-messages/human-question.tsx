import { Fragment, memo, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useChatContext } from '@/components/chat/chat/context';
import { carriedPageIds } from '@/components/chat/lib/mentions';
import { stringToColor } from '@/components/chat/lib/utils';
import { User } from '@/components/chat/types';
import type { ChatMention } from '@/components/chat/types/mention';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';

import { QuestionContent } from './question-content';

const NO_MENTIONS: readonly ChatMention[] = [];

function HumanQuestion({
  content,
  mentions = NO_MENTIONS,
  userId,
  fetchMember,
}: {
  content: string;
  /**
   * The pages and people the question mentions, each with its place in `content`, and the pages it
   * carries from the question before it, which have no place there.
   */
  mentions?: readonly ChatMention[];
  userId: string;
  fetchMember: (uuid: string) => Promise<User>;
}) {
  const { t } = useTranslation();
  const { renderQuestionMention } = useChatContext();
  const carried = useMemo(() => carriedPageIds(mentions), [mentions]);
  const [member, setMember] = useState<User | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const member = await fetchMember(userId);

        setMember(member);
      } catch (e) {
        console.error(e);
      }
    })();
  }, [fetchMember, userId]);

  const name = member?.name || 'Anonymous';

  const question = (
    <div className={`flex w-full gap-2`}>
      <div className={'flex flex-1 items-center justify-end'}>
        <div className={'w-fit max-w-[83%] whitespace-pre-wrap break-words rounded-[16px] bg-muted px-4 py-2'}>
          <QuestionContent content={content} mentions={mentions} />
        </div>
      </div>
      <Avatar className={'h-9 w-9 border border-border'}>
        <AvatarFallback
          style={{
            background: stringToColor(name),
          }}
        >
          {name[0]}
        </AvatarFallback>
      </Avatar>
    </div>
  );

  // A question that carries nothing, or one in an app that draws no mentions, is drawn as it always was.
  if (!renderQuestionMention || carried.length === 0) return question;

  return (
    <div className='flex w-full flex-col gap-1'>
      {/* The pages the question was sent with and does not name in its text. The row ends where the bubble does. */}
      <div
        data-testid='chat-question-context'
        className='flex flex-wrap items-center justify-end gap-1 pr-11 text-sm text-text-primary'
      >
        <span className='text-text-secondary'>{t('chat.mentions.context')}</span>
        {carried.map((viewId) => (
          // The chat knows the page and no title for it: the app names it for this reader.
          <Fragment key={viewId}>
            {renderQuestionMention({ mention: { type: 'page', view_id: viewId }, label: '' })}
          </Fragment>
        ))}
      </div>
      {question}
    </div>
  );
}

// The chat draws every message again as the pointer moves from one to another. A question is drawn
// again only when it changes: a question with mentions draws a pill for each.
export default memo(HumanQuestion);
