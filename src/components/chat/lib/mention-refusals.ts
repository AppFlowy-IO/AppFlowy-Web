import type {
  ChatMention,
  ChatMentionRefusal,
  ChatMentionRejection,
  ChatMentionRejectionReason,
  ChatMentionTarget,
} from '@/components/chat/types/mention';

/** The translation key of the words that tell a sender why a mention was refused. */
export const CHAT_MENTION_REFUSAL_TEXT = {
  not_shared: 'chat.mentions.refused.notShared',
  unavailable: 'chat.mentions.refused.unavailable',
  not_member: 'chat.mentions.refused.notMember',
  unsupported: 'chat.mentions.refused.unsupported',
} as const satisfies Record<ChatMentionRejectionReason, string>;

/** What a mention names, without where it stands in its question. */
export function chatMentionTarget(mention: ChatMentionTarget): ChatMentionTarget {
  return mention.type === 'page'
    ? { type: 'page', view_id: mention.view_id }
    : { type: 'person', person_id: mention.person_id };
}

export function sameChatMentionTarget(a: ChatMentionTarget, b: ChatMentionTarget): boolean {
  if (a.type === 'page') return b.type === 'page' && a.view_id === b.view_id;
  return b.type === 'person' && a.person_id === b.person_id;
}

/** A key that two mentions share when they name the same page or person, for a list that shows each once. */
export function chatMentionTargetKey(target: ChatMentionTarget): string {
  return target.type === 'page' ? `page:${target.view_id}` : `person:${target.person_id}`;
}

/**
 * What the server refused, from the positions it named in the list that was `sent`. Each page or
 * person is listed once, with the first reason given for it.
 */
export function chatMentionRefusals(
  sent: readonly ChatMention[],
  rejections: readonly ChatMentionRejection[]
): ChatMentionRefusal[] {
  const refusals: ChatMentionRefusal[] = [];

  for (const { index, reason } of rejections) {
    const mention = sent[index];

    if (!mention || refusals.some((refusal) => sameChatMentionTarget(refusal.target, mention))) continue;
    refusals.push({ target: chatMentionTarget(mention), reason });
  }

  return refusals;
}

/**
 * Why `target` cannot be sent in this chat, when the server refused it. `unsupported` is about the
 * chat and not about one page: once a page was refused for it, no page can be mentioned here.
 */
export function chatMentionRefusalReason(
  refusals: readonly ChatMentionRefusal[],
  target: ChatMentionTarget
): ChatMentionRejectionReason | undefined {
  const own = refusals.find((refusal) => sameChatMentionTarget(refusal.target, target));

  if (own) return own.reason;
  return target.type === 'page' && refusals.some(({ reason }) => reason === 'unsupported') ? 'unsupported' : undefined;
}
