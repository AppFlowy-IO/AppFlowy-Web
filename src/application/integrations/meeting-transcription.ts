import { getMeetingStreamingToken } from '@/application/services/js-services/http/meeting-api';
import { getServerInfoSnapshot } from '@/utils/server-info';

// Vite turns the worker URL into a default export when bundling this module.
// eslint-disable-next-line import/default
import audioWorkletUrl from './meeting-audio-worklet?worker&url';
import { shouldCoordinateMeeting } from './meeting-coordination';
import { MeetingRecordingLease } from './meeting-recording-lease';
import { submitMeetingUsage } from './meeting-usage';
import { detectedTranscriptLanguage } from './transcription-result';
import { acquireTranscription, hasActiveTranscription, releaseTranscription } from './transcription-session';

export type MeetingAudioSource = 'microphone' | 'meeting';
export type MeetingUsageStop = 'usageReportFailed' | 'quotaStopped';
export type TranscriptionState = 'starting' | 'recording' | 'paused' | 'resuming' | 'stopping' | 'idle';

export interface MeetingTurn {
  speaker?: string;
  start?: number;
  end?: number;
  language?: string;
}

export class MeetingRecordingError extends Error {
  constructor(
    public readonly code:
      | 'unsupported'
      | 'captureFailed'
      | 'backupFailed'
      | 'noSound'
      | 'noSpeech'
      | 'noSharedAudio'
      | 'alreadyRecording'
      | 'desktopRecording'
      | 'coordinationFailed'
      | 'leaseLost'
      | 'connectionFailed'
      | 'quotaExceeded'
  ) {
    super(code);
  }
}

function requestMicrophone(deviceId?: string) {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
    video: false,
  });
}

/** Own the capture tracks, audio graph, socket and quota reporting as one session. */
export class MeetingTranscription {
  private static activeSession?: MeetingTranscription;
  private readonly abort = new AbortController();
  private lease?: MeetingRecordingLease;
  private coordinationSupported = false;
  private streams = new Set<MediaStream>();
  private microphone?: { stream: MediaStream; source: MediaStreamAudioSourceNode };
  private switchingMicrophone = false;
  private context?: AudioContext;
  private processor?: AudioWorkletNode;
  private socket?: WebSocket;
  private startedAt = 0;
  private stoppedAt = 0;
  private pausedAt?: number;
  private pausedMs = 0;
  private resuming = false;
  private audioSeconds = 0;
  private nextOrder = 0;
  private language?: string;
  private speakerLabels = true;
  private readonly speakerIds = new Set<string>();
  private reportedSeconds = 0;
  private billingTimer?: ReturnType<typeof setInterval>;
  private billing?: Promise<void>;
  private stopping?: Promise<void>;
  private closed = false;
  private partial = '';
  private unconfirmedAudioUntil = 0;
  private lostAudio = false;
  private partialTurn?: number;
  private partialInfo?: MeetingTurn;
  private turns = new Set<number>();
  private finishSocket?: (confirmed: boolean) => void;

  constructor(
    private readonly workspaceId: string,
    private readonly callbacks: {
      onState: (state: TranscriptionState) => void;
      onPartial: (text: string, turn?: MeetingTurn) => void;
      /** Return false for a silent frame so it doesn't extend an unconfirmed turn. */
      onAudio?: (pcm: ArrayBuffer, sampleRate: number) => boolean | void;
      onReady?: () => Promise<void>;
      onTranscript: (text: string, turnOrder?: number, turn?: MeetingTurn) => void;
      onError: (error: unknown, recoverable?: boolean) => void;
      onUsageStop: (reason: MeetingUsageStop) => void;
      onPendingDuration: (seconds: number, failure?: unknown) => void;
    }
  ) {}

  async start(source: MeetingAudioSource, pendingDuration = 0, language?: string, speakerLabels = true) {
    if (MeetingTranscription.activeSession || hasActiveTranscription())
      throw new MeetingRecordingError('alreadyRecording');
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof AudioContext === 'undefined' ||
      (source === 'meeting' && !navigator.mediaDevices.getDisplayMedia)
    )
      throw new MeetingRecordingError('unsupported');
    MeetingTranscription.activeSession = this;
    acquireTranscription(this);
    this.callbacks.onState('starting');
    try {
      const initialFlag = getServerInfoSnapshot().info?.enable_meeting_coordination;

      this.coordinationSupported = initialFlag !== undefined;

      // Screen capture must be requested directly from the source-selection click.
      if (source === 'meeting') {
        const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });

        this.addStream(display);
        if (!display.getAudioTracks().length) throw new MeetingRecordingError('noSharedAudio');
      }

      // A browser prompt can stay open through a server upgrade. Never
      // downgrade a previously coordinated recording to a legacy one.
      const needsLease = initialFlag === true || (await this.requiresLease());

      this.assertOpen();
      if (needsLease) {
        // Display capture needs the click's user activation. Do not open the mic,
        // stream, or record any audio until the server confirms ownership.
        this.setAudioEnabled(false);
        this.lease = new MeetingRecordingLease(this.workspaceId, () =>
          this.fail(new MeetingRecordingError('leaseLost'))
        );
        const grant = await this.lease.acquire().catch((error) => {
          if (this.closed) throw error;
          throw new MeetingRecordingError('coordinationFailed');
        });

        if (grant.status === 'busy') {
          throw new MeetingRecordingError(grant.client === 'desktop' ? 'desktopRecording' : 'alreadyRecording');
        }

        this.assertOpen();
      }

      const microphone = await requestMicrophone();

      this.addStream(microphone);
      if (!microphone.getAudioTracks().length) throw new MeetingRecordingError('captureFailed');
      if (this.lease) {
        this.lease.startRenewing();
        this.setAudioEnabled(true);
      }

      // Gateway checks quota on the token request and rejects zero-duration reports.
      if (pendingDuration > 0) {
        // Stop releases the devices immediately but waits for the original
        // note to acknowledge this report before publishing the idle state.
        this.callbacks.onPendingDuration(pendingDuration);
        this.billing = submitMeetingUsage(this.workspaceId, pendingDuration)
          .catch((error: unknown) => {
            this.callbacks.onPendingDuration(pendingDuration, error);
            throw error;
          })
          .then((usage) => {
            this.callbacks.onPendingDuration(0);
            if (usage.remaining_duration === 0) throw new MeetingRecordingError('quotaExceeded');
          })
          .finally(() => {
            this.billing = undefined;
          });
        await this.billing;
        this.assertOpen();
      }

      const { token } = await this.streamingToken();

      this.assertOpen();
      if (!token) throw new MeetingRecordingError('connectionFailed');
      // Some browsers cannot connect captured audio to a context at a different
      // sample rate. Keep the device rate and advertise it to the transcriber.
      this.context = new AudioContext();
      const sampleRate = this.context.sampleRate;

      await this.context.audioWorklet.addModule(audioWorkletUrl);
      this.assertOpen();
      this.processor = new AudioWorkletNode(this.context, 'meeting-audio', {
        // Keep stereo intact until the worklet can check for phase cancellation.
        // A shared tab must not mask a cancelling mic pair.
        channelCount: 2,
        channelCountMode: 'clamped-max',
        numberOfInputs: source === 'meeting' ? 2 : 1,
      });
      // A failed worklet no longer sends frames, even while the socket stays open.
      this.processor.onprocessorerror = () => this.fail(new MeetingRecordingError('captureFailed'));
      this.language = language;
      this.speakerLabels = speakerLabels;
      await this.openSocket(token, sampleRate);
      this.assertOpen();
      if (this.callbacks.onReady) await this.callbacks.onReady();
      this.assertOpen();
      this.processor.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
        if (this.closed || !this.startedAt || this.pausedAt !== undefined) return;
        // Background timers may have been suspended past the lease deadline.
        if (this.lease && !this.lease.valid) return this.fail(new MeetingRecordingError('leaseLost'));
        if (this.socket?.readyState === WebSocket.OPEN) {
          // Bound queued mono PCM16 audio to five seconds at the capture rate.
          if (this.socket.bufferedAmount > sampleRate * 2 * 5) {
            this.fail(new MeetingRecordingError('connectionFailed'));
            return;
          }

          const audible = this.callbacks.onAudio?.(data, sampleRate);

          this.audioSeconds += data.byteLength / (sampleRate * 2);
          if (data.byteLength && audible !== false) this.unconfirmedAudioUntil = this.audioSeconds;
          this.socket.send(data);
        }
      };

      for (const stream of this.streams) {
        const input = this.context.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));

        input.connect(this.processor, 0, stream === microphone ? 0 : 1);
        if (stream === microphone) this.microphone = { stream, source: input };
      }

      this.processor.connect(this.context.destination);
      await this.context.resume();
      this.assertOpen();
      this.startedAt = Date.now();
      this.billingTimer = setInterval(() => this.reportWhileActive(), 60_000);
      this.callbacks.onState('recording');
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  private async requiresLease() {
    this.coordinationSupported ||= getServerInfoSnapshot().info?.enable_meeting_coordination !== undefined;
    try {
      return await shouldCoordinateMeeting(this.abort.signal, this.coordinationSupported);
    } catch {
      this.assertOpen();
      throw new MeetingRecordingError('coordinationFailed');
    }
  }

  private async streamingToken() {
    // An older server may have been upgraded during a prompt or pause.
    // Restart with a lease instead of obtaining a token without ownership.
    if (!this.lease && (await this.requiresLease())) throw new MeetingRecordingError('coordinationFailed');
    this.assertOpen();
    return getMeetingStreamingToken(this.workspaceId, this.abort.signal, this.lease?.id);
  }

  private openSocket(token: string, sampleRate: number) {
    const url = new URL('wss://streaming.assemblyai.com/v3/ws');
    const code = detectedTranscriptLanguage(this.language);

    url.search = new URLSearchParams({
      token,
      sample_rate: String(sampleRate),
      speech_model: 'assemblyai-stt-3-7-realtime',
      encoding: 'pcm_s16le',
      language_detection: 'true',
      speaker_labels: String(this.speakerLabels),
      ...(code && { language_codes: JSON.stringify([code]) }),
    }).toString();
    return this.connect(url.toString(), this.speakerLabels);
  }

  get elapsedMs() {
    if (!this.startedAt) return 0;
    return Math.max(0, (this.pausedAt ?? (this.stoppedAt || Date.now())) - this.startedAt - this.pausedMs);
  }

  get microphoneId() {
    return this.microphone?.stream.getAudioTracks()[0]?.getSettings?.().deviceId;
  }

  get microphoneMuted() {
    return this.microphone?.stream.getAudioTracks()[0]?.muted;
  }

  // Change only the microphone on an explicit user action. Keep the existing
  // mixer, optional shared tab, transcription socket and recording lease.
  async retryMicrophone(deviceId = this.microphoneId) {
    const { context, processor, microphone } = this;

    if (!microphone || !context || !processor || this.switchingMicrophone || this.pausedAt !== undefined) return;
    this.assertOpen();
    this.switchingMicrophone = true;
    try {
      if (context.state !== 'running') {
        await context.resume();
        this.assertOpen();
        if (deviceId === this.microphoneId || this.pausedAt !== undefined) return;
      }

      const stream = await requestMicrophone(deviceId);

      try {
        // A permission prompt may outlive Stop, a pause, or workspace access.
        this.assertOpen();
        if (this.pausedAt !== undefined) throw new DOMException('Recording paused', 'AbortError');
        const tracks = stream.getAudioTracks();

        if (!tracks.length || tracks[0].readyState === 'ended') throw new MeetingRecordingError('captureFailed');
        const source = context.createMediaStreamSource(new MediaStream(tracks));

        source.connect(processor);
        this.addStream(stream);
        this.microphone = { stream, source };
      } catch (error) {
        stream.getTracks().forEach((track) => track.stop());
        throw error;
      }

      this.streams.delete(microphone.stream);
      microphone.source.disconnect();
      microphone.stream.getTracks().forEach((track) => track.stop());
    } finally {
      this.switchingMicrophone = false;
    }
  }

  pause() {
    if (!this.startedAt || this.closed || this.pausedAt !== undefined) return;
    this.pausedAt = Date.now();
    this.setAudioEnabled(false);
    this.callbacks.onState('paused');
    this.reportWhileActive();
  }

  async resume() {
    if (this.closed || this.pausedAt === undefined || this.resuming || !this.context) return;
    this.resuming = true;
    this.callbacks.onState('resuming');
    try {
      await this.context.resume();
      this.assertOpen();
      // The provider may have closed an idle stream during a long pause.
      if (this.socket?.readyState !== WebSocket.OPEN) {
        this.detachPausedSocket();
        const { token } = await this.streamingToken();

        this.assertOpen();
        if (!token) throw new MeetingRecordingError('connectionFailed');
        await this.openSocket(token, this.context.sampleRate);
      }

      this.assertOpen();
      if (this.socket?.readyState !== WebSocket.OPEN) throw new MeetingRecordingError('connectionFailed');
      this.pausedMs += Date.now() - this.pausedAt;
      this.pausedAt = undefined;
      this.setAudioEnabled(true);
      this.callbacks.onState('recording');
    } catch (error) {
      if (this.closed) return;
      if (this.lease && !this.lease.valid) return this.fail(new MeetingRecordingError('leaseLost'));
      this.detachPausedSocket();
      this.callbacks.onState('paused');
      this.callbacks.onError(error, true);
    } finally {
      this.resuming = false;
    }
  }

  private setAudioEnabled(enabled: boolean) {
    for (const stream of this.streams) {
      for (const track of stream.getAudioTracks()) track.enabled = enabled;
    }
  }

  private detachPausedSocket() {
    const socket = this.socket;

    // The provider can disconnect before the first partial for the next
    // turn. A replacement stream can never acknowledge those samples.
    if (this.partial || this.unconfirmedAudioUntil || socket?.bufferedAmount) this.lostAudio = true;
    this.unconfirmedAudioUntil = 0;
    this.socket = undefined;
    socket?.close();
    this.flushPartial();
    this.turns.clear();
  }

  private assertOpen() {
    if (this.closed) throw new DOMException('Recording cancelled', 'AbortError');
    if (this.lease && !this.lease.valid) throw new MeetingRecordingError('leaseLost');
  }

  private addStream(stream: MediaStream) {
    if (this.closed || (this.lease && !this.lease.valid)) {
      stream.getTracks().forEach((track) => track.stop());
      this.assertOpen();
    }

    this.streams.add(stream);
    stream.getTracks().forEach((track) =>
      track.addEventListener(
        'ended',
        () => {
          if (this.streams.has(stream)) void this.stop();
        },
        { once: true }
      )
    );
  }

  private connect(url: string, speakerLabels: boolean) {
    return new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(url);
      const timeOffset = this.audioSeconds;
      const orderOffset = this.nextOrder;
      // Diarization restarts with the provider session. Never silently apply
      // a name assigned on a previous stream to a new speaker.
      const speakers = new Map<string, string>();
      const speakerId = (label: string) => {
        const known = speakers.get(label);

        if (known) return known;
        let id = label;
        let next = 0;

        while (this.speakerIds.has(id)) {
          id = next < 26 ? String.fromCharCode(65 + next) : String(next + 1);
          next++;
        }

        speakers.set(label, id);
        this.speakerIds.add(id);
        return id;
      };

      const timeout = setTimeout(() => reject(new MeetingRecordingError('connectionFailed')), 15_000);
      let ready = false;
      const cancel = () => {
        clearTimeout(timeout);
        reject(new DOMException('Recording cancelled', 'AbortError'));
      };

      this.socket = socket;
      this.abort.signal.addEventListener('abort', cancel, { once: true });
      const disconnected = () => {
        if (this.socket !== socket) return;
        clearTimeout(timeout);
        this.finishSocket?.(false);
        if (!ready) reject(new MeetingRecordingError('connectionFailed'));
        else if (this.pausedAt !== undefined && !this.closed) this.detachPausedSocket();
        else if (!this.closed) {
          this.socket = undefined;
          socket.close();
          this.fail(new MeetingRecordingError('connectionFailed'));
        }
      };

      socket.onmessage = ({ data }: MessageEvent<string>) => {
        if (this.socket !== socket) return;
        try {
          const message = JSON.parse(data) as {
            type?: string;
            transcript?: string;
            end_of_turn?: boolean;
            turn_order?: number;
            language_code?: string;
            speaker_label?: string;
            words?: { start?: number; end?: number }[];
            error?: string;
          };

          if (message.type === 'Begin') {
            ready = true;
            clearTimeout(timeout);
            this.abort.signal.removeEventListener('abort', cancel);
            resolve();
          } else if (message.type === 'Turn' && typeof message.transcript === 'string') {
            // An empty end-of-turn can precede real words for the same order.
            if (!message.transcript.trim()) return;
            if (message.turn_order !== undefined && this.turns.has(message.turn_order)) return;

            const order = message.turn_order === undefined ? undefined : orderOffset + message.turn_order;
            const label = message.speaker_label;
            const speaker = speakerLabels && label && label !== 'PENDING' ? speakerId(label) : undefined;
            const language = detectedTranscriptLanguage(message.language_code);
            const start = message.words?.[0]?.start;
            const end = message.words?.[message.words.length - 1]?.end;
            const info =
              speaker || language
                ? {
                    speaker,
                    language,
                    start: typeof start === 'number' && start >= 0 ? timeOffset + start / 1000 : undefined,
                    end: typeof end === 'number' && end >= 0 ? timeOffset + end / 1000 : undefined,
                  }
                : undefined;

            if (message.end_of_turn && message.turn_order !== undefined) this.turns.add(message.turn_order);
            if (order !== undefined) {
              // Stop flushes the draft immediately, but the latest turn can still
              // receive more words until the provider acknowledges termination.
              if (order < this.nextOrder - 1) {
                if (message.end_of_turn) this.emitTranscript(message.transcript, order, info);
                return;
              }

              if (this.partialTurn !== undefined && order !== this.partialTurn) this.flushPartial();
              this.nextOrder = order + 1;
            }

            this.partial = message.transcript;
            this.partialTurn = order;
            this.partialInfo = info;
            if (info) this.callbacks.onPartial(this.partial, info);
            else this.callbacks.onPartial(this.partial);
            if (message.end_of_turn) {
              // An untimed final may belong to an earlier turn. A drained socket
              // alone cannot confirm that the provider processed newer speech.
              const covered = typeof end === 'number' && end >= Math.round((this.unconfirmedAudioUntil - timeOffset) * 1000);

              if (covered && !socket.bufferedAmount) this.unconfirmedAudioUntil = 0;
              this.flushPartial();
            }
          } else if (message.type === 'Termination') {
            if (this.closed) this.finishSocket?.(true);
            else disconnected();
          } else if (message.type === 'Error' || message.error) {
            disconnected();
          }
        } catch {
          this.fail(new MeetingRecordingError('connectionFailed'));
        }
      };

      socket.onerror = disconnected;
      socket.onclose = disconnected;
    });
  }

  private fail(error: unknown) {
    if (this.stopping) return;
    this.callbacks.onError(error);
    void this.stop();
  }

  private emitTranscript(text: string, order?: number, info?: MeetingTurn) {
    if (info) this.callbacks.onTranscript(text.trim(), order, info);
    else this.callbacks.onTranscript(text.trim(), order);
  }

  private flushPartial() {
    if (this.partial) this.emitTranscript(this.partial, this.partialTurn, this.partialInfo);

    this.partialInfo = undefined;
    this.partial = '';
    this.partialTurn = undefined;
    this.callbacks.onPartial('');
  }

  private get unreportedSeconds() {
    return Math.ceil(this.elapsedMs / 1000) - this.reportedSeconds;
  }

  private reportWhileActive() {
    void this.reportUsage().catch((error: unknown) => {
      // Stop also awaits an in-flight report. Only the first failure that
      // actually ends capture should announce an automatic stop.
      if (this.closed) return;
      const quota = error instanceof MeetingRecordingError && error.code === 'quotaExceeded';

      this.callbacks.onUsageStop(quota ? 'quotaStopped' : 'usageReportFailed');
      void this.stop();
    });
  }

  private reportUsage() {
    if (this.billing) return this.billing;
    const seconds = this.unreportedSeconds;

    if (seconds <= 0) return Promise.resolve();
    this.callbacks.onPendingDuration(seconds);
    // Keep a rejected report until Stop observes it. Clearing it on failure
    // would immediately resubmit the same duration when capture ends.
    this.billing = submitMeetingUsage(this.workspaceId, seconds).then((result) => {
      this.reportedSeconds += seconds;
      this.callbacks.onPendingDuration(0);
      if (result.remaining_duration === 0) throw new MeetingRecordingError('quotaExceeded');
      this.billing = undefined;
    });
    return this.billing;
  }

  stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    this.closed = true;
    this.stoppedAt = Date.now();
    this.abort.abort();
    clearInterval(this.billingTimer);
    this.streams.forEach((stream) => stream.getTracks().forEach((track) => track.stop()));
    this.streams.clear();
    this.microphone = undefined;
    this.lease?.release();
    if (this.processor) {
      this.processor.onprocessorerror = null;
      this.processor.port.onmessage = null;
      this.processor.disconnect();
    }

    // Persist before navigation unmounts the editor. A later finalized turn can
    // replace these words by turn order without creating a duplicate paragraph.
    this.flushPartial();
    this.callbacks.onState('stopping');
    this.stopping = (async () => {
      let confirmed = !this.socket;

      if (this.socket?.readyState === WebSocket.OPEN) {
        const socket = this.socket;

        confirmed = await new Promise<boolean>((resolve) => {
          const timer = setTimeout(() => resolve(false), 2000);

          this.finishSocket = (complete) => {
            clearTimeout(timer);
            resolve(complete);
          };

          socket.send(JSON.stringify({ type: 'Terminate' }));
        });
      }

      // Without the provider's acknowledgement we may still be missing the
      // last turn. Keep the audio checkpoint and skip the automatic summary.
      if ((!confirmed || this.lostAudio) && this.startedAt)
        this.callbacks.onError(new MeetingRecordingError('connectionFailed'));
      this.socket?.close();
      this.socket = undefined;
      this.flushPartial();
      await this.context?.close().catch(() => undefined);
      try {
        if (this.billing) await this.billing;
        await this.reportUsage();
      } catch (error) {
        // Include any audio captured while a failed periodic report was in flight.
        if (this.unreportedSeconds > 0) this.callbacks.onPendingDuration(this.unreportedSeconds, error);
        // Usage settlement is independent of the provider's audio acknowledgement.
        if (error instanceof MeetingRecordingError) this.callbacks.onError(error, true);
      }

      if (MeetingTranscription.activeSession === this) MeetingTranscription.activeSession = undefined;
      releaseTranscription(this);
      this.callbacks.onState('idle');
    })();
    return this.stopping;
  }
}
