import { forwardRef, lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { BlockType, LinkPreviewType } from '@/application/types';
import bookmarkIcon from '@/assets/icons/bookmark/bookmark.svg';
import { useAIEnabled } from '@/components/app/app.hooks';
import { usePopoverContext } from '@/components/editor/components/block-popover/BlockPopoverContext';
import { EditorElementProps, LinkPreviewNode } from '@/components/editor/editor.type';
import { useBlockSelected } from '@/components/editor/EditorContext';
import { Button } from '@/components/ui/button';
import { buildFallbackLinkPreviewData, fetchLinkPreviewData, LinkPreviewData } from '@/utils/link-preview';

import { DriveCaption } from '../google-drive/DriveCaption';
import { ImageIcon } from '../image/ImageIcons';

import { BOOKMARK_ACTION_EVENT, BookmarkAction, bookmarkUrl, writableBookmark } from './bookmark-actions';
import { BookmarkMenu } from './BookmarkMenu';
import './bookmark.scss';

const MediaAssistant = lazy(() => import('../media/MediaAssistant'));

export const LinkPreview = memo(
  forwardRef<HTMLDivElement, EditorElementProps<LinkPreviewNode>>(({ node, children, ...attributes }, ref) => {
    const editor = useSlateStatic() as YjsEditor;
    const readOnly = useReadOnly() || editor.isElementReadOnly(node);
    const selected = useBlockSelected(node.blockId);
    const { openPopover, open, blockId: popoverId } = usePopoverContext();
    const ai = useAIEnabled();
    const { t } = useTranslation();
    const root = useRef<HTMLDivElement>(null);
    const caption = useRef<HTMLTextAreaElement>(null);
    const [menu, setMenu] = useState<HTMLElement | null>(null);
    const [assistant, setAssistant] = useState(false);
    const [focusCaption, setFocusCaption] = useState(false);
    const metadataRequest = useRef<AbortController>();
    const [preview, setPreview] = useState<{ url: string; data: LinkPreviewData }>();
    const [failedImage, setFailedImage] = useState('');
    const url = node.data.url || '';
    const source = bookmarkUrl(url);
    const fallback = useMemo(() => buildFallbackLinkPreviewData(url), [url]);
    const data = preview?.url === url ? preview.data : fallback;
    const title = node.data.link_name || data.title || url;
    const isEmbed = node.data.preview_type === LinkPreviewType.Embed;
    const image = data.image?.url || data.logo?.url;
    const safeImage = image && bookmarkUrl(image);
    const closeAssistant = useCallback(() => setAssistant(false), []);
    const closeMenu = () => setMenu(null);

    const loadPreview = useCallback((refresh = false) => {
      metadataRequest.current?.abort();
      if (!source) return;
      const controller = new AbortController();

      metadataRequest.current = controller;
      void fetchLinkPreviewData(source, controller.signal, refresh)
        .then((data) => {
          if (!controller.signal.aborted) setPreview({ url, data });
        })
        .catch(() => {
          /* The URL fallback remains usable when metadata is unavailable. */
        });
    }, [source, url]);

    useEffect(() => {
      loadPreview();
      return () => metadataRequest.current?.abort();
    }, [loadPreview]);

    useEffect(() => {
      setAssistant(false);
      setMenu(null);
    }, [url, readOnly]);
    useEffect(() => {
      if (!ai) setAssistant(false);
    }, [ai]);
    useEffect(() => {
      const element = root.current?.closest('[data-block-id]');
      const listen = (event: Event) => {
        const action = (event as CustomEvent<BookmarkAction>).detail;

        if (action === 'reload') {
          setFailedImage('');
          loadPreview(true);
        } else if (!readOnly && writableBookmark(editor, node.blockId)) {
          if (action === 'caption') {
            CustomEditor.setBlockData(editor, node.blockId, { caption: '' });
            setFocusCaption(true);
          } else if (action === 'ask' && ai) {
            ReactEditor.blur(editor);
            setAssistant(true);
          }
        }
      };

      element?.addEventListener(BOOKMARK_ACTION_EVENT, listen);
      return () => element?.removeEventListener(BOOKMARK_ACTION_EVENT, listen);
    }, [editor, node.blockId, readOnly, ai, loadPreview]);
    useEffect(() => {
      if (focusCaption && typeof node.data.caption === 'string') {
        if (!readOnly) caption.current?.focus();
        setFocusCaption(false);
      }
    }, [focusCaption, node.data.caption, readOnly]);

    return (
      <div {...attributes} ref={ref} className='bookmark-block relative w-full min-w-0' data-selected={selected}>
        <div ref={root} contentEditable={false} className='relative'>
          {!url ? (
            <div
              data-media-placeholder='true'
              className={`bookmark-empty flex items-center rounded-lg text-text-tertiary ${
                open && popoverId === node.blockId ? 'bookmark-picker-active' : ''
              }`}
            >
              <button
                type='button'
                disabled={readOnly}
                className='flex min-w-0 flex-1 items-center gap-2 text-left'
                onClick={() => root.current && openPopover(node.blockId, BlockType.LinkPreview, root.current)}
              >
                <span
                  className='bookmark-icon'
                  style={{ maskImage: `url("${bookmarkIcon}")`, WebkitMaskImage: `url("${bookmarkIcon}")` }}
                />
                <span className='truncate'>{t('web.bookmark.placeholder')}</span>
              </button>
            </div>
          ) : (
            <a
              href={source}
              target='_blank'
              rel='noopener noreferrer'
              className={`bookmark-card ${isEmbed ? 'bookmark-card-embed' : ''}`}
              aria-label={title}
              onClick={(event) => {
                event.stopPropagation();
                if (!source) event.preventDefault();
              }}
            >
              {safeImage && failedImage !== safeImage && (
                <img className='bookmark-thumbnail' src={safeImage} alt='' onError={() => setFailedImage(safeImage)} />
              )}
              <div className='bookmark-details'>
                <div>
                  <div className='bookmark-title'>{title}</div>
                  {data.description && <div className='bookmark-description'>{data.description}</div>}
                </div>
                <div className='bookmark-url'>{url}</div>
              </div>
            </a>
          )}
          {!readOnly && (
            <Button
              type='button'
              variant='ghost'
              aria-label={t('web.bookmark.options')}
              className='bookmark-more'
              onClick={(event) => {
                event.stopPropagation();
                setMenu(event.currentTarget);
              }}
            >
              <ImageIcon name='more' />
            </Button>
          )}
        </div>
        {typeof node.data.caption === 'string' && (
          <div contentEditable={false}>
            <DriveCaption
              ref={caption}
              value={node.data.caption}
              readOnly={readOnly}
              label={t('web.bookmark.caption')}
              placeholder={t('document.plugins.pdf.captionPlaceholder')}
              onChange={(value) => {
                if (writableBookmark(editor, node.blockId))
                  CustomEditor.setBlockData(editor, node.blockId, { caption: value });
              }}
            />
          </div>
        )}
        {menu && !readOnly && <BookmarkMenu node={node} anchorEl={menu} onClose={closeMenu} />}
        {assistant && ai && !readOnly && (
          <Suspense fallback={null}>
            <MediaAssistant
              key={url}
              node={node}
              mode='ask'
              text={`${title}\n${data.description}\n${url}`}
              onClose={closeAssistant}
            />
          </Suspense>
        )}
        <div className='pointer-events-none absolute left-0 top-0 h-0 w-0 overflow-hidden'>{children}</div>
      </div>
    );
  })
);
LinkPreview.displayName = 'LinkPreview';
export default LinkPreview;
