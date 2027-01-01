import type { MeetingTurn } from '@/application/integrations/meeting-transcription';
import type { YjsEditor } from '@/application/slate-yjs';
import {
  assertDocExists,
  createBlock,
  dataStringTOJson,
  getBlock,
  getChildrenArray,
  getText,
  updateBlockParent,
} from '@/application/slate-yjs/utils/yjs';
import { BlockType, YjsEditorKey } from '@/application/types';

import { readMeetingData, updateMeetingData } from './ai-meeting.import';
import { getSummaryLanguageCode } from './ai-meeting.summary-language';

// A socket can finalize a turn after navigation has unmounted Slate. Keep the
// original Yjs document and paragraph IDs so a late result can update in place.
export function createLiveTranscriptWriter(
  editor: YjsEditor,
  meetingId: string,
  transcriptId: string,
  identify: boolean
) {
  const root = editor.sharedRoot;
  const turns = new Map<number, { id: string; parentId: string; textId: string; text: string; speakerData?: string }>();
  let latestOrder = -1;

  return (text: string, order?: number, turn?: MeetingTurn) => {
    const current = readMeetingData(editor, meetingId);
    const transcript = getBlock(transcriptId, root);

    if (
      !current ||
      current.transcript_id ||
      current.transcription_type !== 'realtime' ||
      transcript?.get(YjsEditorKey.block_parent) !== meetingId
    )
      return false;
    const previous = order === undefined ? undefined : turns.get(order);
    const existing = previous && getBlock(previous.id, root);
    const speaker = previous && previous.parentId !== transcriptId ? getBlock(previous.parentId, root) : undefined;
    const content = existing && getText(existing.get(YjsEditorKey.block_external_id), root);

    const children = getChildrenArray(transcript.get(YjsEditorKey.block_children), root);
    let index = children.length;

    if (previous) {
      // A correction belongs only to the original, unedited plain-text turn.
      // In particular a paragraph moved to Notes may still have the same text.
      if (
        !existing ||
        !content ||
        existing.get(YjsEditorKey.block_type) !== BlockType.Paragraph ||
        existing.get(YjsEditorKey.block_parent) !== previous.parentId ||
        existing.get(YjsEditorKey.block_external_id) !== previous.textId
      ) return false;
      const delta = content.toDelta();

      if (delta.length !== 1 || delta[0].insert !== previous.text || delta[0].attributes) return false;
      const wrapped = previous.parentId !== transcriptId;

      if (wrapped) {
        if (
          speaker?.get(YjsEditorKey.block_type) !== BlockType.AIMeetingSpeakerBlock ||
          speaker.get(YjsEditorKey.block_parent) !== transcriptId ||
          !getChildrenArray(speaker.get(YjsEditorKey.block_children), root).toArray().includes(previous.id)
        ) return false;
      }

      index = children.toArray().indexOf(wrapped ? previous.parentId : previous.id);
      if (index < 0) return false;
    } else if (order !== undefined && order < latestOrder) {
      // A turn whose first update was blank has no paragraph to correct.
      // Anchor its first words to the next surviving turn in this recording.
      const later = new Set<string>();

      for (const [position, entry] of turns) {
        if (position > order) later.add(entry.parentId === transcriptId ? entry.id : entry.parentId);
      }

      const next = children.toArray().findIndex((id) => later.has(id));

      if (next >= 0) index = next;
    }

    assertDocExists(root).transact(() => {
      const paragraph = existing ?? createBlock(root, { ty: BlockType.Paragraph, data: {} });
      const id = paragraph.get(YjsEditorKey.block_id);
      const value = content ?? getText(paragraph.get(YjsEditorKey.block_external_id), root);

      if (value.toString() !== text) {
        value.delete(0, value.length);
        value.insert(0, text);
      }

      let speakerData = previous?.speakerData;

      // Stop can flush a draft before the provider settles its speaker and times.
      // Only correct metadata we wrote ourselves, preserving manual reassignments.
      if (speaker && turn && speakerData && speaker.get(YjsEditorKey.block_data) === speakerData) {
        const next = JSON.stringify({
          ...dataStringTOJson(speakerData),
          ...(turn.speaker && { speaker_id: turn.speaker }),
          ...(turn.start !== undefined && { timestamp: turn.start }),
          ...(turn.end !== undefined && { end_timestamp: turn.end }),
        });

        if (next !== speakerData) speaker.set(YjsEditorKey.block_data, next);
        speakerData = next;
      } else if (identify && turn?.speaker && !speaker) {
        const wrapper = createBlock(root, {
          ty: BlockType.AIMeetingSpeakerBlock,
          data: { speaker_id: turn.speaker, timestamp: turn.start, end_timestamp: turn.end },
        });

        speakerData = wrapper.get(YjsEditorKey.block_data);
        if (existing) children.delete(index);
        updateBlockParent(root, wrapper, transcript, index);
        updateBlockParent(root, paragraph, wrapper, 0);
      } else if (!existing) {
        updateBlockParent(root, paragraph, transcript, index);
      }

      if (order !== undefined) {
        latestOrder = Math.max(latestOrder, order);
        turns.set(order, {
          id,
          parentId: paragraph.get(YjsEditorKey.block_parent),
          textId: paragraph.get(YjsEditorKey.block_external_id),
          text,
          speakerData,
        });
      }

      const language = current.transcript_language === 'auto' ? turn?.language : undefined;

      if (current.show_notes_directly || language || current.recording_state === 'idle') {
        updateMeetingData(editor, meetingId, {
          show_notes_directly: false,
          ...(current.recording_state === 'idle' && { recording_state: 'recorded' }),
          ...(language && { transcript_language: language }),
          ...(language &&
            !current.summary_language && {
              summary_language: getSummaryLanguageCode(language),
              summary_language_explicit: false,
            }),
        });
      }
    });
    return true;
  };
}
