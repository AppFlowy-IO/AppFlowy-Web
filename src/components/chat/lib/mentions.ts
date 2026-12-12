import { type ChatMention, type ChatPageMention } from '@/components/chat/types/mention';
import type { ChatMessage } from '@/components/chat/types/request';
import { normalizeAppRouteId } from '@/utils/url';

const LINE_BREAK = /[\r\n]/;

/**
 * Where a mention sits in its question: at a span of the text, carried (a page that is context
 * with no place in the text), or nowhere usable (half a range, or a person without one).
 */
type MentionPlace = { kind: 'span'; start: number; end: number } | { kind: 'carried' } | { kind: 'invalid' };

function isCarriedPage(mention: ChatMention): mention is ChatPageMention {
  return mention.type === 'page' && mention.start === undefined && mention.end === undefined;
}

function placeOf(mention: ChatMention): MentionPlace {
  const { start, end } = mention;

  if (start !== undefined && end !== undefined) return { kind: 'span', start, end };
  return isCarriedPage(mention) ? { kind: 'carried' } : { kind: 'invalid' };
}

/** Whether a cut before `index` separates the two code units of one character. */
function splitsSurrogatePair(text: string, index: number): boolean {
  if (index <= 0 || index >= text.length) return false;
  const before = text.charCodeAt(index - 1);
  const after = text.charCodeAt(index);

  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

/**
 * What stops `start` to `end` from being the span of a mention in `content`, by the server's rules:
 * the range lies in the content, starts at an '@', cuts no character in two and stays on one line.
 * How long a span may be is a rule for sending a question, and no part of this.
 */
function spanFault(content: string, start: number, end: number): 'range' | 'line_break' | null {
  if (!Number.isInteger(start) || !Number.isInteger(end)) return 'range';
  if (start < 0 || start >= end || end > content.length) return 'range';
  // An '@' is a character of its own, so only the end of a span can cut a character in two.
  if (content.charAt(start) !== '@' || splitsSurrogatePair(content, end)) return 'range';
  return LINE_BREAK.test(content.slice(start, end)) ? 'line_break' : null;
}

function distinct(ids: readonly string[]): string[] {
  return Array.from(new Set(ids));
}

function isOffset(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** The range of a stored mention: both ends, neither (`{}`), or `null` for anything else. */
function readRange(start: unknown, end: unknown): Pick<ChatMention, 'start' | 'end'> | null {
  if ((start === undefined || start === null) && (end === undefined || end === null)) return {};
  return isOffset(start) && isOffset(end) ? { start, end } : null;
}

function readId(value: unknown): string | undefined {
  return typeof value === 'string' ? normalizeAppRouteId(value) : undefined;
}

function readMention(value: unknown): ChatMention | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const entry = value as Record<string, unknown>;
  const range = readRange(entry.start, entry.end);

  if (!range) return null;

  if (entry.type === 'page') {
    const viewId = readId(entry.view_id);

    return viewId ? { type: 'page', view_id: viewId, ...range } : null;
  }

  if (entry.type === 'person') {
    const personId = readId(entry.person_id);

    // A person is always mentioned somewhere in the text.
    return personId && range.start !== undefined ? { type: 'person', person_id: personId, ...range } : null;
  }

  return null;
}

/**
 * The pages and people a sent question mentions, from what the server stored with it.
 * A list this client cannot read in full gives no mentions: the question then shows as the plain
 * text it was sent as, which is always readable.
 */
export function readQuestionMentions(message: Pick<ChatMessage, 'author'>): ChatMention[] {
  const stored: unknown = message.author?.meta?.mentions;

  if (!Array.isArray(stored)) return [];
  const mentions: ChatMention[] = [];

  for (const entry of stored) {
    const mention = readMention(entry);

    if (!mention) return [];
    mentions.push(mention);
  }

  return mentions;
}

/** A piece of a sent question, in reading order. */
export type QuestionRun =
  | { kind: 'text'; text: string }
  | {
      kind: 'mention';
      /** The label the sender saw, with its '@'. The reader's own name for `mention` may differ. */
      text: string;
      mention: ChatMention;
      /** The position of `mention` in the question's list, which is how the server names it. */
      index: number;
    };

/**
 * Cuts a question into its text and its mentions, by the UTF-16 ranges of the mentions.
 * Returns `null` when any mention has no usable place: ranges out of order or overlapping, outside
 * the content, not starting at an '@', cutting a character in two or holding a line break, half a
 * range, or a person without one. The question is then shown whole, as plain text.
 * Carried pages have no place in the text and make no run.
 */
export function splitQuestionContent(content: string, mentions: readonly ChatMention[]): QuestionRun[] | null {
  const runs: QuestionRun[] = [];
  let cursor = 0;

  for (const [index, mention] of mentions.entries()) {
    const place = placeOf(mention);

    if (place.kind === 'carried') continue;
    if (place.kind === 'invalid' || place.start < cursor || spanFault(content, place.start, place.end)) return null;
    if (place.start > cursor) runs.push({ kind: 'text', text: content.slice(cursor, place.start) });
    runs.push({ kind: 'mention', text: content.slice(place.start, place.end), mention, index });
    cursor = place.end;
  }

  if (cursor < content.length) runs.push({ kind: 'text', text: content.slice(cursor) });
  return runs;
}

/** The pages a question carries as context without a place in its text, each once, in the order sent. */
export function carriedPageIds(mentions: readonly ChatMention[]): string[] {
  return distinct(mentions.flatMap((mention) => (isCarriedPage(mention) ? [mention.view_id] : [])));
}

/** Every page a question mentions, in its text or carried, each once, in the order sent. */
export function mentionedPageIds(mentions: readonly ChatMention[]): string[] {
  return distinct(mentions.flatMap((mention) => (mention.type === 'page' ? [mention.view_id] : [])));
}

/** Every person a question mentions, each once, in the order sent. */
export function mentionedPersonIds(mentions: readonly ChatMention[]): string[] {
  return distinct(mentions.flatMap((mention) => (mention.type === 'person' ? [mention.person_id] : [])));
}

/**
 * The name a chat takes from its first question: the question without the '@' of each mention.
 * A question whose mentions have no usable place keeps its text as it is.
 */
export function chatNameFromQuestion(content: string, mentions: readonly ChatMention[]): string {
  const runs = splitQuestionContent(content, mentions);

  if (!runs) return content;
  return runs.map((run) => (run.kind === 'mention' ? run.text.slice(1) : run.text)).join('');
}
