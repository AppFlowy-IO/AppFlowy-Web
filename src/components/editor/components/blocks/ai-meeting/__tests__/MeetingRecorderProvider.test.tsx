import { EventEmitter } from 'events';

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useContext } from 'react';

import { APP_EVENTS } from '@/application/constants';
import { deleteMeetingBackup, listMeetingBackups, MeetingCheckpoint } from '@/application/integrations/meeting-recovery';
import { MeetingRecordingError, MeetingTranscription } from '@/application/integrations/meeting-transcription';
import { AccessService } from '@/application/services/domains';
import { Types } from '@/application/types';
import { AppEventEmitterContext } from '@/components/app/contexts/AppEventEmitterContext';
import { ViewPermissionPendingContext } from '@/components/app/contexts/AppNavigationContext';
import { useMeetingAvailability, useMeetingEnabled } from '@/components/app/hooks/useMeetingEnabled';
import { RowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';
import { RowPeekSurface } from '@/components/database/row-peek/RowPeekSurface';
import { EditorPreviewContextProvider } from '@/components/editor/EditorPreviewContext';
import { updateServerInfo } from '@/utils/server-info';

import { updateMeetingData } from '../ai-meeting.import';
import { MeetingRecorder } from '../meeting-recorder';
import { MeetingRecorderContext, useMeetingRecording } from '../MeetingRecorderContext';
import { MeetingRecorderProvider } from '../MeetingRecorderProvider';
import * as controls from '../MeetingRecordingControls';

import { meetingNote } from './meetingRecorderFixture';

jest.unmock('lodash-es/isEqual');
jest.mock('@/application/integrations/meeting-transcription', () => ({
  ...jest.requireActual('@/application/integrations/meeting-transcription'),
  MeetingTranscription: jest.fn(() => ({ start: jest.fn(), stop: jest.fn(), elapsedMs: 0 })),
}));
jest.mock('@/application/integrations/meeting-recovery');
jest.mock('@/utils/cloud-base-url', () => ({ getCloudBaseURL: () => 'url' }));
jest.mock('@/utils/download', () => ({}));
jest.mock('@/application/services/domains', () => ({ AuthService: {}, AccessService: { getObjectPermission: jest.fn() } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'ja-JP' } }) }));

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

async function recording(initialPreview = false, inRow = true, prepare?: () => Promise<boolean>) {
  const { target: row, note, read } = meetingNote();
  const target = inRow ? { ...row, databaseId: 'db' } : { ...row, rowId: undefined, databaseViewId: undefined };
  const events = new EventEmitter();
  let recorder!: MeetingRecorder;
  const finished = jest.fn();
  const toView = jest.fn(async () => undefined);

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
      <MeetingRecorderProvider enabled={availability} userId='alice' workspaceId='work' toView={toView}>
        <Consumer />
        {prepare && (
          <RowPeekLayout>
            <RowPeekSurface open mode='side' onClose={jest.fn()} closeImmediately={jest.fn()} prepare={prepare}>
              <input aria-label='Draft' />
            </RowPeekSurface>
          </RowPeekLayout>
        )}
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

  const view = render(<Workspace preview={initialPreview} />, {
    wrapper: ({ children }) => <AppEventEmitterContext.Provider value={events}>{children}</AppEventEmitterContext.Provider>,
  });

  await act(async () => {
    await recorder.start({ ...note, target, source: 'microphone', pendingDuration: 0, speakerLabels: true });
    const callbacks = jest.mocked(MeetingTranscription).mock.calls[0][1];

    await callbacks.onReady?.();
    callbacks.onState('recording');
  });

  return {
    recorder,
    events,
    read,
    toView,
    session: recorder.getSnapshot().active!.session,
    callbacks: jest.mocked(MeetingTranscription).mock.calls[0][1],
    preview: () => view.rerender(<Workspace preview />),
    showNote: (permission: Permission) => view.rerender(<Workspace preview={false} permission={permission} />),
    unmount: view.unmount,
  };
}

it.each([false, true])('respects a live row draft veto when returning to a recording (row=%s)', async (inRow) => {
  const prepare = jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const { toView, session } = await recording(false, inRow, prepare);
  const open = screen.getByRole('button', { name: 'document.aiMeeting.openMeeting' });

  await act(async () => { fireEvent.click(open); });
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(toView).not.toHaveBeenCalled();
  expect(session.stop).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(open); });
  expect(toView).toHaveBeenCalledTimes(1);
  expect(toView).toHaveBeenCalledWith(inRow ? 'database' : 'note', inRow ? 'row' : expect.any(String));
});

it('offers only stop and return in the floating bar, including when paused', async () => {
  const { callbacks, session, toView } = await recording();
  const panel = screen.getByRole('region', { name: 'document.aiMeeting.meetingSpace' });
  const buttons = within(panel);
  const open = buttons.getByRole('button', { name: 'document.aiMeeting.openMeeting' });
  const stop = buttons.getByRole('button', { name: 'document.aiMeeting.stopTranscribing' });

  expect(buttons.getAllByRole('button')).toEqual([stop, open]);
  expect(buttons.queryByText('document.aiMeeting.meetingSpace')).toBeNull();
  expect(open.textContent).toBe('');
  expect(stop.classList.contains('text-text-error')).toBe(true);
  fireEvent.click(open);
  expect(toView).toHaveBeenCalledWith('database', 'row');
  expect(session.stop).not.toHaveBeenCalled();

  await act(async () => callbacks.onState('paused'));
  expect(buttons.getAllByRole('button')).toEqual([stop, open]);
  expect(buttons.getByRole('status').textContent).toBe('document.aiMeeting.recordingState.paused');
  fireEvent.click(stop);
  await act(async () => callbacks.onState('stopping'));
  expect((stop as HTMLButtonElement).disabled).toBe(true);
  expect(stop.getAttribute('aria-busy')).toBe('true');
  expect(buttons.getByRole('status').textContent).toBe('document.aiMeeting.recordingState.stopping');
  expect(stop.querySelectorAll('img')).toHaveLength(1);
  expect(stop.querySelector('.ai-meeting-stop-content')?.classList.contains('invisible')).toBe(true);
  fireEvent.click(stop);
  expect(session.stop).toHaveBeenCalledTimes(1);
  fireEvent.click(open);
  expect(toView).toHaveBeenCalledTimes(2);
});

it('updates only the waveform inside Stop from captured audio and rests when paused', async () => {
  const renders = jest.spyOn(controls, 'FloatingRecordingControls');
  const { callbacks, recorder } = await recording();
  const stop = screen.getByRole('button', { name: 'document.aiMeeting.stopTranscribing' });
  const heights = () => Array.from(stop.querySelectorAll<HTMLElement>('[aria-hidden] > span'), (bar) => bar.style.height);
  const audio = (sample: number) => callbacks.onAudio?.(new Int16Array([sample, -sample]).buffer, 48000);
  const silent = ['3px', '3px', '3px', '3px'];
  const changed = jest.fn();
  const unsubscribe = recorder.subscribe(changed);

  renders.mockClear();
  await act(async () => audio(1));
  expect(heights()).toEqual(silent);
  await act(async () => audio(8000));
  expect(heights().every((height) => parseFloat(height) > 3)).toBe(true);
  await act(async () => audio(0));
  expect(heights()).toEqual(silent);
  await act(async () => audio(8000));
  expect(changed).not.toHaveBeenCalled();
  expect(renders).not.toHaveBeenCalled();
  expect(MeetingCheckpoint.prototype.audio).toHaveBeenCalledTimes(4);
  unsubscribe();

  await act(async () => callbacks.onState('paused'));
  await act(async () => audio(8000));
  expect(heights()).toEqual(silent);
  await act(async () => callbacks.onState('recording'));
  await act(async () => audio(8000));
  expect(heights()).not.toEqual(silent);
});

it('reconciles the matching discarded session when a cached note receives its recording ID', async () => {
  const { target, note, read } = meetingNote();
  const recorder = new MeetingRecorder('work', 'alice');
  const marker = {
    ...target, id: 'session', owner: 'alice', createdAt: 1, updatedAt: 0, bytes: 0, sampleRate: 48000, discarded: true,
  };

  jest.mocked(listMeetingBackups).mockResolvedValueOnce([{ ...marker, id: 'older' }, marker]);
  jest.mocked(deleteMeetingBackup).mockResolvedValue(undefined);
  await recorder.refresh();

  function Note() {
    useMeetingRecording(
      note.editor, target.viewId, target.blockId, note.transcriptId, read()?.web_recording_id, true, false, jest.fn()
    );
    return null;
  }

  const view = render(<Note />, {
    wrapper: ({ children }) => <MeetingRecorderContext.Provider value={recorder}>{children}</MeetingRecorderContext.Provider>,
  });

  expect(deleteMeetingBackup).not.toHaveBeenCalled();
  updateMeetingData(note.editor, target.blockId, {
    transcription_type: 'realtime', recording_state: 'recording', web_recording_id: marker.id,
  });
  await act(async () => { view.rerender(<Note />); });
  expect(read()?.recording_state).toBe('idle');
  expect(deleteMeetingBackup).toHaveBeenCalledTimes(1);
  expect(deleteMeetingBackup).toHaveBeenCalledWith(marker);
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

  const more = await screen.findByRole('button', { name: 'button.more' });

  expect(screen.getByText('document.aiMeeting.recovery.title')).toBeTruthy();
  expect(screen.getByText(new Date(backup.createdAt).toLocaleString('ja-JP'))).toBeTruthy();
  expect(screen.getByRole('button', { name: 'document.aiMeeting.openMeeting' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'document.aiMeeting.recovery.restore' })).toBeNull();
  expect(screen.queryByText(discard)).toBeNull();
  expect(screen.queryByText('document.aiMeeting.recovery.later')).toBeNull();
  act(() => {
    recorder.bindBackup(backup, note);
  });
  const restore = screen.getByRole('button', { name: 'document.aiMeeting.recovery.restore' });

  expect(restore.classList.contains('bg-fill-theme-thick')).toBe(true);
  const resolve = jest.spyOn(recorder, 'resolveBackup').mockResolvedValue(undefined);

  expect(screen.queryByRole('button', { name: 'document.aiMeeting.openMeeting' })).toBeNull();
  expect(screen.getByRole('button', { name: 'document.aiMeeting.recovery.download' })).toBeTruthy();
  fireEvent.keyDown(more, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: discard }));
  expect(resolve).not.toHaveBeenCalled();
  const confirm = within(await screen.findByRole('alertdialog')).getByRole('button', { name: discard });

  expect(confirm.classList.contains('bg-fill-error-thick')).toBe(true);
  await act(async () => { fireEvent.click(confirm); });
  expect(resolve).toHaveBeenCalledWith(backup, false);
});

it('defers recovery from More without discarding a backup with no audio', async () => {
  const { target, note } = meetingNote();
  const backup = {
    ...target, id: 'pending', owner: 'alice', createdAt: 1, updatedAt: 1, bytes: 0, sampleRate: 48000,
    pending: { transcriptId: note.transcriptId, text: 'Unfinished sentence' },
  };
  const resolve = jest.spyOn(MeetingRecorder.prototype, 'resolveBackup').mockResolvedValue(undefined);

  jest.mocked(listMeetingBackups).mockResolvedValue([backup]);
  render(
    <MeetingRecorderProvider enabled userId='alice' workspaceId='work' toView={async () => undefined}>
      <div />
    </MeetingRecorderProvider>
  );
  const more = await screen.findByRole('button', { name: 'button.more' });

  expect(screen.queryByRole('button', { name: 'document.aiMeeting.recovery.download' })).toBeNull();
  fireEvent.keyDown(more, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: 'document.aiMeeting.recovery.later' }));
  expect(screen.queryByText('document.aiMeeting.recovery.title')).toBeNull();
  expect(resolve).not.toHaveBeenCalled();
});

const readOnly = {
  object_id: 'db', collab_type: Types.Database, governing_view_id: 'database', access_level: null,
  can_read: true, can_write: false, can_comment: false, can_share: false,
};

it('checks the original row database after navigation and stops on a confirmed downgrade', async () => {
  const { events, session } = await recording();
  const probe = jest.mocked(AccessService.getObjectPermission);

  probe.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(readOnly);
  await act(async () => { events.emit(APP_EVENTS.PERMISSION_CHANGED); });
  expect(probe).toHaveBeenCalledWith('work', 'db', Types.Database);
  expect(session.stop).not.toHaveBeenCalled();
  await act(async () => { events.emit(APP_EVENTS.WEBSOCKET_STATUS, WebSocket.OPEN); });
  expect(session.stop).toHaveBeenCalledTimes(1);
});

it('ignores an outdated read-only answer for a retained page after a newer grant', async () => {
  const { events, session } = await recording(false, false);
  const permission = { ...readOnly, object_id: 'note', collab_type: Types.Document };
  let resolve!: (value: typeof permission) => void;
  const probe = jest.mocked(AccessService.getObjectPermission);

  probe.mockImplementationOnce(() => new Promise((done) => { resolve = done; }))
    .mockResolvedValueOnce({ ...permission, can_write: true })
    .mockResolvedValueOnce(permission);
  await act(async () => { events.emit(APP_EVENTS.SHARE_VIEWS_CHANGED); });
  expect(probe).toHaveBeenCalledWith('work', 'note', Types.Document);
  await act(async () => { events.emit(APP_EVENTS.PERMISSION_CHANGED); });
  await act(async () => { resolve(permission); });
  expect(session.stop).not.toHaveBeenCalled();
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(session.stop).toHaveBeenCalledTimes(1);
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

it('keeps an automatic usage stop visible after a confirmed transcript finishes without recovery', async () => {
  const { callbacks, read, recorder } = await recording();

  await act(async () => {
    callbacks.onTranscript('First sentence', 0);
    callbacks.onUsageStop('usageReportFailed');
    callbacks.onState('stopping');
    callbacks.onPendingDuration(60, { sourceDomain: 'transport', transportFailure: 'timeout' });
    callbacks.onState('idle');
  });
  expect(read()?.recording_state).toBe('recorded');
  expect(read()?.pending_billing_duration).toBe(60);
  expect(recorder.getSnapshot().error).toBeUndefined();
  expect(MeetingCheckpoint.prototype.close).toHaveBeenCalledWith(false);
  expect(screen.getByRole('alert').textContent).toBe('document.aiMeeting.recordingErrors.usageReportFailed');
  fireEvent.click(screen.getByRole('button', { name: 'document.aiMeeting.dismiss' }));
  expect(screen.queryByRole('alert')).toBeNull();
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
  expect(screen.queryByRole('button', { name: 'button.more' })).toBeNull();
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

it('only prompts for speech during an empty, healthy live recording', async () => {
  const { recorder, callbacks } = await recording();
  const active = recorder.getSnapshot().active!;
  const transcriptSlot = document.createElement('div');
  const props = { active, recorder, transcriptSlot, hasError: false, hasTranscript: false };
  const { rerender } = render(<controls.MeetingRecordingControls {...props} />);
  const listening = 'document.aiMeeting.recordingInput.listening';

  expect(transcriptSlot.textContent).toBe(listening);
  for (const state of ['paused', 'resuming', 'stopping'] as const) {
    rerender(<controls.MeetingRecordingControls {...props} active={{ ...active, state }} />);
    expect(transcriptSlot.textContent).toBe('');
  }

  rerender(<controls.MeetingRecordingControls {...props} hasError />);
  expect(transcriptSlot.textContent).toBe('');
  rerender(<controls.MeetingRecordingControls {...props} />);
  expect(transcriptSlot.textContent).toBe(listening);
  await act(async () => callbacks.onPartial('Hello'));
  expect(transcriptSlot.textContent).toBe('Hello');
  rerender(<controls.MeetingRecordingControls {...props} hasTranscript />);
  await act(async () => callbacks.onPartial(''));
  expect(transcriptSlot.textContent).toBe('');
  await act(async () => callbacks.onState('idle'));
});

it('sends partial words to the note without rerendering the floating controls', async () => {
  const renders = jest.spyOn(controls, 'FloatingRecordingControls');
  const { callbacks, recorder } = await recording();
  const listener = jest.fn();
  const unsubscribe = recorder.subscribePartial(listener);

  renders.mockClear();
  for (let i = 0; i < 10; i++) await act(async () => callbacks.onPartial('Word ' + i));
  expect(listener).toHaveBeenCalledTimes(10);
  expect(recorder.getPartial()).toBe('Word 9');
  expect(renders).not.toHaveBeenCalled();
  await act(async () => callbacks.onState('paused'));
  expect(screen.getByRole('status').textContent).toBe('document.aiMeeting.recordingState.paused');
  await act(async () => callbacks.onState('recording'));
  expect(screen.getByRole('status').textContent).toBe('document.aiMeeting.recordingState.recording');
  await act(async () => callbacks.onState('idle'));
  expect(recorder.getPartial()).toBe('');
  unsubscribe();
});
