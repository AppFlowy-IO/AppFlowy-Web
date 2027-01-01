import { createEditor, Node } from 'slate';

import { withYjs } from '@/application/slate-yjs';
import { traverseBlock } from '@/application/slate-yjs/utils/convert';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { getBlock, getChildrenArray } from '@/application/slate-yjs/utils/yjs';
import { BlockType, CollabOrigin, YjsEditorKey } from '@/application/types';

import { updateMeetingData } from '../ai-meeting.import';
import { createLiveTranscriptWriter } from '../ai-meeting.live-transcript';
import { editMeetingSpeaker } from '../ai-meeting.speaker-edit';

import { meetingNote } from './meetingRecorderFixture';

it.each([false, true])('finalizes the original speaker block while respecting manual edits (%s)', (edited) => {
  const { doc, note, target } = meetingNote();
  const { editor, transcriptId } = note;
  const root = editor.sharedRoot;
  const write = createLiveTranscriptWriter(editor, target.blockId, transcriptId, true);

  updateMeetingData(editor, target.blockId, { transcription_type: 'realtime', recording_state: 'recording' });
  write('Plan', 0, { speaker: 'A', start: 2, end: 3 });
  const children = getChildrenArray(getBlock(transcriptId, root).get(YjsEditorKey.block_children), root);
  const speakerId = children.get(0);

  if (edited) expect(editMeetingSpeaker(editor, target.blockId, speakerId, 'A', { name: 'Ada' }, false)).toBe(true);
  write('Plan approved.', 0, { speaker: 'B', start: 1, end: 5 });
  expect(children.toArray()).toEqual([speakerId]);
  const speaker = traverseBlock(speakerId, root)!;

  expect(Node.string(speaker)).toBe('Plan approved.');
  expect(speaker.data).toMatchObject(edited
    ? { speaker_id: `A_${speakerId}` }
    : { speaker_id: 'B', timestamp: 1, end_timestamp: 5 });
  doc.destroy();
});

it.each(['Plan', 'Plan approved.'])('projects a late speaker label around the live paragraph (%s)', (finalText) => {
  const { doc, note, target } = meetingNote();
  const editor = withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local });
  const transcript = () => findSlateEntryByBlockId(editor, note.transcriptId)![0];

  updateMeetingData(editor, target.blockId, { transcription_type: 'realtime', recording_state: 'recording' });
  editor.connect();
  try {
    const write = createLiveTranscriptWriter(editor, target.blockId, note.transcriptId, true);

    // An unrelated plain paragraph must stay outside both speaker blocks.
    write('Closing remarks.', 2);
    write('Plan', 0);
    write(finalText, 0, { speaker: 'A' });
    write('Next topic.', 1, { speaker: 'B' });

    expect(transcript().children.map(Node.string)).toEqual([finalText, 'Next topic.', 'Closing remarks.']);
    expect(transcript().children[0]).toMatchObject({ type: BlockType.AIMeetingSpeakerBlock, data: { speaker_id: 'A' } });
    expect(transcript()).toEqual(traverseBlock(note.transcriptId, editor.sharedRoot));
  } finally {
    editor.disconnect();
    doc.destroy();
  }
});
