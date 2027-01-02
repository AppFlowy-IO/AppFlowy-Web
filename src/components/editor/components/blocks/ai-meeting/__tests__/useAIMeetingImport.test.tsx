import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

import translations from '@/@types/translations/en.json';
import { AudioTranscriptionError, readMediaDuration } from '@/application/integrations/transcription-media';
import { acquireTranscription, releaseTranscription } from '@/application/integrations/transcription-session';
import { YoutubeCaptionTranscript } from '@/application/integrations/youtube-url';
import * as api from '@/application/services/js-services/http/meeting-api';
import { YjsEditor } from '@/application/slate-yjs';
import { traverseBlock } from '@/application/slate-yjs/utils/convert';
import { createBlock, dataStringTOJson, getBlock, getChildrenArray, getText, initializeDocumentStructure, updateBlockParent } from '@/application/slate-yjs/utils/yjs';
import { AIMeetingBlockData, BlockType, Role, SubscriptionInterval, SubscriptionPlan, WorkspaceUsageAndLimit, YjsEditorKey, YSharedRoot } from '@/application/types';
import { AuthInternalContext, AuthInternalContextType } from '@/components/app/contexts/AuthInternalContext';

import { applyAudioTranscript, initializeMeetingSections, updateMeetingData } from '../ai-meeting.import';
import { useAIMeetingImport } from '../useAIMeetingImport';

const mockT = (key: string) => {
  const value = key.split('.').reduce<unknown>((current, part) => (current as Record<string, unknown>)?.[part], translations);

  return typeof value === 'string' ? value : key;
};

let mockEditor: YjsEditor;
let mockWorkspaceId: string;
let mockHosted: boolean;
const mockStates = new Map<number, { metadata: string }>();
const mockAwareness = { clientID: 7, getStates: () => mockStates, on: jest.fn(), off: jest.fn() };
const mockSubscriptions = jest.fn();
const mocked = jest.mocked(api);
let sequence = 0;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }));
jest.mock('slate-react', () => ({ useSlateStatic: () => mockEditor }));
jest.mock('@/components/editor/EditorContext', () => ({ useEditorContext: () => ({ workspaceId: mockWorkspaceId, getSubscriptions: mockSubscriptions, awareness: mockAwareness }) }));
jest.mock('@/components/app/hooks/useServerInfo', () => ({
  useIsOfficialHosted: () => mockHosted,
  useServerHostingMode: () => mockHosted ? 'cloud' : 'self-hosted',
  useServerInfoState: () => ({ status: 'available' }),
}));
jest.mock('@/application/services/js-services/http/meeting-api', () => ({
  getMeetingUsage: jest.fn(), uploadMeetingAudio: jest.fn(), submitMeetingTranscript: jest.fn(),
  getMeetingTranscript: jest.fn(), getMeetingParagraphs: jest.fn(), deleteMeetingTranscript: jest.fn(),
}));
jest.mock('@/application/integrations/transcription-media', () => ({
  ...jest.requireActual('@/application/integrations/transcription-media'), readMediaDuration: jest.fn(),
}));
jest.mock('@/utils/log', () => ({ Log: { debug: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const usage = (used = 0) => ({ ai_transcription_seconds: used, ai_transcription_seconds_limit: 1000, single_upload_limit: 25 * 1024 * 1024 } as WorkspaceUsageAndLimit);
const file = () => new File(['recording'], 'Weekly_sync_123.mp4');
const subscriptions = (plan: SubscriptionPlan) => [{ plan, price_cents: 0, currency: 'USD', recurring_interval: SubscriptionInterval.Month }];

function fixture(data: AIMeetingBlockData = {}, initialOptions = {}, role = Role.Owner, workspaceId = mockWorkspaceId) {
  const auth = { userWorkspaceInfo: { selectedWorkspace: { id: workspaceId, role } } } as AuthInternalContextType;
  const doc = new Y.Doc();

  initializeDocumentStructure(doc, false, 'document');
  const sharedRoot = doc.getMap(YjsEditorKey.data_section) as YSharedRoot;
  const meeting = createBlock(sharedRoot, { ty: BlockType.AIMeetingBlock, data });

  updateBlockParent(sharedRoot, meeting, getBlock(sharedRoot.get(YjsEditorKey.document).get(YjsEditorKey.page_id), sharedRoot), 0);
  mockEditor = { sharedRoot } as YjsEditor;
  const blockId = meeting.get(YjsEditorKey.block_id);

  initializeMeetingSections(mockEditor, blockId);
  const transcriptBlockId = getChildrenArray(meeting.get(YjsEditorKey.block_children), sharedRoot).toArray()[2];
  const onFinished = jest.fn();
  const props = { readOnly: false, enabled: true, hasTranscript: false, ...initialOptions };
  const readData = () => dataStringTOJson(meeting.get(YjsEditorKey.block_data)) as AIMeetingBlockData;
  const hook = renderHook((options = props) => {
    const current = readData();

    return useAIMeetingImport({
      blockId, data: current, transcriptBlockId, onFinished, ...options,
      isEmptyMeeting: !current.transcript_id && !options.hasTranscript,
    });
  }, {
    initialProps: props,
    wrapper: ({ children }) => <AuthInternalContext.Provider value={auth}>{children}</AuthInternalContext.Provider>,
  });

  return { ...hook, doc, blockId, onFinished, meeting, transcriptBlockId, readData };
}

beforeEach(() => {
  jest.clearAllMocks();
  Object.values(mocked).forEach((mock) => { if (jest.isMockFunction(mock)) mock.mockReset(); });
  mockSubscriptions.mockReset();
  jest.mocked(readMediaDuration).mockReset();
  localStorage.clear();
  mockStates.clear();
  mockWorkspaceId = `workspace-${++sequence}`;
  mockHosted = true;
  mockSubscriptions.mockResolvedValue([]);
  mocked.getMeetingUsage.mockResolvedValue(usage());
  mocked.uploadMeetingAudio.mockResolvedValue('https://cdn.example.com/file');
  mocked.submitMeetingTranscript.mockResolvedValue({ id: 'job', status: 'queued' });
  mocked.getMeetingTranscript.mockResolvedValue({ id: 'job', status: 'completed', text: 'Transcript text' });
  mocked.getMeetingParagraphs.mockResolvedValue({ paragraphs: [] });
  mocked.deleteMeetingTranscript.mockResolvedValue(undefined);
  jest.mocked(readMediaDuration).mockResolvedValue(90);
});
afterEach(cleanup);

const captions: YoutubeCaptionTranscript = {
  videoId: 'W2zbKF5z1cs', title: 'YouTube captions', language: 'en', isAutoGenerated: true,
  segments: [
    { text: 'Welcome to the meeting.', start: 1.25, end: 4.5 },
    { text: 'Today we review progress.', start: 5, end: 9 },
  ],
};

describe('YouTube caption persistence', () => {
  it.each([
    ['ja', 'ja'], ['ko', 'ko'], ['zh', 'zh-CN'], ['zh-Hant', 'zh-TW'], ['yue-HK', 'zh-TW'], ['pt-BR', 'pt'],
  ])('uses caption language %s for summary language %s', (language, expected) => {
    const { result, readData } = fixture();

    act(() => { result.current.importCaptions({ ...captions, language }); });
    expect(readData().transcript_language).toBe(language);
    expect(readData().summary_language).toBe(expected);
  });

  it('keeps an explicitly selected summary language', () => {
    const { result, readData } = fixture({ summary_language: 'fr' });

    act(() => { result.current.importCaptions({ ...captions, language: 'ja' }); });
    expect(readData().summary_language).toBe('fr');
  });

  it('saves caption text and timestamps, then starts summary without an audio upload or transcription job', async () => {
    const { result, doc, readData, transcriptBlockId, onFinished, rerender } = fixture();

    await waitFor(() => expect(result.current.usage).toEqual(usage()));
    act(() => { result.current.importCaptions(captions); });
    expect(readData()).toMatchObject({
      title: captions.title, transcription_type: 'urlSource', transcript_id: '', audio_file_path: '',
      transcript_language: 'en', recording_state: 'recorded', selected_tab_index: 1,
      youtube_caption_source: { video_id: captions.videoId, language: 'en', is_auto_generated: true },
    });
    const transcript = traverseBlock(transcriptBlockId, mockEditor.sharedRoot);

    expect(transcript?.children).toMatchObject([
      { type: BlockType.AIMeetingSpeakerBlock, data: { speaker_id: '', timestamp: 1.25, end_timestamp: 4.5 } },
      { type: BlockType.AIMeetingSpeakerBlock, data: { speaker_id: '', timestamp: 5, end_timestamp: 9 } },
    ]);
    expect(JSON.stringify(transcript)).toContain('Welcome to the meeting.');
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(mocked.uploadMeetingAudio).not.toHaveBeenCalled();
    expect(mocked.submitMeetingTranscript).not.toHaveBeenCalled();
    rerender({ readOnly: false, enabled: true, hasTranscript: true });
    expect(mocked.getMeetingTranscript).not.toHaveBeenCalled();
    const reopened = new Y.Doc();

    Y.applyUpdate(reopened, Y.encodeStateAsUpdate(doc));
    expect(traverseBlock(transcriptBlockId, reopened.getMap(YjsEditorKey.data_section) as YSharedRoot)).toEqual(transcript);
    reopened.destroy();
  });

  it('imports captions despite exhausted transcription minutes and preserves the custom title', async () => {
    mocked.getMeetingUsage.mockResolvedValue(usage(1000));
    const { result, readData, onFinished } = fixture({ title: 'My notes' });

    await waitFor(() => expect(result.current.quotaExceeded).toBe(true));
    act(() => { result.current.importCaptions(captions); });
    expect(readData().title).toBe('My notes');
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(mocked.submitMeetingTranscript).not.toHaveBeenCalled();
  });

  it('preserves live collaborator content and its IDs if captions arrive after another import', () => {
    const { result, doc, blockId, transcriptBlockId, onFinished } = fixture();
    const remote = new Y.Doc();

    Y.applyUpdate(remote, Y.encodeStateAsUpdate(doc));
    const remoteEditor = { sharedRoot: remote.getMap(YjsEditorKey.data_section) as YSharedRoot } as YjsEditor;

    applyAudioTranscript(remoteEditor, blockId, transcriptBlockId, { id: '', text: 'Collaborator edits', segments: [] });
    act(() => { Y.applyUpdate(doc, Y.encodeStateAsUpdate(remote)); });
    const before = traverseBlock(transcriptBlockId, mockEditor.sharedRoot);

    act(() => { result.current.importCaptions(captions); });
    expect(traverseBlock(transcriptBlockId, mockEditor.sharedRoot)).toEqual(before);
    expect(onFinished).not.toHaveBeenCalled();
    remote.destroy();
  });

  it('does not overwrite a live transcription job or import after editing is disabled', () => {
    const { result, blockId, transcriptBlockId, onFinished, rerender } = fixture();

    act(() => {
      updateMeetingData(mockEditor, blockId, { transcript_id: 'new-job' });
      result.current.importCaptions(captions);
    });
    expect(JSON.stringify(traverseBlock(transcriptBlockId, mockEditor.sharedRoot))).not.toContain(captions.segments[0].text);
    act(() => { updateMeetingData(mockEditor, blockId, { transcript_id: '' }); });
    rerender({ readOnly: true, enabled: true, hasTranscript: false });
    act(() => { result.current.importCaptions(captions); });
    expect(onFinished).not.toHaveBeenCalled();
  });
});

describe('Flutter import state and editor integration', () => {
  it('initializes an editable empty block with automatic language and available actions', async () => {
    const { result } = fixture();

    await waitFor(() => expect(result.current.usage).toEqual(usage()));
    expect(result.current).toMatchObject({ stage: 'idle', available: true, language: 'auto', quotaExceeded: false });
  });

  it('updates the default file title, persists transcript content, and generates a summary after completion', async () => {
    const { result, readData, transcriptBlockId, onFinished } = fixture();

    await act(async () => { await result.current.importSource(file()); });
    await waitFor(() => expect(onFinished).toHaveBeenCalledTimes(1));
    expect(readData()).toMatchObject({ title: 'Weekly_sync', transcription_type: 'audioFile', transcript_id: 'job', audio_file_path: '', recording_state: 'recorded', selected_tab_index: 1 });
    expect(JSON.stringify(traverseBlock(transcriptBlockId, mockEditor.sharedRoot))).toContain('Transcript text');
    expect(result.current.stage).toBe('idle');
  });

  it.each(['recording', 'paused'])('rejects all imports if a collaborator is %s before the first transcript', async (recording_state) => {
    const { result, blockId, onFinished, readData } = fixture();
    const live = { recording_state, transcription_type: 'realtime', audio_file_path: 'existing.wav' };

    updateMeetingData(mockEditor, blockId, live);
    await act(async () => {
      await result.current.importSource(file());
      await result.current.importSource({ url: 'https://example.com/file.mp3' });
      result.current.importCaptions(captions);
    });

    expect(mocked.submitMeetingTranscript).not.toHaveBeenCalled();
    expect(mocked.uploadMeetingAudio).not.toHaveBeenCalled();
    expect(onFinished).not.toHaveBeenCalled();
    expect(readData()).toEqual(live);
  });

  it('protects a recording started while an upload request was in flight', async () => {
    const { result, blockId, onFinished, readData } = fixture();

    mocked.submitMeetingTranscript.mockImplementationOnce(async () => {
      updateMeetingData(mockEditor, blockId, { recording_state: 'recording', transcription_type: 'realtime' });
      return { id: 'stale', status: 'queued' };
    });
    await act(async () => { await result.current.importSource(file()); });

    expect(readData()).toMatchObject({ recording_state: 'recording', transcription_type: 'realtime' });
    expect(readData().transcript_id).toBeUndefined();
    expect(onFinished).not.toHaveBeenCalled();
  });

  it.each(['upload', 'submission'])('leaves Desktop audio intact when it arrives during %s', async (stage) => {
    const { result, blockId, onFinished, readData } = fixture({ transcript_id: '' });
    const desktop = { audio_file_path: '/desktop.wav', recording_state: 'recorded', transcription_type: 'audioFile' };

    if (stage === 'upload') {
      mocked.uploadMeetingAudio.mockImplementationOnce(async () => {
        updateMeetingData(mockEditor, blockId, desktop);
        return 'https://cdn.example.com/file';
      });
    } else {
      mocked.submitMeetingTranscript.mockImplementationOnce(async () => {
        updateMeetingData(mockEditor, blockId, desktop);
        return { id: 'stale', status: 'queued' };
      });
    }

    await act(async () => { await result.current.importSource(file()); });
    expect(readData()).toMatchObject({ ...desktop, transcript_id: '' });
    if (stage === 'upload') expect(mocked.submitMeetingTranscript).not.toHaveBeenCalled();
    expect(onFinished).not.toHaveBeenCalled();
  });

  it('keeps speaker opt-out through an upload retry and saves plain paragraphs', async () => {
    const { result, readData, transcriptBlockId } = fixture({ speaker_labels: false });

    mocked.uploadMeetingAudio.mockRejectedValueOnce(new Error('Offline'));
    mocked.getMeetingTranscript.mockResolvedValue({
      id: 'job', status: 'completed', text: 'Hello', language_code: 'ja-JP',
      words: [{ text: 'Hello', start: 100, end: 200 }],
    });
    await act(async () => { await result.current.importSource(file()); });
    await act(async () => { await result.current.retry(); });
    expect(mocked.submitMeetingTranscript).toHaveBeenCalledWith(
      mockWorkspaceId, expect.objectContaining({ speaker_labels: false }), 90, expect.any(AbortSignal)
    );
    expect(readData()).toMatchObject({ speaker_labels: false, transcript_language: 'ja' });
    const content = JSON.stringify(traverseBlock(transcriptBlockId, mockEditor.sharedRoot));

    expect(content).toContain('Hello');
    expect(content).not.toContain('ai_meeting_speaker');
  });

  it('keeps a rejected filename out of shared data and uses the accepted replacement', async () => {
    mocked.getMeetingUsage.mockResolvedValue({ ...usage(), single_upload_limit: 4 });
    const { result, readData } = fixture();

    await act(async () => { await result.current.importSource(file()); });
    expect(result.current.errorCode).toBe('fileTooLarge');
    expect(mocked.uploadMeetingAudio).not.toHaveBeenCalled();
    expect(readData().title).toBeUndefined();

    await act(async () => { await result.current.importSource(new File(['ok'], 'Harbor.mp3')); });
    expect(readData()).toMatchObject({ transcript_id: 'job', title: 'Harbor' });
  });

  it('keeps the original title until the pending upload is accepted on retry', async () => {
    mocked.uploadMeetingAudio.mockRejectedValueOnce(new Error('Offline'));
    const { result, readData } = fixture({ title: translations.document.aiMeeting.titleDefault });

    await act(async () => { await result.current.importSource(file()); });
    expect(readData().title).toBe(translations.document.aiMeeting.titleDefault);
    await act(async () => { await result.current.retry(); });
    expect(readData().title).toBe('Weekly_sync');
  });

  it('preserves a title a collaborator entered while submission was pending', async () => {
    const { result, readData, blockId } = fixture();

    mocked.submitMeetingTranscript.mockImplementationOnce(async () => {
      updateMeetingData(mockEditor, blockId, { title: 'Changed by collaborator' });
      return { id: 'job', status: 'queued' };
    });
    await act(async () => { await result.current.importSource(file()); });
    expect(readData()).toMatchObject({ title: 'Changed by collaborator', transcript_id: 'job' });
  });

  it('preserves custom titles', async () => {
    const { result, readData } = fixture({ title: 'Custom meeting title' });

    await act(async () => { await result.current.importSource(file()); });
    expect(readData().title).toBe('Custom meeting title');
  });

  it('persists a URL source type and avoids file upload', async () => {
    const { result, readData } = fixture();

    await act(async () => { await result.current.importSource({ url: 'https://example.com/meeting.mp3' }); });
    expect(readData().transcription_type).toBe('urlSource');
    expect(mocked.uploadMeetingAudio).not.toHaveBeenCalled();
  });

  it('shows a retryable upload error and clears it after successful retry', async () => {
    mocked.uploadMeetingAudio.mockRejectedValueOnce(new Error('Offline'));
    const { result } = fixture();

    await act(async () => { await result.current.importSource(file()); });
    expect(result.current).toMatchObject({ errorCode: 'uploadFailed', busy: false, canRetry: true });
    expect(result.current.message).toBe('Unable to upload the audio file.');
    await act(async () => { await result.current.retry(); });
    expect(result.current.error).toBeUndefined();
    expect(mocked.uploadMeetingAudio).toHaveBeenCalledTimes(2);
  });

  it('clears an initial usage error after the connection recovers', async () => {
    mocked.getMeetingUsage.mockRejectedValueOnce(new Error('Offline'));
    const { result } = fixture();

    await waitFor(() => expect(result.current.errorCode).toBe('usageFailed'));
    expect(result.current.canRetry).toBe(true);
    await act(async () => { await result.current.retry(); });
    expect(result.current.error).toBeUndefined();
    expect(result.current.usage).toEqual(usage());
    expect(mocked.uploadMeetingAudio).not.toHaveBeenCalled();
  });

  it('restores the source actions when a recording contains no speech', async () => {
    mocked.getMeetingTranscript.mockResolvedValueOnce({ id: 'job', status: 'completed', text: '' });
    const { result, readData } = fixture();

    await act(async () => { await result.current.importSource(file()); });
    expect(result.current.errorCode).toBe('noTranscript');
    expect(readData()).toMatchObject({ transcript_id: '', recording_state: 'idle' });
    await act(async () => { await result.current.importSource(new File(['replacement'], 'replacement.wav')); });
    expect(result.current.error).toBeUndefined();
    expect(mocked.submitMeetingTranscript).toHaveBeenCalledTimes(2);
  });

  it('recovers the submitted job on retry without uploading or submitting twice', async () => {
    mocked.getMeetingTranscript.mockRejectedValueOnce(new Error('Offline'));
    const { result, readData } = fixture();

    await act(async () => { await result.current.importSource(file()); });
    expect(readData().transcript_id).toBe('job');
    expect(result.current.errorCode).toBe('resultFailed');
    await act(async () => { await result.current.retry(); });
    expect(mocked.uploadMeetingAudio).toHaveBeenCalledTimes(1);
    expect(mocked.submitMeetingTranscript).toHaveBeenCalledTimes(1);
  });

  it.each(['editable', 'read-only', 'unmounted'])('waits for background recording before resuming a saved job (%s)', async (state) => {
    const recorder = {};

    expect(acquireTranscription(recorder)).toBe(true);
    const { result, onFinished, rerender, unmount } = fixture({ transcript_id: 'job', transcription_type: 'audioFile' });

    try {
      await act(async () => undefined);
      expect(result.current.error).toBeUndefined();
      expect(result.current.busy).toBe(false);
      expect(mocked.getMeetingTranscript).not.toHaveBeenCalled();
      if (state === 'unmounted') unmount();
      if (state === 'read-only') rerender({ readOnly: true, enabled: true, hasTranscript: false });
    } finally {
      await act(async () => releaseTranscription(recorder));
    }

    expect(mocked.getMeetingTranscript).toHaveBeenCalledTimes(state === 'editable' ? 1 : 0);
    expect(onFinished).toHaveBeenCalledTimes(state === 'editable' ? 1 : 0);
    expect(mocked.submitMeetingTranscript).not.toHaveBeenCalled();
  });

  it('restores an existing job on page reopening without importing source audio', async () => {
    const { onFinished } = fixture({ transcript_id: 'job', transcription_type: 'audioFile' });

    await waitFor(() => expect(onFinished).toHaveBeenCalledTimes(1));
    expect(mocked.getMeetingTranscript).toHaveBeenCalledTimes(1);
    expect(mocked.getMeetingUsage).not.toHaveBeenCalled();
    expect(mocked.submitMeetingTranscript).not.toHaveBeenCalled();
    expect(mocked.uploadMeetingAudio).not.toHaveBeenCalled();
  });

  it('does not refetch completed transcripts on page reopening', async () => {
    const { result } = fixture({ transcript_id: 'job', transcription_type: 'audioFile' }, { hasTranscript: true });

    await waitFor(() => expect(result.current.stage).toBe('idle'));
    expect(mocked.getMeetingTranscript).not.toHaveBeenCalled();
    expect(mocked.getMeetingUsage).not.toHaveBeenCalled();
  });

  it('drops an obsolete usage error when a collaborator adds a transcript', async () => {
    mocked.getMeetingUsage.mockRejectedValueOnce(new Error('Offline'));
    const { result, rerender } = fixture();

    await waitFor(() => expect(result.current.errorCode).toBe('usageFailed'));
    rerender({ readOnly: false, enabled: true, hasTranscript: true });
    expect(result.current.error).toBeUndefined();
    expect(mocked.getMeetingUsage).toHaveBeenCalledTimes(1);
  });

  it('cancels an outstanding check when the audio picker is replaced by a meeting', async () => {
    let rejectUsage!: (error: Error) => void;

    mocked.getMeetingUsage.mockReturnValueOnce(new Promise((_, reject) => { rejectUsage = reject; }));
    const { result, rerender } = fixture();

    await waitFor(() => expect(mocked.getMeetingUsage).toHaveBeenCalledTimes(1));
    const signal = mocked.getMeetingUsage.mock.calls[0][1];

    rerender({ readOnly: false, enabled: true, hasTranscript: true });
    expect(signal?.aborted).toBe(true);
    await act(async () => { rejectUsage(new Error('Offline')); });
    expect(result.current.error).toBeUndefined();
  });

  it.each(['pending', 'completed', 'replaced', 'other audio'])('cancels only a still-owned import when a resumed job is %s', async (status) => {
    let complete!: (response: api.MeetingTranscript) => void;

    mocked.getMeetingTranscript.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    const { blockId, transcriptBlockId, result, readData, onFinished } = fixture({
      transcript_id: 'job', transcription_type: 'audioFile', recording_state: 'recorded',
    });

    await waitFor(() => expect(mocked.getMeetingTranscript).toHaveBeenCalledTimes(1));
    if (status === 'completed') {
      applyAudioTranscript(mockEditor, blockId, transcriptBlockId, { id: 'job', text: 'Peer result', segments: [] });
    } else if (status === 'replaced') {
      updateMeetingData(mockEditor, blockId, { transcript_id: 'replacement' });
    } else if (status === 'other audio') {
      updateMeetingData(mockEditor, blockId, { audio_file_path: '/desktop.wav' });
    }

    const before = traverseBlock(blockId, mockEditor.sharedRoot);

    await act(async () => {
      await result.current.cancel();
      complete({ id: 'job', status: 'completed', text: 'Late result' });
    });
    expect(mocked.getMeetingTranscript.mock.calls[0][2]?.aborted).toBe(true);
    expect(result.current.busy).toBe(false);
    expect(onFinished).not.toHaveBeenCalled();
    if (status === 'pending') {
      expect(readData()).toMatchObject({ transcript_id: '', recording_state: 'idle' });
      expect(mocked.deleteMeetingTranscript).toHaveBeenCalledWith(mockWorkspaceId, 'job');
    } else {
      expect(traverseBlock(blockId, mockEditor.sharedRoot)).toEqual(before);
      expect(mocked.deleteMeetingTranscript).not.toHaveBeenCalled();
    }
  });

  it.each(['plain', 'speaker'])('preserves a collaborator’s %s transcript edits and paragraph IDs when a resumed result arrives late', async (format) => {
    let complete!: (response: api.MeetingTranscript) => void;

    mocked.getMeetingTranscript.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    const { doc, blockId, transcriptBlockId, result, onFinished } = fixture({ transcript_id: 'job', transcription_type: 'audioFile' });

    await waitFor(() => expect(mocked.getMeetingTranscript).toHaveBeenCalledTimes(1));
    const remoteDoc = new Y.Doc();

    Y.applyUpdate(remoteDoc, Y.encodeStateAsUpdate(doc));
    const remoteRoot = remoteDoc.getMap(YjsEditorKey.data_section) as YSharedRoot;
    const remoteEditor = { sharedRoot: remoteRoot } as YjsEditor;

    applyAudioTranscript(remoteEditor, blockId, transcriptBlockId, {
      id: 'job', text: 'Transcript text',
      segments: format === 'speaker' ? [{ text: 'Transcript text', speaker: 'A', start: 0, end: 2 }] : [],
    });
    const transcript = getBlock(transcriptBlockId, remoteRoot);
    const firstChild = getBlock(getChildrenArray(transcript.get(YjsEditorKey.block_children), remoteRoot).get(0), remoteRoot);
    const paragraph = format === 'speaker'
      ? getBlock(getChildrenArray(firstChild.get(YjsEditorKey.block_children), remoteRoot).get(0), remoteRoot)
      : firstChild;
    const text = getText(paragraph.get(YjsEditorKey.block_external_id), remoteRoot);

    text.insert(text.length, ' (edited by a collaborator)');
    // Sync Yjs without refreshing the hook’s hasTranscript prop, as updates can
    // arrive before Slate has rendered the collaborator’s changes.
    act(() => { Y.applyUpdate(doc, Y.encodeStateAsUpdate(remoteDoc)); });
    const savedMeeting = traverseBlock(blockId, mockEditor.sharedRoot);

    await act(async () => { complete({ id: 'job', status: 'completed', text: 'Transcript text' }); });
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(traverseBlock(blockId, mockEditor.sharedRoot)).toEqual(savedMeeting);
    expect(onFinished).not.toHaveBeenCalled();
    remoteDoc.destroy();
  });

  it('switches polling to a replacement job as soon as Desktop saves its ID', async () => {
    let complete!: (response: api.MeetingTranscript) => void;

    mocked.getMeetingTranscript
      .mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }))
      .mockResolvedValueOnce({ id: 'replacement', status: 'completed', text: 'Recovered on Desktop' });
    const { blockId, rerender, onFinished, readData } = fixture({ transcript_id: 'job', transcription_type: 'audioFile' });

    await waitFor(() => expect(mocked.getMeetingTranscript).toHaveBeenCalledTimes(1));
    updateMeetingData(mockEditor, blockId, { transcript_id: 'replacement' });
    rerender({ readOnly: false, enabled: true, hasTranscript: false });
    expect(mocked.getMeetingTranscript.mock.calls[0][2]?.aborted).toBe(true);
    await waitFor(() => expect(onFinished).toHaveBeenCalledTimes(1));
    expect(mocked.getMeetingTranscript.mock.calls[1][1]).toBe('replacement');
    await act(async () => { complete({ id: 'job', status: 'completed', text: 'Stale transcript' }); });
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(readData().transcript_id).toBe('replacement');
    expect(mocked.deleteMeetingTranscript).not.toHaveBeenCalled();
    expect(mocked.submitMeetingTranscript).not.toHaveBeenCalled();
  });

  it.each(['', 'replacement-job'])('ignores a late result when the live job has changed to "%s"', async (transcriptId) => {
    let complete!: (response: api.MeetingTranscript) => void;

    mocked.getMeetingTranscript.mockReturnValue(new Promise(() => undefined));
    mocked.getMeetingTranscript.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    const { blockId, transcriptBlockId, readData, onFinished } = fixture({ transcript_id: 'job', transcription_type: 'audioFile' });

    await waitFor(() => expect(mocked.getMeetingTranscript).toHaveBeenCalledTimes(1));
    const before = traverseBlock(transcriptBlockId, mockEditor.sharedRoot);

    act(() => { updateMeetingData(mockEditor, blockId, { transcript_id: transcriptId }); });
    await act(async () => { complete({ id: 'job', status: 'completed', text: 'Stale transcript' }); });
    expect(readData().transcript_id).toBe(transcriptId);
    expect(traverseBlock(transcriptBlockId, mockEditor.sharedRoot)).toEqual(before);
    expect(onFinished).not.toHaveBeenCalled();
  });

  it.each([{ readOnly: true, enabled: true }, { readOnly: false, enabled: false }])('resumes a saved job when import availability returns after %j', async (options) => {
    let complete!: (response: api.MeetingTranscript) => void;

    mocked.getMeetingTranscript.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    const { blockId, result, rerender, readData, onFinished } = fixture({ transcript_id: 'job', transcription_type: 'audioFile' });

    await waitFor(() => expect(mocked.getMeetingTranscript).toHaveBeenCalledTimes(1));
    const signal = mocked.getMeetingTranscript.mock.calls[0][2]!;

    rerender({ ...options, hasTranscript: false });
    expect(signal.aborted).toBe(true);
    expect(result.current).toMatchObject({ available: false, busy: false });
    expect(readData().transcript_id).toBe('job');
    rerender({ readOnly: false, enabled: true, hasTranscript: false });
    await waitFor(() => expect(onFinished).toHaveBeenCalledTimes(1));
    expect(mocked.getMeetingTranscript).toHaveBeenCalledTimes(2);
    expect(mocked.uploadMeetingAudio).not.toHaveBeenCalled();
    expect(mocked.submitMeetingTranscript).not.toHaveBeenCalled();
    expect(mocked.deleteMeetingTranscript).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ busy: false, error: undefined });
    const savedMeeting = traverseBlock(blockId, mockEditor.sharedRoot);

    await act(async () => { complete({ id: 'job', status: 'completed', text: 'Suspended result' }); });
    expect(traverseBlock(blockId, mockEditor.sharedRoot)).toEqual(savedMeeting);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it.each([{ readOnly: true, enabled: true }, { readOnly: false, enabled: false }])('does not import on locked or AI-disabled pages (%j)', async (options) => {
    const { result, rerender } = fixture();

    rerender({ ...options, hasTranscript: false });
    await act(async () => { await result.current.importSource(file()); });
    expect(result.current.available).toBe(false);
    expect(mocked.uploadMeetingAudio).not.toHaveBeenCalled();
  });

  it('ignores late upload results if editing permission is removed', async () => {
    let complete!: (response: string) => void;

    mocked.uploadMeetingAudio.mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
    const { result, rerender, onFinished } = fixture();
    let pending!: Promise<void>;

    act(() => { pending = result.current.importSource(file()); });
    await waitFor(() => expect(mocked.uploadMeetingAudio).toHaveBeenCalledTimes(1));
    rerender({ readOnly: true, enabled: true, hasTranscript: false });
    await act(async () => { complete('https://cdn.example.com/late'); await pending; });
    expect(mocked.submitMeetingTranscript).not.toHaveBeenCalled();
    expect(onFinished).not.toHaveBeenCalled();
  });

  it('blocks double clicks synchronously', async () => {
    const { result } = fixture();

    await act(async () => { await Promise.all([result.current.importSource(file()), result.current.importSource(file())]); });
    expect(mocked.uploadMeetingAudio).toHaveBeenCalledTimes(1);
    expect(mocked.submitMeetingTranscript).toHaveBeenCalledTimes(1);
  });

  it.each(['workspace', 'editor'] as const)('resets a pending import when the %s changes and ignores its late result', async (scope) => {
    let complete!: (response: string) => void;

    mocked.uploadMeetingAudio.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    const { result, rerender, onFinished } = fixture();
    let pending!: Promise<void>;

    act(() => { pending = result.current.importSource(file()); });
    await waitFor(() => expect(mocked.uploadMeetingAudio).toHaveBeenCalledTimes(1));
    const signal = mocked.uploadMeetingAudio.mock.calls[0][2]!;

    if (scope === 'workspace') mockWorkspaceId = `workspace-${++sequence}`;
    else mockEditor = { ...mockEditor } as YjsEditor;
    rerender({ readOnly: false, enabled: true, hasTranscript: false });

    expect(signal.aborted).toBe(true);
    expect(result.current).toMatchObject({ busy: false, stage: 'idle', progress: undefined });
    await act(async () => { complete('https://cdn.example.com/late'); await pending; });
    expect(onFinished).not.toHaveBeenCalled();
    expect(mocked.submitMeetingTranscript).not.toHaveBeenCalled();

    await act(async () => { await result.current.importSource(file()); });
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(mocked.submitMeetingTranscript).toHaveBeenCalledWith(mockWorkspaceId, expect.anything(), 90, expect.any(AbortSignal));
  });

  it('clears the previous workspace quota and error while checking a different workspace', async () => {
    mocked.getMeetingUsage.mockResolvedValueOnce(usage(1000));
    const { result, rerender } = fixture();

    await waitFor(() => expect(result.current.quotaExceeded).toBe(true));
    act(() => { result.current.reportError(new AudioTranscriptionError('quotaExceeded')); });
    mocked.getMeetingUsage.mockReturnValueOnce(new Promise(() => undefined));
    mockWorkspaceId = `workspace-${++sequence}`;
    rerender({ readOnly: false, enabled: true, hasTranscript: false });

    expect(result.current).toMatchObject({ usage: undefined, quotaExceeded: false, error: undefined, showPromotion: false });
    await waitFor(() => expect(mocked.getMeetingUsage).toHaveBeenLastCalledWith(mockWorkspaceId, expect.any(AbortSignal)));
  });

  it('can dismiss non-quota errors', async () => {
    mocked.uploadMeetingAudio.mockRejectedValueOnce(new Error('Offline'));
    const { result } = fixture();

    await act(async () => { await result.current.importSource(file()); });
    act(() => { result.current.dismissError(); });
    expect(result.current.error).toBeUndefined();
  });

  it('only reads the local language when a fallback is needed and keeps it across unrelated renders', () => {
    const key = `ai-meeting-transcript-language:${mockWorkspaceId}`;
    const get = jest.spyOn(Storage.prototype, 'getItem');
    const reads = () => get.mock.calls.filter(([name]) => name === key).length;

    try {
      const saved = fixture({ transcript_language: 'fr' }, { readOnly: true, hasTranscript: true });

      saved.rerender();
      expect(saved.result.current.language).toBe('fr');
      expect(reads()).toBe(0);
      saved.unmount();
      const fallback = fixture({}, { readOnly: true });

      fallback.rerender();
      fallback.rerender();
      expect(reads()).toBe(1);
    } finally {
      get.mockRestore();
    }
  });

  it('loads a workspace default, preserves a saved node language, and reloads when workspace changes', async () => {
    localStorage.setItem(`ai-meeting-transcript-language:${mockWorkspaceId}`, 'fr');
    const { result, rerender } = fixture();

    expect(result.current.language).toBe('fr');
    act(() => { result.current.setLanguage('de'); });
    expect(localStorage.getItem(`ai-meeting-transcript-language:${mockWorkspaceId}`)).toBe('de');
    mockWorkspaceId = `workspace-${++sequence}`;
    localStorage.setItem(`ai-meeting-transcript-language:${mockWorkspaceId}`, 'es');
    rerender({ readOnly: false, enabled: true, hasTranscript: false });
    expect(result.current.language).toBe('de');
  });

  it('reloads the default language when switching workspaces on a new block', () => {
    localStorage.setItem(`ai-meeting-transcript-language:${mockWorkspaceId}`, 'fr');
    const { result, rerender } = fixture();

    expect(result.current.language).toBe('fr');
    mockWorkspaceId = `workspace-${++sequence}`;
    localStorage.setItem(`ai-meeting-transcript-language:${mockWorkspaceId}`, 'es');
    rerender({ readOnly: false, enabled: true, hasTranscript: false });
    expect(result.current.language).toBe('es');
  });
});

describe('Flutter quota messages and promotion eligibility', () => {
  it('blocks a Free workspace at its limit and offers a dismissible Pro promotion', async () => {
    mocked.getMeetingUsage.mockResolvedValue(usage(1000));
    const { result } = fixture();

    await waitFor(() => expect(result.current.showPromotion).toBe(true));
    expect(result.current.quotaExceeded).toBe(true);
    expect(result.current.canRetry).toBe(false);
    expect(result.current.message).toContain('Upgrade to Pro');
    act(() => { result.current.dismissPromotion(); });
    expect(result.current.showPromotion).toBe(false);
    expect(result.current.quotaExceeded).toBe(true);
    await act(async () => { await result.current.importSource(file()); });
    expect(mocked.uploadMeetingAudio).not.toHaveBeenCalled();
  });

  it.each([
    [Role.Member, undefined],
    [Role.Guest, undefined],
    [Role.Owner, 'another-workspace'],
  ] as const)('keeps the upload blocked without offering a plan change for role %s, workspace %s', async (role, id) => {
    mocked.getMeetingUsage.mockResolvedValue(usage(1000));
    const { result } = fixture({}, {}, role, id);

    await waitFor(() => expect(result.current.message).toContain('Ask the workspace owner'));
    expect(result.current.showPromotion).toBe(false);
    expect(result.current.quotaExceeded).toBe(true);
    await act(async () => { await result.current.importSource(file()); });
    expect(mocked.uploadMeetingAudio).not.toHaveBeenCalled();
  });

  it('does not direct a member to upgrade when a file exceeds the remaining minutes', async () => {
    jest.mocked(readMediaDuration).mockResolvedValue(1001);
    const { result } = fixture({}, {}, Role.Member);

    await act(async () => { await result.current.importSource(file()); });
    await waitFor(() => expect(mockSubscriptions).toHaveBeenCalled());
    expect(result.current.errorCode).toBe('recordingTooLong');
    expect(result.current.message).toBe(mockT('document.aiMeeting.import.errors.quotaExceeded'));
    expect(result.current.showPromotion).toBe(false);
    expect(mocked.uploadMeetingAudio).not.toHaveBeenCalled();
  });

  it('lets a shorter recording replace one that exceeds the remaining allowance after dismissal', async () => {
    jest.mocked(readMediaDuration).mockResolvedValue(1001);
    const { result } = fixture();

    await act(async () => { await result.current.importSource(file()); });
    expect(result.current.errorCode).toBe('recordingTooLong');
    expect(result.current.quotaExceeded).toBe(false);
    expect(result.current.message).toContain('Please upgrade to Pro to unlock more transcript minutes. Or upload a shorter recording.');
    expect(result.current.canRetry).toBe(false);
    const callsBeforeRetry = mocked.getMeetingUsage.mock.calls.length;

    await act(async () => { await result.current.retry(); });
    expect(mocked.getMeetingUsage).toHaveBeenCalledTimes(callsBeforeRetry);
    expect(mocked.uploadMeetingAudio).not.toHaveBeenCalled();
    act(() => { result.current.dismissError(); });
    expect(result.current.error).toBeUndefined();
    expect(result.current.errorDismissed).toBe(true);
    expect(result.current.canRetry).toBe(false);
    jest.mocked(readMediaDuration).mockResolvedValue(90);
    const shorter = new File(['shorter'], 'shorter.mp4');

    await act(async () => { await result.current.importSource(shorter); });
    expect(mocked.uploadMeetingAudio).toHaveBeenCalledWith(mockWorkspaceId, shorter, expect.any(AbortSignal), expect.any(Function));
    expect(mocked.submitMeetingTranscript).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBeUndefined();
  });

  it('allows dismissing a quota banner without resetting or bypassing exhausted usage', async () => {
    mocked.getMeetingUsage.mockResolvedValue(usage(1000));
    const { result } = fixture();

    await waitFor(() => expect(result.current.quotaExceeded).toBe(true));
    await act(async () => { result.current.dismissError(); });
    expect(result.current.errorDismissed).toBe(true);
    expect(result.current.quotaExceeded).toBe(true);
    expect(result.current.canRetry).toBe(false);
    expect(result.current.usage).toEqual(usage(1000));
    await act(async () => { await result.current.importSource(file()); });
    expect(result.current.errorDismissed).toBe(false);
    expect(mocked.uploadMeetingAudio).not.toHaveBeenCalled();
    expect(mocked.submitMeetingTranscript).not.toHaveBeenCalled();
  });

  it('rechecks an earlier quota rejection on dismissal and restores import when minutes remain', async () => {
    const { result } = fixture();

    await waitFor(() => expect(result.current.usage).toEqual(usage()));
    act(() => { result.current.reportError(new AudioTranscriptionError('quotaExceeded')); });
    expect(result.current.quotaExceeded).toBe(true);
    await act(async () => { result.current.dismissError(); });
    expect(result.current.quotaExceeded).toBe(false);
    expect(result.current.errorDismissed).toBe(true);
    expect(mocked.getMeetingUsage).toHaveBeenCalledTimes(2);
    await act(async () => { await result.current.importSource(file()); });
    expect(mocked.uploadMeetingAudio).toHaveBeenCalledTimes(1);
  });

  it('keeps a YouTube duration rejection separate from exhausted quota and accepts a replacement file', async () => {
    const { result } = fixture();

    await waitFor(() => expect(result.current.usage).toEqual(usage()));
    act(() => { result.current.reportError(new AudioTranscriptionError('recordingTooLong')); });
    expect(result.current.quotaExceeded).toBe(false);
    expect(result.current.canRetry).toBe(false);
    act(() => { result.current.dismissError(); });
    await act(async () => { await result.current.importSource(file()); });
    expect(mocked.uploadMeetingAudio).toHaveBeenCalledTimes(1);
  });

  it('does not offer Retry for a YouTube quota failure before a file transcription session exists', async () => {
    const { result } = fixture();

    await waitFor(() => expect(result.current.usage).toEqual(usage()));
    act(() => { result.current.reportError(new AudioTranscriptionError('quotaExceeded')); });
    expect(result.current.canRetry).toBe(false);
    await act(async () => { await result.current.retry(); });
    expect(mocked.getMeetingUsage).toHaveBeenCalledTimes(1);
    expect(mocked.uploadMeetingAudio).not.toHaveBeenCalled();
  });

  it.each([SubscriptionPlan.Pro, SubscriptionPlan.Team, SubscriptionPlan.AIMax])('preserves server reset guidance for %s without a Pro promotion', async (plan) => {
    mockSubscriptions.mockResolvedValue(subscriptions(plan));
    mocked.submitMeetingTranscript.mockRejectedValue({
      code: 1129,
      message: 'Internal quota diagnostic',
      user_error: {
        schema_version: 1,
        reason: 'TRANSCRIPTION_LIMIT_REACHED',
        locale: 'en',
        message: 'Allowance resets on November 1',
      },
    });
    const { result } = fixture();

    await act(async () => { await result.current.importSource({ url: 'https://example.com/meeting.mp3' }); });
    await waitFor(() => expect(mockSubscriptions).toHaveBeenCalled());
    expect(result.current.message).toBe('Allowance resets on November 1');
    expect(result.current.showPromotion).toBe(false);
  });

  it('skips hosted usage on self-hosted servers and still reports their own quota errors', async () => {
    mockHosted = false;
    const { result } = fixture();

    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(mocked.getMeetingUsage).not.toHaveBeenCalled();
    expect(result.current.quotaExceeded).toBe(false);
    expect(result.current.message).toBe('');
    act(() => { result.current.reportError(new AudioTranscriptionError('quotaExceeded')); });
    expect(result.current.quotaExceeded).toBe(true);
    expect(result.current.message).toContain('Contact your administrator');
    expect(result.current.showPromotion).toBe(false);
    expect(mockSubscriptions).not.toHaveBeenCalled();
  });

  it('does not advertise billing when subscription details are unavailable', async () => {
    mockSubscriptions.mockResolvedValue(undefined);
    mocked.getMeetingUsage.mockResolvedValue(usage(1000));
    const { result } = fixture();

    await waitFor(() => expect(result.current.quotaExceeded).toBe(true));
    expect(result.current.showPromotion).toBe(false);
  });
});

describe('concurrent meeting imports', () => {
  const pending = { transcript_id: 'job', transcription_type: 'audioFile', transcript_writer_id: 19 };

  afterEach(() => { jest.useRealTimers(); });

  it('publishes the importing client with the job and clears it on completion', async () => {
    let finish!: (response: api.MeetingTranscript) => void;

    mocked.getMeetingTranscript.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const { result, readData } = fixture();
    let done!: Promise<void>;

    act(() => { done = result.current.importSource(file()); });
    await waitFor(() => expect(mocked.getMeetingTranscript).toHaveBeenCalledTimes(1));
    expect(readData()).toMatchObject({ transcript_id: 'job', transcript_writer_id: 7 });
    await act(async () => { finish({ id: 'job', status: 'completed', text: 'A single copy' }); await done; });
    expect(readData().transcript_writer_id).toBeUndefined();
  });

  it('leaves the result to its live writer, including across a brief presence gap', async () => {
    jest.useFakeTimers();
    mockStates.set(19, { metadata: '{}' });
    const { onFinished, unmount } = fixture(pending);
    const change = () => mockAwareness.on.mock.calls[0][1]();

    expect(mocked.getMeetingTranscript).not.toHaveBeenCalled();
    mockStates.delete(19);
    change();
    await act(async () => { await jest.advanceTimersByTimeAsync(1500); });
    mockStates.set(19, { metadata: '{}' });
    change();
    await act(async () => { await jest.advanceTimersByTimeAsync(30000); });
    expect(mocked.getMeetingTranscript).not.toHaveBeenCalled();
    expect(onFinished).not.toHaveBeenCalled();
    unmount();
    expect(mockAwareness.off).toHaveBeenCalledWith('change', mockAwareness.on.mock.calls[0][1]);
  });

  it('recovers a departed writer’s job without a second upload or charge', async () => {
    jest.useFakeTimers();
    mockStates.set(19, { metadata: '{}' });
    const { readData, onFinished } = fixture(pending);

    expect(mocked.getMeetingTranscript).not.toHaveBeenCalled();
    mockStates.delete(19);
    mockAwareness.on.mock.calls[0][1]();
    await act(async () => { await jest.advanceTimersByTimeAsync(30000); });
    expect(mocked.getMeetingTranscript).toHaveBeenCalledTimes(1);
    expect(mocked.submitMeetingTranscript).not.toHaveBeenCalled();
    expect(mocked.uploadMeetingAudio).not.toHaveBeenCalled();
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(readData().transcript_writer_id).toBeUndefined();
  });

  it('cancels recovery if the shared result arrives during the presence check', async () => {
    jest.useFakeTimers();
    const { rerender, blockId, transcriptBlockId, onFinished } = fixture(pending);

    expect(mocked.getMeetingTranscript).not.toHaveBeenCalled();
    applyAudioTranscript(mockEditor, blockId, transcriptBlockId, { id: 'job', text: 'Already saved', segments: [] });
    rerender({ readOnly: false, enabled: true, hasTranscript: true });
    await act(async () => { await jest.advanceTimersByTimeAsync(30000); });
    expect(mocked.getMeetingTranscript).not.toHaveBeenCalled();
    expect(onFinished).not.toHaveBeenCalled();
  });
});
