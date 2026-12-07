import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSlateStatic } from 'slate-react';

import { reasonMessage } from '@/application/errors/error-message';
import { AudioFileTranscription, AudioTranscriptionSource } from '@/application/integrations/audio-file-transcription';
import { AudioTranscriptionError } from '@/application/integrations/transcription-media';
import { YjsEditor } from '@/application/slate-yjs';
import { useServerInfoState } from '@/components/app/hooks/useServerInfo';
import { TRANSCRIPT_COMPLETION_FEATURE } from '@/components/chat/request/writer-request';
import { OutputContent, OutputLayout, ResponseFormat } from '@/components/chat/types';
import { AudioBlockNode } from '@/components/editor/editor.type';
import { useEditorContext } from '@/components/editor/EditorContext';
import { getErrorMessage } from '@/utils/errors';
import { isAppFlowyAuthenticatedFileUrl, resolveFileUrl } from '@/utils/file-storage-url';

import MediaAssistant, { TranscriptAction } from '../media/MediaAssistant';

import { AudioAction } from './audio-actions';
import { audioName } from './audio-data';
import { AudioFileLease, retainAudioFile } from './audio-file-cache';
import { writableAudio } from './audio-upload';
import { AudioTranscription } from './useAudioAI';

const ignoreProgress = { onStage: () => undefined, onUsage: () => undefined, onJob: () => undefined };
// The writer's default paragraph layout asks for a one-paragraph answer, which
// flattens a translated transcript or a structured summary.
const audioFormat: ResponseFormat = { output_content: OutputContent.TEXT, output_layout: OutputLayout.Flex };
const cancelled = () => new DOMException('Cancelled', 'AbortError');

/**
 * Whether the server's writer answers from a transcript alone. It then reads
 * no page and searches no workspace for a recording, and translates a long
 * transcript part by part. Other servers get the transcript inside the prompt.
 */
function useTranscriptRequests() {
  const features: unknown = useServerInfoState().info?.ai_features;

  return Array.isArray(features) && features.includes(TRANSCRIPT_COMPLETION_FEATURE);
}

export default function AudioAssistant({
  node,
  mode,
  transcription,
  onClose,
}: {
  node: AudioBlockNode;
  mode: Exclude<AudioAction, 'caption'>;
  transcription: AudioTranscription;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const editor = useSlateStatic() as YjsEditor;
  const { viewId } = useEditorContext();
  const prepareText = useCallback(
    async (signal: AbortSignal) => {
      const current = writableAudio(editor, node.blockId);

      if (!current || current.data.url !== node.data.url) throw new Error(t('web.audioBlock.sourceChanged'));
      if (!node.data.url) return '';
      if (transcription.transcript) return transcription.transcript;
      const session = (transcription.session ??= new AudioFileTranscription(transcription.workspaceId, ignoreProgress));
      const cancel = () => session.suspend();
      let file: AudioFileLease | undefined;

      signal.addEventListener('abort', cancel, { once: true });
      try {
        const url = resolveFileUrl(node.data.url, transcription.workspaceId, viewId);
        let source: AudioTranscriptionSource = { url };

        // The transcription service cannot read protected files. Upload their
        // bytes, shared with the player; a retry reuses the uploaded copy.
        if (isAppFlowyAuthenticatedFileUrl(url) && !session.canRetry) {
          file = retainAudioFile(url, transcription.owner);
          const blob = await file.load(signal);

          source = new File([blob], audioName(node.data), { type: blob.type || 'audio/mpeg' });
        }

        if (signal.aborted) throw cancelled();
        const live = writableAudio(editor, node.blockId);

        if (!live || live.data.url !== node.data.url) throw new Error(t('web.audioBlock.sourceChanged'));
        const result = session.canRetry ? await session.retry() : await session.start(source);

        if (signal.aborted) throw cancelled();
        transcription.transcript = result.text || result.segments.map((segment) => segment.text).join('\n');
        return transcription.transcript;
      } catch (error) {
        if (signal.aborted) throw error;
        throw new Error(
          error instanceof AudioTranscriptionError
            ? // A failure the app has no words of its own for is explained by the server's reason.
              (error.code === 'serviceError' && reasonMessage(error.reason, { t })) ||
              t(`document.aiMeeting.import.errors.${error.code}`, {
                defaultValue: t('web.audioBlock.transcriptionFailed'),
              })
            : getErrorMessage(error)
        );
      } finally {
        signal.removeEventListener('abort', cancel);
        file?.release();
      }
    },
    [editor, node.blockId, node.data, transcription, t, viewId]
  );
  const translating = mode.startsWith('translate:');
  const serverReadsTranscripts = useTranscriptRequests();
  // One conversation keeps the request shape it opened with. Its first prompt
  // may already hold the transcript, which must not travel beside it as well.
  const [transcriptRequests] = useState(serverReadsTranscripts);
  const transcript = useMemo(() => {
    if (!transcriptRequests) return undefined;
    const action: TranscriptAction | undefined = translating
      ? { task: 'translate', targetLanguage: mode.slice(10) }
      : mode === 'summary'
      ? { task: 'summarize' }
      : undefined;

    return { action };
  }, [transcriptRequests, translating, mode]);
  const label = t(
    mode === 'summary'
      ? 'web.audioBlock.summarize'
      : mode === 'transcript'
      ? 'web.audioBlock.transcript'
      : translating
      ? 'web.audioBlock.translate'
      : 'document.plugins.pdf.askAI'
  );

  return (
    <MediaAssistant
      node={node}
      text=''
      mode={mode === 'ask' ? 'ask' : 'summary'}
      onClose={onClose}
      actionLabel={label}
      prepareText={prepareText}
      verbatim={mode === 'transcript'}
      format={audioFormat}
      // Summaries, transcripts and translations rest on the recording alone.
      // A free question may use the web; the toggle stays available either way.
      defaultWebSearch={mode === 'ask'}
      transcript={transcript}
      initialPrompt={
        translating
          ? t('web.audioBlock.translatePrompt', { language: mode.slice(10) })
          : t('web.audioBlock.summaryPrompt')
      }
    />
  );
}
