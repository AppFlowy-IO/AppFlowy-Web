/**
 * A page picked from the @ menu of the chat message box.
 * Without a range it is a carried page: context for the question that has no place in its text.
 */
export interface ChatPageMention {
  type: 'page';
  /** A Folder view id. */
  view_id: string;
  start?: number;
  end?: number;
}

/** A person picked from the @ menu of the chat message box. The server refuses one without a range. */
export interface ChatPersonMention {
  type: 'person';
  /** The person's user UUID. */
  person_id: string;
  start?: number;
  end?: number;
}

/**
 * A page or a person the sender picked while writing a chat question.
 *
 * `start` and `end` are a half-open range of the question's content in UTF-16 code units, the units
 * of a JavaScript string index. They are both present or both absent. The id is the authority: the
 * text in the range is only the label the sender saw.
 */
export type ChatMention = ChatPageMention | ChatPersonMention;

/** The server refuses a question with more mentions than this, repeated ones included. */
export const MAX_CHAT_MENTIONS = 20;
/** Different pages in one question, carried pages included. */
export const MAX_CHAT_MENTION_PAGES = 5;
/** Different people in one question. */
export const MAX_CHAT_MENTION_PEOPLE = 5;
/** The '@' and at least one unit of label. */
export const MIN_CHAT_MENTION_SPAN_UTF16 = 2;
/** The '@' and at most 256 units of label. */
export const MAX_CHAT_MENTION_SPAN_UTF16 = 257;

/** What the @ menu may offer this reader in this chat. A server without chat mentions sends nothing. */
export interface ChatMentionCapability {
  pages: boolean;
  people: boolean;
}

export const CHAT_MENTION_REJECTION_REASONS = ['not_shared', 'unavailable', 'not_member', 'unsupported'] as const;

/**
 * Why the server refused a mention when the question was sent:
 * - `not_shared`: the sender can open the page, but not every reader of the chat can;
 * - `unavailable`: the page is gone, in the trash, not a document or database, or closed to the sender;
 * - `not_member`: the person is not an active member or guest of the workspace;
 * - `unsupported`: this chat cannot use page mentions at all.
 */
export type ChatMentionRejectionReason = (typeof CHAT_MENTION_REJECTION_REASONS)[number];

export interface ChatMentionRejection {
  /** The position of the refused mention in the `mentions` list that was sent. */
  index: number;
  reason: ChatMentionRejectionReason;
}

/** What a mention names: a page or a person. Every `ChatMention` is one. */
export type ChatMentionTarget =
  | Pick<ChatPageMention, 'type' | 'view_id'>
  | Pick<ChatPersonMention, 'type' | 'person_id'>;

/**
 * A page or person the server refused when a question was sent. It is kept by what was refused,
 * not by where it stood in the question, so that it marks every pill that names it while the
 * question is edited.
 */
export interface ChatMentionRefusal {
  target: ChatMentionTarget;
  reason: ChatMentionRejectionReason;
}
