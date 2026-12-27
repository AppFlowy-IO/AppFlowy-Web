import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { AlignType, LinkPreviewType } from '@/application/types';
import { ReactComponent as CloseIcon } from '@/assets/icons/close.svg';
import { ReactComponent as EarthIcon } from '@/assets/icons/earth.svg';
import { notify } from '@/components/_shared/notify';
import { LinkPreviewNode } from '@/components/editor/editor.type';
import { Button } from '@/components/ui/button';
import { copyTextToClipboard } from '@/utils/copy';

import '../google-drive/google-drive.scss';
import { driveSize } from '../google-drive/drive-data';
import { DriveIcon } from '../google-drive/DriveMenuItems';
import { DriveResizeHandles } from '../google-drive/DriveResizeHandles';
import { ImageIcon } from '../image/ImageIcons';

import { BOOKMARK_ACTION_EVENT, bookmarkUrl, writableBookmark } from './bookmark-actions';

export function WebEmbed({
  node,
  title,
  pageCover,
  image,
  logo,
  readOnly,
  loading,
  onMenu,
  onRetry,
}: {
  node: LinkPreviewNode;
  title: string;
  pageCover?: ReactNode;
  image?: string;
  logo?: string;
  readOnly: boolean;
  loading: boolean;
  onMenu: (anchor: HTMLElement) => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const editor = useSlateStatic() as YjsEditor;
  const container = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<ReturnType<typeof driveSize>>();
  const [failed, setFailed] = useState<string>();
  const { url = '', align = AlignType.Center } = node.data;
  const source = bookmarkUrl(url);
  const size = draft ?? driveSize(node.data);
  const error = () => notify.error(t('web.bookmark.actionFailed'));

  useEffect(() => {
    const block = container.current?.closest('[data-block-id]');
    const listen = (event: Event) => {
      const action = (event as CustomEvent).detail;

      if (action === 'reload') setFailed(undefined);
      if (action === 'fullscreen')
        void card.current?.requestFullscreen().catch(() => notify.error(t('web.bookmark.actionFailed')));
    };

    block?.addEventListener(BOOKMARK_ACTION_EVENT, listen);
    return () => block?.removeEventListener(BOOKMARK_ACTION_EVENT, listen);
  }, [t]);

  return (
    <div ref={container} className='flex w-full' style={{ justifyContent: align }}>
      <div
        ref={card}
        data-testid='web-embed'
        className='drive-card bookmark-card bookmark-card-embed relative min-w-0'
        style={{ width: `${size.width_factor * 100}%`, height: size.height_factor * 400 }}
      >
        {pageCover || (image && image !== failed) ? (
          <a href={source} target='_blank' rel='noopener noreferrer' className='min-h-0 flex-1' aria-label={title}>
            {pageCover ?? <img src={image} alt={title} className='h-full w-full object-cover' onError={() => setFailed(image)} />}
          </a>
        ) : (
          <div className='flex min-h-0 flex-1 flex-col items-center justify-center gap-2 bg-fill-content-hover'>
            {loading ? (
              <span
                role='status'
                className='h-5 w-5 animate-spin rounded-full border-2 border-text-action border-t-transparent'
              />
            ) : (
              <>
                <span className='text-sm text-text-secondary'>
                  {t('web.bookmark.previewFailed', { defaultValue: 'Preview unavailable' })}
                </span>
                <Button
                  size='sm'
                  onClick={() => {
                    setFailed(undefined);
                    onRetry();
                  }}
                >
                  {t('document.plugins.pdf.tryAgain')}
                </Button>
              </>
            )}
          </div>
        )}
        <a
          href={source}
          target='_blank'
          rel='noopener noreferrer'
          className='flex h-16 shrink-0 items-center gap-3 border-t border-border-primary px-5'
        >
          {logo ? (
            <img src={logo} alt='' className='h-8 w-8 object-contain' />
          ) : (
            <EarthIcon className='h-6 w-6 shrink-0 text-text-secondary' />
          )}
          <div className='min-w-0'>
            <div className='bookmark-title'>{title}</div>
            <div className='bookmark-url'>{url}</div>
          </div>
        </a>
        <div className='drive-toolbar absolute right-2 top-2 flex gap-1 rounded-md bg-black/60 p-1'>
          <Button
            variant='ghost'
            aria-label={t('document.plugins.pdf.copyLinkToOriginal')}
            onClick={() => {
              void copyTextToClipboard(url)
                .then(() => notify.success(t('chat.success.copied')))
                .catch(error);
            }}
          >
            <ImageIcon name='copy' />
          </Button>
          <Button
            variant='ghost'
            aria-label={t('document.plugins.pdf.fullScreen')}
            onClick={() => void card.current?.requestFullscreen().catch(error)}
          >
            <DriveIcon name='fullscreen' />
          </Button>
          {!readOnly && (
            <Button
              variant='ghost'
              aria-label={t('web.bookmark.options')}
              onClick={(event) => onMenu(event.currentTarget)}
            >
              <DriveIcon name='more' />
            </Button>
          )}
        </div>
        <Button
          className='drive-fullscreen-close absolute right-2 top-2 z-10 !h-8 !w-8 !bg-black/60 !p-1 !text-white'
          variant='ghost'
          size='icon'
          aria-label={t('button.close')}
          onClick={() => void document.exitFullscreen().catch(error)}
        >
          <CloseIcon className='h-5 w-5' />
        </Button>
        {!readOnly && (
          <DriveResizeHandles
            container={container}
            data={{ ...node.data, align }}
            onDraft={setDraft}
            onCommit={(value) => {
              const live = writableBookmark(editor, node.blockId);

              if (live?.data.url === url && live.data.preview_type === LinkPreviewType.Embed) {
                CustomEditor.setBlockData(editor, node.blockId, value);
              }
            }}
          />
        )}
      </div>
    </div>
  );
}
