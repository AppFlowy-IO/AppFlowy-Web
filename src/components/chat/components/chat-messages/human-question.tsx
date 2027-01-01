import { memo, type ReactNode, useEffect, useState } from 'react';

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
  /** Only mentions with a range in the question appear in the bubble. */
  mentions?: readonly ChatMention[];
  userId: string;
  fetchMember: (uuid: string) => Promise<User>;
}) {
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

  return (
    <HumanQuestionBubble name={member?.name || 'Anonymous'}>
      <QuestionContent content={content} mentions={mentions} />
    </HumanQuestionBubble>
  );
}

/** The same question presentation also works outside a shared chat provider. */
export function HumanQuestionBubble({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className={`flex w-full gap-2`}>
      <div className={'flex min-w-0 flex-1 items-center justify-end'}>
        <div className={'w-fit max-w-[83%] whitespace-pre-wrap break-words rounded-[16px] bg-muted px-4 py-2'}>
          {children}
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
}

// The chat draws every message again as the pointer moves from one to another. A question is drawn
// again only when it changes: each inline mention draws a pill.
export default memo(HumanQuestion);
