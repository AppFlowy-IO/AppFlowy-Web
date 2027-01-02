import { getServerInfo } from '@/application/services/js-services/http/auth-api';
import { coordinateMeeting, getMeetingStreamingToken, reportMeetingDuration } from '@/application/services/js-services/http/meeting-api';

import { MeetingTranscription } from '../meeting-transcription';

jest.mock('@/application/services/js-services/http/auth-api', () => ({ getServerInfo: jest.fn() }));
jest.mock('@/application/services/js-services/http/meeting-api', () => ({
  coordinateMeeting: jest.fn(),
  getMeetingStreamingToken: jest.fn(),
  reportMeetingDuration: jest.fn(),
}));
jest.mock('@/utils/server-info', () => ({
  getServerInfoSnapshot: () =>
    mockUnavailable
      ? { status: 'unavailable' }
      : { status: 'available', info: { enable_meeting: true, enable_meeting_coordination: mockCoordinate } },
}));
let mockCoordinate: boolean | undefined;
let mockUnavailable = false;
const api = jest.mocked({ coordinateMeeting, getMeetingStreamingToken, reportMeetingDuration });
const flush = async () => {
  for (let index = 0; index < 20; index++) await Promise.resolve();
};

const track = (deviceId = 'default') =>
  Object.assign(new EventTarget(), { stop: jest.fn(), getSettings: () => ({ deviceId }) });
const stream = (hasAudio = true, deviceId = 'default') => {
  const audio = track(deviceId);
  const video = track();

  return { audio, video, getAudioTracks: () => (hasAudio ? [audio] : []), getTracks: () => [audio, video] };
};

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket;
  readyState = 1;
  bufferedAmount = 0;
  onmessage?: (event: { data: string }) => void;
  onerror?: () => void;
  onclose?: () => void;
  send = jest.fn((data: unknown) => {
    if (data === JSON.stringify({ type: 'Terminate' }))
      void Promise.resolve().then(() => this.message({ type: 'Termination' }));
  });
  close = jest.fn(() => {
    this.readyState = 3;
    this.onclose?.();
  });
  constructor(readonly url: string) {
    FakeSocket.last = this;
    void Promise.resolve().then(() => this.message({ type: 'Begin' }));
  }
  message(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
}

describe('browser meeting transcription resource lifecycle', () => {
  const getUserMedia = jest.fn();
  const getDisplayMedia = jest.fn();
  const closeContext = jest.fn();
  const connectSource = jest.fn();
  const disconnectSource = jest.fn();
  const disconnect = jest.fn();
  let contextState: AudioContextState;
  const resumeContext = jest.fn(async () => {
    contextState = 'running';
  });
  const callbacks = {
    onState: jest.fn(),
    onPartial: jest.fn(),
    onTranscript: jest.fn(),
    onError: jest.fn(),
    onUsageStop: jest.fn(),
    onPendingDuration: jest.fn(),
  };
  let session: MeetingTranscription;
  let microphone: ReturnType<typeof stream>;
  let display: ReturnType<typeof stream>;
  let contextSampleRate: number;
  let processorPort: { onmessage: ((event: MessageEvent<ArrayBuffer>) => void) | null };

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-21T08:00:00Z'));
    jest.clearAllMocks();
    microphone = stream();
    display = stream();
    contextState = 'running';
    contextSampleRate = 48_000;
    processorPort = { onmessage: null };
    getUserMedia.mockResolvedValue(microphone);
    getDisplayMedia.mockResolvedValue(display);
    api.getMeetingStreamingToken.mockResolvedValue({ token: 'temporary-token', expires_in_seconds: 60 });
    api.reportMeetingDuration.mockResolvedValue({ remaining_duration: 3600 });
    closeContext.mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia, getDisplayMedia } });
    Object.assign(globalThis, {
      AudioContext: class {
        sampleRate: number;
        audioWorklet = { addModule: jest.fn().mockResolvedValue(undefined) };
        destination = {};
        constructor(options?: AudioContextOptions) {
          this.sampleRate = options?.sampleRate ?? contextSampleRate;
        }
        get state() {
          return contextState;
        }
        createMediaStreamSource = (input: MediaStream) => {
          // Firefox rejects captured audio when the context uses another rate.
          if (this.sampleRate !== contextSampleRate) {
            throw new DOMException(
              'Connecting captured audio to a context at a different sample rate is not supported',
              'NotSupportedError'
            );
          }

          return { connect: connectSource, disconnect: () => disconnectSource(input.getAudioTracks()[0]) };
        };
        resume = resumeContext;
        close = closeContext;
      },
      AudioWorkletNode: class {
        port = processorPort;
        connect = jest.fn();
        disconnect = disconnect;
      },
      MediaStream: class {
        constructor(private readonly tracks: MediaStreamTrack[]) {}
        getAudioTracks() {
          return this.tracks;
        }
      },
      WebSocket: FakeSocket,
    });
    session = new MeetingTranscription('workspace', callbacks);
  });
  afterEach(async () => {
    await session.stop();
    jest.useRealTimers();
  });

  it('waits for a pending startup charge to be acknowledged before Stop releases the note', async () => {
    let finish!: (usage: { remaining_duration: number }) => void;

    api.reportMeetingDuration.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const starting = session.start('microphone', 17).catch(() => undefined);

    await jest.advanceTimersByTimeAsync(0);
    expect(api.reportMeetingDuration).toHaveBeenCalledWith('workspace', 17);
    const stopping = session.stop();

    await jest.advanceTimersByTimeAsync(0);
    expect(callbacks.onState).not.toHaveBeenCalledWith('idle');
    finish({ remaining_duration: 3600 });
    await Promise.all([stopping, starting]);
    expect(callbacks.onPendingDuration).toHaveBeenCalledWith(0);
    expect(callbacks.onState).toHaveBeenLastCalledWith('idle');
    expect(api.reportMeetingDuration).toHaveBeenCalledTimes(1);
  });

  describe('coordination with Desktop', () => {
    beforeEach(() => {
      mockCoordinate = true;
      jest.mocked(getServerInfo).mockReset().mockResolvedValue({
        enable_page_history: false, enable_meeting: true, enable_meeting_coordination: false,
      });
      api.coordinateMeeting.mockReset().mockResolvedValue({ status: 'granted', ttl_seconds: 90 });
    });
    afterEach(() => {
      mockCoordinate = undefined;
      mockUnavailable = false;
    });

    it('denies a competing start before requesting the mic, token or streaming any audio', async () => {
      api.coordinateMeeting.mockResolvedValueOnce({ status: 'busy', client: 'desktop' });
      await expect(session.start('meeting')).rejects.toMatchObject({ code: 'desktopRecording' });
      expect(getUserMedia).not.toHaveBeenCalled();
      expect(api.getMeetingStreamingToken).not.toHaveBeenCalled();
      expect(display.audio.stop).toHaveBeenCalled();
      expect(display.video.stop).toHaveBeenCalled();
      expect(api.coordinateMeeting).toHaveBeenCalledTimes(1);
    });

    it.each([404, 503])('does not bypass an advertised coordinator after HTTP %i', async (httpStatus) => {
      api.coordinateMeeting.mockRejectedValueOnce({ httpStatus });
      await expect(session.start('microphone')).rejects.toMatchObject({ code: 'coordinationFailed' });
      expect(getUserMedia).not.toHaveBeenCalled();
      expect(api.getMeetingStreamingToken).not.toHaveBeenCalled();
    });

    it('observes activation during display selection before asking for the microphone', async () => {
      mockCoordinate = false;
      getDisplayMedia.mockImplementationOnce(async () => {
        mockCoordinate = true;
        return display;
      });
      api.coordinateMeeting.mockResolvedValueOnce({ status: 'busy', client: 'desktop' });
      await expect(session.start('meeting')).rejects.toMatchObject({ code: 'desktopRecording' });
      expect(display.audio.stop).toHaveBeenCalled();
      expect(getUserMedia).not.toHaveBeenCalled();
    });

    it('checks a cached off before starting and honors a newly active Desktop lease', async () => {
      mockCoordinate = false;
      jest.mocked(getServerInfo).mockResolvedValueOnce({
        enable_page_history: false, enable_meeting: true, enable_meeting_coordination: true,
      });
      api.coordinateMeeting.mockResolvedValueOnce({ status: 'busy', client: 'desktop' });
      await expect(session.start('microphone')).rejects.toMatchObject({ code: 'desktopRecording' });
      expect(getUserMedia).not.toHaveBeenCalled();
      expect(api.getMeetingStreamingToken).not.toHaveBeenCalled();
    });

    it('cancels a delayed capability check before microphone permission', async () => {
      mockCoordinate = false;
      let confirm!: () => void;

      jest.mocked(getServerInfo).mockReturnValueOnce(
        new Promise((resolve) => {
          confirm = () => resolve({ enable_page_history: false, enable_meeting: true, enable_meeting_coordination: false });
        })
      );
      const result = expect(session.start('microphone')).rejects.toMatchObject({ name: 'AbortError' });

      await session.stop();
      confirm();
      await result;
      expect(getUserMedia).not.toHaveBeenCalled();
    });

    it('stops an uncoordinated start when the cache updates during microphone selection', async () => {
      mockCoordinate = false;
      getUserMedia.mockImplementationOnce(async () => {
        mockCoordinate = true;
        return microphone;
      });
      await expect(session.start('microphone')).rejects.toMatchObject({ code: 'coordinationFailed' });
      expect(microphone.audio.stop).toHaveBeenCalled();
      expect(api.getMeetingStreamingToken).not.toHaveBeenCalled();
    });

    it('checks again after the microphone prompt even if the cached flag is still off', async () => {
      mockCoordinate = false;
      getUserMedia.mockImplementationOnce(async () => {
        jest.mocked(getServerInfo).mockResolvedValueOnce({
          enable_page_history: false, enable_meeting: true, enable_meeting_coordination: true,
        });
        return microphone;
      });
      await expect(session.start('microphone')).rejects.toMatchObject({ code: 'coordinationFailed' });
      expect(getServerInfo).toHaveBeenCalledTimes(2);
      expect(microphone.audio.stop).toHaveBeenCalled();
      expect(api.getMeetingStreamingToken).not.toHaveBeenCalled();
    });

    it.each(['display', 'microphone'])('does not treat a failed refresh during the %s prompt as a legacy server', async (prompt) => {
      mockCoordinate = false;
      (prompt === 'display' ? getDisplayMedia : getUserMedia).mockImplementationOnce(async () => {
        mockUnavailable = true;
        return prompt === 'display' ? display : microphone;
      });
      await expect(session.start('meeting')).rejects.toMatchObject({ code: 'coordinationFailed' });
      expect(api.getMeetingStreamingToken).not.toHaveBeenCalled();
      expect(display.video.stop).toHaveBeenCalled();
      if (prompt === 'display') expect(getUserMedia).not.toHaveBeenCalled();
      else expect(microphone.audio.stop).toHaveBeenCalled();
    });

    it('keeps the legacy path for a confirmed meeting server that omits the flag', async () => {
      mockCoordinate = undefined;
      await session.start('microphone');
      expect(getServerInfo).not.toHaveBeenCalled();
      expect(api.coordinateMeeting).not.toHaveBeenCalled();
      expect(api.getMeetingStreamingToken).toHaveBeenCalledWith('workspace', expect.any(AbortSignal), undefined);
    });

    it('does not request a new uncoordinated token on resume after activation', async () => {
      mockCoordinate = false;
      await session.start('microphone');
      session.pause();
      FakeSocket.last.close();
      jest.mocked(getServerInfo).mockResolvedValueOnce({
        enable_page_history: false, enable_meeting: true, enable_meeting_coordination: true,
      });
      await session.resume();
      expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'coordinationFailed' }), true);
      expect(api.getMeetingStreamingToken).toHaveBeenCalledTimes(1);
      expect(microphone.audio).toHaveProperty('enabled', false);
    });

    it('renews an aging grant as soon as the microphone prompt finishes', async () => {
      let grant!: () => void;

      getUserMedia.mockImplementationOnce(() => new Promise((resolve) => {
        grant = () => resolve(microphone);
      }));
      const started = session.start('microphone');

      await jest.advanceTimersByTimeAsync(65_000);
      expect(getUserMedia).toHaveBeenCalledTimes(1);
      expect(api.coordinateMeeting).toHaveBeenCalledTimes(1);
      grant();
      await started;
      await jest.advanceTimersByTimeAsync(1);
      expect(api.coordinateMeeting.mock.calls.map((call) => call[2].action)).toEqual(['acquire', 'renew']);
      await jest.advanceTimersByTimeAsync(20_000);
      expect(callbacks.onError).not.toHaveBeenCalled();
      expect(microphone.audio.stop).not.toHaveBeenCalled();
    });

    it('renews and releases an active session even when discovery switches to off', async () => {
      await session.start('microphone');
      mockCoordinate = false;
      await jest.advanceTimersByTimeAsync(25_000);
      expect(microphone.audio.stop).not.toHaveBeenCalled();
      await session.stop();
      expect(api.coordinateMeeting.mock.calls.map((call) => call[2].action)).toEqual(['acquire', 'renew', 'release']);
    });

    it('uses one session across a paused renewal, reconnect and stop', async () => {
      await session.start('microphone');
      const id = api.coordinateMeeting.mock.calls[0][1];

      expect(api.coordinateMeeting.mock.invocationCallOrder[0]).toBeLessThan(getUserMedia.mock.invocationCallOrder[0]);
      session.pause();
      FakeSocket.last.close();
      await jest.advanceTimersByTimeAsync(25_000);
      expect(api.coordinateMeeting).toHaveBeenLastCalledWith('workspace', id, { action: 'renew' });
      await session.resume();
      expect(api.getMeetingStreamingToken.mock.calls.map((call) => call[2])).toEqual([id, id]);
      await session.stop();
      await jest.advanceTimersByTimeAsync(100_000);
      expect(api.coordinateMeeting.mock.calls.map((call) => call[2].action)).toEqual(['acquire', 'renew', 'release']);
      expect(api.coordinateMeeting).toHaveBeenLastCalledWith('workspace', id, { action: 'release' });
    });

    it('switches only the microphone while keeping the shared tab, lease and provider stream live', async () => {
      await session.start('meeting');
      const socket = FakeSocket.last;
      const headset = stream(true, 'headset');

      expect(session.microphoneId).toBe('default');
      getUserMedia.mockResolvedValueOnce(headset);
      await session.retryMicrophone('headset');

      expect(getUserMedia).toHaveBeenLastCalledWith({
        audio: expect.objectContaining({ deviceId: { exact: 'headset' } }),
        video: false,
      });
      expect(session.microphoneId).toBe('headset');
      expect(connectSource).toHaveBeenCalledTimes(3);
      expect(connectSource.mock.calls[2][0]).toBe(connectSource.mock.calls[0][0]);
      expect(disconnectSource).toHaveBeenCalledTimes(1);
      expect(disconnectSource).toHaveBeenCalledWith(microphone.audio);
      expect(microphone.audio.stop).toHaveBeenCalledTimes(1);
      microphone.audio.dispatchEvent(new Event('ended'));
      expect(display.audio.stop).not.toHaveBeenCalled();
      expect(display.video.stop).not.toHaveBeenCalled();
      expect(headset.audio.stop).not.toHaveBeenCalled();
      expect(getDisplayMedia).toHaveBeenCalledTimes(1);
      expect(api.coordinateMeeting).toHaveBeenCalledTimes(1);
      expect(api.getMeetingStreamingToken).toHaveBeenCalledTimes(1);
      const frame = new ArrayBuffer(9600);

      processorPort.onmessage?.({ data: frame } as MessageEvent<ArrayBuffer>);
      expect(socket.send).toHaveBeenCalledWith(frame);
      expect(callbacks.onState).toHaveBeenLastCalledWith('recording');
      await session.stop();
      expect(headset.audio.stop).toHaveBeenCalledTimes(1);
      expect(display.audio.stop).toHaveBeenCalledTimes(1);
      expect(microphone.audio.stop).toHaveBeenCalledTimes(1);
    });

    it.each(['Stop', 'lease loss'])('releases a microphone granted after %s without attaching it', async (reason) => {
      await session.start('microphone');
      const headset = stream(true, 'headset');
      let grant!: () => void;

      getUserMedia.mockReturnValueOnce(
        new Promise((resolve) => {
          grant = () => resolve(headset);
        })
      );
      const result = expect(session.retryMicrophone('headset')).rejects.toMatchObject({ name: 'AbortError' });

      expect(getUserMedia).toHaveBeenCalledTimes(2);
      if (reason === 'Stop') await session.stop();
      else {
        api.coordinateMeeting.mockResolvedValueOnce({ status: 'lost' });
        await jest.advanceTimersByTimeAsync(25_000);
        expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'leaseLost' }));
      }

      grant();
      await result;
      expect(headset.audio.stop).toHaveBeenCalledTimes(1);
      expect(connectSource).toHaveBeenCalledTimes(1);
      expect(session.microphoneId).toBeUndefined();
    });

    it('retries a transient renewal and stops on explicit loss', async () => {
      await session.start('microphone');
      api.coordinateMeeting.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ status: 'lost' });
      await jest.advanceTimersByTimeAsync(25_000);
      expect(microphone.audio.stop).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(5000);
      expect(microphone.audio.stop).toHaveBeenCalled();
      expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'leaseLost' }));
    });

    it('stops immediately on permission denial instead of retrying while the lease runs down', async () => {
      await session.start('microphone');
      api.coordinateMeeting.mockRejectedValueOnce({httpStatus:403});
      await jest.advanceTimersByTimeAsync(25_000);
      expect(microphone.audio.stop).toHaveBeenCalled();
      expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({code:'leaseLost'}));
    });

    it('expires even when a renewal never returns', async () => {
      await session.start('microphone');
      api.coordinateMeeting.mockReturnValueOnce(new Promise(() => undefined));
      await jest.advanceTimersByTimeAsync(85_000);
      expect(microphone.audio.stop).toHaveBeenCalled();
      expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'leaseLost' }));
    });

    it('drops the first frame after a suspended tab wakes past its deadline', async () => {
      await session.start('microphone');
      jest.setSystemTime(Date.now() + 100_000);
      processorPort.onmessage?.({ data: new ArrayBuffer(9600) } as MessageEvent<ArrayBuffer>);
      expect(FakeSocket.last.send.mock.calls.every(([item]) => typeof item === 'string')).toBe(true);
      expect(microphone.audio.stop).toHaveBeenCalled();
    });

    it('returns a late grant after cancellation without opening the mic', async () => {
      let grant!: () => void;

      api.coordinateMeeting.mockReturnValueOnce(
        new Promise((resolve) => {
          grant = () => resolve({ status: 'granted', ttl_seconds: 90 });
        })
      );
      const starting = session.start('microphone');

      await session.stop();
      grant();
      await expect(starting).rejects.toMatchObject({ name: 'AbortError' });
      expect(getUserMedia).not.toHaveBeenCalled();
      expect(api.coordinateMeeting).toHaveBeenLastCalledWith('workspace', api.coordinateMeeting.mock.calls[0][1], {
        action: 'release',
      });
    });

    it('fails closed and tries to return an unconfirmed grant on transport failure', async () => {
      api.coordinateMeeting.mockRejectedValueOnce(new Error('offline'));
      await expect(session.start('microphone')).rejects.toMatchObject({ code: 'coordinationFailed' });
      expect(getUserMedia).not.toHaveBeenCalled();
      expect(api.coordinateMeeting).toHaveBeenLastCalledWith('workspace', api.coordinateMeeting.mock.calls[0][1], {
        action: 'release',
      });
    });

    it('returns the grant when token issuance fails', async () => {
      api.getMeetingStreamingToken.mockRejectedValueOnce(new Error('denied'));
      await expect(session.start('microphone')).rejects.toThrow('denied');
      expect(api.coordinateMeeting).toHaveBeenLastCalledWith('workspace', api.coordinateMeeting.mock.calls[0][1], {
        action: 'release',
      });
      expect(microphone.audio.stop).toHaveBeenCalled();
    });
  });

  it('captures only on start, streams final turns once and retains partial speech when stopped', async () => {
    expect(getUserMedia).not.toHaveBeenCalled();
    await session.start('meeting');
    expect(getDisplayMedia).toHaveBeenCalledWith({ video: true, audio: true });
    expect(callbacks.onState).toHaveBeenLastCalledWith('recording');
    const socket = FakeSocket.last;

    socket.message({ type: 'Turn', turn_order: 0, transcript: 'Final words.', end_of_turn: true });
    socket.message({ type: 'Turn', turn_order: 0, transcript: 'Final words.', end_of_turn: true });
    socket.message({ type: 'Turn', turn_order: 1, transcript: 'Still speaking', end_of_turn: false });
    jest.setSystemTime(Date.now() + 10_000);
    await session.stop();
    expect(callbacks.onTranscript.mock.calls).toEqual([
      ['Final words.', 0],
      ['Still speaking', 1],
    ]);
    expect(api.reportMeetingDuration).toHaveBeenLastCalledWith('workspace', 10);
    expect(microphone.audio.stop).toHaveBeenCalled();
    expect(display.video.stop).toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalled();
    expect(closeContext).toHaveBeenCalled();
    expect(callbacks.onState).toHaveBeenLastCalledWith('idle');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('keeps the original microphone connected if the replacement fails and allows retrying it', async () => {
    await session.start('microphone');
    const headset = stream(true, 'headset');

    getUserMedia.mockResolvedValueOnce(headset);
    connectSource.mockImplementationOnce(() => {
      throw new Error('Cannot connect audio source');
    });
    await expect(session.retryMicrophone('headset')).rejects.toThrow('Cannot connect audio source');
    expect(headset.audio.stop).toHaveBeenCalledTimes(1);
    expect(disconnectSource).not.toHaveBeenCalled();
    expect(microphone.audio.stop).not.toHaveBeenCalled();
    expect(session.microphoneId).toBe('default');
    expect(callbacks.onState).toHaveBeenLastCalledWith('recording');
    getUserMedia.mockResolvedValueOnce(stream());
    await session.retryMicrophone();
    expect(getUserMedia).toHaveBeenLastCalledWith({
      audio: expect.objectContaining({ deviceId: { exact: 'default' } }),
      video: false,
    });
    expect(microphone.audio.stop).toHaveBeenCalledTimes(1);
  });

  it('resumes a suspended audio context without requesting another microphone', async () => {
    await session.start('microphone');
    contextState = 'suspended';
    resumeContext.mockClear();
    await session.retryMicrophone();
    expect(resumeContext).toHaveBeenCalledTimes(1);
    expect(contextState).toBe('running');
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(disconnectSource).not.toHaveBeenCalled();
    expect(microphone.audio.stop).not.toHaveBeenCalled();
  });

  it('interrupts recording and releases the microphone if the audio worklet fails', async () => {
    await session.start('microphone');
    const processor = connectSource.mock.calls[0][0] as AudioWorkletNode;

    expect(callbacks.onState).toHaveBeenLastCalledWith('recording');
    FakeSocket.last.message({ type: 'Turn', turn_order: 0, transcript: 'Before the interruption' });
    processor.onprocessorerror?.(new Event('processorerror'));
    await flush();

    expect(callbacks.onError).toHaveBeenCalledTimes(1);
    expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'captureFailed' }));
    expect(callbacks.onTranscript).toHaveBeenCalledWith('Before the interruption', 0);
    expect(microphone.audio.stop).toHaveBeenCalledTimes(1);
    expect(processor.onprocessorerror).toBeNull();
    expect(processor.port.onmessage).toBeNull();
    expect(callbacks.onState).toHaveBeenLastCalledWith('idle');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('ignores empty turns without consuming their order or inventing text', async () => {
    await session.start('microphone');
    const socket = FakeSocket.last;

    socket.message({ type: 'Turn', turn_order: 0, transcript: '' });
    socket.message({ type: 'Turn', turn_order: 0, transcript: '  ', end_of_turn: true });
    expect(callbacks.onPartial).not.toHaveBeenCalled();
    expect(callbacks.onTranscript).not.toHaveBeenCalled();

    socket.message({ type: 'Turn', turn_order: 0, transcript: 'First words.', end_of_turn: true });
    socket.message({ type: 'Turn', turn_order: 0, transcript: 'First words.', end_of_turn: true });
    await session.stop();
    expect(callbacks.onTranscript.mock.calls).toEqual([['First words.', 0]]);
  });

  it('keeps partial speech and its speaker through blank updates until stop', async () => {
    await session.start('microphone');
    const socket = FakeSocket.last;

    socket.message({ type: 'Turn', turn_order: 0, transcript: 'Still here', speaker_label: 'A' });
    socket.message({ type: 'Turn', turn_order: 0, transcript: '  ' });
    socket.message({ type: 'Turn', turn_order: 0, transcript: '', end_of_turn: true });
    socket.message({ type: 'Turn', turn_order: 1, transcript: '', end_of_turn: true, speaker_label: 'B' });
    expect(callbacks.onPartial.mock.calls).toEqual([['Still here', expect.objectContaining({ speaker: 'A' })]]);
    expect(callbacks.onTranscript).not.toHaveBeenCalled();

    await session.stop();
    expect(callbacks.onTranscript.mock.calls).toEqual([['Still here', 0, expect.objectContaining({ speaker: 'A' })]]);
  });

  it('applies a late final to its own turn without replacing the newer partial', async () => {
    await session.start('microphone');
    const socket = FakeSocket.last;

    socket.message({ type: 'Turn', turn_order: 0, transcript: 'First' });
    socket.message({ type: 'Turn', turn_order: 0, transcript: '', end_of_turn: true });
    socket.message({ type: 'Turn', turn_order: 1, transcript: 'Second' });
    expect(callbacks.onTranscript.mock.calls).toEqual([['First', 0]]);

    socket.message({ type: 'Turn', turn_order: 0, transcript: 'First turn.', end_of_turn: true });
    expect(callbacks.onPartial).toHaveBeenLastCalledWith('Second');
    socket.message({ type: 'Turn', turn_order: 1, transcript: 'Second turn.', end_of_turn: true });
    await session.stop();
    expect(callbacks.onTranscript.mock.calls).toEqual([
      ['First', 0],
      ['First turn.', 0],
      ['Second turn.', 1],
    ]);
  });

  it.each([
    [' JA ', '["ja"]'],
    ['fr', '["fr"]'],
    ['auto', null],
    ['unsupported', null],
  ])('uses STT 3.7 Realtime with the selected language (%s)', async (language, expected) => {
    await session.start('microphone', 0, language);
    const query = new URL(FakeSocket.last.url).searchParams;

    expect(query.get('speech_model')).toBe('assemblyai-stt-3-7-realtime');
    expect(query.get('language_detection')).toBe('true');
    expect(query.get('language_codes')).toBe(expected);
  });

  it.each([true, false])('respects the speaker-label setting (%s) and parses turn timing', async (enabled) => {
    await session.start('microphone', 0, 'ko', enabled);
    const socket = FakeSocket.last;

    expect(new URL(socket.url).searchParams.get('speaker_labels')).toBe(String(enabled));
    socket.message({
      type: 'Turn', transcript: 'Release next week.', speaker_label: 'B', turn_order: 3, end_of_turn: true,
      language_code: 'ko-KR', words: [{ start: 200 }, { end: 3500 }],
    });
    expect(callbacks.onTranscript).toHaveBeenCalledWith('Release next week.', 3, {
      speaker: enabled ? 'B' : undefined, language: 'ko', start: 0.2, end: 3.5,
    });
    await session.stop();
  });

  it('rejects a shared source without audio and releases every track', async () => {
    display = stream(false);
    getDisplayMedia.mockResolvedValue(display);
    await expect(session.start('meeting')).rejects.toMatchObject({ code: 'noSharedAudio' });
    expect(display.video.stop).toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(api.getMeetingStreamingToken).not.toHaveBeenCalled();
  });

  it.each([
    [44_100, 'microphone'],
    [48_000, 'microphone'],
    [44_100, 'meeting'],
    [48_000, 'meeting'],
  ] as const)('connects %i Hz %s capture without a Firefox sample-rate mismatch', async (rate, mode) => {
    contextSampleRate = rate;

    await session.start(mode);

    expect(callbacks.onState).toHaveBeenLastCalledWith('recording');
    expect(connectSource).toHaveBeenCalledTimes(mode === 'meeting' ? 2 : 1);
    expect(new URL(FakeSocket.last.url).searchParams.get('sample_rate')).toBe(String(rate));
    expect(callbacks.onError).not.toHaveBeenCalled();
  });

  it.each([24_000, 44_100, 48_000])('advertises %i Hz capture and allows up to five seconds of queued PCM16', async (rate) => {
    contextSampleRate = rate;
    await session.start('microphone');
    const socket = FakeSocket.last;

    expect(new URL(socket.url).searchParams.get('sample_rate')).toBe(String(rate));
    const audio = new ArrayBuffer(Math.round(rate / 10) * 2);

    socket.bufferedAmount = rate * 2 * 5;
    processorPort.onmessage?.({ data: audio } as MessageEvent<ArrayBuffer>);
    expect(socket.send).toHaveBeenCalledWith(audio);
    expect(callbacks.onError).not.toHaveBeenCalled();

    socket.bufferedAmount = rate * 2 * 5 + 1;
    processorPort.onmessage?.({ data: audio } as MessageEvent<ArrayBuffer>);
    await session.stop();
    expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'connectionFailed' }));
    expect(microphone.audio.stop).toHaveBeenCalled();
    expect(closeContext).toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalled();
  });

  it('pauses both inputs, excludes paused usage and sends no audio to the provider or backup', async () => {
    const onAudio = jest.fn();

    session = new MeetingTranscription('workspace', { ...callbacks, onAudio });
    await session.start('meeting');
    const socket = FakeSocket.last;
    const frame = { data: new ArrayBuffer(9600) } as MessageEvent<ArrayBuffer>;

    processorPort.onmessage?.(frame);
    jest.setSystemTime(Date.now() + 10_000);
    session.pause();
    session.pause();
    await flush();
    expect(microphone.audio).toHaveProperty('enabled', false);
    expect(display.audio).toHaveProperty('enabled', false);
    processorPort.onmessage?.(frame);
    jest.setSystemTime(Date.now() + 90_000);
    expect(session.elapsedMs).toBe(10_000);
    expect(socket.send).toHaveBeenCalledTimes(1);
    expect(onAudio).toHaveBeenCalledTimes(1);
    await session.resume();
    expect(microphone.audio).toHaveProperty('enabled', true);
    expect(display.audio).toHaveProperty('enabled', true);
    processorPort.onmessage?.(frame);
    expect(onAudio).toHaveBeenCalledTimes(2);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    jest.setSystemTime(Date.now() + 4_000);
    await session.stop();
    expect(api.reportMeetingDuration.mock.calls.map((args) => args[1])).toEqual([10, 4]);
    expect(callbacks.onState.mock.calls.flat()).toEqual(['starting', 'recording', 'paused', 'resuming', 'recording', 'stopping', 'idle']);
  });

  it('keeps speaker IDs, turns and timestamps distinct across an expired paused stream', async () => {
    await session.start('microphone');
    const original = FakeSocket.last;

    processorPort.onmessage?.({ data: new ArrayBuffer(9600) } as MessageEvent<ArrayBuffer>);
    original.message({ type: 'Turn', turn_order: 0, transcript: 'One', end_of_turn: true, speaker_label: 'A', words: [{ end: 100 }] });
    session.pause();
    original.close();
    expect(microphone.audio.stop).not.toHaveBeenCalled();
    await session.resume();
    expect(FakeSocket.last).not.toBe(original);
    expect(api.getMeetingStreamingToken).toHaveBeenCalledTimes(2);
    FakeSocket.last.message({ type: 'Turn', turn_order: 0, transcript: 'Two', end_of_turn: true, speaker_label: 'A', words: [{ start: 300, end: 900 }] });
    expect(callbacks.onTranscript.mock.calls[0]).toEqual(['One', 0, expect.objectContaining({ speaker: 'A' })]);
    expect(callbacks.onTranscript.mock.calls[1]).toEqual(['Two', 1, expect.objectContaining({ speaker: 'B', start: 0.4, end: 1 })]);
    FakeSocket.last.message({ type: 'Turn', turn_order: 1, transcript: 'Three', end_of_turn: true, speaker_label: 'A' });
    expect(callbacks.onTranscript.mock.calls[2]).toEqual(['Three', 2, expect.objectContaining({ speaker: 'B' })]);
    expect(callbacks.onError).not.toHaveBeenCalled();
    session.pause();
    jest.setSystemTime(Date.now() + 5_000);
    await session.stop();
    expect(api.reportMeetingDuration).not.toHaveBeenCalled();
    expect(callbacks.onError).not.toHaveBeenCalled();
  });

  it.each([false, true])('keeps audio lost before the next partial on a paused disconnect (resume=%s)', async (resume) => {
    await session.start('microphone');
    const socket = FakeSocket.last;

    socket.message({ type: 'Turn', turn_order: 0, transcript: 'Earlier words', end_of_turn: true });
    const data = new Int16Array(4800).fill(2000).buffer;

    processorPort.onmessage?.({ data } as MessageEvent<ArrayBuffer>);
    socket.bufferedAmount = resume ? 0 : data.byteLength;
    session.pause();
    socket.close();
    if (resume) {
      await session.resume();
      FakeSocket.last.message({ type: 'Turn', turn_order: 0, transcript: 'Later words', end_of_turn: true });
    }

    await session.stop();
    expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'connectionFailed' }));
  });

  it('preserves newer speech when a delayed final has no word times and the paused socket closes', async () => {
    session = new MeetingTranscription('workspace', { ...callbacks, onAudio: () => true });
    await session.start('microphone');
    const socket = FakeSocket.last;
    const frame = { data: new Int16Array(4800).fill(2000).buffer } as MessageEvent<ArrayBuffer>;

    processorPort.onmessage?.(frame);
    socket.message({ type: 'Turn', turn_order: 0, transcript: 'First', end_of_turn: false });
    processorPort.onmessage?.(frame);
    socket.bufferedAmount = 0;
    session.pause();
    socket.message({ type: 'Turn', turn_order: 0, transcript: 'First', end_of_turn: true });
    socket.close();
    await session.stop();

    expect(callbacks.onTranscript).toHaveBeenCalledWith('First', 0);
    expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'connectionFailed' }));
  });

  it.each([false, true])('distinguishes silence from newer speech after a delayed final (speech=%s)', async (speech) => {
    const onAudio = jest.fn().mockReturnValueOnce(true).mockReturnValueOnce(speech);

    session = new MeetingTranscription('workspace', { ...callbacks, onAudio });
    await session.start('microphone');
    const socket = FakeSocket.last;
    const frame = { data: new ArrayBuffer(9600) } as MessageEvent<ArrayBuffer>;

    processorPort.onmessage?.(frame);
    processorPort.onmessage?.(frame);
    socket.message({ type: 'Turn', turn_order: 0, transcript: 'First', end_of_turn: true, words: [{ end: 100 }] });
    session.pause();
    socket.close();
    await session.stop();
    if (speech) expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'connectionFailed' }));
    else expect(callbacks.onError).not.toHaveBeenCalled();
  });

  it.each([false, true])('retains recovery for a lost paused draft even after resume=%s', async (resume) => {
    await session.start('microphone');
    FakeSocket.last.message({ type: 'Turn', turn_order: 0, transcript: 'A partial sentence' });
    session.pause();
    FakeSocket.last.close();
    if (resume) await session.resume();
    await session.stop();

    expect(callbacks.onTranscript).toHaveBeenCalledWith('A partial sentence', 0);
    expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'connectionFailed' }));
  });

  it('accepts the finalized last turn after preserving partial speech during stop', async () => {
    await session.start('microphone');
    const socket = FakeSocket.last;

    socket.message({ type: 'Turn', turn_order: 0, transcript: 'See you', end_of_turn: false });
    socket.send.mockImplementation(() => {
      void Promise.resolve().then(() => {
        socket.message({ type: 'Turn', turn_order: 0, transcript: 'See you tomorrow.', end_of_turn: true });
        socket.message({ type: 'Termination' });
      });
    });
    await session.stop();
    expect(callbacks.onTranscript.mock.calls).toEqual([
      ['See you', 0],
      ['See you tomorrow.', 0],
    ]);
  });

  it('keeps the latest words received during stop even when the final turn is blank', async () => {
    await session.start('microphone');
    const socket = FakeSocket.last;

    socket.message({ type: 'Turn', turn_order: 0, transcript: 'See' });
    socket.send.mockImplementation(() => {
      socket.message({ type: 'Turn', turn_order: 0, transcript: 'See you' });
      socket.message({ type: 'Turn', turn_order: 0, transcript: '', end_of_turn: true });
      socket.message({ type: 'Termination' });
    });
    await session.stop();
    expect(callbacks.onTranscript.mock.calls).toEqual([
      ['See', 0],
      ['See you', 0],
    ]);
  });

  it('treats an unsolicited provider termination as an interruption and preserves partial speech', async () => {
    await session.start('microphone');
    const socket = FakeSocket.last;

    socket.message({ type: 'Turn', turn_order: 0, transcript: 'Almost done' });
    socket.message({ type: 'Termination' });
    await session.stop();
    expect(callbacks.onTranscript).toHaveBeenCalledWith('Almost done', 0);
    expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'connectionFailed' }));
    expect(microphone.audio.stop).toHaveBeenCalled();
    expect(callbacks.onState).toHaveBeenLastCalledWith('idle');
  });

  it.each(['timeout', 'disconnect', 'closing'])('keeps recovery available after %s during finalization', async (failure) => {
    await session.start('microphone');
    const socket = FakeSocket.last;

    socket.send.mockImplementation(() => undefined);
    if (failure === 'closing') socket.readyState = 2;
    const stopping = session.stop();

    if (failure === 'disconnect') socket.close();
    else await jest.advanceTimersByTimeAsync(2000);

    await stopping;
    expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'connectionFailed' }));
    expect(callbacks.onState).toHaveBeenLastCalledWith('idle');
  });

  it('releases late microphone permission results after cancellation', async () => {
    let resolve!: (value: unknown) => void;

    getUserMedia.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    const started = session.start('microphone');
    const result = expect(started).rejects.toMatchObject({ name: 'AbortError' });

    await flush();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    await session.stop();
    resolve(microphone);
    await result;
    expect(microphone.audio.stop).toHaveBeenCalled();
    expect(api.getMeetingStreamingToken).not.toHaveBeenCalled();
  });

  it('stops capture when the server refuses a token and allows a later session', async () => {
    api.getMeetingStreamingToken.mockRejectedValueOnce(new Error('Not configured'));
    await expect(session.start('microphone')).rejects.toThrow('Not configured');
    expect(microphone.audio.stop).toHaveBeenCalled();
    session = new MeetingTranscription('workspace', callbacks);
    await session.start('microphone');
    expect(callbacks.onState).toHaveBeenLastCalledWith('recording');
  });

  it('rejects a second recording while the first owns capture', async () => {
    await session.start('microphone');
    const other = new MeetingTranscription('workspace', callbacks);

    await expect(other.start('microphone')).rejects.toMatchObject({ code: 'alreadyRecording' });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });

  it.each(['stop', 'pause', 'periodic'])('keeps a failed %s report separate from audio recovery', async (action) => {
    const timeout = { sourceDomain: 'transport', transportFailure: 'timeout' };

    api.reportMeetingDuration.mockRejectedValueOnce(timeout);
    await session.start('microphone');
    const seconds = action === 'periodic' ? 60 : 3;

    await jest.advanceTimersByTimeAsync(seconds * 1000);
    if (action === 'pause') session.pause();
    await flush();
    await session.stop();
    expect(api.reportMeetingDuration).toHaveBeenCalledTimes(1);
    expect(callbacks.onPendingDuration).toHaveBeenLastCalledWith(seconds, timeout);
    expect(callbacks.onError).not.toHaveBeenCalled();
    if (action === 'stop') expect(callbacks.onUsageStop).not.toHaveBeenCalled();
    else expect(callbacks.onUsageStop).toHaveBeenCalledWith('usageReportFailed');
    expect(callbacks.onState).toHaveBeenLastCalledWith('idle');
  });

  it('announces one automatic stop when a periodic report shared with Pause returns 503', async () => {
    let refuse!: (error: unknown) => void;

    api.reportMeetingDuration.mockReturnValueOnce(new Promise((_, reject) => { refuse = reject; }));
    await session.start('microphone');
    await jest.advanceTimersByTimeAsync(60_000);
    session.pause();
    refuse({ httpStatus: 503 });
    await flush();
    expect(microphone.audio.stop).toHaveBeenCalled();
    expect(callbacks.onUsageStop).toHaveBeenCalledTimes(1);
    expect(callbacks.onUsageStop).toHaveBeenCalledWith('usageReportFailed');
    expect(callbacks.onError).not.toHaveBeenCalled();
    expect(api.reportMeetingDuration).toHaveBeenCalledTimes(1);
    expect(callbacks.onState).toHaveBeenLastCalledWith('idle');
  });

  it('includes the last seconds when a periodic report fails during Stop', async () => {
    let refuse!: (error: Error) => void;
    const offline = new Error('Offline');

    api.reportMeetingDuration.mockReturnValueOnce(new Promise((_, reject) => { refuse = reject; }));
    await session.start('microphone');
    await jest.advanceTimersByTimeAsync(63_000);
    expect(api.reportMeetingDuration).toHaveBeenCalledWith('workspace', 60);
    const stopping = session.stop();

    await jest.advanceTimersByTimeAsync(0);
    refuse(offline);
    await stopping;
    expect(callbacks.onPendingDuration).toHaveBeenLastCalledWith(63, offline);
    expect(callbacks.onUsageStop).not.toHaveBeenCalled();
    expect(callbacks.onError).not.toHaveBeenCalled();
    expect(callbacks.onState).toHaveBeenLastCalledWith('idle');
    expect(api.reportMeetingDuration).toHaveBeenCalledTimes(1);
  });

  it('reports outstanding usage before starting and stops when the quota runs out', async () => {
    api.reportMeetingDuration
      .mockResolvedValueOnce({ remaining_duration: 60 })
      .mockResolvedValue({ remaining_duration: 0 });
    await session.start('microphone', 12);
    expect(api.reportMeetingDuration).toHaveBeenNthCalledWith(1, 'workspace', 12);
    await jest.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(microphone.audio.stop).toHaveBeenCalled();
    expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'quotaExceeded' }), true);
    expect(callbacks.onUsageStop).toHaveBeenCalledWith('quotaStopped');
    expect(api.reportMeetingDuration).toHaveBeenCalledTimes(2);
    expect(api.reportMeetingDuration).toHaveBeenLastCalledWith('workspace', 60);
  });
});
