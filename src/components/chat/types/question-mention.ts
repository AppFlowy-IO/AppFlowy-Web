import type { ReactNode } from 'react';

import type { ChatMention } from './mention';

/** One mention in the text of a sent question, as the chat hands it over to be drawn. */
export interface QuestionMentionProps {
  /** The page or person. It has a range: a carried page is no part of the text. */
  mention: ChatMention;
  /**
   * What the question's text holds at the mention: the title or name the sender saw, with its '@'.
   * A reader may know the page or person by another name, or not at all. The id says who or what
   * is meant.
   */
  label: string;
}

/**
 * Draws one mention of a sent question. The app around the chat supplies it, because titles,
 * names and what a reader may open are the app's to know. Without it, a question is shown as the
 * text it was sent as.
 */
export type RenderQuestionMention = (props: QuestionMentionProps) => ReactNode;
