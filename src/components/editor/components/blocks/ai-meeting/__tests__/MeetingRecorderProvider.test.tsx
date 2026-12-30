import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useContext } from 'react';

import { listMeetingBackups, MeetingCheckpoint } from '@/application/integrations/meeting-recovery';
import { MeetingRecordingError, MeetingTranscription } from '@/application/integrations/meeting-transcription';
import { ViewPermissionPendingContext } from '@/components/app/contexts/AppNavigationContext';
import { useMeetingAvailability, useMeetingEnabled } from '@/components/app/hooks/useMeetingEnabled';
import { EditorPreviewContextProvider } from '@/components/editor/EditorPreviewContext';
import { updateServerInfo } from '@/utils/server-info';

import { updateMeetingData } from '../ai-meeting.import';
import { MeetingRecorderContext, useMeetingRecording } from '../MeetingRecorderContext';
import { MeetingRecorderProvider } from '../MeetingRecorderProvider';
import * as controls from '../MeetingRecordingControls';

import { meetingNote } from './meetingRecorderFixture';

import type { MeetingRecorder } from '../meeting-recorder';

jest.mock('@/application/integrations/meeting-transcription', () => ({
  ...jest.requireActual('@/application/integrations/meeting-transcription'),
  MeetingTranscription: jest.fn(() => ({ start: jest.fn(), stop: jest.fn(), elapsedMs: 0 })),
}));
jest.mock('@/application/integrations/meeting-recovery');
jest.mock('@/utils/cloud-base-url', () => ({ getCloudBaseURL: () => 'url' }));
jest.mock('@/utils/download', () => ({}));
jest.mock('@/application/services/domains', () => ({ AuthService: {} }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const server = (enable_meeting: boolean, ai_enabled = true) =>
  updateServerInfo('url', { status: 'available', info: { enable_page_history: true, enable_meeting, ai_enabled } });

beforeEach(() => {
  jest.clearAllMocks();
  server(true);
  jest.mocked(MeetingCheckpoint.prototype.close).mockResolvedValue(undefined);
  jest.mocked(listMeetingBackups).mockResolvedValue([]);
});

afterEach(() => {
  jest.restoreAllMocks();
});

async function recording(initialPreview = false) {
  const { target, note, read } = meetingNote();
  let recorder!: MeetingRecorder;
  const finished = jest.fn();

  function Note({ editable = false }: { editable?: boolean }) {
    useMeetingRecording(
      note.editor,
      target.viewId,
      target.blockId,
      note.transcriptId,
      read()?.web_recording_id,
      editable,
      false,
      finished
    );
    return null;
  }

  function Consumer() {
    recorder = useContext(MeetingRecorderContext)!;
    const enabled = useMeetingEnabled();

    return enabled ? <span>Can start</span> : null;
  }

  type Permission = 'pending' | 'writable' | 'readOnly';
  function Workspace({ preview, permission }: { preview: boolean; permission?: Permission }) {
    const availability = useMeetingAvailability();

    return (
      <MeetingRecorderProvider enabled={availability} userId='alice' workspaceId='work' toView={async () => undefined}>
        <Consumer />
        {preview && (
          <EditorPreviewContextProvider enabled>
            <Note />
          </EditorPreviewContextProvider>
        )}
        {permission && (
          <ViewPermissionPendingContext.Provider value={permission === 'pending'}>
            <Note editable={permission === 'writable'} />
          </ViewPermissionPendingContext.Provider>
        )}
      </MeetingRecorderProvider>
    );
  }

  const view = render(<Workspace preview={initialPreview} />);

  await act(async () => {
    await recorder.start({ ...note, target, source: 'microphone', pendingDuration: 0, speakerLabels: true });
    const callbacks = jest.mocked(MeetingTranscription).mock.calls[0][1];

    await callbacks.onReady?.();
    callbacks.onState('recording');
  });

  return {
    recorder,
    read,
    session: recorder.getSnapshot().active!.session,
    callbacks: jest.mocked(MeetingTranscription).mock.calls[0][1],
    preview: () => view.rerender(<Workspace preview />),
    showNote: (permission: Permission) => view.rerender(<Workspace preview={false} permission={permission} />),
    unmount: view.unmount,
  };
}

it('keeps the floating controls compact and the stop action distinct while paused', async () => {
  const { callbacks } = await recording();
  const panel = screen.getByRole('region', { name: 'document.aiMeeting.meetingSpace' });

  expect(Array.from(panel.classList)).toEqual(expect.arrayContaining(['p-300', 'gap-1.5', 'shadow-toolbar']));
  const buttons = within(panel);
  const stop = buttons.getByRole('button', { name: 'document.aiMeeting.stopTranscribing' });

  expect(stop.classList.contains('text-text-error')).toBe(true);
  expect(buttons.getByRole('button', { name: 'document.aiMeeting.pauseTranscribing' })).toBeTruthy();
  await act(async () => callbacks.onState('paused'));
  expect(buttons.getByRole('button', { name: 'document.aiMeeting.resumeTranscribing' })).toBeTruthy();
  expect(buttons.getByRole('button', { name: 'document.aiMeeting.stopTranscribing' })).toBe(stop);
});

it('emphasizes recovery and requires a destructive confirmation before discarding', async () => {
  const { target, note } = meetingNote();
  const backup = {
    ...target, id: 'backup', owner: 'alice', createdAt: 1, updatedAt: 1, bytes: 12, sampleRate: 48000,
    pending: { transcriptId: note.transcriptId, text: 'Unfinished sentence' },
  };

  updateMeetingData(note.editor, target.blockId, {
    transcription_type: 'realtime', recording_state: 'recording', web_recording_id: backup.id,
  });
  jest.mocked(listMeetingBackups).mockResolvedValue([backup]);
  let recorder!: MeetingRecorder;

  function Consumer() {
    recorder = useContext(MeetingRecorderContext)!;
    return null;
  }

  render(
    <MeetingRecorderProvider enabled userId='alice' workspaceId='work' toView={async () => undefined}>
      <Consumer />
    </MeetingRecorderProvider>
  );
  const discard = 'document.aiMeeting.recovery.discard';

  await screen.findByRole('button', { name: discard });
  act(() => {
    recorder.bindBackup(backup, note);
  });
  const restore = screen.getByRole('button', { name: 'document.aiMeeting.recovery.restore' });

  expect(restore.classList.contains('bg-fill-theme-thick')).toBe(true);
  const resolve = jest.spyOn(recorder, 'resolveBackup').mockResolvedValue(undefined);

  fireEvent.click(screen.getByRole('button', { name: discard }));
  expect(resolve).not.toHaveBeenCalled();
  const confirm = within(screen.getByRole('alertdialog')).getByRole('button', { name: discard });

  expect(confirm.classList.contains('bg-fill-error-thick')).toBe(true);
  await act(async () => { fireEvent.click(confirm); });
  expect(resolve).toHaveBeenCalledWith(backup, false);
});

it('survives a pending permission probe on return but stops on a confirmed read-only note', async () => {
  const { showNote, session } = await recording();

  showNote('pending');
  showNote('writable');
  showNote('pending');
  expect(session.stop).not.toHaveBeenCalled();
  showNote('readOnly');
  expect(session.stop).toHaveBeenCalledTimes(1);
});

it('keeps the cause of an interrupted recording visible without a mounted note or backup', async () => {
  const { callbacks, read } = await recording();

  await act(async () => {
    callbacks.onTranscript('First sentence', 0);
    callbacks.onError(new MeetingRecordingError('leaseLost'));
    callbacks.onState('stopping');
    callbacks.onError(new Error('Final usage report failed'));
    callbacks.onState('idle');
  });
  expect(read()?.web_recording_id).toBeUndefined();
  expect(screen.getByRole('alert').textContent).toBe('document.aiMeeting.recordingErrors.leaseLost');
  fireEvent.click(screen.getByRole('button', { name: 'document.aiMeeting.dismiss' }));
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each([true, false])('ignores read-only mirrors regardless of mount order (preview first = %s)', async (before) => {
  const { preview, session, callbacks, read } = await recording(before);

  if (!before) preview();
  expect(session.stop).not.toHaveBeenCalled();
  await act(async () => callbacks.onState('idle'));
  expect(read()?.recording_state).toBe('idle');
});

it.each(['meetings', 'AI', 'unmount'])(
  'keeps recording through failed checks until explicitly stopped by %s',
  async (reason) => {
    const { session, unmount } = await recording();

    for (const status of ['loading', 'unavailable'] as const) {
      act(() => updateServerInfo('url', { status }));
      expect(screen.queryByText('Can start')).toBeNull();
      expect(screen.getByText('document.aiMeeting.checkingAvailability')).toBeTruthy();
      expect(session.stop).not.toHaveBeenCalled();
    }

    act(() => server(true));
    expect(screen.getByText('Can start')).toBeTruthy();
    expect(screen.queryByText('document.aiMeeting.checkingAvailability')).toBeNull();
    expect(session.stop).not.toHaveBeenCalled();
    if (reason === 'unmount') unmount();
    else act(() => server(reason !== 'meetings', reason !== 'AI'));
    expect(session.stop).toHaveBeenCalledTimes(1);
  }
);

it('sends partial words to the note without rerendering the floating controls', async () => {
  const renders = jest.spyOn(controls, 'MeetingRecordingControls');
  const { callbacks, recorder } = await recording();
  const listener = jest.fn();
  const unsubscribe = recorder.subscribePartial(listener);

  renders.mockClear();
  for (let i = 0; i < 10; i++) await act(async () => callbacks.onPartial('Word ' + i));
  expect(listener).toHaveBeenCalledTimes(10);
  expect(recorder.getPartial()).toBe('Word 9');
  expect(renders).not.toHaveBeenCalled();
  await act(async () => callbacks.onState('paused'));
  expect(screen.getByText('document.aiMeeting.resumeTranscribing')).toBeTruthy();
  await act(async () => callbacks.onState('recording'));
  expect(screen.getByText('document.aiMeeting.pauseTranscribing')).toBeTruthy();
  await act(async () => callbacks.onState('idle'));
  expect(recorder.getPartial()).toBe('');
  unsubscribe();
});
