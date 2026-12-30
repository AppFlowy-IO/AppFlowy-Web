import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { AlignType, LinkPreviewType } from '@/application/types';
import convertIcon from '@/assets/icons/bookmark/convert.svg';
import { ReactComponent as CloseIcon } from '@/assets/icons/close.svg';
import { ReactComponent as EarthIcon } from '@/assets/icons/earth.svg';
import errorIcon from '@/assets/icons/google-drive/error.svg';
import { notify } from '@/components/_shared/notify';
import { LinkPreviewNode } from '@/components/editor/editor.type';
import { useEditorContext } from '@/components/editor/EditorContext';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { copyTextToClipboard } from '@/utils/copy';

import '../google-drive/google-drive.scss';
import { driveSize } from '../google-drive/drive-data';
import { DriveIcon } from '../google-drive/DriveMenuItems';
import { DriveResizeHandles, MIN_RESIZE_WIDTH } from '../google-drive/DriveResizeHandles';
import { ImageIcon } from '../image/ImageIcons';

import { BOOKMARK_ACTION_EVENT, bookmarkUrl, convertBookmark, convertBookmarkToMention, writableBookmark } from './bookmark-actions';
import { LinkCardTitle } from './LinkCardTitle';
import { LinkFormatIcon } from './LinkFormatIcon';

export function WebEmbed({
  node,
  title,
  pageCover,
  breadcrumb,
  image,
  logo,
  readOnly,
  loading,
  menuOpen,
  onMenu,
  onRetry,
}: {
  node: LinkPreviewNode;
  title: string;
  pageCover?: ReactNode;
  breadcrumb?: ReactNode;
  image?: string;
  logo?: string;
  readOnly: boolean;
  loading: boolean;
  menuOpen: boolean;
  onMenu: (anchor: HTMLElement) => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const editor = useSlateStatic() as YjsEditor;
  const context = useEditorContext();
  const container = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<ReturnType<typeof driveSize>>();
  const [failed, setFailed] = useState<string>();
  const { url = '', align = AlignType.Center } = node.data;
  const source = bookmarkUrl(url);
  const size = draft ?? driveSize(node.data);
  const defaultWidth = pageCover ? 600 : undefined;
  const width = defaultWidth && !draft && node.data.width_factor === undefined
    ? `min(100%, ${defaultWidth}px)`
    : `${size.width_factor * 100}%`;
  const unavailable = !pageCover && (!image || image === failed);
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
        className='drive-card bookmark-card bookmark-card-embed relative'
        style={{ width, minWidth: `min(${MIN_RESIZE_WIDTH}px, 100%)`, height: size.height_factor * 400 }}
      >
        {unavailable ? (
          <div className='embed-unavailable'>
            {loading ? (
              <span
                role='status'
                className='h-5 w-5 animate-spin rounded-full border-2 border-text-action border-t-transparent'
              />
            ) : (
              <div role='alert' className='flex w-full flex-col items-center text-center text-sm text-text-secondary'>
                <img src={errorIcon} alt='' className='h-16 w-16' />
                <div className='w-full break-words py-1'>
                  <a href={source} target='_blank' rel='noopener noreferrer' className='block font-bold'>
                    {url}
                  </a>
                  {t('web.bookmark.previewFailed')}
                </div>
                <Button
                  className='mt-5 h-8 font-medium'
                  onClick={() => {
                    setFailed(undefined);
                    onRetry();
                  }}
                >
                  {t('button.tryAgain')}
                </Button>
              </div>
            )}
          </div>
        ) : (
          <>
            <a href={source} target='_blank' rel='noopener noreferrer' className='min-h-0 flex-1 overflow-hidden' aria-label={title}>
              {pageCover ?? <img src={image} alt={title} className='h-full w-full object-cover' onError={() => setFailed(image)} />}
            </a>
            <a
              href={source}
              target='_blank'
              rel='noopener noreferrer'
              className={`embed-footer flex shrink-0 items-center border-t border-border-primary ${pageCover ? 'embed-page-footer' : 'h-16'}`}
            >
              <span className={pageCover ? 'embed-footer-icon h-10 w-10' : 'embed-footer-icon'}>
                {pageCover ? (
                  <img src='/covers/embeds/appflowy.svg' alt='' className='h-8 w-8' />
                ) : logo ? (
                  <img src={logo} alt='' className='h-8 w-8 object-contain' />
                ) : (
                  <EarthIcon className='h-6 w-6 text-text-secondary' />
                )}
              </span>
              <div className='min-w-0'>
                <LinkCardTitle title={title} />
                {pageCover ? breadcrumb : <div className='bookmark-url'>{url}</div>}
              </div>
            </a>
          </>
        )}
        <div
          data-open={menuOpen}
          data-editable={!readOnly}
          className='drive-toolbar absolute flex gap-1 rounded-md bg-black/60 py-1'
        >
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
          {readOnly ? (
            <Button
              variant='ghost'
              aria-label={t('document.plugins.pdf.fullScreen')}
              onClick={() => void card.current?.requestFullscreen().catch(error)}
            >
              <DriveIcon name='fullscreen' />
            </Button>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant='ghost' aria-label={t('web.bookmark.convert')}>
                  <span
                    className='bookmark-menu-icon'
                    style={{ maskImage: `url("${convertIcon}")`, WebkitMaskImage: `url("${convertIcon}")` }}
                  />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align='end'
                alignOffset={-36}
                sideOffset={8}
                className='w-[240px] border-0 ring-1 ring-inset ring-border-primary'
              >
                {(['url', 'mention', 'bookmark'] as const).map((format) => (
                  <DropdownMenuItem
                    key={format}
                    className='h-8 gap-2'
                    onSelect={() => {
                      const live = writableBookmark(editor, node.blockId);

                      if (live?.data.url === url && live.data.preview_type === LinkPreviewType.Embed) {
                        if (format === 'mention') {
                          void convertBookmarkToMention(editor, node.blockId, context).catch(error);
                        } else {
                          convertBookmark(editor, node.blockId, format);
                        }
                      }
                    }}
                  >
                    <LinkFormatIcon format={format} />
                    {t('web.bookmark.convert')} {t(`document.plugins.urlPreview.pasteAs.${format}`)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {!readOnly && (
            <Button
              variant='ghost'
              className='embed-more'
              aria-label={t('web.bookmark.options')}
              aria-expanded={menuOpen}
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
            renderedCard={card}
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
