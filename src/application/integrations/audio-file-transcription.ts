import {
  deleteMeetingTranscript,
  getMeetingParagraphs,
  getMeetingTranscript,
  getMeetingUsage,
  MeetingTranscriptRequest,
  submitMeetingTranscript,
  uploadMeetingAudio,
} from '@/application/services/js-services/http/meeting-api';
import { WorkspaceUsageAndLimit } from '@/application/types';
import { getWorkspacePlanPolicy } from '@/application/workspace-plan-policy';

import {
  AudioTranscriptionError,
  isDirectMediaUrl,
  isSupportedTranscriptionFile,
  readMediaDuration,
} from './transcription-media';
import {
  AudioTranscriptResult,
  convertMeetingTranscript,
  normalizeTranscriptLanguage,
} from './transcription-result';
import { acquireTranscription, hasActiveTranscription, releaseTranscription } from './transcription-session';
import { isTranscriptionLimitError, transcriptionUsage } from './transcription-usage';

export type AudioTranscriptionSource = File | { url: string };
export type AudioTranscriptionStage = 'idle' | 'checking' | 'uploading' | 'analyzing';

function checkCancelled(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
}

function waitForPoll(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException('Cancelled', 'AbortError'));
    };

    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, 3000);

    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

function failureWithCode(code: 'uploadFailed' | 'submissionFailed' | 'resultFailed', error: unknown): never {
  if (isTranscriptionLimitError(error) || error instanceof AudioTranscriptionError) throw error;
  throw new AudioTranscriptionError(code, error);
}

/**
 * Each submitted job counts against the workspace allowance. Auto detects the
 * language and transcribes the file in that same job. Retries resume its ID
 * and leave duration reporting to the server.
 */
export class AudioFileTranscription {
  private controller?: AbortController;
  private source?: AudioTranscriptionSource;
  private audioUrl?: string;
  private duration = 0;
  private requestedLanguage?: string;
  private jobId?: string;

  constructor(
    private readonly workspaceId: string,
    private readonly callbacks: {
      speakerLabels?: boolean;
      ownsTarget?: () => boolean;
      onStage: (stage: AudioTranscriptionStage, progress?: number) => void;
      onUsage: (usage: WorkspaceUsageAndLimit) => void;
      onJob: (id: string) => void;
    }
  ) {}

  get canRetry() {
    return Boolean(this.source || this.jobId);
  }

  ownsTarget() {
    return this.callbacks.ownsTarget?.() ?? true;
  }

  async start(source: AudioTranscriptionSource, language?: string) {
    if (hasActiveTranscription()) throw new AudioTranscriptionError('alreadyTranscribing');
    this.source = source;
    this.audioUrl = undefined;
    this.duration = 0;
    this.jobId = undefined;
    this.requestedLanguage = normalizeTranscriptLanguage(language);
    return this.run();
  }

  /** Reopening a page recovers the persisted job without uploading or billing again. */
  async resume(transcriptId: string) {
    if (hasActiveTranscription()) throw new AudioTranscriptionError('alreadyTranscribing');
    this.jobId = transcriptId;
    this.source = undefined;
    this.audioUrl = undefined;
    return this.run();
  }

  async retry() {
    return this.run();
  }

  /** Navigation pauses polling; a document's saved job remains recoverable. */
  suspend() {
    this.controller?.abort();
  }

  async cancel() {
    this.suspend();
    const id = this.jobId;

    this.jobId = undefined;
    this.source = undefined;
    this.audioUrl = undefined;
    if (id) await deleteMeetingTranscript(this.workspaceId, id);
  }

  private async submit(audioUrl: string, duration: number, language: string | undefined, signal: AbortSignal) {
    const request: MeetingTranscriptRequest = {
      audio_url: audioUrl,
      speaker_labels: this.callbacks.speakerLabels ?? true,
      // Auto needs an explicit fallback for languages outside STT 3.7.
      speech_models: language ? ['assemblyai-stt-3-7'] : ['assemblyai-stt-3-7', 'universal-2'],
      ...(language ? { language_code: language } : { language_detection: true }),
    };

    try {
      const transcript = await submitMeetingTranscript(this.workspaceId, request, duration, signal);

      checkCancelled(signal);
      if (!transcript?.id) throw new AudioTranscriptionError('submissionFailed');
      this.jobId = transcript.id;
      this.callbacks.onJob(transcript.id);
      return transcript.id;
    } catch (error) {
      checkCancelled(signal);
      failureWithCode('submissionFailed', error);
    }
  }

  private async fetchResult(id: string, signal: AbortSignal): Promise<AudioTranscriptResult> {
    try {
      for (let attempt = 0; attempt < 120; attempt++) {
        checkCancelled(signal);
        const transcript = await getMeetingTranscript(this.workspaceId, id, signal);

        checkCancelled(signal);
        if (transcript.status === 'error') {
          // A failed job cannot complete by polling. A later retry may submit again.
          this.jobId = undefined;
          this.callbacks.onJob('');
          throw new AudioTranscriptionError('serviceError', transcript.error);
        }

        if (transcript.status === 'completed') {
          let paragraphs;

          try {
            paragraphs = (await getMeetingParagraphs(this.workspaceId, id, signal))?.paragraphs;
          } catch {
            // Flutter falls back to words/text if the optional paragraph request fails.
            checkCancelled(signal);
          }

          checkCancelled(signal);
          return convertMeetingTranscript(transcript, paragraphs);
        }

        if (transcript.status !== 'queued' && transcript.status !== 'processing')
          throw new AudioTranscriptionError('resultFailed');
        if (attempt < 119) await waitForPoll(signal);
      }

      throw new AudioTranscriptionError('resultFailed');
    } catch (error) {
      checkCancelled(signal);
      failureWithCode('resultFailed', error);
    }
  }

  private async run(): Promise<AudioTranscriptResult> {
    if (hasActiveTranscription()) throw new AudioTranscriptionError('alreadyTranscribing');
    if (!this.source && !this.jobId) throw new AudioTranscriptionError('noAudio');
    const controller = new AbortController();
    const { signal } = controller;

    this.controller = controller;
    acquireTranscription(controller, signal);
    try {
      let id = this.jobId;

      if (!id) {
        if (this.source instanceof File && !isSupportedTranscriptionFile(this.source.name))
          throw new AudioTranscriptionError('unsupportedFormat');
        if (this.source && !(this.source instanceof File) && !isDirectMediaUrl(this.source.url))
          throw new AudioTranscriptionError('unsupportedUrl');
        this.callbacks.onStage('checking');
        // Usage and limits come from the hosted billing gateway. Self-hosted
        // servers have no such route; their own limits apply on submission.
        const usage = getWorkspacePlanPolicy().bypassesPlanLimits
          ? undefined
          : await getMeetingUsage(this.workspaceId, signal);

        checkCancelled(signal);
        if (usage) this.callbacks.onUsage(usage);
        const allowance = usage && transcriptionUsage(usage);

        if (allowance?.exhausted) throw new AudioTranscriptionError('quotaExceeded');
        if (this.source instanceof File) {
          if (
            usage &&
            !usage.single_upload_unlimited &&
            usage.single_upload_limit > 0 &&
            this.source.size > usage.single_upload_limit
          )
            throw new AudioTranscriptionError('fileTooLarge', undefined, usage.single_upload_limit);
          if (!this.audioUrl) {
            this.duration = await readMediaDuration(this.source, signal);
            checkCancelled(signal);
          }

          if (allowance?.remainingSeconds !== undefined && this.duration > allowance.remainingSeconds)
            throw new AudioTranscriptionError('recordingTooLong');
          if (!this.audioUrl) {
            this.callbacks.onStage('uploading', 0);
            try {
              const audioUrl = await uploadMeetingAudio(
                this.workspaceId,
                this.source,
                signal,
                (fraction) => {
                  if (!signal.aborted) this.callbacks.onStage('uploading', fraction);
                }
              );

              checkCancelled(signal);
              if (!audioUrl) throw new AudioTranscriptionError('uploadFailed');
              this.audioUrl = audioUrl;
            } catch (error) {
              checkCancelled(signal);
              failureWithCode('uploadFailed', error);
            }
          }
        } else {
          // Direct media URLs are fetched by the transcription service, not the browser.
          this.audioUrl = this.source?.url;
          this.duration = 0;
        }

        if (!this.audioUrl) throw new AudioTranscriptionError('noAudio');
        // Uploading can outlive the original meeting source. Recheck before
        // submitting a billable job for a document another client took over.
        if (!this.ownsTarget()) throw new DOMException('Meeting changed', 'AbortError');
        this.callbacks.onStage('analyzing');
        id = await this.submit(this.audioUrl, this.duration, this.requestedLanguage, signal);
      }

      this.callbacks.onStage('analyzing');
      const result = await this.fetchResult(id, signal);

      if (!result.text.trim() && !result.segments.length) {
        this.jobId = undefined;
        this.callbacks.onJob('');
        throw new AudioTranscriptionError('noTranscript');
      }

      checkCancelled(signal);
      return result;
    } finally {
      releaseTranscription(controller);
      if (!signal.aborted) this.callbacks.onStage('idle');
    }
  }
}
