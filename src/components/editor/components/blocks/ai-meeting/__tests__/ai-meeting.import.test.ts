import { Element, Node } from 'slate';
import * as Y from 'yjs';

import { YjsEditor } from '@/application/slate-yjs';
import { traverseBlock } from '@/application/slate-yjs/utils/convert';
import { createBlock, dataStringTOJson, deleteBlock, getBlock, getChildrenArray, getText, initializeDocumentStructure, updateBlockParent } from '@/application/slate-yjs/utils/yjs';
import { BlockType, YjsEditorKey, YSharedRoot } from '@/application/types';

import { applyAudioTranscript, initializeMeetingSections, updateMeetingData } from '../ai-meeting.import';
import { createLiveTranscriptWriter } from '../ai-meeting.live-transcript';
import { editMeetingSpeaker } from '../ai-meeting.speaker-edit';
import { buildSpeakerInferenceTranscript } from '../ai-meeting.speaker-inference';
import { buildTranscriptCopyText } from '../ai-meeting.utils';


function fixture(data = {}) {
  const doc = new Y.Doc();

  initializeDocumentStructure(doc, false, 'document');
  const sharedRoot = doc.getMap(YjsEditorKey.data_section) as YSharedRoot;
  const document = sharedRoot.get(YjsEditorKey.document);
  const page = getBlock(document.get(YjsEditorKey.page_id), sharedRoot);
  const meeting = createBlock(sharedRoot, { ty: BlockType.AIMeetingBlock, data });

  updateBlockParent(sharedRoot, meeting, page, 0);
  const blockId = meeting.get(YjsEditorKey.block_id);
  const editor = { sharedRoot } as YjsEditor;

  initializeMeetingSections(editor, blockId);
  const sectionIds = getChildrenArray(meeting.get(YjsEditorKey.block_children), sharedRoot).toArray();

  return { doc, editor, sharedRoot, blockId, notesId: sectionIds[1], transcriptId: sectionIds[2], meeting };
}

describe('Flutter transcript document persistence', () => {
  it('keeps unlabelled turns in order when copying and inferring speakers in a mixed transcript', () => {
    const { editor, sharedRoot, blockId, transcriptId } = fixture({ transcription_type: 'realtime' });
    const write = createLiveTranscriptWriter(editor, blockId, transcriptId, true);

    write('Approve the launch.', 0);
    write('I will announce it.', 1, { speaker: 'A' });
    write('Thank you.', 2);
    const transcript = traverseBlock(transcriptId, sharedRoot)!;
    const resolve = (id?: string) => `Speaker ${id}`;
    const expected = 'Approve the launch.\nSpeaker A: I will announce it.\nThank you.';

    expect(buildTranscriptCopyText(transcript, resolve)).toBe(expected);
    expect(buildSpeakerInferenceTranscript(transcript, resolve)).toBe(expected);
  });

  it.each(['moved', 'formatted', 'moved speaker'])('ignores a final correction after a collaborator %s the provisional turn', (edit) => {
    const { editor, sharedRoot, blockId, notesId, transcriptId } = fixture({ transcription_type: 'realtime' });
    const write = createLiveTranscriptWriter(editor, blockId, transcriptId, true);

    write('Plan', 0, edit === 'moved speaker' ? { speaker: 'A' } : undefined);
    const transcript = getBlock(transcriptId, sharedRoot);
    const children = getChildrenArray(transcript.get(YjsEditorKey.block_children), sharedRoot);
    const first = getBlock(children.get(0), sharedRoot);

    if (edit === 'formatted') {
      getText(first.get(YjsEditorKey.block_external_id), sharedRoot).format(0, 4, { bold: true });
    } else {
      children.delete(0);
      updateBlockParent(sharedRoot, first, getBlock(notesId, sharedRoot), 0);
    }

    const before = traverseBlock(blockId, sharedRoot);

    expect(write('Plan approved', 0, { speaker: 'A' })).toBe(false);
    expect(traverseBlock(blockId, sharedRoot)).toEqual(before);
  });

  it('puts a late first result before later turns from the same recording', () => {
    const { editor, sharedRoot, blockId, transcriptId } = fixture({ transcription_type: 'realtime' });
    const earlier = createLiveTranscriptWriter(editor, blockId, transcriptId, false);
    const write = createLiveTranscriptWriter(editor, blockId, transcriptId, true);

    earlier('Earlier recording.', 5);
    write('Third.', 2);
    write('Second.', 1, { speaker: 'B' });
    write('First.', 0);
    const transcript = traverseBlock(transcriptId, sharedRoot)!;

    expect(transcript.children.map(Node.string)).toEqual(['Earlier recording.', 'First.', 'Second.', 'Third.']);
  });

  it('updates an unedited turn inside its original speaker without duplicating the wrapper', () => {
    const { editor, sharedRoot, blockId, transcriptId } = fixture({ transcription_type: 'realtime' });
    const write = createLiveTranscriptWriter(editor, blockId, transcriptId, true);

    write('Plan', 0, { speaker: 'A' });
    const first = traverseBlock(transcriptId, sharedRoot)!.children[0] as Element;

    expect(write('Plan approved', 0, { speaker: 'A' })).toBe(true);
    const transcript = traverseBlock(transcriptId, sharedRoot)!;

    expect(Node.string(transcript)).toBe('Plan approved');
    expect(transcript.children).toMatchObject([{ blockId: first.blockId, children: [{ type: BlockType.Paragraph }] }]);
  });

  it('adds a late speaker label and final words to the same provisional paragraph', () => {
    const { editor, sharedRoot, blockId, meeting, transcriptId } = fixture({
      transcription_type: 'realtime',
      recording_state: 'recording',
      transcript_language: 'auto',
      show_notes_directly: true,
    });
    const write = createLiveTranscriptWriter(editor, blockId, transcriptId, true);

    expect(write('Friday', 3)).toBe(true);
    const first = traverseBlock(transcriptId, sharedRoot)!.children[0] as Element;

    updateMeetingData(editor, blockId, { recording_state: 'recorded' });
    expect(write('Friday launch', 3, { speaker: 'A', start: 2, end: 4, language: 'yue' })).toBe(true);
    const transcript = traverseBlock(transcriptId, sharedRoot)!;

    expect(transcript.children).toHaveLength(1);
    expect(transcript.children[0]).toMatchObject({
      type: BlockType.AIMeetingSpeakerBlock,
      data: { speaker_id: 'A', timestamp: 2, end_timestamp: 4 },
      children: [expect.objectContaining({ blockId: first.blockId })],
    });
    expect(Node.string(transcript)).toBe('Friday launch');
    expect(dataStringTOJson(meeting.get(YjsEditorKey.block_data))).toMatchObject({
      show_notes_directly: false,
      transcript_language: 'yue',
      summary_language: 'zh-TW',
      summary_language_explicit: false,
    });
  });

  it('saves a first result received after stop and preserves opt-out and concurrent edits', () => {
    const { editor, sharedRoot, blockId, meeting, transcriptId } = fixture({
      transcription_type: 'realtime',
      recording_state: 'idle',
      summary_language: 'de',
      transcript_language: 'auto',
    });
    const write = createLiveTranscriptWriter(editor, blockId, transcriptId, false);

    expect(write('Approved', 1, { speaker: 'B', language: 'ko' })).toBe(true);
    const first = traverseBlock(transcriptId, sharedRoot)!.children[0] as Element;

    expect(first.type).toBe(BlockType.Paragraph);
    expect(dataStringTOJson(meeting.get(YjsEditorKey.block_data))).toMatchObject({
      recording_state: 'recorded',
      transcript_language: 'ko',
      summary_language: 'de',
    });
    getText(getBlock(first.blockId!, sharedRoot).get(YjsEditorKey.block_external_id), sharedRoot).insert(0, 'Manually ');
    expect(write('Final text', 1)).toBe(false);
    expect(Node.string(traverseBlock(transcriptId, sharedRoot)!)).toBe('Manually Approved');
  });

  it('updates one turn or the base speaker in Desktop format without changing transcript IDs', () => {
    const { editor, blockId, sharedRoot, transcriptId, meeting } = fixture({ speaker_info_map: '{"A":{"name":"Old"}}' });

    applyAudioTranscript(editor, blockId, transcriptId, {
      id: 'job',
      text: 'One. Two.',
      segments: [
        { text: 'One.', speaker: 'A', start: 1, end: 2 },
        { text: 'Two.', speaker: 'A', start: 3, end: 4 },
      ],
    });
    const ids = getChildrenArray(getBlock(transcriptId, sharedRoot).get(YjsEditorKey.block_children), sharedRoot);
    const [first, second] = ids.toArray();
    const map = () => JSON.parse(JSON.parse(meeting.get(YjsEditorKey.block_data)).speaker_info_map);

    expect(editMeetingSpeaker(editor, blockId, first, 'A', { name: 'First' }, false)).toBe(true);
    const unique = JSON.parse(getBlock(first, sharedRoot).get(YjsEditorKey.block_data)).speaker_id;

    expect(unique).toMatch(/^A_/);
    expect(map()[unique].name).toBe('First');
    expect(editMeetingSpeaker(editor, blockId, first, 'A', { name: 'Stale' }, true)).toBe(false);
    expect(editMeetingSpeaker(editor, blockId, second, 'A', { name: 'Everyone' }, true)).toBe(true);
    expect(map()).toEqual({ A: { name: 'Everyone' }, [unique]: { name: 'First' } });
    expect(editMeetingSpeaker(editor, blockId, first, unique, { name: 'New' }, true)).toBe(true);
    expect(map()).toEqual({ A: { name: 'New' } });
    expect(ids.toArray()).toEqual([first, second]);
    expect(JSON.parse(getBlock(first, sharedRoot).get(YjsEditorKey.block_data))).toMatchObject({
      speaker_id: 'A',
      timestamp: 1,
    });
  });

  it('creates sections shaped like Flutter: only Notes starts with an empty paragraph', () => {
    const { editor, blockId, sharedRoot } = fixture();
    const before = traverseBlock(blockId, sharedRoot);
    const sections = before!.children.filter(Element.isElement);

    expect(sections.map((section) => section.type)).toEqual([
      BlockType.AIMeetingSummaryBlock, BlockType.AIMeetingNotesBlock, BlockType.AIMeetingTranscriptionBlock,
    ]);
    // Flutter shows Summary once its section has any child block, so it starts without one.
    expect(sections.map((section) => section.children.filter((child) => Element.isElement(child) && child.blockId).length)).toEqual([0, 1, 0]);
    initializeMeetingSections(editor, blockId);
    expect(traverseBlock(blockId, sharedRoot)).toEqual(before);
  });

  it.each([
    [[0]], [[1]], [[2]], [[0, 1]], [[0, 2]], [[1, 2]], [[0, 1, 2]],
  ])('repairs missing sections %j without changing existing content or source IDs', (missing) => {
    const { editor, blockId, sharedRoot, transcriptId, meeting } = fixture({ title: 'Imported video' });

    applyAudioTranscript(editor, blockId, transcriptId, { id: 'job', text: 'Keep this transcript', segments: [] });
    const sections = traverseBlock(blockId, sharedRoot)!.children;

    missing.forEach((index) => deleteBlock(sharedRoot, (sections[index] as { blockId: string }).blockId));
    const preserved = traverseBlock(blockId, sharedRoot)!.children.filter(Element.isElement);
    const beforeData = meeting.get(YjsEditorKey.block_data);

    initializeMeetingSections(editor, blockId);
    const restored = traverseBlock(blockId, sharedRoot)!;

    expect(restored.children.map((section) => 'type' in section && section.type)).toEqual([
      BlockType.AIMeetingSummaryBlock, BlockType.AIMeetingNotesBlock, BlockType.AIMeetingTranscriptionBlock,
    ]);
    preserved.forEach((section) => expect(restored.children).toContainEqual(section));
    expect(meeting.get(YjsEditorKey.block_data)).toBe(beforeData);
    initializeMeetingSections(editor, blockId);
    expect(traverseBlock(blockId, sharedRoot)).toEqual(restored);
  });

  it.each(['zh-TW', 'zh-Hant', 'zh-HK', 'zh_Hant_TW'])('preserves the %s script for summaries while selecting Chinese', (language) => {
    const { editor, blockId, transcriptId, meeting } = fixture({});

    applyAudioTranscript(editor, blockId, transcriptId, { id: 'job', text: '音訊', language, segments: [] });
    expect(dataStringTOJson(meeting.get(YjsEditorKey.block_data))).toMatchObject({
      transcript_language: 'zh', summary_language: 'zh-TW', summary_language_explicit: false,
    });
  });

  it('persists speakers, timestamps, language, job and meeting lifecycle metadata', () => {
    const { editor, blockId, transcriptId, sharedRoot, meeting } = fixture({ meeting_source: 'google_calendar', title: 'Custom title' });

    expect(applyAudioTranscript(editor, blockId, transcriptId, {
      id: 'job', text: 'Hi', language: 'fr', segments: [{ text: 'Hi', speaker: 'A', start: 1.2, end: 3.5 }],
    })).toBe(true);
    expect(dataStringTOJson(meeting.get(YjsEditorKey.block_data))).toMatchObject({
      title: 'Custom title', meeting_source: 'google_calendar', transcript_id: 'job', transcript_language: 'fr',
      summary_language: 'fr', recording_state: 'recorded', show_notes_directly: false,
    });
    const node = traverseBlock(transcriptId, sharedRoot);

    expect(node?.children[0]).toMatchObject({ type: BlockType.AIMeetingSpeakerBlock, data: { speaker_id: 'A', timestamp: 1.2, end_timestamp: 3.5 } });
    expect(JSON.stringify(node)).toContain('Hi');
  });

  it('replaces old transcript children without duplicates and keeps Notes/Summary intact', () => {
    const { editor, blockId, transcriptId, sharedRoot } = fixture();
    const first = { id: 'first', text: 'Old transcript', segments: [] };

    applyAudioTranscript(editor, blockId, transcriptId, first);
    const before = traverseBlock(blockId, sharedRoot);

    applyAudioTranscript(editor, blockId, transcriptId, { id: 'second', text: 'New transcript\n\nNext paragraph', segments: [] });
    const after = traverseBlock(blockId, sharedRoot);

    expect(after?.children.slice(0, 2)).toEqual(before?.children.slice(0, 2));
    expect(JSON.stringify(after)).not.toContain('Old transcript');
    expect(JSON.stringify(after)).toContain('New transcript');
    expect(traverseBlock(transcriptId, sharedRoot)?.children).toHaveLength(2);
  });

  it('preserves the user’s chosen summary language', () => {
    const { editor, blockId, transcriptId, meeting } = fixture({ summary_language: 'de' });

    applyAudioTranscript(editor, blockId, transcriptId, { id: 'job', text: 'Text', language: 'es', segments: [] });
    expect(dataStringTOJson(meeting.get(YjsEditorKey.block_data))).toMatchObject({ summary_language: 'de', transcript_language: 'es' });
  });

  it('preserves unknown saved transcript language when no supported language is detected', () => {
    const { editor, blockId, transcriptId, meeting } = fixture({ transcript_language: 'zh' });

    applyAudioTranscript(editor, blockId, transcriptId, { id: 'job', text: 'Text', segments: [] });
    expect(dataStringTOJson(meeting.get(YjsEditorKey.block_data))).toMatchObject({ transcript_language: 'zh' });
  });

  it('does not recreate a deleted meeting or transcript after a late response', () => {
    const { editor, blockId, transcriptId, sharedRoot } = fixture();

    deleteBlock(sharedRoot, blockId);
    expect(applyAudioTranscript(editor, blockId, transcriptId, { id: 'job', text: 'Text', segments: [] })).toBe(false);
    expect(() => updateMeetingData(editor, blockId, { title: 'Late' })).not.toThrow();
  });

  it('survives serialization and page reopening with metadata and transcript content intact', () => {
    const { doc, editor, blockId, transcriptId, sharedRoot } = fixture({ title: 'Recording', transcription_type: 'audioFile' });

    applyAudioTranscript(editor, blockId, transcriptId, { id: 'job', text: 'Persisted words', segments: [] });
    const reopened = new Y.Doc();

    Y.applyUpdate(reopened, Y.encodeStateAsUpdate(doc));
    const restored = reopened.getMap(YjsEditorKey.data_section) as YSharedRoot;

    expect(traverseBlock(blockId, restored)).toEqual(traverseBlock(blockId, sharedRoot));
  });
});
