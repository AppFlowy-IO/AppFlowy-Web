import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSlateStatic } from 'slate-react';

import { AudioFileTranscription } from '@/application/integrations/audio-file-transcription';
import { AudioTranscriptionError } from '@/application/integrations/transcription-media';
import { YjsEditor } from '@/application/slate-yjs';
import { VideoBlockNode } from '@/components/editor/editor.type';
import { useEditorContext } from '@/components/editor/EditorContext';
import { fetchFile } from '@/utils/download';
import { getErrorMessage } from '@/utils/errors';
import { isAppFlowyAuthenticatedFileUrl, resolveFileUrl } from '@/utils/file-storage-url';

import MediaAssistant from '../media/MediaAssistant';

import { VideoAIAction } from './video-actions';
import { videoName, isDirectVideo } from './video-data';
import { writableVideo } from './video-upload';

export default function VideoAssistant({
  node,
  mode,
  onClose,
}: {
  node: VideoBlockNode;
  mode: VideoAIAction;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const editor = useSlateStatic() as YjsEditor;
  const { workspaceId, viewId } = useEditorContext();
  const session = useMemo(
    () =>
      new AudioFileTranscription(workspaceId, {
        onStage: () => undefined,
        onUsage: () => undefined,
        onJob: () => undefined,
      }),
    [workspaceId]
  );
  const transcript = useRef<string>();
  const file = useRef<File>();

  useEffect(() => () => session.suspend(), [session]);
  const prepareText = useCallback(
    async (signal: AbortSignal) => {
      const current = writableVideo(editor, node.blockId);

      if (!current || current.data.url !== node.data.url) throw new Error(t('web.videoBlock.sourceChanged'));
      if (!node.data.url) return '';
      if (transcript.current) return transcript.current;
      const cancel = () => session.suspend();

      signal.addEventListener('abort', cancel, { once: true });
      try {
        const url = resolveFileUrl(node.data.url, workspaceId, viewId);

        if (!isAppFlowyAuthenticatedFileUrl(url) && !isDirectVideo(url))
          throw new Error(t('web.videoBlock.providerAIUnavailable'));
        if (isAppFlowyAuthenticatedFileUrl(url) && !file.current && !session.canRetry) {
          const response = await fetchFile(url, signal);

          if (!response.ok) throw new Error(t('web.videoBlock.loadFailed'));
          file.current = new File([await response.blob()], videoName(node.data), {
            type: response.headers.get('Content-Type') || 'video/mp4',
          });
        }

        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        const live = writableVideo(editor, node.blockId);

        if (!live || live.data.url !== node.data.url) throw new Error(t('web.videoBlock.sourceChanged'));
        const result = session.canRetry ? await session.retry() : await session.start(file.current || { url });

        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        transcript.current = result.text.trim()
          ? result.text
          : result.segments.map((segment) => segment.text).join('\n');
        return transcript.current;
      } catch (error) {
        if (signal.aborted) throw error;
        throw new Error(
          error instanceof AudioTranscriptionError
            ? t(`document.aiMeeting.import.errors.${error.code}`, {
                defaultValue: t('web.videoBlock.transcriptionFailed'),
              })
            : getErrorMessage(error)
        );
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    },
    [editor, node.blockId, node.data, session, t, viewId, workspaceId]
  );
  const translating = mode.startsWith('translate:');
  const label = t(
    mode === 'summary'
      ? 'web.videoBlock.summarize'
      : mode === 'transcript'
      ? 'web.videoBlock.transcript'
      : translating
      ? 'web.videoBlock.translate'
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
      initialPrompt={
        translating
          ? t('web.videoBlock.translatePrompt', { language: mode.slice(10) })
          : t('web.videoBlock.summaryPrompt')
      }
    />
  );
}
