import {
  listMeetingBackups,
  type MeetingBackup,
  MeetingCheckpoint,
  resolveMeetingBackup,
} from '@/application/integrations/meeting-recovery';
import { MeetingRecordingError, MeetingTranscription } from '@/application/integrations/meeting-transcription';
import { submitMeetingUsage } from '@/application/integrations/meeting-usage';
import { reportMeetingDuration } from '@/application/services/js-services/http/meeting-api';
import { deleteBlock } from '@/application/slate-yjs/utils/yjs';

import { applyAudioTranscript, updateMeetingData } from '../ai-meeting.import';
import { createLiveTranscriptWriter } from '../ai-meeting.live-transcript';
import { MeetingRecorder } from '../meeting-recorder';

import { meetingNote } from './meetingRecorderFixture';

jest.unmock('lodash-es/isEqual');
jest.mock('@/application/integrations/meeting-transcription');
jest.mock('@/application/integrations/meeting-recovery');
jest.mock('@/application/services/js-services/http/meeting-api', () => ({ reportMeetingDuration: jest.fn() }));
let mockCurrent = true;

jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ userId: 'alice', generation: 1 }),
  isTokenSessionCurrent: () => mockCurrent,
}));
jest.mock('@/utils/cloud-base-url', () => ({ getCloudBaseURL: () => 'cloud' }));

function fixture() {
  const document = meetingNote();
  const { note, target } = document;
  const release = jest.fn();
  const retain = jest.fn(() => release);
  const recorder = new MeetingRecorder('work', 'alice', retain);

  return {
    ...document,
    recorder,
    retain,
    release,
    start: async () => {
      await recorder.start({ ...note, target, source: 'microphone', pendingDuration: 0, speakerLabels: true });
      const callbacks = jest.mocked(MeetingTranscription).mock.calls[0][1];

      await callbacks.onReady?.();
      callbacks.onState('recording');
      return callbacks;
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(MeetingCheckpoint.prototype.close).mockResolvedValue(undefined);
  jest.mocked(listMeetingBackups).mockResolvedValue([]);
  jest.mocked(resolveMeetingBackup).mockImplementation(async (_user, backup, recover, apply) => {
    if (!apply(backup) && recover) throw new Error('The meeting has changed');
  });
});

describe('usage left pending at Stop', () => {
  beforeEach(() => {
    mockCurrent = true;
    jest.useFakeTimers();
    jest.mocked(reportMeetingDuration).mockReset().mockResolvedValue({ remaining_duration: 90 });
  });
  afterEach(() => {
    mockCurrent = true;
    jest.useRealTimers();
  });

  async function stopped(failure: unknown = { httpStatus: 429 }) {
    const f = fixture();
    const callbacks = await f.start();

    callbacks.onTranscript('Final sentence', 0);
    callbacks.onState('stopping');
    callbacks.onPendingDuration(17);
    callbacks.onPendingDuration(17, failure);
    callbacks.onState('idle');
    return f;
  }

  it('settles the original recording without starting capture again', async () => {
    const f = await stopped();

    expect(f.read()?.pending_billing_duration).toBe(17);
    expect(f.read()?.recording_state).toBe('recorded');
    expect(f.recorder.getSnapshot().error).toBeUndefined();
    expect(f.recorder.consumeSummary(f.target.viewId, f.target.blockId)).toBe(true);
    expect(MeetingCheckpoint.prototype.close).toHaveBeenCalledWith(false);
    await jest.advanceTimersByTimeAsync(1500);
    expect(reportMeetingDuration).toHaveBeenCalledWith('work', 17);
    expect(f.read()?.pending_billing_duration).toBe(0);
    expect(f.text()).toBe('Final sentence');
    expect(MeetingTranscription).toHaveBeenCalledTimes(1);
    expect(f.release).toHaveBeenCalledTimes(1);
  });

  it.each([
    { sourceDomain: 'transport', transportFailure: 'timeout' },
    { httpStatus: 504 },
    new Error('Connection lost'),
  ])('keeps an ambiguous charge without replaying it on reconnect (%p)', async (failure) => {
    const f = await stopped(failure);

    window.dispatchEvent(new Event('online'));
    await jest.advanceTimersByTimeAsync(30_000);
    expect(reportMeetingDuration).not.toHaveBeenCalled();
    expect(f.read()).toMatchObject({ pending_billing_duration: 17, web_pending_billing_uncertain: true });
    expect(f.release).toHaveBeenCalledTimes(1);
  });

  it('can settle usage on reconnect if the original request was never sent', async () => {
    const online = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

    try {
      const failure = await submitMeetingUsage('work', 17).catch((error: unknown) => error);
      const f = await stopped(failure);

      await jest.advanceTimersByTimeAsync(10_000);
      expect(reportMeetingDuration).not.toHaveBeenCalled();
      online.mockReturnValue(true);
      window.dispatchEvent(new Event('online'));
      await jest.advanceTimersByTimeAsync(0);
      expect(reportMeetingDuration).toHaveBeenCalledTimes(1);
      expect(f.read()?.pending_billing_duration).toBe(0);
      expect(f.read()?.web_pending_billing_uncertain).toBeUndefined();
    } finally {
      online.mockRestore();
    }
  });

  it('keeps recovery when the final audio and the usage report both fail', async () => {
    const f = fixture();
    const callbacks = await f.start();
    const lost = new Error('Missing final turn');

    callbacks.onTranscript('Earlier sentence', 0);
    callbacks.onState('stopping');
    callbacks.onError(lost);
    callbacks.onPendingDuration(17, { httpStatus: 429 });
    callbacks.onState('idle');
    await jest.advanceTimersByTimeAsync(1500);
    expect(f.read()?.pending_billing_duration).toBe(0);
    expect(f.recorder.getSnapshot().error?.failure).toBe(lost);
    expect(f.recorder.consumeSummary(f.target.viewId, f.target.blockId)).toBe(false);
    expect(MeetingCheckpoint.prototype.close).toHaveBeenCalledWith(true);
  });

  it('stops retrying when the reply to a retry is lost', async () => {
    jest.mocked(reportMeetingDuration).mockRejectedValueOnce({ sourceDomain: 'transport', transportFailure: 'timeout' });
    const f = await stopped();

    await jest.advanceTimersByTimeAsync(60_000);
    window.dispatchEvent(new Event('online'));
    expect(reportMeetingDuration).toHaveBeenCalledTimes(1);
    expect(f.read()?.web_pending_billing_uncertain).toBe(true);
    expect(f.release).toHaveBeenCalledTimes(1);
  });

  it('does not replay unconfirmed charges on a later recording without a transcript', async () => {
    const f = fixture();
    const callbacks = await f.start();

    callbacks.onPendingDuration(17, new Error('Timeout'));
    callbacks.onState('idle');
    await f.recorder.start({ ...f.note, target: f.target, source: 'microphone', pendingDuration: 17, speakerLabels: true });
    const next = jest.mocked(MeetingTranscription).mock.instances[1];

    expect(next.start).toHaveBeenCalledWith('microphone', 0, undefined, true);
  });

  it('honors a rate limit even on reconnect and retries a transient failure', async () => {
    jest.mocked(reportMeetingDuration).mockRejectedValueOnce({ httpStatus: 503 });
    const f = await stopped({ httpStatus: 429, retryAfterSecs: 30 });

    window.dispatchEvent(new Event('online'));
    await jest.advanceTimersByTimeAsync(29_999);
    expect(reportMeetingDuration).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(reportMeetingDuration).toHaveBeenCalledTimes(1);
    expect(f.read()?.pending_billing_duration).toBe(17);
    await jest.advanceTimersByTimeAsync(4000);
    expect(reportMeetingDuration).toHaveBeenCalledTimes(2);
    expect(f.read()?.pending_billing_duration).toBe(0);
    expect(f.release).toHaveBeenCalledTimes(1);
  });

  it('leaves a refused report intact without retaining the document or resending it', async () => {
    const f = await stopped({ httpStatus: 403 });

    window.dispatchEvent(new Event('online'));
    await jest.advanceTimersByTimeAsync(30_000);
    expect(reportMeetingDuration).not.toHaveBeenCalled();
    expect(f.read()?.pending_billing_duration).toBe(17);
    expect(f.release).toHaveBeenCalledTimes(1);
  });

  it('ignores concurrent reconnects and preserves a newer pending value during acknowledgement', async () => {
    let acknowledge!: () => void;

    jest.mocked(reportMeetingDuration).mockImplementationOnce(() =>
      new Promise((resolve) => { acknowledge = () => resolve({ remaining_duration: 90 }); })
    );
    const f = await stopped();

    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('online'));
    await jest.advanceTimersByTimeAsync(1500);
    expect(reportMeetingDuration).toHaveBeenCalledTimes(1);
    updateMeetingData(f.note.editor, f.target.blockId, { pending_billing_duration: 21 });
    acknowledge();
    await jest.advanceTimersByTimeAsync(5000);
    expect(f.read()?.pending_billing_duration).toBe(21);
    expect(reportMeetingDuration).toHaveBeenCalledTimes(1);
  });

  it.each(['account', 'revoked', 'recording'])('does not retry after a change of %s', async (change) => {
    const f = await stopped();

    if (change === 'account') mockCurrent = false;
    if (change === 'revoked') f.recorder.revoke({ viewId: f.target.viewId });
    if (change === 'recording') updateMeetingData(f.note.editor, f.target.blockId, { web_recording_id: 'new' });
    await jest.advanceTimersByTimeAsync(5000);
    expect(reportMeetingDuration).not.toHaveBeenCalled();
    expect(f.release).toHaveBeenCalledTimes(1);
  });
});

it('keeps recovery subscribers idle unless a refresh actually changes the backup list', async () => {
  const { recorder, target } = fixture();
  const changed = jest.fn();
  const unsubscribe = recorder.subscribe(changed);
  const backup = { ...target, id: 'backup', owner: 'alice', createdAt: 1, updatedAt: 1, bytes: 12, sampleRate: 48000 };

  await recorder.refresh();
  expect(changed).not.toHaveBeenCalled();
  jest.mocked(listMeetingBackups).mockResolvedValueOnce([backup]).mockResolvedValueOnce([{ ...backup }]);
  await recorder.refresh();
  await recorder.refresh();
  expect(changed).toHaveBeenCalledTimes(1);
  expect(recorder.getSnapshot().backups[0]).toBe(backup);
  await recorder.refresh();
  expect(changed).toHaveBeenCalledTimes(2);
  unsubscribe();
});

it.each([1, 2])('opens Transcript at index %i once capture succeeds and respects later tab changes', async (index) => {
  const { recorder, note, target, read } = fixture();

  updateMeetingData(note.editor, target.blockId, { selected_tab_index: 0 });
  await recorder.start({
    ...note, target, source: 'microphone', pendingDuration: 0, speakerLabels: true, transcriptTabIndex: index,
  });
  const callbacks = jest.mocked(MeetingTranscription).mock.calls[0][1];

  expect(read()?.selected_tab_index).toBe(0);
  callbacks.onState('recording');
  expect(read()?.selected_tab_index).toBe(index);
  updateMeetingData(note.editor, target.blockId, { selected_tab_index: index - 1 });
  callbacks.onState('paused');
  callbacks.onState('recording');
  callbacks.onTranscript('Still taking notes', 0);
  expect(read()?.selected_tab_index).toBe(index - 1);
  callbacks.onState('idle');
});

it('distinguishes stalled, silent and audible input even without a mounted meter', async () => {
  const { recorder, start } = fixture();
  const callbacks = await start();
  const { session, inputIssue } = recorder.getSnapshot().active!;
  let elapsed = 3999;

  Object.defineProperty(session, 'elapsedMs', { get: () => elapsed });
  expect(inputIssue()).toBeUndefined();
  elapsed = 4000;
  expect(inputIssue()).toBe('noFrames');
  callbacks.onAudio?.(new Int16Array([1, -1]).buffer, 48000);
  expect(inputIssue()).toBe('noSound');
  callbacks.onAudio?.(new Int16Array([4000, -4000]).buffer, 48000);
  expect(inputIssue()).toBeUndefined();
  elapsed = 8000;
  // A single click when opening the mic must not mask subsequent silence.
  callbacks.onAudio?.(new Int16Array([0, 0]).buffer, 48000);
  expect(inputIssue()).toBe('noSound');
  callbacks.onAudio?.(new Int16Array([4000, -4000]).buffer, 48000);
  expect(inputIssue()).toBe('waiting');
  callbacks.onPartial('Live words');
  expect(inputIssue()).toBeUndefined();
  callbacks.onTranscript('Live words', 0);
  callbacks.onPartial('');
  expect(inputIssue()).toBeUndefined();
  Object.defineProperty(session, 'microphoneMuted', { value: true, configurable: true });
  expect(inputIssue()).toBe('muted');
  Object.defineProperty(session, 'microphoneMuted', { value: false });
  elapsed = 12000;
  expect(inputIssue()).toBe('noFrames');
  callbacks.onState('paused');
  callbacks.onState('recording');
  expect(inputIssue()).toBeUndefined();
  callbacks.onState('idle');
  expect(recorder.getSnapshot().error).toBeUndefined();
});

it('explains an empty stop without audio frames and drops the empty checkpoint', async () => {
  const { recorder, start } = fixture();
  const callbacks = await start();
  const { session } = recorder.getSnapshot().active!;

  Object.defineProperty(session, 'elapsedMs', { value: 11000 });
  callbacks.onState('stopping');
  callbacks.onState('idle');
  expect(MeetingRecordingError).toHaveBeenCalledWith('captureFailed');
  expect(MeetingCheckpoint.prototype.close).toHaveBeenCalledWith(false);
});

it.each([true, false])('keeps only audible short clips without provider words (sound=%s)', async (audible) => {
  const { recorder, start } = fixture();
  const callbacks = await start();
  const { session } = recorder.getSnapshot().active!;

  Object.defineProperty(session, 'elapsedMs', { value: 650 });
  callbacks.onAudio?.(new Int16Array([audible ? 4000 : 0]).buffer, 48000);
  callbacks.onState('stopping');
  callbacks.onState('idle');
  expect(MeetingCheckpoint.prototype.close).toHaveBeenCalledWith(audible);
  if (audible) expect(MeetingRecordingError).toHaveBeenCalledWith('noSpeech');
  else expect(recorder.getSnapshot().error).toBeUndefined();
});

it('keeps audible audio without a transcript when another note tries to record', async () => {
  const { recorder, start, target } = fixture();
  const callbacks = await start();
  const { session } = recorder.getSnapshot().active!;
  const other = meetingNote();

  Object.defineProperty(session, 'elapsedMs', { value: 6000 });
  callbacks.onAudio?.(new Int16Array([4000, -4000]).buffer, 48000);
  await recorder.start({
    ...other.note,
    target: { ...other.target, viewId: 'other' },
    source: 'microphone',
    pendingDuration: 0,
    speakerLabels: true,
  });
  expect(MeetingRecordingError).toHaveBeenCalledWith('alreadyRecording');
  callbacks.onState('stopping');
  callbacks.onState('idle');
  expect(MeetingCheckpoint.prototype.close).toHaveBeenCalledWith(true);
  expect(MeetingRecordingError).toHaveBeenCalledWith('noSpeech');
  expect(recorder.getSnapshot().error).toMatchObject({ target, interruptedSessionId: expect.any(String) });
});

it('retains just one sync owner across remounts and queues a background summary once', async () => {
  const f = fixture();
  const cb = await f.start();
  const detach = f.recorder.attach();

  expect(f.retain).toHaveBeenCalledWith(f.doc);
  detach();
  cb.onState('paused');
  expect(f.read()?.recording_state).toBe('paused');
  cb.onState('recording');
  cb.onTranscript('Original text', 0);
  expect(f.text()).toBe('Original text');
  expect(f.release).not.toHaveBeenCalled();
  cb.onState('stopping');
  cb.onTranscript('New text', 1);
  cb.onState('idle');
  expect(f.read()?.web_recording_id).toBeUndefined();
  expect(f.release).toHaveBeenCalledTimes(1);
  expect(f.recorder.consumeSummary('another', f.target.blockId)).toBe(false);
  expect(f.recorder.consumeSummary('note', f.target.blockId)).toBe(true);
  expect(f.recorder.consumeSummary('note', f.target.blockId)).toBe(false);
  expect(f.text()).toBe('Original textNew text');
});

it('preserves a caption import completed while the browser is waiting for permission', async () => {
  const { recorder, note, target, doc, read, text } = fixture();

  await recorder.start({ ...note, target, source: 'microphone', pendingDuration: 0, speakerLabels: true });
  const session = recorder.getSnapshot().active!.session;
  const callbacks = jest.mocked(MeetingTranscription).mock.calls[0][1];

  doc.transact(() => {
    applyAudioTranscript(note.editor, target.blockId, note.transcriptId, {
      id: '',
      text: 'Captions',
      segments: [{ text: 'Captions', start: 0, end: 5, speaker: '' }],
    });
    updateMeetingData(note.editor, target.blockId, { transcription_type: 'urlSource' });
  });
  expect(session.stop).toHaveBeenCalledTimes(1);
  await callbacks.onReady?.();
  callbacks.onState('recording');
  callbacks.onTranscript('Live text', 0);
  callbacks.onState('idle');
  expect(read()).toMatchObject({ transcription_type: 'urlSource', recording_state: 'recorded' });
  expect(text()).toBe('Captions');
});

it('leaves a completed live transcript untouched when it syncs during microphone permission', async () => {
  const { recorder, note, target, doc, read, text } = fixture();

  await recorder.start({ ...note, target, source: 'microphone', pendingDuration: 0, speakerLabels: true });
  const session = recorder.getSnapshot().active!.session;
  const callbacks = jest.mocked(MeetingTranscription).mock.calls[0][1];

  // A tab reconnecting after the other device stopped can receive the
  // finished transcript without ever seeing the recording state.
  doc.transact(() => {
    updateMeetingData(note.editor, target.blockId, { transcription_type: 'realtime', recording_state: 'recorded' });
    createLiveTranscriptWriter(note.editor, target.blockId, note.transcriptId, false)('Already complete');
  });
  expect(session.stop).toHaveBeenCalledTimes(1);
  callbacks.onState('recording');
  callbacks.onTranscript('Late text', 0);
  callbacks.onState('idle');
  expect(text()).toBe('Already complete');
  expect(read()?.recording_state).toBe('recorded');
});

it.each(['recording', 'paused'] as const)('preserves text without auto-summary after a fatal error while %s', async (state) => {
  const f = fixture();
  const cb = await f.start();

  cb.onTranscript('First sentence', 0);
  cb.onState(state);
  cb.onError(new Error('Ownership expired'));
  cb.onState('stopping');
  cb.onState('idle');
  expect(f.text()).toBe('First sentence');
  expect(f.read()?.web_recording_id).toBeUndefined();
  expect(f.recorder.consumeSummary(f.target.viewId, f.target.blockId)).toBe(false);
  expect(MeetingCheckpoint.prototype.close).toHaveBeenCalledWith(true);
});

it('clears a recoverable resume error and still summarizes a clean stop', async () => {
  const f = fixture();
  const cb = await f.start();

  cb.onState('paused');
  cb.onError(new Error('Resume failed'), true);
  cb.onState('recording');
  cb.onTranscript('Resumed', 0);
  cb.onState('idle');
  expect(f.recorder.getSnapshot().error).toBeUndefined();
  expect(f.recorder.consumeSummary(f.target.viewId, f.target.blockId)).toBe(true);
  expect(MeetingCheckpoint.prototype.close).toHaveBeenCalledWith(false);
});

it.each(['revoked', 'deleted', 'replaced', 'destroyed'])(
  'stops when the original note is %s and ignores late turns',
  async (event) => {
    const f = fixture();
    const cb = await f.start();
    const active = f.recorder.getSnapshot().active!;

    f.recorder.revoke({ viewId: 'unrelated' });
    expect(active.session.stop).not.toHaveBeenCalled();
    if (event === 'revoked') f.recorder.revoke({ viewId: 'database' });
    if (event === 'deleted') deleteBlock(f.note.editor.sharedRoot, f.target.blockId);
    if (event === 'destroyed') f.doc.destroy();
    if (event === 'replaced') {
      cb.onState('stopping');
      updateMeetingData(f.note.editor, f.target.blockId, { web_recording_id: 'a-new-session' });
    }

    expect(active.session.stop).toHaveBeenCalledTimes(1);
    cb.onTranscript('Late text', 0);
    cb.onPendingDuration(30);
    cb.onState('idle');
    expect(f.release).toHaveBeenCalledTimes(1);
    if (event === 'replaced') {
      expect(f.text()).toBe('');
      expect(f.read()?.web_recording_id).toBe('a-new-session');
      expect(f.read()?.pending_billing_duration).toBeUndefined();
    }
  }
);

it('leaves the note idle and retryable when the browser refuses the initial checkpoint', async () => {
  const f = fixture();

  jest.mocked(MeetingCheckpoint.prototype.begin).mockRejectedValueOnce(new Error('Quota exceeded'));
  jest.mocked(MeetingTranscription.prototype.start).mockImplementationOnce(async () => {
    await jest.mocked(MeetingTranscription).mock.calls[0][1].onReady?.();
  });
  const options = { ...f.note, target: f.target, source: 'microphone' as const, pendingDuration: 0, speakerLabels: true };

  await f.recorder.start(options);
  expect(MeetingRecordingError).toHaveBeenCalledWith('backupFailed');
  expect(f.recorder.getSnapshot().active).toBeUndefined();
  expect(f.read()?.web_recording_id).toBeUndefined();
  expect(f.read()?.recording_state).not.toBe('recording');
  expect(f.release).toHaveBeenCalledTimes(1);
  await f.recorder.start(options);
  expect(MeetingTranscription).toHaveBeenCalledTimes(2);
});

it.each(['unchanged', 'new-turn', 'new-session'])(
  'checks the session and transcript before recovery (%s)',
  async (change) => {
    const f = fixture();
    const { editor, transcriptId } = f.note;
    const backup: MeetingBackup = {
      ...f.target,
      owner: 'alice',
      id: 'first',
      createdAt: 1,
      updatedAt: 0,
      bytes: 12,
      sampleRate: 48000,
      pending: { transcriptId, text: 'Unfinished sentence' },
    };

    updateMeetingData(editor, f.target.blockId, {
      transcription_type: 'realtime',
      recording_state: 'recording',
      web_recording_id: 'first',
    });
    jest.mocked(listMeetingBackups).mockResolvedValue([backup]);
    await f.recorder.refresh();
    f.recorder.bindBackup(backup, f.note);
    if (change === 'new-turn')
      createLiveTranscriptWriter(editor, f.target.blockId, transcriptId, false)('Corrected sentence');
    if (change === 'new-session') {
      updateMeetingData(editor, f.target.blockId, { web_recording_id: 'second' });
      await expect(f.recorder.resolveBackup(backup, true)).rejects.toThrow();
      expect(f.read()?.web_recording_id).toBe('second');
      expect(f.recorder.consumeSummary('note', f.target.blockId)).toBe(false);
      return;
    }

    await f.recorder.resolveBackup(backup, true);
    expect(f.text()).toBe(change === 'new-turn' ? 'Corrected sentence' : 'Unfinished sentence');
    expect(f.read()?.recording_state).toBe('recorded');
    expect(f.recorder.consumeSummary('note', f.target.blockId)).toBe(true);
  }
);
