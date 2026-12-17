import { forwardRef, lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { BlockType, LinkPreviewType, ViewCover } from '@/application/types';
import bookmarkIcon from '@/assets/icons/bookmark/bookmark.svg';
import { useAIEnabled } from '@/components/app/app.hooks';
import { usePopoverContext } from '@/components/editor/components/block-popover/BlockPopoverContext';
import { EditorElementProps, LinkPreviewNode } from '@/components/editor/editor.type';
import { useBlockSelected, useEditorContext } from '@/components/editor/EditorContext';
import { Button } from '@/components/ui/button';
import { buildFallbackLinkPreviewData, fetchLinkPreviewData, LinkPreviewData } from '@/utils/link-preview';
import { parseAppFlowyPageRoute } from '@/utils/url';

import { DriveCaption } from '../google-drive/DriveCaption';
import { ImageIcon } from '../image/ImageIcons';

import { BOOKMARK_ACTION_EVENT, BookmarkAction, bookmarkUrl, writableBookmark } from './bookmark-actions';
import { BookmarkMenu } from './BookmarkMenu';
import { PageLinkCover } from './PageLinkCover';
import { WebEmbed } from './WebEmbed';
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
    const { workspaceId, loadViewMeta } = useEditorContext();
    const [preview, setPreview] = useState<{
      url: string;
      data: LinkPreviewData;
      cover?: ViewCover;
      pageId?: string;
      coverRevision?: number;
    }>();
    const [failedImage, setFailedImage] = useState('');
    const url = node.data.url || '';
    const source = bookmarkUrl(url);
    const fallback = useMemo(() => buildFallbackLinkPreviewData(url), [url]);
    const page = useMemo(
      () => source && typeof window !== 'undefined' ? parseAppFlowyPageRoute(source, window.location.hostname) : undefined,
      [source]
    );
    const pageId =
      page && !page.searchParams.has('r') && page.workspaceId.toLowerCase() === workspaceId?.toLowerCase()
        ? page.viewId
        : undefined;
    const isPage = !!page || !!node.data.is_page_link;
    const current = preview?.url === url && preview.pageId === pageId ? preview : undefined;
    const data = current?.data ?? fallback;
    const pageCover = isPage ? (
      <PageLinkCover key={`${url}:${current?.coverRevision ?? 0}`} cover={current?.cover} />
    ) : null;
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
      // Private page URLs belong to the workspace resolver, never the public preview service.
      if (isPage) {
        if (!pageId || !loadViewMeta) return;
        void loadViewMeta(pageId, undefined, { metadataOnly: true, authoritative: refresh })
          .then((view) => {
            if (controller.signal.aborted) return;
            setPreview((last) => ({
              url,
              pageId,
              data: { title: view?.name || url, description: '' },
              cover: view?.extra?.cover,
              // Reload must restart the authenticated image request even if the cover URL is unchanged.
              coverRevision: (last?.coverRevision ?? 0) + (refresh ? 1 : 0),
            }));
          })
          .catch(() => {
            if (!controller.signal.aborted) setPreview({ url, pageId, data: fallback });
          });
        return;
      }

      void fetchLinkPreviewData(source, controller.signal, refresh)
        .then((data) => {
          if (!controller.signal.aborted) setPreview({ url, data });
        })
        .catch(() => {
          if (!controller.signal.aborted) setPreview((last) => last?.url === url ? last : { url, data: fallback });
        });
    }, [fallback, source, url, isPage, pageId, loadViewMeta]);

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
          ) : isEmbed ? (
            <WebEmbed
              key={url}
              node={node}
              title={title}
              pageCover={pageCover}
              image={data.image?.url && bookmarkUrl(data.image.url)}
              logo={data.logo?.url && bookmarkUrl(data.logo.url)}
              loading={!!source && preview?.url !== url}
              readOnly={readOnly}
              onMenu={setMenu}
              onRetry={() => loadPreview(true)}
            />
          ) : (
            <a
              href={source}
              target='_blank'
              rel='noopener noreferrer'
              className='bookmark-card'
              aria-label={title}
              onClick={(event) => {
                event.stopPropagation();
                if (!source) event.preventDefault();
              }}
            >
              {pageCover && <div className='bookmark-thumbnail'>{pageCover}</div>}
              {!pageCover && safeImage && failedImage !== safeImage && (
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
          {!readOnly && (!isEmbed || !url) && (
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
