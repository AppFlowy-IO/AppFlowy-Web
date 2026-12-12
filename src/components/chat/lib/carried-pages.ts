import { chatMentionRefusalReason, chatMentionRefusals } from '@/components/chat/lib/mention-refusals';
import { mentionedPageIds, readQuestionMentions } from '@/components/chat/lib/mentions';
import { type ChatMention, type ChatMentionRejection, MAX_CHAT_MENTION_PAGES } from '@/components/chat/types/mention';
import { AuthorType, type ChatMessage } from '@/components/chat/types/request';

/**
 * What a question carries from the one before it.
 *
 * The server keeps nothing from one question to the next: a follow-up reads a mentioned page again
 * only when the page is sent with it again. The chat does that for the reader. The pages their
 * last question mentioned go with the next one, as mentions without a place in its text, and are
 * shown above the message box until the reader takes one out.
 *
 * The reader's last question is read from the messages the chat holds, so the carried pages follow
 * the chat by themselves: they are there when the chat opens, they change as soon as a question is
 * shown, and they go back to what they were when that question is not saved after all.
 */

/**
 * Pages of one question that the next one does not carry: the reader took them out, or the server
 * refused them. They are kept for that question alone. A newer question starts with all its pages.
 */
export interface ReleasedPages {
  questionId: number;
  viewIds: readonly string[];
}

/** The newest question that `userId` asked, among the messages of the chat, which are newest first. */
export function newestQuestionOf(
  userId: string | undefined,
  messageIds: readonly number[],
  getMessage: (id: number) => ChatMessage | undefined
): ChatMessage | undefined {
  if (!userId) return undefined;

  for (const id of messageIds) {
    const message = getMessage(id);

    if (message?.author.author_type === AuthorType.Human && message.author.author_uuid === userId) return message;
  }

  return undefined;
}

/**
 * The pages that the question after `question` carries: every page that `question` mentions, in
 * its text or carried itself, each once, without the ones released since.
 */
export function pagesCarriedFrom(question: ChatMessage, released: ReleasedPages | undefined): string[] {
  // The server takes no more pages than this with one question.
  const pages = mentionedPageIds(readQuestionMentions(question)).slice(0, MAX_CHAT_MENTION_PAGES);

  if (released?.questionId !== question.message_id) return pages;
  return pages.filter((viewId) => !released.viewIds.includes(viewId));
}

/** `released` with more pages of the question `questionId`. What was released of another question is dropped. */
export function releasePages(
  released: ReleasedPages | undefined,
  questionId: number,
  viewIds: readonly string[]
): ReleasedPages {
  const kept = released?.questionId === questionId ? released.viewIds : [];

  return { questionId, viewIds: Array.from(new Set([...kept, ...viewIds])) };
}

/**
 * The pages among `carried` that the server refused when the mentions `sent` went with a question.
 * A page that the question also mentioned in its text was sent in that place only, and counts as
 * refused there. Once the server says that this chat takes no page mention, every page is refused.
 */
export function refusedCarriedPages(
  carried: readonly string[],
  sent: readonly ChatMention[],
  rejections: readonly ChatMentionRejection[]
): string[] {
  const refusals = chatMentionRefusals(sent, rejections);

  return carried.filter((viewId) => chatMentionRefusalReason(refusals, { type: 'page', view_id: viewId }) !== undefined);
}

/**
 * What the reader is told of the refused carried pages, which the next question no longer carries:
 * how many there are, and whether the question can be sent again as it is (`send_again`) or the
 * message box marks a refused mention of its own, which the sender has to change first (`edit_first`).
 */
export interface CarriedRefusalNotice {
  kind: 'send_again' | 'edit_first';
  count: number;
}

/**
 * The notice of the carried pages `refused`, for a question whose message box mentioned `own`, or
 * `null` when there is nothing to tell. The box marks a refused page that it mentions, with the
 * reason, so only the other pages are counted.
 */
export function carriedRefusalNotice(
  refused: readonly string[],
  own: readonly ChatMention[],
  rejections: readonly ChatMentionRejection[]
): CarriedRefusalNotice | null {
  const inBox = new Set(mentionedPageIds(own));
  const count = refused.filter((viewId) => !inBox.has(viewId)).length;

  if (count === 0) return null;
  // As the box reads the refusal: its own mentions come first in the list that was sent.
  const boxRefusals = chatMentionRefusals(own, rejections);
  const editFirst = own.some((mention) => chatMentionRefusalReason(boxRefusals, mention) !== undefined);

  return { kind: editFirst ? 'edit_first' : 'send_again', count };
}
