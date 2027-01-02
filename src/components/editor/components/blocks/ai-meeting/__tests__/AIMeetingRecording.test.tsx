import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { listMeetingBackups, MeetingCheckpoint } from '@/application/integrations/meeting-recovery';
import { MeetingTranscription } from '@/application/integrations/meeting-transcription';
import { getMeetingStreamingToken, reportMeetingDuration } from '@/application/services/js-services/http/meeting-api';
import { Role, SubscriptionInterval, SubscriptionPlan } from '@/application/types';
import { AuthInternalContext, AuthInternalContextType } from '@/components/app/contexts/AuthInternalContext';
import { RowPeekHostContext } from '@/components/database/row-peek/RowPeekGuards';

import { AIMeetingRecording } from '../AIMeetingRecording';
import { MeetingRecorderProvider } from '../MeetingRecorderProvider';

const mockEditor = { sharedRoot: {} };
const mockTranslate = (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key;
const mockGetSubscriptions = jest.fn();
let mockHosted = true;
let workspaceSequence = 0;
let mockMeetingData: Record<string, unknown>;

jest.mock('@/components/app/hooks/useServerInfo', () => ({
  useIsOfficialHosted: () => mockHosted,
  useServerHostingMode: () => mockHosted ? 'cloud' : 'self-hosted',
  useServerInfoState: () => ({ status: 'available' }),
}));
jest.mock('@/utils/server-info', () => ({
  ...jest.requireActual('@/utils/server-info'),
  getServerInfoSnapshot: () => ({ status: 'available', info: { enable_meeting: true } }),
}));

jest.mock('slate-react', () => ({ useSlateStatic: () => mockEditor }));
jest.mock('@/components/main/app.hooks', () => ({
  useAuthenticatedUserIdOptional: () => 'alice',
  useCurrentUserOptional: () => undefined,
}));
jest.mock('@/application/integrations/meeting-recovery');
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockTranslate }) }));
jest.mock('@/components/editor/EditorContext', () => ({
  useEditorContext: () => ({ getSubscriptions: mockGetSubscriptions }),
}));
jest.mock('@/application/slate-yjs/utils/yjs', () => ({
  getBlock: () => ({
    get: () => JSON.stringify(mockMeetingData),
    set: (_key: string, value: string) => {
      mockMeetingData = JSON.parse(value);
    },
  }),
  dataStringTOJson: (value: string) => JSON.parse(value),
}));
jest.mock('@/application/slate-yjs/utils/convert', () => ({ slateContentInsertToYData: jest.fn() }));
jest.mock('@/application/services/js-services/http/meeting-api', () => ({
  getMeetingStreamingToken: jest.fn(),
  reportMeetingDuration: jest.fn(),
}));

function stream() {
  const audio = { stop: jest.fn(), addEventListener: jest.fn() };

  return { audio, getAudioTracks: () => [audio], getTracks: () => [audio] };
}

class FakeSocket {
  static OPEN = 1;
  readyState = 1;
  bufferedAmount = 0;
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;
  constructor() {
    void Promise.resolve().then(() => this.message('Begin'));
  }
  message(type: string) {
    this.onmessage?.({ data: JSON.stringify({ type }) });
  }
  send(data: unknown) {
    if (data === JSON.stringify({ type: 'Terminate' })) void Promise.resolve().then(() => this.message('Termination'));
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
}

const flush = async () => {
  for (let index = 0; index < 40; index++) await Promise.resolve();
};

describe('AI meeting recording attempts', () => {
  const getUserMedia = jest.fn();
  let microphone: ReturnType<typeof stream>;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(MeetingCheckpoint.prototype.close).mockResolvedValue(undefined);
    mockHosted = true;
    workspaceSequence += 1;
    mockGetSubscriptions.mockReset().mockResolvedValue([]);
    mockMeetingData = {};
    microphone = stream();
    getUserMedia.mockReset().mockResolvedValue(microphone);
    jest.mocked(getMeetingStreamingToken).mockReset().mockResolvedValue({ token: 'temporary', expires_in_seconds: 60 });
    jest.mocked(reportMeetingDuration).mockReset().mockResolvedValue({ remaining_duration: 3600 });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    Object.assign(globalThis, {
      AudioContext: class {
        audioWorklet = { addModule: jest.fn().mockResolvedValue(undefined) };
        destination = {};
        createMediaStreamSource = () => ({ connect: jest.fn() });
        resume = async () => undefined;
        close = async () => undefined;
      },
      AudioWorkletNode: class {
        port = { onmessage: null };
        connect = jest.fn();
        disconnect = jest.fn();
      },
      MediaStream: class {},
      WebSocket: FakeSocket,
    });
  });

  afterEach(async () => {
    cleanup();
    // Also release a session if a regression has orphaned the component's ref.
    await MeetingTranscription['activeSession']?.stop();
  });

  function recording(pendingDuration = 0, transcriptSlot?: HTMLElement) {
    return (
      <AIMeetingRecording
        workspaceId={`workspace-${workspaceSequence}`}
        viewId='page'
        blockId='meeting'
        transcriptBlockId='transcript'
        transcriptSlot={transcriptSlot}
        pendingDuration={pendingDuration}
        onFinished={jest.fn()}
      />
    );
  }

  function mount(pendingDuration = 0, transcriptSlot?: HTMLElement) {
    return render(recording(pendingDuration, transcriptSlot));
  }

  async function start() {
    await act(async () => {
      fireEvent.click(screen.getByText('document.aiMeeting.startTranscribing'));
      await flush();
    });
  }

  async function stop() {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'document.aiMeeting.stopTranscribing' }));
      await flush();
    });
  }

  it('clears a competing note’s warning as soon as the current recording ends', async () => {
    jest.mocked(listMeetingBackups).mockResolvedValue([]);
    const workspaceId = `workspace-${workspaceSequence}`;

    render(
      <MeetingRecorderProvider workspaceId={workspaceId} userId='alice' enabled toView={jest.fn()}>
        {recording()}
        <AIMeetingRecording
          workspaceId={workspaceId}
          viewId='page'
          blockId='second'
          transcriptBlockId='second-transcript'
          onFinished={jest.fn()}
        />
      </MeetingRecorderProvider>
    );
    await act(async () => {
      fireEvent.click(screen.getAllByText('document.aiMeeting.startTranscribing')[0]);
      await flush();
    });
    await start();
    expect(screen.getByRole('alert').textContent).toBe('document.aiMeeting.recordingErrors.alreadyRecording');
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    await stop();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getAllByText('document.aiMeeting.startTranscribing')).toHaveLength(2);
  });

  it('shows a floating Stop only while the inline button is clipped and releases the microphone from there', async () => {
    jest.mocked(listMeetingBackups).mockResolvedValue([]);
    const original = Object.getOwnPropertyDescriptor(window, 'IntersectionObserver');
    const disconnect = jest.fn();
    const observe = jest.fn();
    let notify: IntersectionObserverCallback;

    Object.defineProperty(window, 'IntersectionObserver', {
      configurable: true,
      value: class {
        observe = observe;
        disconnect = disconnect;
        constructor(callback: IntersectionObserverCallback) {
          notify = callback;
        }
      },
    });

    try {
      render(
        <MeetingRecorderProvider workspaceId={`workspace-${workspaceSequence}`} userId='alice' enabled toView={jest.fn()}>
          {recording()}
        </MeetingRecorderProvider>
      );
      await start();
      const label = { name: 'document.aiMeeting.stopTranscribing' };
      const inline = screen.getByRole('button', label);
      const floating = () => screen.queryByRole('region', { name: 'document.aiMeeting.meetingSpace' });
      const visible = (...ratios: number[]) => act(() => {
        const entries = ratios.map((intersectionRatio) => ({
          target: inline, isIntersecting: intersectionRatio > 0, intersectionRatio,
        }));

        notify(entries as IntersectionObserverEntry[], {} as IntersectionObserver);
      });

      expect(observe).toHaveBeenCalledWith(inline);
      visible(1);
      expect(floating()).toBeNull();
      visible(0.8, 0.2);
      expect(floating()).not.toBeNull();
      visible(1);
      expect(floating()).toBeNull();
      visible(0);
      expect(microphone.audio.stop).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.click(within(floating()!).getByRole('button', label));
        await flush();
      });
      expect(microphone.audio.stop).toHaveBeenCalled();
      expect(disconnect).toHaveBeenCalled();
      expect(floating()).toBeNull();
    } finally {
      if (original) Object.defineProperty(window, 'IntersectionObserver', original);
      else Reflect.deleteProperty(window, 'IntersectionObserver');
    }
  });

  it('keeps Stop available while an active row is hidden for a permission check', async () => {
    jest.mocked(listMeetingBackups).mockResolvedValue([]);
    const workspaceId = `workspace-${workspaceSequence}`;
    const view = (suspended: boolean) => (
      <MeetingRecorderProvider workspaceId={workspaceId} userId='alice' enabled toView={jest.fn()}>
        <RowPeekHostContext.Provider value={{ retain: jest.fn(), suspended }}>
          <div hidden={suspended}>
            <AIMeetingRecording
              workspaceId={workspaceId}
              viewId='page'
              blockId='meeting'
              transcriptBlockId='transcript'
              onFinished={jest.fn()}
            />
          </div>
        </RowPeekHostContext.Provider>
      </MeetingRecorderProvider>
    );
    const { rerender } = render(view(false));
    const floating = () => screen.queryByRole('region', { name: 'document.aiMeeting.meetingSpace' });

    await start();
    expect(floating()).toBeNull();
    rerender(view(true));
    expect(floating()?.contains(screen.getByRole('button', { name: 'document.aiMeeting.stopTranscribing' }))).toBe(true);
    rerender(view(false));
    expect(floating()).toBeNull();
    expect(microphone.audio.stop).not.toHaveBeenCalled();
    await stop();
    expect(microphone.audio.stop).toHaveBeenCalled();
  });

  it('releases the microphone without publishing a live marker if recovery cannot start', async () => {
    jest.mocked(MeetingCheckpoint.prototype.begin).mockRejectedValueOnce(new Error('Quota exceeded'));
    mount();
    await start();
    expect(microphone.audio.stop).toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('document.aiMeeting.recordingErrors.backupFailed');
    expect(mockMeetingData.web_recording_id).toBeUndefined();
    expect(mockMeetingData.recording_state).not.toBe('recording');
  });

  it('requests only the microphone on the first click and releases it on Stop', async () => {
    const getDisplayMedia = jest.fn();

    Object.assign(navigator.mediaDevices, { getDisplayMedia });
    mount();
    expect(getUserMedia).not.toHaveBeenCalled();
    await start();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getDisplayMedia).not.toHaveBeenCalled();
    expect(screen.queryByText('document.aiMeeting.audioSourceHint')).toBeNull();
    await stop();
    expect(microphone.audio.stop).toHaveBeenCalled();
  });

  it.each([
    [SubscriptionPlan.Free, 'server'],
    [SubscriptionPlan.Free, 'local'],
    [SubscriptionPlan.Pro, 'server'],
    [SubscriptionPlan.Team, 'server'],
    [SubscriptionPlan.AIMax, 'server'],
    [SubscriptionPlan.AIMax, 'local'],
  ])('shows Pro guidance only for Free transcription exhaustion (%s, %s)', async (plan, source) => {
    const serverMessage = 'No transcription time remaining: 7200/7200 seconds used';

    mockGetSubscriptions.mockResolvedValue([{
      plan, currency: 'USD', price_cents: 2000, recurring_interval: SubscriptionInterval.Month,
    }]);
    if (source === 'server') {
      jest.mocked(getMeetingStreamingToken).mockRejectedValueOnce({ code: 1129, message: serverMessage });
    } else {
      jest.mocked(reportMeetingDuration).mockResolvedValueOnce({ remaining_duration: 0 });
    }

    mount(source === 'local' ? 15 : 0);
    expect(mockGetSubscriptions).not.toHaveBeenCalled();
    await start();
    await waitFor(() => expect(mockGetSubscriptions).toHaveBeenCalledTimes(1));

    if (plan === SubscriptionPlan.Free) {
      await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(
        'Ask the workspace owner to upgrade to Pro for more transcription time.'
      ));
    } else {
      expect(screen.getByRole('alert').textContent).toBe(
        source === 'server' ? 'This workspace has reached its transcription limit.' : 'document.aiMeeting.recordingErrors.quotaExceeded'
      );
    }

    expect(microphone.audio.stop).toHaveBeenCalled();
  });

  it('addresses the current Free workspace owner directly on recording exhaustion', async () => {
    const auth = {
      userWorkspaceInfo: { selectedWorkspace: { id: `workspace-${workspaceSequence}`, role: Role.Owner } },
    } as AuthInternalContextType;

    jest.mocked(getMeetingStreamingToken).mockRejectedValueOnce({ code: 1129 });
    render(<AuthInternalContext.Provider value={auth}>{recording()}</AuthInternalContext.Provider>);
    await start();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('document.aiMeeting.import.limitFree'));
    expect(microphone.audio.stop).toHaveBeenCalled();
  });

  it.each(['self-hosted', 'unavailable', 'unknown'])('preserves quota guidance when the plan is %s', async (kind) => {
    const serverMessage = 'Your transcription allowance is exhausted';
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    mockHosted = kind !== 'self-hosted';
    if (kind === 'unavailable') mockGetSubscriptions.mockRejectedValue(new Error('Billing unavailable'));
    if (kind === 'unknown') mockGetSubscriptions.mockResolvedValue(undefined);
    jest.mocked(getMeetingStreamingToken).mockRejectedValueOnce({ code: 1129, message: serverMessage });
    mount();
    await start();

    expect(screen.getByRole('alert').textContent).toBe('This workspace has reached its transcription limit.');
    if (kind === 'self-hosted') expect(mockGetSubscriptions).not.toHaveBeenCalled();
    else await waitFor(() => expect(errorLog).toHaveBeenCalled());
    expect(screen.getByRole('alert').textContent).toBe('This workspace has reached its transcription limit.');
    errorLog.mockRestore();
  });

  it('replaces one connection spinner with the listening prompt only after capture starts', async () => {
    let resolvePermission!: (input: ReturnType<typeof stream>) => void;
    const transcript = document.createElement('div');

    getUserMedia.mockImplementationOnce(() => new Promise((resolve) => { resolvePermission = resolve; }));
    const view = mount(0, transcript);

    await start();
    expect(transcript.textContent).toBe('document.aiMeeting.recordingState.starting');
    expect(transcript.querySelectorAll('img')).toHaveLength(1);
    expect(view.container.querySelectorAll('img')).toHaveLength(0);
    await act(async () => {
      resolvePermission(microphone);
      await flush();
    });
    expect(transcript.textContent).toBe('document.aiMeeting.recordingInput.listening');
    expect(transcript.querySelectorAll('img')).toHaveLength(0);
    expect(transcript.childElementCount).toBe(1);
    await stop();
    expect(transcript.textContent).toBe('');
  });

  it('keeps a newer recording controllable when cancelled microphone permission arrives late', async () => {
    let resolveFirst!: (value: unknown) => void;
    const firstMicrophone = stream();

    getUserMedia.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        })
    );
    const view = mount();

    await start();
    expect(screen.getByRole('status').textContent).toBe('document.aiMeeting.recordingState.starting');
    expect(screen.getByRole('status').querySelectorAll('img')).toHaveLength(1);
    await stop();
    await start();
    await act(async () => {
      resolveFirst(firstMicrophone);
      await flush();
    });
    expect(screen.getByRole('status').textContent).toBe('document.aiMeeting.recordingState.recording');
    expect(firstMicrophone.audio.stop).toHaveBeenCalled();
    expect(microphone.audio.stop).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();

    view.unmount();
    await flush();
    expect(microphone.audio.stop).toHaveBeenCalled();
  });

  it('releases the microphone when another client starts while the permission prompt is open', async () => {
    let resolvePermission!: (input: ReturnType<typeof stream>) => void;

    getUserMedia.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePermission = resolve;
        })
    );
    mount();
    await start();
    mockMeetingData = { recording_state: 'recording', transcription_type: 'realtime', title: 'Other device' };
    await act(async () => {
      resolvePermission(microphone);
      await flush();
    });

    expect(microphone.audio.stop).toHaveBeenCalled();
    expect(mockMeetingData).toEqual({
      recording_state: 'recording',
      transcription_type: 'realtime',
      title: 'Other device',
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('settles pending usage before retry and ignores late quota callbacks from a cancelled startup', async () => {
    let resolveFirst!: (value: { remaining_duration: number }) => void;

    jest.mocked(reportMeetingDuration).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        })
    );
    mockMeetingData.pending_billing_duration = 15;
    const view = mount(15);

    await start();
    const first = MeetingTranscription['activeSession'];

    try {
      await stop();
      expect(microphone.audio.stop).toHaveBeenCalled();
      expect(screen.getByRole('status').textContent).toBe('document.aiMeeting.recordingState.stopping');
      expect(screen.queryByText('document.aiMeeting.startTranscribing')).toBeNull();
      expect(mockMeetingData.pending_billing_duration).toBe(15);
    } finally {
      // Stop waits for this report, so always release it before test cleanup.
      await act(async () => {
        resolveFirst({ remaining_duration: 3600 });
        await flush();
      });
    }

    expect(mockMeetingData.pending_billing_duration).toBe(0);
    expect(getMeetingStreamingToken).not.toHaveBeenCalled();
    view.rerender(recording(0));
    microphone = stream();
    getUserMedia.mockImplementationOnce(async () => {
      // Replay the old callback before the new session publishes its live marker.
      mockMeetingData.pending_billing_duration = 17;
      first!['callbacks'].onPendingDuration(0);
      return microphone;
    });
    await start();
    expect(reportMeetingDuration).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toBe('document.aiMeeting.recordingState.recording');
    expect(mockMeetingData.pending_billing_duration).toBe(17);
    await stop();
    expect(microphone.audio.stop).toHaveBeenCalled();
  });

  it('shows permission guidance without a browser error code and allows a fresh attempt', async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException('Permission denied', 'NotAllowedError'));
    mount();
    await start();
    expect(screen.getByRole('alert').textContent).toBe('document.aiMeeting.recordingFailed');
    expect(getMeetingStreamingToken).not.toHaveBeenCalled();

    await start();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('document.aiMeeting.recordingState.recording');
    await stop();
    expect(microphone.audio.stop).toHaveBeenCalledTimes(1);
  });

  it('still reports the current startup failure and permits retry', async () => {
    jest.mocked(getMeetingStreamingToken).mockRejectedValueOnce(new Error('Token unavailable'));
    mount();
    await start();
    expect(screen.getByRole('alert').textContent).toContain('document.aiMeeting.recordingFailed');
    expect(microphone.audio.stop).toHaveBeenCalled();
    await start();
    expect(screen.getByRole('status').textContent).toBe('document.aiMeeting.recordingState.recording');
    expect(screen.queryByRole('alert')).toBeNull();
    await stop();
  });
});
