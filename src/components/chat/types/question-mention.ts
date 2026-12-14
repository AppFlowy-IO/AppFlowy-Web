import type { ChatMention } from './mention';
import type { ReactNode } from 'react';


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
 * Draws an inline mention or an entry in Sources with the title this reader may see.
 * Without a renderer the chat shows the original text and carries no pages between questions.
 */
export type RenderQuestionMention = (props: QuestionMentionProps) => ReactNode;
