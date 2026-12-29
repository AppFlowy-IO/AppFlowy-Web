import { Descendant, Editor, Element, Node, Range, Text, Transforms } from 'slate';
import { HistoryEditor } from 'slate-history';
import { ReactEditor } from 'slate-react';

import { mentionPersonName } from '@/application/mention-person-name';
import { EditorMarkFormat } from '@/application/slate-yjs/types';
import { Mention, MentionTargetKind, MentionType } from '@/application/types';
import {
  type ComposerSegment,
  type QuestionRun,
  type SerializedQuestion,
  serializeComposerSegments,
  splitQuestionContent,
} from '@/components/chat/lib/mentions';
import type { ChatMention, ChatMentionCapability, ChatMentionTarget } from '@/components/chat/types/mention';

/**
 * The Slate model of the AI chat's message box: one paragraph of plain text, with line breaks kept
 * as `\n` inside it, and a pill for each page or person picked from the @ menu. A pill is an
 * inline void element, so the caret never enters it and it is deleted as one unit. Nothing here is
 * formatted: no marks, no Markdown, no links. Blocks that reached the box some other way would
 * still read as its lines.
 */

const PARAGRAPH = 'paragraph';
const COMPOSER_MENTION = 'chat_mention';
const LINE_BREAKS = /\r\n?/g;

/** A pill of the message box. `label` is the title or name on it, without the '@'. */
export type ComposerPill = Exclude<ComposerSegment, { kind: 'text' }> & { pendingDatabaseId?: string };

export type ChatComposerEditor = ReactEditor &
  HistoryEditor & {
    /** The @ menu flushes a document's pending changes before it inserts. The message box has none. */
    flushLocalChanges: () => void;
  };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isMentionElement(node: Node): node is Element {
  return Element.isElement(node) && node.type === COMPOSER_MENTION;
}

/** The pill that a mention element of the box holds, or nothing for any other node. */
export function composerPill(node: Node): ComposerPill | undefined {
  if (!isMentionElement(node) || !isRecord(node.data)) return undefined;
  const { kind, label, viewId, personId, pendingDatabaseId } = node.data;

  if (typeof label !== 'string') return undefined;
  if (kind === 'page' && typeof viewId === 'string') {
    return typeof pendingDatabaseId === 'string' ? { kind, viewId, label, pendingDatabaseId } : { kind, viewId, label };
  }

  if (kind === 'person' && typeof personId === 'string') return { kind, personId, label };
  return undefined;
}

/** The page or person a pill names, as a mention names it. */
export function composerPillTarget(pill: ComposerPill): ChatMentionTarget {
  return pill.kind === 'page' ? { type: 'page', view_id: pill.viewId } : { type: 'person', person_id: pill.personId };
}

function pillElement(pill: ComposerPill): Element {
  return { type: COMPOSER_MENTION, data: pill, children: [{ text: '' }] };
}

function pillOfMention(mention: ChatMention, label: string): ComposerPill {
  return mention.type === 'page'
    ? { kind: 'page', viewId: mention.view_id, label }
    : { kind: 'person', personId: mention.person_id, label };
}

/**
 * The kinds the box asks the @ menu for: people, and pages as documents and databases. A database
 * row, a date, a reminder or a link has no place in a chat question.
 */
export function composerMentionKinds({ pages, people }: ChatMentionCapability): MentionTargetKind[] {
  return [
    ...(people ? [MentionTargetKind.Person] : []),
    ...(pages ? [MentionTargetKind.Page, MentionTargetKind.Database] : []),
  ];
}

function displayText(mention: Mention, field: 'title' | 'subtitle'): string {
  const value = mention.data?.[field];

  return typeof value === 'string' ? value.trim() : '';
}

/** What a pill says, in the reader's language, for a page without a title or a person without a name. */
export interface ComposerFallbackLabels {
  untitled: string;
  anonymous: string;
}

/**
 * The name on the pill of a picked person. Cloud names a person whose name is blank by their
 * e-mail address, in the item's title and in the mention, and gives the address as the subtitle.
 * The label is written into the question, which every reader of the chat sees, guests included,
 * so an address is never one: such a person is `anonymous`, as a sent question shows them.
 */
function personLabel(mention: Mention, anonymous: string): string {
  const address = displayText(mention, 'subtitle');

  return (
    mentionPersonName(mention.person_name, address) ||
    mentionPersonName(displayText(mention, 'title'), address) ||
    anonymous
  );
}

/**
 * The pill for an item picked in the @ menu, which hands it over as a document mention. An item
 * that is no page or person gives none. A pill needs a label to be sent, so `labels` stand in
 * for a missing title or name.
 */
export function pillFromPick(
  mention: Mention,
  labels: ComposerFallbackLabels,
  resolvePageId?: ChatComposerOptions['resolvePageId']
): ComposerPill | undefined {
  switch (mention.type) {
    case MentionType.Person:
      return mention.person_id
        ? { kind: 'person', personId: mention.person_id, label: personLabel(mention, labels.anonymous) }
        : undefined;

    case MentionType.PageRef: {
      if (mention.row_id || mention.database_row_id) return undefined;
      const viewId = mention.database_id ? mention.database_view_id : mention.page_id;

      if (!viewId) return undefined;
      const title = displayText(mention, 'title');
      const resolved = resolvePageId?.(viewId, title, mention.database_id) ?? viewId;

      return {
        kind: 'page',
        viewId: resolved,
        label: title || labels.untitled,
        // The outline may still be loading. This hint exists only on the Slate element.
        ...(resolvePageId && resolved === viewId && title && mention.database_id
          ? { pendingDatabaseId: mention.database_id }
          : {}),
      };
    }

    case MentionType.Date:
    case MentionType.childPage:
    case MentionType.externalLink:
      return undefined;
  }
}

function isMention(value: unknown): value is Mention {
  return isRecord(value) && typeof value.type === 'string';
}

/** The Slate value that shows `question`: its text, with a pill where each mention sits. */
export function composerValue(question: SerializedQuestion): Descendant[] {
  // Mentions whose ranges do not fit the text are not shown as pills: the text stays as typed.
  const runs: QuestionRun[] = splitQuestionContent(question.content, question.mentions) ?? [
    { kind: 'text', text: question.content },
  ];
  // Text sits at both ends of the paragraph and between two pills, as Slate keeps it.
  const children: Descendant[] = [];
  let text = '';

  for (const run of runs) {
    if (run.kind === 'text') {
      text += run.text.replace(LINE_BREAKS, '\n');
      continue;
    }

    children.push({ text }, pillElement(pillOfMention(run.mention, run.text.slice(1))));
    text = '';
  }

  children.push({ text });
  return [{ type: PARAGRAPH, children }];
}

function collectSegments(node: Descendant, segments: ComposerSegment[]) {
  if (Text.isText(node)) {
    if (node.text) segments.push({ kind: 'text', text: node.text });
    return;
  }

  const pill = composerPill(node);

  if (pill) {
    segments.push(pill);
    return;
  }

  node.children.forEach((child) => collectSegments(child, segments));
}

/** The question that `nodes` hold: the exact text, and each pill as a mention with its range in that text. */
export function composerQuestion(nodes: readonly Descendant[]): SerializedQuestion {
  const segments: ComposerSegment[] = [];

  nodes.forEach((block, index) => {
    if (index > 0) segments.push({ kind: 'text', text: '\n' });
    collectSegments(block, segments);
  });
  return serializeComposerSegments(segments);
}

/** Puts `question` in the box in place of what it holds. The caret goes after it, and undo starts anew. */
export function replaceComposerValue(editor: ChatComposerEditor, question: SerializedQuestion) {
  // Steps recorded for the content that goes cannot be replayed on the content that comes.
  editor.history = { undos: [], redos: [] };
  Editor.withoutNormalizing(editor, () => {
    editor.children = composerValue(question);
    Transforms.select(editor, Editor.end(editor, []));
  });
  editor.onChange();
}

/** Moves a caret that sits on a pill to the text after it, where typing can go. */
function leavePill(editor: Editor) {
  const { selection } = editor;

  if (!selection || !Range.isCollapsed(selection)) return;
  const pill = Editor.above(editor, { at: selection, match: isMentionElement });
  const after = pill && Editor.after(editor, pill[1]);

  if (after) Transforms.select(editor, after);
}

export interface ChatComposerOptions {
  /** The labels of a page without a title and a person without a name, read as an item is picked. */
  fallbackLabels: () => ComposerFallbackLabels;
  /** Resolve a database pick before storing the id in the draft, including for undo and retry. */
  resolvePageId?: (viewId: string, title: string, databaseId?: string) => string;
}

/** Makes `editor` the message box of the AI chat. */
export function withChatComposer<T extends ReactEditor & HistoryEditor>(
  editor: T,
  { fallbackLabels, resolvePageId }: ChatComposerOptions
): T & ChatComposerEditor {
  const composer = editor as T & ChatComposerEditor;
  const { isInline, isVoid, insertText } = composer;

  const insertPlainText: Editor['insertText'] = (text, options) => {
    // Text typed while a pill is selected goes after the pill.
    if (!options?.at) leavePill(composer);
    insertText(text.replace(LINE_BREAKS, '\n'), options);
  };

  composer.isInline = (element) => isMentionElement(element) || isInline(element);
  composer.isVoid = (element) => isMentionElement(element) || isVoid(element);
  composer.flushLocalChanges = () => undefined;

  composer.insertText = insertPlainText;
  // Enter sends the question, so every break that reaches the editor is a line break of its text.
  composer.insertBreak = () => composer.insertText('\n');
  composer.insertSoftBreak = () => composer.insertText('\n');

  // Whatever is pasted or dropped arrives as its plain text: no pills, links or formatting.
  composer.insertData = (data) => {
    const text = data.getData('text/plain');

    if (text) insertPlainText(text);
  };

  // And what is copied or cut leaves as plain text, with each pill as its '@label'.
  composer.setFragmentData = (data) => {
    const { selection } = composer;

    if (!selection) return;
    const { content } = composerQuestion(Node.fragment(composer, selection));

    if (content) data.setData('text/plain', content);
  };

  // The box takes no formatting. The one mark it is given is the @ menu's: the menu writes an '@',
  // selects it and marks it with what was picked, which is how a document holds a mention. Here
  // that '@' becomes the pill.
  composer.addMark = (key, value) => {
    const { selection } = composer;

    if (key !== EditorMarkFormat.Mention || !isMention(value) || !selection || Range.isCollapsed(selection)) return;
    const pill = pillFromPick(value, fallbackLabels(), resolvePageId);

    // An item the box cannot hold leaves the '@' as text.
    if (!pill) return;
    Transforms.delete(composer, { at: selection });
    Transforms.insertNodes(composer, pillElement(pill));
    // Out of the pill, to the text after it.
    Transforms.move(composer);
  };

  return composer;
}
