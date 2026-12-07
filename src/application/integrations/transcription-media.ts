import { youtubeVideoId } from './youtube-url';

export const TRANSCRIPTION_EXTENSIONS = [
  'mp3',
  'mp4',
  'mpeg',
  'mpga',
  'm4a',
  'wav',
  'webm',
  'flac',
  'aac',
  'ogg',
  'opus',
  'mov',
] as const;
export const TRANSCRIPTION_FILE_ACCEPT = TRANSCRIPTION_EXTENSIONS.map((extension) => `.${extension}`).join(',');
/**
 * Formats the Audio block holds and the transcription provider documents, which
 * most browsers cannot play or read a duration from. A link to one is
 * transcribed, and so is a file whose duration this browser can read. The file
 * picker does not offer them, because choosing one usually ends in
 * `unableReadDuration`.
 */
const PROVIDER_DECODED_EXTENSIONS = ['wma', 'alac', 'aiff'];

export type TranscriptionErrorCode =
  | 'usageFailed'
  | 'usageUnavailable'
  | 'networkError'
  | 'unsupportedFormat'
  | 'fileTooLarge'
  | 'unableReadDuration'
  | 'uploadFailed'
  | 'submissionFailed'
  | 'resultFailed'
  | 'serviceError'
  | 'unsupportedUrl'
  | 'youtubeMetadataFailed'
  | 'youtubeVideoUnavailable'
  | 'youtubeBlocked'
  | 'youtubeCaptionsUnavailable'
  | 'youtubeCaptionsBlocked'
  | 'youtubeCaptionsFailed'
  | 'noAudio'
  | 'noTranscript'
  | 'alreadyTranscribing'
  | 'recordingTooLong'
  | 'quotaExceeded';

export class AudioTranscriptionError extends Error {
  constructor(
    readonly code: TranscriptionErrorCode,
    readonly detail?: unknown,
    readonly maxBytes?: number,
    /** The server's catalog reason for a failed transcription, when it names one. */
    readonly reason?: string
  ) {
    super(code);
    this.name = 'AudioTranscriptionError';
  }
}

/** Reasons the server names for a failed transcription that this app already words in every language. */
const FAILURE_REASON_CODES = new Map<string, TranscriptionErrorCode>([
  ['TRANSCRIPTION_NO_SPEECH', 'noTranscript'],
  ['FILE_FORMAT_UNSUPPORTED', 'unsupportedFormat'],
]);

/**
 * A transcription the provider accepted and then failed. The server names why
 * in `error_reason` when it recognises the provider's explanation; an older
 * server sends the explanation alone.
 */
export function transcriptFailure(transcript: { error?: string | null; error_reason?: string | null }) {
  const reason =
    typeof transcript.error_reason === 'string' && /^[A-Z0-9_]{1,64}$/.test(transcript.error_reason)
      ? transcript.error_reason
      : undefined;

  return new AudioTranscriptionError(
    (reason && FAILURE_REASON_CODES.get(reason)) || 'serviceError',
    transcript.error,
    undefined,
    reason
  );
}

const TRANSIENT_IMPORT_ERRORS = new Set<TranscriptionErrorCode>([
  'usageFailed', 'usageUnavailable', 'networkError', 'uploadFailed', 'submissionFailed', 'resultFailed',
  'youtubeMetadataFailed', 'youtubeBlocked', 'youtubeCaptionsBlocked', 'youtubeCaptionsFailed',
]);
const SERVICE_IMPORT_ERRORS = new Set<TranscriptionErrorCode>(['usageFailed', 'usageUnavailable', 'networkError']);

/** Retry is offered only when a later attempt can plausibly succeed; input, policy and availability errors are permanent. */
export function isTransientImportError(code: TranscriptionErrorCode | undefined) {
  return code !== undefined && TRANSIENT_IMPORT_ERRORS.has(code);
}

/** The failure is on AppFlowy's side or the user's connection, so uploading a file would fail the same way. */
export function isServiceImportError(code: TranscriptionErrorCode | undefined) {
  return code !== undefined && SERVICE_IMPORT_ERRORS.has(code);
}

export function isSupportedTranscriptionFile(name: string) {
  const extension = name.split('.').pop()?.toLowerCase();

  return (
    TRANSCRIPTION_EXTENSIONS.some((supported) => supported === extension) ||
    PROVIDER_DECODED_EXTENSIONS.some((supported) => supported === extension)
  );
}

/** Only absolute HTTP(S) media URLs are accepted, as in the Flutter dialog. */
export function isDirectMediaUrl(value: string) {
  try {
    const url = new URL(value.trim());

    return (
      ['https:', 'http:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      isSupportedTranscriptionFile(decodeURIComponent(url.pathname))
    );
  } catch {
    return false;
  }
}

export function isYoutubeUrl(value: string) {
  return Boolean(youtubeVideoId(value));
}

export function titleFromAudioFile(name: string) {
  return name.replace(/\.[^.]+$/, '').replace(/_\d+$/, '');
}

/** Read the duration without uploading a local recording or retaining its object URL. */
export function readMediaDuration(file: File, signal: AbortSignal): Promise<number> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Cancelled', 'AbortError'));
      return;
    }

    const media = document.createElement('audio');
    const url = URL.createObjectURL(file);
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      media.onloadedmetadata = null;
      media.onerror = null;
      media.removeAttribute('src');
      media.load();
      URL.revokeObjectURL(url);
    };

    const abort = () => {
      cleanup();
      reject(new DOMException('Cancelled', 'AbortError'));
    };

    const fail = () => {
      cleanup();
      reject(new AudioTranscriptionError('unableReadDuration'));
    };

    const timer = setTimeout(fail, 30_000);

    media.preload = 'metadata';
    media.onloadedmetadata = () => {
      const duration = media.duration;

      if (!Number.isFinite(duration) || duration <= 0) {
        fail();
        return;
      }

      cleanup();
      // Flutter uses Duration.inSeconds; the server remains the billing authority.
      resolve(Math.floor(duration));
    };

    media.onerror = fail;
    signal.addEventListener('abort', abort, { once: true });
    media.src = url;
  });
}
