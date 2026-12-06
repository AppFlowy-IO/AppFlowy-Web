import type { AudioFileTranscription } from '@/application/integrations/audio-file-transcription';
import { useAIEnabled } from '@/components/app/app.hooks';
import { useMeetingEnabled } from '@/components/app/hooks/useMeetingEnabled';

/**
 * Audio AI transcribes the recording first. Servers offer transcription only
 * when they enable meetings (`enable_meeting`), independently of the general
 * AI switch. An empty block has nothing to transcribe: it offers the general
 * Ask AI composer alone.
 */
export function useAudioAIEnabled(hasAudio: boolean) {
  const aiEnabled = useAIEnabled();
  const meetingEnabled = useMeetingEnabled();

  return aiEnabled && (!hasAudio || meetingEnabled);
}

/**
 * One recording's transcription, kept by its block across AI actions and
 * reopened composers so that it is transcribed, and billed, once. The block
 * replaces it when the source or account changes; the composer that first
 * needs a session creates it, keeping the transcription code in its chunk.
 */
export interface AudioTranscription {
  readonly workspaceId: string;
  readonly owner?: string;
  readonly source: string;
  session?: AudioFileTranscription;
  transcript?: string;
}
