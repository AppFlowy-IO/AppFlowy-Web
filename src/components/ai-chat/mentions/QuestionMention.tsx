import type { QuestionMentionProps, RenderQuestionMention } from '@/components/chat/types/question-mention';

import { QuestionPagePill } from './QuestionPagePill';
import { QuestionPersonPill } from './QuestionPersonPill';

function QuestionMention({ mention, label }: QuestionMentionProps) {
  switch (mention.type) {
    case 'page':
      return <QuestionPagePill viewId={mention.view_id} />;
    case 'person':
      return <QuestionPersonPill personId={mention.person_id} label={label} />;
  }
}

/**
 * Draws a page or person of a sent question for the AI chat: a pill that this reader's own access
 * fills in, with a card that says more. It must be drawn inside a `ChatMentionsProvider`.
 */
export const renderQuestionMention: RenderQuestionMention = (props) => <QuestionMention {...props} />;
