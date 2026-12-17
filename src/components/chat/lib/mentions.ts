import {
  type ChatMention,
  type ChatMentionCapability,
  type ChatPageMention,
  MAX_CHAT_MENTION_PAGES,
  MAX_CHAT_MENTION_PEOPLE,
  MAX_CHAT_MENTION_SPAN_UTF16,
  MAX_CHAT_MENTIONS,
  MIN_CHAT_MENTION_SPAN_UTF16,
} from '@/components/chat/types/mention';
import type { ChatMessage, ChatSettings, ChatSourceMode } from '@/components/chat/types/request';
import { normalizeAppRouteId } from '@/utils/url';

const LINE_BREAK = /[\r\n]/;
// What is left of a span for the label, after its '@'.
const MAX_LABEL_UTF16 = MAX_CHAT_MENTION_SPAN_UTF16 - 1;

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

/**
 * What the @ menu may offer in a chat. A server without chat mentions sends no capability, and
 * settings that are not read yet have none: both offer nothing.
 */
export function chatMentionCapability(
  settings: Pick<ChatSettings, 'mentions'> | null | undefined
): ChatMentionCapability {
  const flags: Partial<Record<keyof ChatMentionCapability, unknown>> = settings?.mentions ?? {};

  return { pages: flags.pages === true, people: flags.people === true };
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

/** A sender's own label, for a private reply when the page can no longer be opened. */
export function submittedPageLabel(content: string, mentions: readonly ChatMention[], pageId: string): string | undefined {
  const run = splitQuestionContent(content, mentions)?.find(
    (part) => part.kind === 'mention' && part.mention.type === 'page' && part.mention.view_id === pageId
  );

  return run?.text.slice(1).trim() || undefined;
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

export interface SourcesChipLabelOptions {
  /** How the chat finds its sources, as saved. */
  mode: ChatSourceMode;
  /** The saved sources that the chip counts. Only a Selected or Inherited chat has them. */
  savedSourceIds: Iterable<string>;
  /** The mentions of the message that is being written. */
  mentions: readonly ChatMention[];
  /** The translated words for "the whole workspace" and "no sources". */
  words: { all: string; off: string };
}

/** The two numbers behind the sources chip. */
export interface SourcesChipCounts {
  /** The saved sources, each once. A chat that reads the whole workspace or nothing counts none. */
  saved: number;
  /** The pages that only this message adds, by mentioning them. */
  mentioned: number;
}

/** The saved sources that a mention does not add again. */
function countedSources({ mode, savedSourceIds }: Pick<SourcesChipLabelOptions, 'mode' | 'savedSourceIds'>): Set<string> {
  switch (mode) {
    case 'workspace':
    case 'none':
      return new Set();
    case 'selected':
    case 'inherited_parent':
      return new Set(savedSourceIds);
  }
}

/**
 * What the sources chip counts: the sources the chat reads as saved, and the pages that only this
 * message adds by mentioning them, in its text or carried. People are never counted.
 */
export function sourcesChipCounts(options: Omit<SourcesChipLabelOptions, 'words'>): SourcesChipCounts {
  const saved = countedSources(options);

  return {
    saved: saved.size,
    mentioned: mentionedPageIds(options.mentions).filter((id) => !saved.has(id)).length,
  };
}

function savedSourcesText({ mode, words }: SourcesChipLabelOptions, saved: number): string {
  switch (mode) {
    case 'workspace':
      return words.all;
    case 'none':
      return words.off;
    case 'selected':
    case 'inherited_parent':
      return String(saved);
  }
}

/**
 * The text of the sources chip beside Send: what the chat reads as saved, then ' + n' for the n
 * pages that only this message adds by mentioning them. People are never counted.
 */
export function sourcesChipLabel(options: SourcesChipLabelOptions): string {
  const { saved, mentioned } = sourcesChipCounts(options);
  const text = savedSourcesText(options, saved);

  return mentioned > 0 ? `${text} + ${mentioned}` : text;
}

/**
 * One piece of the message box, in reading order: typed text, or a pill picked from the @ menu.
 * `label` is the title or name on the pill, without the '@'. A pill with an empty label cannot be
 * sent: `findChatMentionProblem` reports it.
 */
export type ComposerSegment =
  | { kind: 'text'; text: string }
  | { kind: 'page'; viewId: string; label: string }
  | { kind: 'person'; personId: string; label: string };

export interface SerializedQuestion {
  /** The exact string to send. Changing it afterwards, even by trimming, moves the ranges. */
  content: string;
  mentions: ChatMention[];
}

/**
 * The label as it is sent. The server keeps a span on one line and within its length limit, and
 * the id decides what a mention means, so a long or multi-line title is shortened, not refused.
 */
function sentLabel(label: string): string {
  const oneLine = label.replace(/[\r\n]+/g, ' ');

  if (oneLine.length <= MAX_LABEL_UTF16) return oneLine;
  // One unit is kept for the ellipsis.
  const cut = MAX_LABEL_UTF16 - 1;

  return `${oneLine.slice(0, splitsSurrogatePair(oneLine, cut) ? cut - 1 : cut)}…`;
}

/**
 * Turns the message box into the question that is sent: the text with every pill written as
 * '@label', and one mention for each pill with the UTF-16 range of that '@label' in the text.
 */
export function serializeComposerSegments(segments: readonly ComposerSegment[]): SerializedQuestion {
  const mentions: ChatMention[] = [];
  let content = '';

  for (const segment of segments) {
    if (segment.kind === 'text') {
      content += segment.text;
      continue;
    }

    const start = content.length;

    content += `@${sentLabel(segment.label)}`;
    const range = { start, end: content.length };

    mentions.push(
      segment.kind === 'page'
        ? { type: 'page', view_id: segment.viewId, ...range }
        : { type: 'person', person_id: segment.personId, ...range }
    );
  }

  return { content, mentions };
}

/**
 * The mentions of a question as it is sent: its own, then the pages it carries from the question
 * before it. A carried page has no place in the text, so it follows without a range, once. A page
 * that the question mentions itself is not carried as well.
 */
export function withCarriedPages(mentions: readonly ChatMention[], carriedViewIds: readonly string[]): ChatMention[] {
  const own = new Set(mentionedPageIds(mentions));
  const carried = distinct(carriedViewIds).filter((viewId) => !own.has(viewId));

  return [...mentions, ...carried.map((viewId): ChatMention => ({ type: 'page', view_id: viewId }))];
}

/**
 * Why the server would refuse a question for its mentions. `index` is a position in the list.
 * - `too_many_mentions`, `too_many_pages`, `too_many_people`: over `MAX_CHAT_MENTIONS` entries,
 *   `MAX_CHAT_MENTION_PAGES` different pages or `MAX_CHAT_MENTION_PEOPLE` different people;
 * - `label_empty`: the mention is an '@' with no label;
 * - `label_too_long`: the '@label' is longer than `MAX_CHAT_MENTION_SPAN_UTF16`;
 * - `label_line_break`: the label runs over a line break;
 * - `invalid_range`: the range does not mark an '@label' of the content, follows no order, or is
 *   missing where a mention needs one.
 */
export type ChatMentionProblem =
  | { kind: 'too_many_mentions' | 'too_many_pages' | 'too_many_people' }
  | { kind: 'label_empty' | 'label_too_long' | 'label_line_break' | 'invalid_range'; index: number };

/**
 * The first reason the server would refuse `mentions` for a question with this `content`, or `null`
 * when it would take them. It repeats the server's limits, so that a question which cannot be sent
 * is stopped in the message box, where the reason can be shown beside what caused it.
 */
export function findChatMentionProblem(content: string, mentions: readonly ChatMention[]): ChatMentionProblem | null {
  if (mentions.length > MAX_CHAT_MENTIONS) return { kind: 'too_many_mentions' };
  if (mentionedPageIds(mentions).length > MAX_CHAT_MENTION_PAGES) return { kind: 'too_many_pages' };
  if (mentionedPersonIds(mentions).length > MAX_CHAT_MENTION_PEOPLE) return { kind: 'too_many_people' };
  let cursor = 0;

  for (const [index, mention] of mentions.entries()) {
    const place = placeOf(mention);

    if (place.kind === 'carried') continue;
    if (place.kind === 'invalid' || place.start < cursor) return { kind: 'invalid_range', index };
    const fault = spanFault(content, place.start, place.end);
    const length = place.end - place.start;

    if (fault === 'range') return { kind: 'invalid_range', index };
    if (length < MIN_CHAT_MENTION_SPAN_UTF16) return { kind: 'label_empty', index };
    if (length > MAX_CHAT_MENTION_SPAN_UTF16) return { kind: 'label_too_long', index };
    if (fault === 'line_break') return { kind: 'label_line_break', index };
    cursor = place.end;
  }

  return null;
}
