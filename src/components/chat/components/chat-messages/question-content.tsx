import { Fragment, useMemo } from 'react';

import { useChatContext } from '@/components/chat/chat/context';
import { splitQuestionContent } from '@/components/chat/lib/mentions';
import type { ChatMention } from '@/components/chat/types/mention';

/**
 * What a question bubble holds: the text of the question, with each page and person it mentions
 * drawn by the app around the chat (`renderQuestionMention`).
 *
 * The question is shown as the text it was sent as, and nothing else, when the app draws no
 * mentions, when the question has none, and when any of them has no usable place in the text:
 * a mention that is drawn in the wrong place would name the wrong words.
 */
export function QuestionContent({ content, mentions }: { content: string; mentions: readonly ChatMention[] }) {
  const { renderQuestionMention } = useChatContext();
  const runs = useMemo(
    () => (renderQuestionMention && mentions.length > 0 ? splitQuestionContent(content, mentions) : null),
    [content, mentions, renderQuestionMention]
  );

  if (!runs || !renderQuestionMention) return <>{content}</>;

  return (
    <>
      {runs.map((run) =>
        run.kind === 'text' ? (
          run.text
        ) : (
          <Fragment key={run.index}>{renderQuestionMention({ mention: run.mention, label: run.text })}</Fragment>
        )
      )}
    </>
  );
}
