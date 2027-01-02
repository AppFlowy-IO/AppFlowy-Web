import { Element, Node } from 'slate';

import { AudioTranscriptResult, detectedTranscriptLanguage } from '@/application/integrations/transcription-result';
import { YjsEditor } from '@/application/slate-yjs';
import { slateContentInsertToYData, traverseBlock } from '@/application/slate-yjs/utils/convert';
import {
  assertDocExists,
  createBlock,
  dataStringTOJson,
  deleteBlock,
  getBlock,
  getChildrenArray,
  updateBlockParent,
} from '@/application/slate-yjs/utils/yjs';
import { AIMeetingBlockData, BlockType, YjsEditorKey } from '@/application/types';

import { getSummaryLanguageCode } from './ai-meeting.summary-language';

export function isLiveMeeting(data?: AIMeetingBlockData) {
  return data?.recording_state === 'recording' || data?.recording_state === 'paused';
}

export function readMeetingData(editor: YjsEditor, blockId: string): AIMeetingBlockData | undefined {
  const block = getBlock(blockId, editor.sharedRoot);

  return block ? dataStringTOJson(block.get(YjsEditorKey.block_data)) as AIMeetingBlockData : undefined;
}

export function isMeetingTranscript(editor: YjsEditor, blockId: string, transcriptId: string) {
  const target = getBlock(transcriptId, editor.sharedRoot);

  return target?.get(YjsEditorKey.block_parent) === blockId &&
    target.get(YjsEditorKey.block_type) === BlockType.AIMeetingTranscriptionBlock;
}

// A peer can finish in Yjs before Slate updates hasTranscript. A completed
// live recording can have neither a provider ID nor a saved audio path.
export function hasEmptyTranscript(editor: YjsEditor, blockId: string, transcriptId: string) {
  if (!isMeetingTranscript(editor, blockId, transcriptId)) return false;
  const transcript = traverseBlock(transcriptId, editor.sharedRoot);

  return !!transcript && !Node.string(transcript).trim();
}

export function updateMeetingData(editor: YjsEditor, blockId: string, data: Partial<AIMeetingBlockData>) {
  const block = getBlock(blockId, editor.sharedRoot);

  if (!block) return;
  block.set(
    YjsEditorKey.block_data,
    JSON.stringify({ ...dataStringTOJson(block.get(YjsEditorKey.block_data)), ...data })
  );
}

export function initializeMeetingSections(editor: YjsEditor, blockId: string) {
  const block = getBlock(blockId, editor.sharedRoot);

  if (!block) return;
  const children = getChildrenArray(block.get(YjsEditorKey.block_children), editor.sharedRoot);

  const sectionTypes = [
    BlockType.AIMeetingSummaryBlock,
    BlockType.AIMeetingNotesBlock,
    BlockType.AIMeetingTranscriptionBlock,
  ];

  const doc = assertDocExists(editor.sharedRoot);

  doc.transact(() => {
    // Flutter also repairs partially populated blocks. Keep existing sections
    // and their source IDs intact when adding a missing Summary/Notes/Transcript.
    let insertIndex = 0;

    for (const type of sectionTypes) {
      const existingIndex = children.toArray().findIndex((id) => getBlock(id, editor.sharedRoot)?.get(YjsEditorKey.block_type) === type);

      if (existingIndex >= 0) {
        insertIndex = existingIndex + 1;
        continue;
      }

      // As in Flutter's aiMeetingNode(), only Notes starts with an empty paragraph. Flutter shows
      // Summary once its section has any child block, so a new Summary section stays childless.
      const section = createBlock(editor.sharedRoot, { ty: type, data: {} });

      updateBlockParent(editor.sharedRoot, section, block, insertIndex++);
      if (type === BlockType.AIMeetingNotesBlock) {
        const paragraph = { type: BlockType.Paragraph, data: {}, children: [{ type: YjsEditorKey.text, children: [{ text: '' }] }] };

        slateContentInsertToYData(section.get(YjsEditorKey.block_id), 0, [paragraph] as unknown as Element[], doc);
      }
    }
  });
}

export function applyAudioTranscript(
  editor: YjsEditor,
  blockId: string,
  transcriptBlockId: string,
  result: AudioTranscriptResult
) {
  const meeting = getBlock(blockId, editor.sharedRoot);
  const transcript = getBlock(transcriptBlockId, editor.sharedRoot);

  // The block may have been deleted while its network request was pending.
  if (!meeting || !transcript) return false;
  const children = getChildrenArray(transcript.get(YjsEditorKey.block_children), editor.sharedRoot);
  const paragraph = (text: string) => ({
    type: BlockType.Paragraph,
    data: {},
    children: [{ type: YjsEditorKey.text, children: [{ text }] }],
  });
  const currentData = readMeetingData(editor, blockId);

  if (!currentData || isLiveMeeting(currentData)) return false;
  const nodes = result.segments.length
    ? result.segments.map((segment) => {
        // Caption segments have no speaker but keep their timestamps for links.
        if (currentData.speaker_labels === false && segment.speaker) return paragraph(segment.text);
        return {
          type: BlockType.AIMeetingSpeakerBlock,
          data: { speaker_id: segment.speaker, timestamp: segment.start, end_timestamp: segment.end },
          children: [paragraph(segment.text)],
        };
      })
    : result.text
        .split(/\n\s*\n/)
        .filter(Boolean)
        .map(paragraph);
  const language = detectedTranscriptLanguage(result.language);
  const doc = assertDocExists(editor.sharedRoot);

  doc.transact(() => {
    children.toArray().forEach((id) => deleteBlock(editor.sharedRoot, id));
    slateContentInsertToYData(transcriptBlockId, 0, nodes as unknown as Element[], doc);
    updateMeetingData(editor, blockId, {
      transcript_id: result.id,
      transcript_writer_id: undefined,
      ...(language ? { transcript_language: language } : {}),
      ...(!currentData.summary_language && language
        ? { summary_language: getSummaryLanguageCode(result.language), summary_language_explicit: false }
        : {}),
      recording_state: 'recorded',
      show_notes_directly: false,
      last_modified: new Date().toISOString(),
    });
  });
  return true;
}
