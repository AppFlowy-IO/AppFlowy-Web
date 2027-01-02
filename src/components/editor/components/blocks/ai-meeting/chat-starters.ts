import { type Descendant, Element, Node, Text } from 'slate';

import { TEXT_BLOCK_TYPES } from '@/application/slate-yjs/command/const';
import { BlockType, YjsEditorKey } from '@/application/types';

import { isLiveMeeting } from './ai-meeting.import';
import { getBaseSpeakerId, parseSpeakerInfoMap } from './ai-meeting.utils';

export type ChatStarter =
  | { key: 'pageTodos' | 'decisions' | 'summarizePage' | 'summarizeTranscript' | 'speakerSummary' }
  | { key: 'sectionKeyPoints'; heading: string }
  | { key: 'namedSpeakerSummary'; name: string };

// Only short, plain labels can become part of an editable question. A body
// paragraph, raw speaker ID or an interpolation expression is never a label.
function shortLabel(value: unknown) {
  if (typeof value !== 'string' || value.length > 128 || /[\p{C}\p{Zl}\p{Zp}\p{Pi}\p{Pf}"'<>「」『』{}$]/u.test(value)) return;
  const label = value.trim();

  if (Array.from(label).length <= 64 && /[\p{L}\p{N}]/u.test(label)) return label;
}

// Each nested block has its own selection and task state. Read only the
// immediate text row, ignoring empty editor leaves and citation markers.
function directText(block: Element) {
  const row = block.children[0];
  const leaves = Element.isElement(row) && row.type === YjsEditorKey.text ? row.children : block.children;
  let heading = '';

  for (const leaf of leaves) {
    if (!Text.isText(leaf) || leaf.reference || leaf.mention) continue;
    if (block.type !== BlockType.HeadingBlock) {
      if (/[\p{L}\p{N}]/u.test(leaf.text)) return true;
    } else {
      heading += leaf.text;
      if (heading.length > 128) return;
    }
  }

  return shortLabel(heading);
}

// Calendar imports prefill Notes with a localized label and one paragraph
// per attendee. The language may differ from the current user's locale.
function authoredNotes(children: Descendant[]) {
  const paragraph = (node: Descendant) => Element.isElement(node) && node.type === BlockType.Paragraph &&
    node.children.length === 1 ? Node.string(node).trim() : '';

  if (children.length < 2 || !/[:：]$/.test(paragraph(children[0]))) return children;
  let start = 1;

  while (start < children.length && /^(?:[^@]+ \([^\s@()]+@[^\s@()]+\)|[^\s@()]+@[^\s@()]+)$/.test(paragraph(children[start]))) {
    start++;
  }

  return start > 1 ? children.slice(start) : children;
}

interface Scope {
  section: 'page' | 'meeting' | 'notes' | 'transcript';
  wholeMeeting?: boolean;
  speakers?: ReturnType<typeof parseSpeakerInfoMap>;
  speaker?: { name?: string };
}

const containers = new Set<string>([
  BlockType.ColumnsBlock, BlockType.ColumnBlock, BlockType.SimpleTableBlock, BlockType.SimpleTableRowBlock,
  BlockType.TableBlock, BlockType.TableCell,
]);

/** Classify the open Slate document without resolving links, fetching content or submitting a prompt. */
export function chatStarters(blocks: readonly Descendant[], title = '', selection?: readonly string[]): ChatStarter[] {
  const selected = selection?.length ? new Set(selection) : undefined;
  const missing = new Set(selected);
  let task = false;
  let notes = false;
  let prose = false;
  let heading: string | undefined;
  let transcript = false;
  let hasSpeaker = false;
  let onlySpeaker: string | undefined;

  function visit(children: readonly Descendant[], scope: Scope) {
    let sectionHeading: string | undefined;

    for (const block of children) {
      if (!Element.isElement(block) || !block.type || block.type === YjsEditorKey.text) continue;
      const { type, blockId } = block;
      const included = !selected || scope.wholeMeeting || (!!blockId && selected.has(blockId));
      const data = block.data as Record<string, unknown> | undefined;

      if (type === BlockType.AIMeetingBlock) {
        if (isLiveMeeting(data)) continue;
        if (blockId) missing.delete(blockId);
        visit(block.children, {
          section: 'meeting', wholeMeeting: included, speakers: parseSpeakerInfoMap(data?.speaker_info_map),
        });
      } else if (scope.section === 'meeting') {
        if (type === BlockType.AIMeetingNotesBlock || type === BlockType.AIMeetingSummaryBlock) {
          const notes = type === BlockType.AIMeetingNotesBlock ? authoredNotes(block.children) : block.children;

          visit(notes, { ...scope, section: 'notes' });
        } else if (type === BlockType.AIMeetingTranscriptionBlock) {
          visit(block.children, { ...scope, section: 'transcript' });
        }
      } else if (scope.section === 'transcript' && type === BlockType.AIMeetingSpeakerBlock) {
        const rawId = data?.speaker_id ?? data?.speakerId;
        const id = typeof rawId === 'string' && rawId.trim();
        const info = id ? scope.speakers?.[id] ?? scope.speakers?.[getBaseSpeakerId(id)] : undefined;
        const speaker = id ? { name: shortLabel(info?.name) } : undefined;

        visit(block.children, { ...scope, speaker });
      } else if (containers.has(type)) {
        visit(block.children, scope);
      } else if (TEXT_BLOCK_TYPES.includes(type as BlockType)) {
        const text = included && directText(block);

        if (text && blockId) missing.delete(blockId);
        if (type === BlockType.HeadingBlock) {
          sectionHeading = typeof text === 'string' && text !== title.trim() ? text : undefined;
        } else if (text) {
          if (type === BlockType.TodoListBlock) {
            if (!data?.checked) task = true;
          } else if (scope.section === 'transcript') {
            const name = scope.speaker?.name;

            if (!transcript) onlySpeaker = name;
            else if (onlySpeaker !== name) onlySpeaker = undefined;
            transcript = true;
            hasSpeaker ||= !!scope.speaker;
          } else if (scope.section === 'notes') {
            notes = true;
          } else {
            prose = true;
            heading ??= sectionHeading;
          }
        }

        visit(block.children, scope);
      }
    }
  }

  visit(blocks, { section: 'page' });
  if (missing.size) return [];
  const result: ChatStarter[] = [];

  if (task) result.push({ key: 'pageTodos' });
  if (onlySpeaker) result.push({ key: 'namedSpeakerSummary', name: onlySpeaker });
  else if (transcript) result.push({ key: hasSpeaker ? 'speakerSummary' : 'summarizeTranscript' });
  if (notes) result.push({ key: 'decisions' });
  if (prose) result.push(heading ? { key: 'sectionKeyPoints', heading } : { key: 'summarizePage' });
  return result.slice(0, 2);
}
