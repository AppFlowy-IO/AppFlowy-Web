import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import FileDropzone from '@/components/_shared/file-dropzone/FileDropzone';
import { Unsplash } from '@/components/_shared/image-upload';
import { notify } from '@/components/_shared/notify';
import { TabPanel, ViewTab, ViewTabs } from '@/components/_shared/tabs/ViewTabs';
import { imageURL } from '@/components/editor/components/blocks/image/image-data';
import { embedImageUrl, uploadImageBlocks, writableImage } from '@/components/editor/components/blocks/image/image-upload';
import { reportImageUploadError } from '@/components/editor/components/blocks/image/image-upload-state';
import { useEditorContext } from '@/components/editor/EditorContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

// FileDropzone and native file inputs both require dotted extensions.
const imageExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp'];

export default function ImageBlockPopoverContent({ blockId, onClose }: { blockId: string; onClose: () => void }) {
  const editor = useSlateStatic() as YjsEditor;
  const { uploadFile } = useEditorContext();
  const { t } = useTranslation();
  const [tab, setTab] = useState('upload');
  const [busy, setBusy] = useState(false);
  const uploading = useRef(false);
  const [link, setLink] = useState(() => {
    const data = writableImage(editor, blockId)?.data;

    return data?.source === 'network' ? data.url || '' : '';
  });
  const checking = useRef<AbortController>();

  useEffect(() => () => checking.current?.abort(), [editor, blockId]);

  const cancelCheck = () => {
    if (!checking.current) return;
    checking.current.abort();
    checking.current = undefined;
    setBusy(false);
  };

  const embed = async (value: string, source: 'network' | 'unsplash' = 'network') => {
    const url = imageURL(value);

    if (!url || uploading.current || checking.current) return;

    const controller = new AbortController();

    checking.current = controller;
    setBusy(true);
    try {
      const result = await embedImageUrl(editor, blockId, url, source, controller.signal);

      if (controller.signal.aborted) return;
      if (result === 'saved') onClose();
      if (result === 'invalid') notify.error(t('document.imageBlock.error.invalidImageUrl'));
    } finally {
      if (checking.current === controller) {
        checking.current = undefined;
        setBusy(false);
      }
    }
  };

  const upload = async (files: File[]) => {
    if (!files.length || uploading.current || checking.current) return;
    if (
      files.some(
        (file) =>
          !file.type.startsWith('image/') &&
          !imageExtensions.some((extension) => file.name.toLowerCase().endsWith(extension))
      )
    ) {
      notify.error(t('document.plugins.file.noImages'));
      return;
    }

    uploading.current = true;
    setBusy(true);
    try {
      await uploadImageBlocks({
        editor,
        blockId,
        files,
        uploadFile,
        onStarted: onClose,
        onError: (error) => reportImageUploadError(editor, blockId, error),
      });
    } catch {
      notify.error(t('button.uploadFailed'));
    } finally {
      uploading.current = false;
      setBusy(false);
    }
  };

  const tabs = ['upload', 'embed', 'unsplash'];

  return (
    <div
      className='image-uploader w-[400px] max-w-[calc(100vw-32px)] bg-surface-layer-04'
      data-testid='image-uploader'
      onPaste={(event) => {
        const files = Array.from(event.clipboardData.files);

        if (files.length) {
          event.preventDefault();
          void upload(files);
        } else if (tab === 'upload') {
          const url = imageURL(event.clipboardData.getData('text/plain'));

          if (url) {
            event.preventDefault();
            void embed(url);
          }
        }
      }}
    >
      <ViewTabs
        value={tab}
        onChange={(_, value) => {
          cancelCheck();
          setTab(value);
        }}
        className='border-b border-border-primary'
        sx={{
          height: 48,
          minHeight: 48,
          paddingTop: '12px',
          paddingLeft: '12px',
          '& .MuiTabs-scroller': { paddingBottom: 0 },
          '& .MuiTab-root': {
            minHeight: 35,
            height: 35,
            padding: '4px 14px 10px',
            margin: 0,
            fontWeight: 500,
            lineHeight: '20px',
            textTransform: 'none',
            color: 'var(--text-tertiary)',
          },
          '& .MuiTab-root.Mui-selected': { color: 'var(--text-primary)' },
        }}
      >
        <ViewTab label={t('button.upload')} value='upload' />
        <ViewTab label={t('web.imageBlock.embedTab')} value='embed' />
        <ViewTab label={t('pageStyle.unsplash')} value='unsplash' />
      </ViewTabs>
      <TabPanel index={0} value={tabs.indexOf(tab)}>
        <div className='image-upload-dropzone p-5'>
          <FileDropzone
            multiple
            accept={imageExtensions.join(',')}
            loading={busy}
            onChange={(files) => void upload(files)}
            buttonClassName='!h-[min(264px,calc(100dvh-120px))] !min-h-16 !border-2 !border-dashed !outline-none !px-8'
            placeholder={
              <span>
                {t('web.imageBlock.uploadHint')} <span className='text-text-action'>{t('grid.media.browse')}</span>
              </span>
            }
          />
        </div>
      </TabPanel>
      <TabPanel index={1} value={tabs.indexOf(tab)}>
        <form
          className='flex flex-col gap-4 p-5'
          onSubmit={(event) => {
            event.preventDefault();
            void embed(link);
          }}
        >
          <Input
            autoFocus
            aria-label={t('document.imageBlock.embedLink.placeholder')}
            placeholder={t('document.imageBlock.embedLink.placeholder')}
            className='h-10 rounded-[10px]'
            value={link}
            onChange={(event) => {
              cancelCheck();
              setLink(event.target.value);
            }}
          />
          <Button className='h-10 rounded-[10px]' type='submit' loading={busy} disabled={!imageURL(link)}>
            {t('document.plugins.pdf.embedAction')}
          </Button>
        </form>
      </TabPanel>
      <TabPanel index={2} value={tabs.indexOf(tab)}>
        <div className='max-h-[min(354px,calc(100dvh-100px))] overflow-auto p-5'>
          <Unsplash onDone={(url) => void embed(url, 'unsplash')} onEscape={onClose} />
        </div>
      </TabPanel>
    </div>
  );
}
