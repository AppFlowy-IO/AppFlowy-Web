import {
  chatMentionRefusalReason,
  chatMentionTarget,
  sameChatMentionTarget,
} from '@/components/chat/lib/mention-refusals';
import { type SerializedQuestion, splitQuestionContent } from '@/components/chat/lib/mentions';
import type {
  ChatMention,
  ChatMentionRefusal,
  ChatMentionRejectionReason,
  ChatMentionTarget,
} from '@/components/chat/types/mention';

/**
 * The message box as the chat keeps it between keystrokes: its exact text, and every pill as a
 * mention with the range of its '@label' in that text, in reading order. The functions here change
 * that value without an editor, so the ranges always follow the text they were made for.
 */

type MentionInText = ChatMention & { start: number; end: number };

function isInText(mention: ChatMention): mention is MentionInText {
  return mention.start !== undefined && mention.end !== undefined;
}

function moved(mention: MentionInText, by: number): ChatMention {
  return { ...mention, start: mention.start + by, end: mention.end + by };
}

function sameMention(a: ChatMention, b: ChatMention): boolean {
  return sameChatMentionTarget(a, b) && a.start === b.start && a.end === b.end;
}

export const EMPTY_QUESTION: SerializedQuestion = { content: '', mentions: [] };

/** A box that holds text alone, as the box without an @ menu always does. */
export function textQuestion(content: string): SerializedQuestion {
  return { content, mentions: [] };
}

export function sameQuestion(a: SerializedQuestion, b: SerializedQuestion): boolean {
  return (
    a.content === b.content &&
    a.mentions.length === b.mentions.length &&
    a.mentions.every((mention, index) => sameMention(mention, b.mentions[index]))
  );
}

/**
 * A question as the box holds it: its text with the mentions that sit in that text. Pages a
 * question only carries have no place in the box. Mentions whose ranges do not fit the text are
 * all left out, which leaves the text as it was typed.
 */
export function boxQuestion(content: string, mentions: readonly ChatMention[]): SerializedQuestion {
  const inText = mentions.filter(isInText);

  return splitQuestionContent(content, inText) ? { content, mentions: inText } : textQuestion(content);
}

/**
 * What is left in the box once `sent` is in the chat: whatever was typed after it. A box that no
 * longer starts with the sent question, pill for pill, was edited since and stays as it is.
 */
export function questionAfterSent(draft: SerializedQuestion, sent: SerializedQuestion): SerializedQuestion {
  if (!draft.content.startsWith(sent.content)) return draft;
  const cut = sent.content.length;
  const sentInText = sent.mentions.filter(isInText);
  const inBox = draft.mentions.filter(isInText);
  const head = inBox.slice(0, sentInText.length);
  const tail = inBox.slice(sentInText.length);

  if (head.length !== sentInText.length || !head.every((mention, index) => sameMention(mention, sentInText[index]))) {
    return draft;
  }

  // A pill that starts in the sent text is no part of what was typed after it.
  if (tail.some((mention) => mention.start < cut)) return draft;
  return { content: draft.content.slice(cut), mentions: tail.map((mention) => moved(mention, -cut)) };
}

/** The box once the chat has dropped `sent` again: the question is back, above anything typed since. */
export function questionGivenBack(sent: SerializedQuestion, draft: SerializedQuestion): SerializedQuestion {
  const returned = sent.mentions.filter(isInText);

  if (!draft.content) return { content: sent.content, mentions: returned };
  const offset = sent.content.length + 1;

  return {
    content: `${sent.content}\n${draft.content}`,
    mentions: [...returned, ...draft.mentions.filter(isInText).map((mention) => moved(mention, offset))],
  };
}

/**
 * The box without the pills that name `target`. Where a pill stood after a space or at the start,
 * the space that followed it goes too, so the words around it keep one space between them.
 */
export function questionWithoutMention(draft: SerializedQuestion, target: ChatMentionTarget): SerializedQuestion {
  const runs = splitQuestionContent(draft.content, draft.mentions);

  if (!runs) return draft;
  const mentions: ChatMention[] = [];
  let content = '';
  let dropSpace = false;

  for (const run of runs) {
    if (run.kind === 'text') {
      content += dropSpace && run.text.startsWith(' ') ? run.text.slice(1) : run.text;
      dropSpace = false;
      continue;
    }

    if (sameChatMentionTarget(run.mention, target)) {
      dropSpace = content === '' || /\s$/.test(content);
      continue;
    }

    const start = content.length;

    content += run.text;
    mentions.push({ ...run.mention, start, end: content.length });
    dropSpace = false;
  }

  return { content, mentions };
}

/** A page or person in the box that the server refused when the question was last sent. */
export interface RefusedQuestionMention {
  target: ChatMentionTarget;
  /** The label on its pill, without the '@'. */
  label: string;
  reason: ChatMentionRejectionReason;
}

/** The refused pages and people that the box still mentions, each once, in reading order. */
export function refusedQuestionMentions(
  draft: SerializedQuestion,
  refusals: readonly ChatMentionRefusal[]
): RefusedQuestionMention[] {
  const refused: RefusedQuestionMention[] = [];

  if (refusals.length === 0) return refused;

  for (const run of splitQuestionContent(draft.content, draft.mentions) ?? []) {
    if (run.kind !== 'mention') continue;
    const reason = chatMentionRefusalReason(refusals, run.mention);

    if (!reason || refused.some((entry) => sameChatMentionTarget(entry.target, run.mention))) continue;
    refused.push({ target: chatMentionTarget(run.mention), label: run.text.slice(1), reason });
  }

  return refused;
}

/** A page or person that the message being written mentions, as the sources popover lists it. */
export interface MessageMention {
  target: ChatMentionTarget;
  /** What the message box shows for it: the label with its '@'. A page that is only carried has none. */
  label: string;
  /** The message has the page from the reader's last question, and does not mention it in its text. */
  carried: boolean;
}

/**
 * The pages and people of a message as it would be sent, each once: the pages its text mentions,
 * then the pages it carries, then the people. The pages come first because the sources chip counts
 * them, and only them.
 */
export function messageMentions({ content, mentions }: SerializedQuestion): MessageMention[] {
  const pages: MessageMention[] = [];
  const carried: MessageMention[] = [];
  const people: MessageMention[] = [];
  const lists = (list: readonly MessageMention[], target: ChatMentionTarget) =>
    list.some((listed) => sameChatMentionTarget(listed.target, target));

  for (const mention of mentions) {
    const target = chatMentionTarget(mention);

    if (isInText(mention)) {
      const list = target.type === 'page' ? pages : people;

      if (!lists(list, target)) list.push({ target, label: content.slice(mention.start, mention.end), carried: false });
    } else if (target.type === 'page' && !lists(carried, target)) {
      carried.push({ target, label: '', carried: true });
    }
  }

  return [...pages, ...carried.filter(({ target }) => !lists(pages, target)), ...people];
}
