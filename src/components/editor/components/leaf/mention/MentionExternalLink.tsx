import { type MouseEvent, memo, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Text } from 'slate';

import { ReactComponent as EarthIcon } from '@/assets/icons/earth.svg';
import play from '@/assets/icons/video-block/play.svg';
import { InlineLinkActions } from '@/components/editor/components/blocks/link-preview/InlineLinkActions';
import { MentionLinkPreviewCard } from '@/components/editor/components/leaf/mention/MentionLinkPreviewCard';
import { useLinkPreviewPopover } from '@/components/editor/components/leaf/useLinkPreviewPopover';
import { ThemeModeContext } from '@/components/main/useAppThemeMode';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { buildFallbackLinkPreviewData, fetchLinkPreviewData, LinkPreviewData } from '@/utils/link-preview';
import { openUrl, parseAppFlowyPageRoute } from '@/utils/url';
import { isValidVideoUrl } from '@/utils/video-url';

interface RemoteLinkPreviewData {
  data: LinkPreviewData;
  url: string;
}

// Memoized: this renders as an editor leaf, which re-renders on every selection
// / typing change. Re-rendering only when `url` changes mirrors the sibling
// Href / LinkPreview components.
const MentionExternalLink = memo(function MentionExternalLink ({
  url, text,
}: {
  url: string; text?: Text;
}) {
  const isDark = useContext(ThemeModeContext)?.isDark ?? false;
  const fallbackData = useMemo(() => buildFallbackLinkPreviewData(url), [url]);
  const [remotePreview, setRemotePreview] = useState<RemoteLinkPreviewData | null>(null);
  // Converting a workspace hyperlink to a mention keeps the original URL.
  // Never send it to the external link preview service, even for legacy links without the flag.
  const isPageRoute = useMemo(
    () => typeof window !== 'undefined' && !!parseAppFlowyPageRoute(url, window.location.hostname),
    [url]
  );
  const isPage = !!text?.mention?.is_page_link || isPageRoute;
  const data = !isPage && remotePreview?.url === url ? remotePreview.data : fallbackData;
  const preview = useLinkPreviewPopover(120, 240);
  const [anchor, setAnchor] = useState<HTMLSpanElement | null>(null);
  const { triggerRef } = preview;
  const setTrigger = useCallback((element: HTMLSpanElement | null) => {
    triggerRef(element);
    setAnchor(element);
  }, [triggerRef]);
  const [isVisible, setIsVisible] = useState(false);
  const [failedIconUrl, setFailedIconUrl] = useState<string | null>(null);

  // Defer the preview fetch until the chip is near the viewport so a document
  // with many link mentions doesn't fire N requests up front. Falls back to
  // eager fetching where IntersectionObserver is unavailable.
  useEffect(() => {
    if (isPage || isVisible) return;
    if (!anchor) return;

    if (typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setIsVisible(true);
        }
      },
      { rootMargin: '200px' }
    );

    observer.observe(anchor);

    return () => observer.disconnect();
  }, [anchor, isPage, isVisible]);

  useEffect(() => {
    if (isPage || !isVisible) return;

    const controller = new AbortController();

    void fetchLinkPreviewData(url, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setRemotePreview({ url, data });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setRemotePreview({ url, data: fallbackData });
        }
      });

    return () => controller.abort();
  }, [url, isVisible, isPage, fallbackData]);

  const handleOpenLink = useCallback(() => {
    void openUrl(url, '_blank');
  }, [url]);

  const handleEnter = (event: MouseEvent) => {
    if (event.buttons > 0) return;
    preview.hide.cancel();
    preview.show();
  };

  const handleLeave = () => {
    preview.show.cancel();
    preview.hide();
  };

  const imageUrl = (isDark ? data.logoDark?.url : undefined) || data.logo?.url || data.image?.url;
  // Mirror the desktop buildIconWidget: always show an icon, falling back to a
  // globe when the favicon is missing or fails to load (e.g. a 404 favicon).
  // Derive the error state from the URL that failed so it resets during render
  // when `imageUrl` changes — no effect, no extra render, no stale-error flash.
  const hasPreview = Boolean(data.image?.url || data.description || data.siteName || (data.title && data.title !== fallbackData.title));
  const rich = hasPreview && !preview.keyboard;
  const video = rich && data.image?.url && isValidVideoUrl(url);
  const iconError = imageUrl !== undefined && imageUrl === failedIconUrl;

  return (
    <Popover
      open={preview.open}
      onOpenChange={(open) => {
        if (!open) preview.close();
      }}
    >
      <PopoverAnchor asChild>
        <span
          ref={setTrigger}
          data-mention-link
          role='link'
          tabIndex={0}
          aria-haspopup='dialog'
          aria-expanded={preview.open}
          aria-keyshortcuts='ArrowDown Shift+F10'
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || (event.key === 'F10' && event.shiftKey)) {
              event.preventDefault();
              event.stopPropagation();
              preview.openFromKeyboard();
            } else if (event.key === 'Enter') {
              event.preventDefault();
              event.stopPropagation();
              handleOpenLink();
            }
          }}
          onClick={handleOpenLink}
          onMouseEnter={handleEnter}
          onMouseLeave={handleLeave}
          className={'inline-flex max-w-full cursor-pointer items-center gap-1 align-bottom text-text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-text-action'}
        >
          {!isPage && isVisible && remotePreview?.url !== url ? (
            <span aria-hidden className='h-4 w-4 flex-none animate-spin rounded-full border-2 border-text-action border-t-transparent' />
          ) : imageUrl && !iconError ? (
            <img
              className={'h-[18px] w-[18px] flex-none rounded-sm object-contain'}
              src={imageUrl}
              alt={''}
              onError={() => setFailedIconUrl(imageUrl ?? null)}
            />
          ) : (
            <EarthIcon className={'h-[18px] w-[18px] flex-none text-text-secondary'} />
          )}
          {data.siteName ? (
            <span className={'max-w-[40%] truncate leading-[24px] text-text-secondary'}>{data.siteName}</span>
          ) : null}
          <span className={'max-w-[330px] truncate'}>{text?.mention?.link_name || (hasPreview && data.title ? data.title : url)}</span>
        </span>
      </PopoverAnchor>
      {/* Portaled by Radix -> escapes the `td { overflow: hidden }` of simple tables.
          Radix portals bubble events through the React tree, so stop click/mousedown
          here to avoid reaching MentionLeaf's onClick={select} (which would select the
          mention text and pop the toolbar). */}
      <PopoverContent
        ref={preview.panelRef}
        aria-label={url}
        tabIndex={-1}
        // Keep the portaled controls' Tab and Enter out of Slate's shortcuts.
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Escape') {
            event.preventDefault();
            preview.close(anchor);
          }
        }}
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          preview.close(anchor);
        }}
        side={'bottom'}
        align={'start'}
        sideOffset={6}
        className='relative w-[280px] max-w-[calc(100vw-32px)] overflow-visible p-0'
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onClick={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onMouseEnter={() => preview.hide.cancel()}
        onMouseLeave={handleLeave}
      >
        {video ? (
          <a className='relative flex aspect-video items-center justify-center overflow-hidden rounded-xl' href={url} target='_blank' rel='noopener noreferrer'>
            <img className='absolute inset-0 h-full w-full object-cover' src={data.image?.url} alt={data.title || url} />
            <span aria-hidden className='relative h-10 w-10 bg-white drop-shadow-md' style={{ mask: `url("${play}") center / contain no-repeat` }} />
          </a>
        ) : hasPreview && <MentionLinkPreviewCard url={url} data={data} onOpen={handleOpenLink} />}
        <div className={video ? 'absolute right-2 top-2 rounded-md bg-surface-primary' : rich ? 'absolute bottom-2 right-2' : 'flex items-center justify-end gap-2 p-2'}>
          {!hasPreview && <span className='min-w-0 flex-1 truncate border-r border-border-primary px-2 text-sm'>{url}</span>}
          {text && <InlineLinkActions rich={rich} text={text} url={url} onClose={() => preview.close()} />}
        </div>
      </PopoverContent>
    </Popover>
  );
});

export default MentionExternalLink;
