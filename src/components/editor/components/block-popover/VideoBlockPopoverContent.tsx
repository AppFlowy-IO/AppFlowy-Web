import { SyntheticEvent, useCallback, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { BlockType, LinkPreviewBlockData, VideoBlockData } from '@/application/types';
import FileDropzone from '@/components/_shared/file-dropzone/FileDropzone';
import { notify } from '@/components/_shared/notify';
import { TabPanel, ViewTab, ViewTabs } from '@/components/_shared/tabs/ViewTabs';
import {
  VIDEO_EXTENSIONS,
  parseVideoLink,
  isExternalVideo,
} from '@/components/editor/components/blocks/video/video-data';
import { uploadVideoBlocks, writableVideo } from '@/components/editor/components/blocks/video/video-upload';
import { videoUploadSource } from '@/components/editor/components/blocks/video/video-upload-ownership';
import { reportVideoUploadError } from '@/components/editor/components/blocks/video/video-upload-state';
import { useEditorContext } from '@/components/editor/EditorContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

function VideoBlockPopoverContent({ blockId, onClose }: { blockId: string; onClose: () => void }) {
  const editor = useSlateStatic() as YjsEditor;
  const { uploadFile } = useEditorContext();
  const { t } = useTranslation();
  // This keyed picker owns the source present when it opened, not whichever
  // source a collaborator may have installed while the user edits the draft.
  const [originalData] = useState(() => writableVideo(editor, blockId)?.data);

  const [tabValue, setTabValue] = useState('upload');
  const [invalidLink, setInvalidLink] = useState(false);
  const linkErrorId = useId();
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const uploadInProgress = useRef(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [link, setLink] = useState(() => (originalData && isExternalVideo(originalData) ? originalData.url || '' : ''));

  const focusLinkInput = useCallback((input: HTMLInputElement | null) => {
    linkInputRef.current = input;
    // Each tab opening mounts the input; ordinary draft edits keep its caret.
    input?.focus({ preventScroll: true });
    input?.select();
  }, []);

  const canReplace = useCallback(() => {
    const current = writableVideo(editor, blockId);

    if (!current || !originalData) {
      onClose();
      return false;
    }

    if (videoUploadSource(current.data) !== videoUploadSource(originalData)) {
      notify.warning(t('web.videoBlock.replaceChanged'));
      onClose();
      return false;
    }

    return true;
  }, [editor, blockId, originalData, onClose, t]);

  const handleTabChange = useCallback((_event: SyntheticEvent, newValue: string) => {
    setTabValue(newValue);
  }, []);

  const handleInsertEmbedLink = useCallback(
    (url: string) => {
      if (!url.trim() || !canReplace()) return;
      const link = parseVideoLink(url);

      if (!link) {
        setInvalidLink(true);
        notify.error(t('web.videoBlock.invalidUrl'));
        linkInputRef.current?.focus();
        return;
      }

      if (!link.isVideo) {
        CustomEditor.turnToBlock(editor, blockId, BlockType.LinkPreview, { url: link.url } as LinkPreviewBlockData);
        notify.warning(t('document.plugins.pdf.unableToEmbed'));
        onClose();
        return;
      }

      CustomEditor.setBlockData(editor, blockId, {
        url: link.url,
        name: link.name,
        uploaded_at: Date.now(),
        url_type: 'network',
        video_type: 2,
        width: undefined,
        height: undefined,
        retry_local_url: '',
        pending_upload_id: '',
        duration_in_second: undefined,
        upload_error_code: null,
        upload_error: false,
      } as VideoBlockData);
      onClose();
    },
    [blockId, editor, onClose, t, canReplace]
  );

  const handleChangeUploadFiles = useCallback(
    async (files: File[]) => {
      if (!files.length || uploadInProgress.current || !canReplace()) return;
      uploadInProgress.current = true;
      setUploading(true);
      try {
        await uploadVideoBlocks({
          editor,
          blockId,
          files,
          uploadFile,
          onStarted: onClose,
          onError: (error) => {
            const live = findSlateEntryByBlockId(editor, blockId)?.[0];

            if (live?.type === BlockType.VideoBlock) reportVideoUploadError(editor, blockId, error);
          },
        });
      } catch {
        notify.error(t('button.uploadFailed'));
      } finally {
        uploadInProgress.current = false;
        setUploading(false);
      }
    },
    [editor, blockId, uploadFile, onClose, t, canReplace]
  );

  const selectedIndex = tabValue === 'upload' ? 0 : 1;

  return (
    <div className='flex w-[400px] max-w-[calc(100vw-32px)] flex-col bg-surface-layer-04' data-testid='video-uploader'>
      <ViewTabs
        value={tabValue}
        onChange={handleTabChange}
        className='w-full border-b border-border-primary'
        sx={{
          height: 47,
          minHeight: 47,
          paddingTop: '12px',
          paddingLeft: '12px',
          '& .MuiTabs-scroller': { paddingBottom: 0 },
          '& .MuiTab-root': {
            height: 34,
            minHeight: 34,
            padding: '4px 10px 10px',
            margin: 0,
            fontWeight: 500,
            lineHeight: '20px',
            textTransform: 'none',
            color: 'var(--text-tertiary)',
          },
          '& .MuiTab-root.Mui-selected': { color: 'var(--text-primary)' },
        }}
      >
        <ViewTab color='inherit' label={t('button.upload')} value='upload' />
        <ViewTab color='inherit' label={t('document.plugins.pdf.embedTab')} value='embed' />
      </ViewTabs>
      <TabPanel index={0} value={selectedIndex}>
        <div className='video-upload-dropzone px-5 pb-4 pt-5'>
          <FileDropzone
            accept={VIDEO_EXTENSIONS}
            inputRef={fileInput}
            multiple
            onChange={handleChangeUploadFiles}
            loading={uploading}
            buttonClassName='!h-[min(266px,calc(100dvh-230px))] !min-h-16 !border-2 !border-dashed !outline-none !px-8'
            placeholder={
              <span>
                {t('web.videoBlock.uploadHint')}{' '}
                <span className='text-text-action'>{t('web.videoBlock.uploadAction')}</span>
              </span>
            }
          />
          <div className='mt-5 flex justify-end gap-3'>
            <Button variant='outline' className='h-8 min-w-[76px]' onClick={onClose}>
              {t('button.cancel')}
            </Button>
            <Button className='h-8 min-w-[76px]' disabled={uploading} onClick={() => fileInput.current?.click()}>
              {t('button.upload')}
            </Button>
          </div>
        </div>
      </TabPanel>
      <TabPanel index={1} value={selectedIndex}>
        <form
          className='flex flex-col gap-4 p-5'
          onSubmit={(event) => {
            event.preventDefault();
            handleInsertEmbedLink(link);
          }}
        >
          <div className='flex flex-col gap-2'>
            <Input
              ref={focusLinkInput}
              size='md'
              className='h-10 rounded-[10px]'
              variant={invalidLink ? 'destructive' : 'default'}
              aria-invalid={invalidLink}
              aria-describedby={invalidLink ? linkErrorId : undefined}
              aria-label={t('document.plugins.pdf.embedPlaceholder')}
              placeholder={t('document.plugins.pdf.embedPlaceholder')}
              value={link}
              onChange={(event) => {
                setLink(event.target.value);
                setInvalidLink(false);
              }}
            />
            {invalidLink && (
              <p id={linkErrorId} role='alert' className='text-sm leading-5 text-text-error'>
                {t('web.videoBlock.invalidUrl')}
              </p>
            )}
          </div>
          <Button className='h-8 w-full rounded-md font-medium' type='submit' disabled={!link.trim()}>
            {t('document.plugins.pdf.embedAction')}
          </Button>
          <p className='text-sm leading-5 text-text-tertiary'>{t('web.videoBlock.worksWith')}</p>
        </form>
      </TabPanel>
    </div>
  );
}

export default VideoBlockPopoverContent;
