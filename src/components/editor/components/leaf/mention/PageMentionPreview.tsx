import { useContext, useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { ViewLayout, type View } from '@/application/types';
import { isDashboardOwnedView, isSpaceView } from '@/application/view-utils';
import dashboardIcon from '@/assets/icons/mention-preview/dashboard.svg';
import feedIcon from '@/assets/icons/mention-preview/feed.svg';
import formIcon from '@/assets/icons/mention-preview/form.svg';
import galleryIcon from '@/assets/icons/mention-preview/gallery.svg';
import listIcon from '@/assets/icons/mention-preview/list.svg';
import pageIcon from '@/assets/icons/mention-preview/page.svg';
import timelineIcon from '@/assets/icons/mention-preview/timeline.svg';
import { MentionTooltip } from '@/components/_shared/mention/MentionTooltip';
import { findAncestors } from '@/components/_shared/outline/utils';
import PageIcon from '@/components/_shared/view-icon/PageIcon';
import { useUserWorkspaceInfoOptional } from '@/components/app/app.hooks';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { useEditorContext } from '@/components/editor/EditorContext';
import ViewCoverContent from '@/components/view-meta/ViewCoverContent';
import { cn } from '@/lib/utils';
import { resolveViewCover } from '@/utils/cover';
import { displayDecodeBox } from '@/utils/display-size-image';

import { usePageReferenceMetadata } from './usePageReferenceMetadata';

import type { useMentionParent } from './useMentionParent';

// Figma 19848:81441. These are schematic layouts, independent of the
// referenced document's contents. Never open a database to draw its preview.
const titleIcons: Partial<Record<ViewLayout, string>> = {
  [ViewLayout.List]: listIcon,
  [ViewLayout.Gallery]: galleryIcon,
  [ViewLayout.Feed]: feedIcon,
  [ViewLayout.Form]: formIcon,
  [ViewLayout.Timeline]: timelineIcon,
  [ViewLayout.Dashboard]: dashboardIcon,
};

function layoutArtwork(layout: ViewLayout, hasCover: boolean) {
  const height = 52;

  switch (layout) {
    case ViewLayout.Grid:
    case ViewLayout.Calendar: {
      const [columns, rows] = layout === ViewLayout.Grid ? [4, 4] : [7, hasCover ? 2 : 3];

      return (
        <g fill='none' stroke='var(--border-primary)'>
          <rect x='.5' y='.5' width='253' height={height - 1} />
          {Array.from({ length: columns - 1 }, (_, i) => (
            <path key={i} d={`M${0.5 + ((i + 1) * 253) / columns} 1v${height - 2}`} />
          ))}
          {Array.from({ length: rows - 1 }, (_, i) => (
            <path key={i} d={`M1 ${0.5 + ((i + 1) * (height - 1)) / rows}h252`} />
          ))}
        </g>
      );
    }

    case ViewLayout.Board:
      return [0, 65.5, 131, 196.5].map((x) => <rect key={x} x={x} width='57.5' height='52' rx='6' />);
    case ViewLayout.Chart:
      return (
        <g fill='var(--border-primary)' opacity={0.4}>
          {[20, 52, 32, 40, 52, 20, 20, 52, 32, 52, 20, 40, 52].map((bar, i) => (
            <rect key={i} x={(242 * i) / 12} y={height - bar} width='12' height={bar} rx='2' />
          ))}
        </g>
      );
    case ViewLayout.List:
    case ViewLayout.Feed: {
      const feed = layout === ViewLayout.Feed;

      return [0, 20, 40].map((y) => (
        <g key={y}>
          <rect y={y} width={feed ? 60 : 90} height='12' rx='2' />
          <rect x={feed ? 68 : 94} y={y} width={feed ? 186 : 160} height='12' rx='2' />
        </g>
      ));
    }

    case ViewLayout.Gallery: {
      const rows = hasCover ? [0, 28] : [0, 20, 40];

      return rows.map((y) => (
        <g key={y}>
          {[0, 86, 172].map((x) => <rect key={x} x={x} y={y} width='82' height={hasCover ? 24 : 12} rx='2' />)}
        </g>
      ));
    }

    case ViewLayout.Form:
      return (
        <>
          <rect x='67' width='120' height='12' rx='2' />
          <rect y='20' width='254' height='12' rx='2' />
          <rect y='40' width='123' height='12' rx='2' />
          <rect x='131' y='40' width='123' height='12' rx='2' />
        </>
      );
    case ViewLayout.Dashboard:
      return [0, 131].map((x) => <rect key={x} x={x} width='123' height={height} rx='4' />);
    case ViewLayout.Timeline:
      return [0, 67, 134].map((x, i) => <rect key={x} x={x} y={20 * i} width='120' height='12' rx='2' />);
    default:
      return [80, 120, 160].map((width, i) => <rect key={width} y={20 * i} width={width} height='12' rx='2' />);
  }
}

// Built-in covers bypass the authenticated thumbnail loader. Use the same
// high-quality downsampling for these large, local images in the small strip.
function BuiltInCover({ src, offset }: { src: string; offset?: number }) {
  const [url, setUrl] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    let owned: string | undefined;

    async function load() {
      try {
        const [response, { resizeImageBlob }] = await Promise.all([
          fetch(src, { signal: controller.signal }),
          import('@/utils/display-size-image-resize'),
        ]);

        if (!response.ok) throw new Error('Cover unavailable');
        // Keep a 2x thumbnail even on 1x displays to avoid resampling a
        // compressed thumbnail only a couple of pixels wider than the strip.
        const box = displayDecodeBox(254, 80, Math.max(2, window.devicePixelRatio));
        const { blob } = await resizeImageBlob(await response.blob(), box, 'cover');

        if (controller.signal.aborted) return;
        owned = URL.createObjectURL(blob);
        setUrl(owned);
      } catch {
        if (!controller.signal.aborted) setUrl(src);
      }
    }

    void load();
    return () => {
      controller.abort();
      if (owned) URL.revokeObjectURL(owned);
    };
  }, [src]);

  return url ? <ViewCoverContent coverType='built_in' coverValue={url} coverOffset={offset} /> : null;
}

type PreviewProps = {
  view: View;
  parent: ReturnType<typeof useMentionParent>;
  isBlock?: boolean;
};

function PreviewContent({ view, parent, isBlock, name }: PreviewProps & { name: string }) {
  const { t } = useTranslation();
  const { loadViewMeta, eventEmitter } = useEditorContext();
  const workspace = useUserWorkspaceInfoOptional()?.selectedWorkspace;
  const outline = useContext(AppOutlineContext)?.outline;
  const { location, container, locationId: ancestorId } = parent;
  const page = container ?? view;
  const { view: ancestor } = usePageReferenceMetadata({
    pageId: ancestorId && ancestorId !== workspace?.id && ancestorId !== page.view_id && ancestorId !== view.view_id
      ? ancestorId : '',
    loadViewMeta,
    eventEmitter,
    metadataOnly: true,
  });
  const direct = location ?? (ancestor?.view_id === ancestorId ? ancestor : undefined);
  // A shallow page may omit its parent. Skip internal widget views, and
  // never substitute cached names for a failed parent access check.
  const breadcrumbParent = isDashboardOwnedView(direct) || !page.parent_view_id
    ? findAncestors(outline ?? [], page.view_id)?.slice(0, -1).reverse().find((item) => !isDashboardOwnedView(item))
    : direct;
  const breadcrumb = [
    workspace?.name?.trim(),
    workspace?.name && breadcrumbParent && !isSpaceView(breadcrumbParent) && breadcrumbParent.parent_view_id &&
      breadcrumbParent.parent_view_id !== workspace.id ? '...' : undefined,
    breadcrumbParent && (breadcrumbParent.name?.trim() || t('menuAppHeader.defaultNewPageName')),
  ].filter(Boolean).join(' / ');
  const cover = resolveViewCover(page.extra?.cover);
  const [failed, setFailed] = useState<string>();
  const hasCover = cover && failed !== cover.coverValue;
  const customIcon = Boolean(view.icon?.value);
  const layoutIcon = isBlock ? pageIcon : titleIcons[view.layout];

  return (
    <>
      {hasCover && (
        <div className='h-20 overflow-hidden rounded-300' onErrorCapture={() => setFailed(cover.coverValue)}>
          {cover.coverType === 'built_in' ? (
            <BuiltInCover key={cover.coverValue} src={cover.coverValue} offset={page.extra?.cover?.offset} />
          ) : (
            <ViewCoverContent {...cover} coverOffset={page.extra?.cover?.offset} decodeAtDisplaySize='cover' />
          )}
        </div>
      )}
      <div className='flex min-w-0 flex-col gap-1'>
        <div
          className={cn(
            'flex items-center text-sm font-bold leading-5',
            customIcon || view.layout === ViewLayout.List ? 'gap-2' : 'gap-1'
          )}
        >
          {customIcon ? (
            <PageIcon view={view} hideLayoutFallback iconSize={16} className='flex h-4 w-4 shrink-0 items-center text-base font-normal' />
          ) : layoutIcon && (
            <span
              aria-hidden
              data-preview-icon
              className='h-5 w-5 shrink-0 bg-text-secondary'
              style={{ maskImage: `url("${layoutIcon}")` }}
            />
          )}
          <span className='truncate'>{name}</span>
        </div>
        {breadcrumb && (
          <div className='truncate text-xs font-normal leading-[18px] tracking-[0.1px] text-text-secondary' data-preview-breadcrumb>
            {breadcrumb}
          </div>
        )}
      </div>
      <svg aria-hidden viewBox='0 0 254 52' fill='var(--fill-content-visible)' className='w-full' data-preview-layout={view.layout}>
        {layoutArtwork(view.layout, Boolean(hasCover))}
      </svg>
    </>
  );
}

export function PageMentionPreview({
  children,
  view,
  parent,
  isBlock,
}: Omit<PreviewProps, 'view'> & { children: ReactElement; view: View | null }) {
  const { t } = useTranslation();
  const name = (parent.container ?? view)?.name?.trim() || t('menuAppHeader.defaultNewPageName');

  return (
    <MentionTooltip
      trigger={children}
      aria-label={name}
      collisionPadding={8}
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onClick={(event) => event.stopPropagation()}
      className='mention-preview-card w-[280px] max-w-[90vw] gap-3 rounded-400 border border-border-primary bg-surface-layer-04 p-3 text-text-primary'
      style={{ boxShadow: '0 2px 15px rgb(0 0 0 / 12%)' }}
    >
      {view && <PreviewContent view={view} parent={parent} isBlock={isBlock} name={name} />}
    </MentionTooltip>
  );
}
