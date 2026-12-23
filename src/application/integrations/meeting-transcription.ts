import { getMeetingStreamingToken, reportMeetingDuration } from '@/application/services/js-services/http/meeting-api';
import { getServerInfoSnapshot } from '@/utils/server-info';

// Vite turns the worker URL into a default export when bundling this module.
// eslint-disable-next-line import/default
import audioWorkletUrl from './meeting-audio-worklet?worker&url';
import { shouldCoordinateMeeting } from './meeting-coordination';
import { MeetingRecordingLease } from './meeting-recording-lease';
import { detectedTranscriptLanguage } from './transcription-result';
import { acquireTranscription, hasActiveTranscription, releaseTranscription } from './transcription-session';

export type MeetingAudioSource = 'microphone' | 'meeting';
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

/** Own the capture tracks, audio graph, socket and quota reporting as one session. */
export class MeetingTranscription {
  private static activeSession?: MeetingTranscription;
  private readonly abort = new AbortController();
  private lease?: MeetingRecordingLease;
  private coordinationSupported = false;
  private streams: MediaStream[] = [];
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
  private reportedSeconds = 0;
  private billingTimer?: ReturnType<typeof setInterval>;
  private billing?: Promise<void>;
  private stopping?: Promise<void>;
  private closed = false;
  private partial = '';
  private partialTurn?: number;
  private partialInfo?: MeetingTurn;
  private turns = new Set<number>();
  private finishSocket?: (confirmed: boolean) => void;

  constructor(
    private readonly workspaceId: string,
    private readonly callbacks: {
      onState: (state: TranscriptionState) => void;
      onPartial: (text: string, turn?: MeetingTurn) => void;
      onAudio?: (pcm: ArrayBuffer, sampleRate: number) => void;
      onReady?: () => Promise<void>;
      onTranscript: (text: string, turnOrder?: number, turn?: MeetingTurn) => void;
      onError: (error: unknown, recoverable?: boolean) => void;
      onPendingDuration: (seconds: number) => void;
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

      // The browser chooser can stay open through a server rollout. Require a
      // grant if either snapshot opted in, even if the second read failed.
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

      const microphone = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false,
      });

      this.addStream(microphone);
      if (this.lease) {
        this.lease.startRenewing();
        this.setAudioEnabled(true);
      }

      // Gateway checks quota on the token request and rejects zero-duration reports.
      if (pendingDuration > 0) {
        const usage = await reportMeetingDuration(this.workspaceId, pendingDuration);

        this.callbacks.onPendingDuration(0);
        this.assertOpen();
        if (usage.remaining_duration === 0) throw new MeetingRecordingError('quotaExceeded');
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
        channelCount: 1,
        channelCountMode: 'explicit',
      });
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

          this.callbacks.onAudio?.(data, sampleRate);
          this.audioSeconds += data.byteLength / (sampleRate * 2);
          this.socket.send(data);
        }
      };

      for (const stream of this.streams) {
        this.context.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(this.processor);
      }

      this.processor.connect(this.context.destination);
      await this.context.resume();
      this.assertOpen();
      this.startedAt = Date.now();
      this.billingTimer = setInterval(() => {
        void this.reportUsage().catch((error: unknown) => this.fail(error));
      }, 60_000);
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
    // A prompt or pause can outlast a rollout even when the five-minute cache
    // still says off. A fresh start must claim ownership before opening the mic.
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

  pause() {
    if (!this.startedAt || this.closed || this.pausedAt !== undefined) return;
    this.pausedAt = Date.now();
    this.setAudioEnabled(false);
    this.callbacks.onState('paused');
    void this.reportUsage().catch((error: unknown) => this.fail(error));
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

    this.streams.push(stream);
    stream.getTracks().forEach((track) =>
      track.addEventListener(
        'ended',
        () => {
          void this.stop();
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
            if (message.turn_order !== undefined && this.turns.has(message.turn_order)) return;
            this.partial = message.transcript;
            this.partialTurn = message.turn_order === undefined ? undefined : orderOffset + message.turn_order;
            if (this.partialTurn !== undefined) this.nextOrder = Math.max(this.nextOrder, this.partialTurn + 1);
            const label = message.speaker_label;
            const speaker = speakerLabels && label && label !== 'PENDING' ? label : undefined;
            const language = detectedTranscriptLanguage(message.language_code);
            const start = message.words?.[0]?.start;
            const end = message.words?.[message.words.length - 1]?.end;

            this.partialInfo =
              speaker || language
                ? {
                    speaker,
                    language,
                    start: typeof start === 'number' && start >= 0 ? timeOffset + start / 1000 : undefined,
                    end: typeof end === 'number' && end >= 0 ? timeOffset + end / 1000 : undefined,
                  }
                : undefined;
            if (this.partialInfo) this.callbacks.onPartial(this.partial, this.partialInfo);
            else this.callbacks.onPartial(this.partial);
            if (message.end_of_turn) {
              if (message.turn_order !== undefined) this.turns.add(message.turn_order);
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

  private flushPartial() {
    if (this.partial.trim()) {
      if (this.partialInfo) this.callbacks.onTranscript(this.partial.trim(), this.partialTurn, this.partialInfo);
      else this.callbacks.onTranscript(this.partial.trim(), this.partialTurn);
    }

    this.partialInfo = undefined;
    this.partial = '';
    this.partialTurn = undefined;
    this.callbacks.onPartial('');
  }

  private reportUsage() {
    if (this.billing) return this.billing;
    if (!this.startedAt) return Promise.resolve();
    const seconds = Math.ceil(this.elapsedMs / 1000) - this.reportedSeconds;

    if (seconds <= 0) return Promise.resolve();
    this.callbacks.onPendingDuration(seconds);
    this.billing = reportMeetingDuration(this.workspaceId, seconds)
      .then((result) => {
        this.reportedSeconds += seconds;
        this.callbacks.onPendingDuration(0);
        if (result.remaining_duration === 0) throw new MeetingRecordingError('quotaExceeded');
      })
      .finally(() => {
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
    this.lease?.release();
    this.processor?.disconnect();
    if (this.processor) this.processor.port.onmessage = null;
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
      if (!confirmed && this.startedAt) this.callbacks.onError(new MeetingRecordingError('connectionFailed'));
      this.socket?.close();
      this.socket = undefined;
      this.flushPartial();
      await this.context?.close().catch(() => undefined);
      try {
        if (this.billing) await this.billing;
        await this.reportUsage();
      } catch (error) {
        this.callbacks.onError(error);
      }

      if (MeetingTranscription.activeSession === this) MeetingTranscription.activeSession = undefined;
      releaseTranscription(this);
      this.callbacks.onState('idle');
    })();
    return this.stopping;
  }
}
