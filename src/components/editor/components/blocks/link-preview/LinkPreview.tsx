import { forwardRef, lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { BlockType, layoutMap, LinkPreviewType, ViewLayout } from '@/application/types';
import { getFirstChildView, isDatabaseContainer, isDatabaseLayout } from '@/application/view-utils';
import { ReactComponent as EarthIcon } from '@/assets/icons/earth.svg';
import bookmarkIcon from '@/assets/icons/bookmark/bookmark.svg';
import { useAIEnabled } from '@/components/app/app.hooks';
import { usePopoverContext } from '@/components/editor/components/block-popover/BlockPopoverContext';
import { usePageReferenceMetadata } from '@/components/editor/components/leaf/mention/usePageReferenceMetadata';
import { EditorElementProps, LinkPreviewNode } from '@/components/editor/editor.type';
import { useBlockSelected, useEditorContext } from '@/components/editor/EditorContext';
import { Button } from '@/components/ui/button';
import { buildFallbackLinkPreviewData, fetchLinkPreviewData, LinkPreviewData } from '@/utils/link-preview';
import { normalizeAppRouteId, parseAppFlowyPageLink, parseAppFlowyPageRoute } from '@/utils/url';

import { BlockCaption } from '../BlockCaption';
import { ImageIcon } from '../image/ImageIcons';

import { BOOKMARK_ACTION_EVENT, BookmarkAction, bookmarkUrl, writableBookmark } from './bookmark-actions';
import { BookmarkMenu } from './BookmarkMenu';
import { LinkCardTitle } from './LinkCardTitle';
import { PageLinkBreadcrumb } from './PageLinkBreadcrumb';
import { PageLinkCover } from './PageLinkCover';
import { usePageLinkRow } from './usePageLinkRow';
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
    const { workspaceId, loadViewMeta, eventEmitter } = useEditorContext();
    const [preview, setPreview] = useState<{ url: string; data: LinkPreviewData }>();
    const [failedImage, setFailedImage] = useState('');
    const url = node.data.url || '';
    const source = bookmarkUrl(url);
    const fallback = useMemo(() => buildFallbackLinkPreviewData(url), [url]);
    const page = useMemo(
      () => source && typeof window !== 'undefined' ? parseAppFlowyPageRoute(source, window.location.hostname) : undefined,
      [source]
    );
    const isEmbed = node.data.preview_type === LinkPreviewType.Embed;
    const isRow = page?.searchParams.has('r');
    const rowLink = useMemo(() => {
      if (!source || !isRow) return;
      const link = parseAppFlowyPageLink(source, window.location.hostname);

      return link?.rowId ? link : undefined;
    }, [isRow, source]);
    const pageId = page && (!isRow || rowLink) && page.workspaceId === workspaceId?.toLowerCase() ? page.viewId : undefined;
    const isPage = !!page || !!node.data.is_page_link;
    const { view, accessRevision, retry } = usePageReferenceMetadata({
      pageId: pageId ?? '',
      metadataOnly: true,
      loadViewMeta,
      eventEmitter,
    });
    const data = !isPage && preview?.url === url ? preview.data : fallback;
    // A copied database link can address either the container or one of its
    // tabs directly. Use the container's title and the linked tab's layout.
    const tabId = isDatabaseContainer(view) ? normalizeAppRouteId(page?.searchParams.get('v') ?? '') : undefined;
    const parentId = view && isDatabaseLayout(view.layout) && !isDatabaseContainer(view)
      ? view.parent_view_id
      : undefined;
    const relatedId = parentId || tabId;
    const { view: related, retry: retryRelated, accessRevision: relatedRevision } = usePageReferenceMetadata({
      pageId: relatedId && relatedId !== pageId ? relatedId : '',
      metadataOnly: true,
      loadViewMeta,
      eventEmitter,
    });
    const owner = parentId && related?.view_id === parentId && isDatabaseContainer(related) ? related : undefined;
    const tab = tabId && related?.parent_view_id === pageId ? related : undefined;
    const layout = tab?.layout ?? getFirstChildView(view)?.layout ?? view?.layout;
    const thumbnail = layout === undefined || layout === ViewLayout.AIChat ? 'document' : layoutMap[layout] ?? 'document';
    const revision = accessRevision + relatedRevision;
    const row = usePageLinkRow(rowLink, view, tab, revision);
    const rowTitle = row?.title;
    const displayView = isRow && !rowTitle ? null : owner ?? view;
    const cover = isRow ? row?.cover : displayView?.extra?.cover ?? view?.extra?.cover;
    const pageCover = isPage ? (
      <PageLinkCover key={`${url}:${revision}`} cover={cover} bookmark={!isEmbed} />
    ) : null;
    const pageTitle = displayView && (displayView.name?.trim() || t('menuAppHeader.defaultNewPageName'));
    const label = isPage && node.data.link_name === url ? undefined : node.data.link_name;
    const title = label || rowTitle || pageTitle || (isPage ? 'AppFlowy' : data.title || url);
    const description = !isPage && data.description;
    const breadcrumb = displayView && (
      <PageLinkBreadcrumb
        bookmark={!isEmbed}
        view={displayView}
        parent={parentId && !owner ? related : undefined}
        revision={revision}
        rowTitle={rowTitle}
      />
    );
    const image = data.image?.url || data.logo?.url;
    const safeImage = image && bookmarkUrl(image);
    const closeAssistant = useCallback(() => setAssistant(false), []);
    const closeMenu = () => setMenu(null);

    const loadPreview = useCallback((refresh = false) => {
      metadataRequest.current?.abort();
      if (!source) return;
      if (isPage) {
        if (refresh) {
          retry();
          if (relatedId) retryRelated();
        }

        return;
      }

      const controller = new AbortController();

      metadataRequest.current = controller;
      void fetchLinkPreviewData(source, controller.signal, refresh)
        .then((data) => {
          if (!controller.signal.aborted) setPreview({ url, data });
        })
        .catch(() => {
          if (!controller.signal.aborted) setPreview((last) => last?.url === url ? last : { url, data: fallback });
        });
    }, [fallback, source, url, isPage, retry, relatedId, retryRelated]);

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
              breadcrumb={breadcrumb}
              pageCover={pageCover && (
                <div className='embed-page-preview'>
                  {pageCover}
                  <span
                    aria-hidden='true'
                    className='embed-page-layout'
                    style={{ backgroundImage: `url(/covers/embeds/${thumbnail === 'feed' ? 'list' : thumbnail}.png)` }}
                  />
                </div>
              )}
              image={data.image?.url && bookmarkUrl(data.image.url)}
              logo={data.logo?.url && bookmarkUrl(data.logo.url)}
              loading={!!source && preview?.url !== url}
              readOnly={readOnly}
              menuOpen={!!menu}
              onMenu={setMenu}
              onRetry={() => loadPreview(true)}
            />
          ) : (
            <a
              href={source}
              target='_blank'
              rel='noopener noreferrer'
              className={isPage ? 'bookmark-card bookmark-page' : 'bookmark-card'}
              aria-label={title}
              onClick={(event) => {
                event.stopPropagation();
                if (!source) event.preventDefault();
              }}
            >
              {pageCover && (
                <div className='bookmark-thumbnail'>
                  {pageCover}
                  <span
                    aria-hidden='true'
                    className='bookmark-layout'
                    style={{ backgroundImage: `url(/covers/bookmarks/${thumbnail}.png)` }}
                  />
                </div>
              )}
              {!pageCover && (safeImage && failedImage !== safeImage ? (
                <img className='bookmark-thumbnail' src={safeImage} alt='' onError={() => setFailedImage(safeImage)} />
              ) : (
                <span className='bookmark-thumbnail flex items-center justify-center bg-block-bg-color-20' aria-hidden>
                  <EarthIcon className='h-9 w-9 text-text-secondary' />
                </span>
              ))}
              <div className='bookmark-details'>
                <div>
                  <LinkCardTitle title={title} />
                  {description && <div className='bookmark-description'>{description}</div>}
                </div>
                {isPage ? breadcrumb : <div className='bookmark-url'>{url}</div>}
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
            <BlockCaption
              blockId={node.blockId}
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
