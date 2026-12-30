import { createEditor, Node } from 'slate';

import { withYjs } from '@/application/slate-yjs';
import { traverseBlock } from '@/application/slate-yjs/utils/convert';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { BlockType, CollabOrigin } from '@/application/types';

import { updateMeetingData } from '../ai-meeting.import';
import { createLiveTranscriptWriter } from '../ai-meeting.live-transcript';

import { meetingNote } from './meetingRecorderFixture';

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
