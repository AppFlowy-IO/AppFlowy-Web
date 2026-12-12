import type { ReactNode } from 'react';

import type { ChatMention } from './mention';

/** One page or person that a question mentions, as the chat hands it over to be drawn. */
export interface QuestionMentionProps {
  /**
   * The page or person. Only what it names is to be read from it: a mention in the text of a
   * question comes with its range, and a page that a question carries, or a page or person of the
   * message that is being written, comes without one.
   */
  mention: ChatMention;
  /**
   * What the question's text holds at the mention: the title or name the sender saw, with its '@'.
   * A reader may know the page or person by another name, or not at all. The id says who or what
   * is meant. It is empty for a page that a question carries, which no text names.
   */
  label: string;
}

/**
 * Draws one mention: in the text of a sent question, in the row of pages a question carries, and
 * where the chat lists what the message being written mentions. The app around the chat supplies
 * it, because titles, names and what a reader may open are the app's to know. Without it, a
 * question is shown as the text it was sent as, and no page is carried from one question to the
 * next.
 */
export type RenderQuestionMention = (props: QuestionMentionProps) => ReactNode;
