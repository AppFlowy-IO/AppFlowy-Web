const paragraph = (text = '') => ({ type: 'paragraph', data: {}, children: [{ type: 'text', children: [{ text }] }] });
// The fixture seeds a lone text child as a section without child blocks, as Flutter creates them.
const withoutChildBlocks = [{ type: 'text', children: [{ text: '' }] }];

export function desktopMeeting({
  summary,
  notes = [''],
  transcript,
}: {
  summary?: string;
  notes?: string[];
  transcript?: string;
}) {
  return {
    type: 'ai_meeting',
    data: {
      title: 'Weekly sync',
      show_notes_directly: true,
      selected_tab_index: 0,
      recording_state: transcript ? 'recorded' : 'idle',
    },
    children: [
      { type: 'ai_meeting_summary', data: {}, children: summary ? [paragraph(summary)] : withoutChildBlocks },
      { type: 'ai_meeting_notes', data: {}, children: notes.map(paragraph) },
      {
        type: 'ai_meeting_transcription',
        data: {},
        children: transcript
          ? [{ type: 'ai_meeting_speaker', data: { speaker_id: 'A', timestamp: 0 }, children: [paragraph(transcript)] }]
          : withoutChildBlocks,
      },
    ],
  };
}
