import DOMPurify from 'dompurify';
import React, { useEffect, useMemo } from 'react';

import { type ViewExtra, ViewIcon, ViewIconType, ViewLayout } from '@/application/types';
import { ReactComponent as ChatSvg } from '@/assets/icons/ai_chat.svg';
import { ReactComponent as BoardSvg } from '@/assets/icons/board.svg';
import { ReactComponent as CalendarSvg } from '@/assets/icons/calendar.svg';
import { ReactComponent as ChartSvg } from '@/assets/icons/chart.svg';
import { ReactComponent as DashboardSvg } from '@/assets/icons/dashboard.svg';
import { ReactComponent as DatabaseSvg } from '@/assets/icons/database.svg';
import { ReactComponent as FeedSvg } from '@/assets/icons/feed.svg';
import { ReactComponent as GallerySvg } from '@/assets/icons/gallery.svg';
import { ReactComponent as GridSvg } from '@/assets/icons/grid.svg';
import { ReactComponent as ListSvg } from '@/assets/icons/list.svg';
import { ReactComponent as MeetingNoteSvg } from '@/assets/icons/meeting_note.svg';
import { ReactComponent as DocumentSvg } from '@/assets/icons/page.svg';
import { ReactComponent as TimelineSvg } from '@/assets/icons/timeline.svg';
import { cn } from '@/lib/utils';
import { getImageUrl, revokeBlobUrl } from '@/utils/authenticated-image';
import { renderColor } from '@/utils/color';
import { getIcon, isFlagEmoji } from '@/utils/emoji';

import FormSvg from './FormViewIcon';

interface IconView {
  extra?: Partial<ViewExtra> | null;
  icon?: ViewIcon | null;
  layout: ViewLayout;
}

function isMeetingContainer(view: IconView) {
  return view.extra?.is_database_container === true && view.extra.database_kind === 'meeting';
}

// Linked Grids retain the generic database glyph in source pickers.
export function DatabaseSourceIcon({ view, className }: { view?: IconView; className?: string }) {
  if (view && isMeetingContainer(view)) return <PageIcon view={view} className={className} />;
  return <DatabaseSvg aria-hidden='true' className={className} />;
}

function PageIcon({
  view,
  className,
  hideLayoutFallback = false,
  iconSize,
}: {
  view: IconView;
  className?: string;
  hideLayoutFallback?: boolean;
  iconSize?: number;
}) {
  const [iconContent, setIconContent] = React.useState<string | undefined>(undefined);
  const [imgSrc, setImgSrc] = React.useState<string | undefined>(undefined);

  const emoji = useMemo(() => {
    if (view.icon && view.icon.ty === ViewIconType.Emoji && view.icon.value) {
      return view.icon.value;
    }

    return null;
  }, [view]);

  useEffect(() => {
    let currentBlobUrl: string | undefined;
    // Set once the icon changes or the component unmounts: an image that loads later is not shown.
    let stale = false;

    if (view.icon && view.icon.ty === ViewIconType.URL && view.icon.value) {
      const value = view.icon.value;

      void getImageUrl(value).then((url) => {
        // Only a blob fetched here is this icon's to revoke; a URL the icon names itself is borrowed.
        const ownedUrl = url !== value ? url : undefined;

        if (stale) {
          if (ownedUrl) revokeBlobUrl(ownedUrl);
          return;
        }

        currentBlobUrl = ownedUrl;
        setImgSrc(url);
      });
    } else {
      setImgSrc(undefined);
    }

    return () => {
      stale = true;
      if (currentBlobUrl) {
        revokeBlobUrl(currentBlobUrl);
      }
    };
  }, [view.icon]);

  const img = useMemo(() => {
    if (imgSrc) {
      return (
        <span className={cn('flex h-full w-full items-center justify-center p-[2px]', className)}>
          <img
            data-testid='page-icon-image'
            className={'max-h-full max-w-full object-contain'}
            src={imgSrc}
            alt='icon'
          />
        </span>
      );
    }

    return null;
  }, [className, imgSrc]);

  const isFlag = useMemo(() => {
    return emoji ? isFlagEmoji(emoji) : false;
  }, [emoji]);

  useEffect(() => {
    if (view.icon && view.icon.ty === ViewIconType.Icon && view.icon.value) {
      try {
        const json = JSON.parse(view.icon.value);
        const id = `${json.groupName}/${json.iconName}`;

        void getIcon(id).then((item) => {
          setIconContent(
            item?.content
              .replaceAll('black', json.color ? renderColor(json.color) : 'currentColor')
              .replace('<svg', '<svg width="100%" height="100%"')
          );
        });
      } catch (e) {
        console.error(e, view.icon);
      }
    } else {
      setIconContent(undefined);
    }
  }, [view.icon]);

  const icon = useMemo(() => {
    if (iconContent) {
      const cleanSvg = DOMPurify.sanitize(iconContent, {
        USE_PROFILES: { svg: true, svgFilters: true },
      });

      return (
        <span
          style={{
            width: iconSize,
            height: iconSize,
          }}
          className={cn('h-full w-full p-[2px]', className)}
          dangerouslySetInnerHTML={{
            __html: cleanSvg,
          }}
        />
      );
    }
  }, [iconContent, iconSize, className]);

  if (emoji) {
    return (
      <>
        <span className={`${isFlag ? 'icon' : ''} ${className || ''}`}>{emoji}</span>
      </>
    );
  }

  if (img) {
    return img;
  }

  if (icon) {
    return icon;
  }

  if (hideLayoutFallback) return null;

  if (isMeetingContainer(view)) {
    return <MeetingNoteSvg data-testid='meeting-note-database-icon' className={className} />;
  }

  switch (view.layout) {
    case ViewLayout.AIChat:
      return <ChatSvg className={className} />;
    case ViewLayout.Grid:
      return <GridSvg className={className} />;
    case ViewLayout.Board:
      return <BoardSvg className={className} />;
    case ViewLayout.Calendar:
      return <CalendarSvg className={className} />;
    case ViewLayout.Chart:
      return <ChartSvg className={className} />;
    case ViewLayout.List:
      return <ListSvg data-testid='list-view-icon' className={className} />;
    case ViewLayout.Gallery:
      return <GallerySvg data-testid='gallery-view-icon' className={className} />;
    case ViewLayout.Feed:
      return <FeedSvg data-testid='feed-view-icon' className={className} />;
    case ViewLayout.Form:
      return <FormSvg data-testid='form-view-icon' className={className} />;
    case ViewLayout.Timeline:
      return <TimelineSvg data-testid='timeline-view-icon' className={className} />;
    case ViewLayout.Dashboard:
      return <DashboardSvg data-testid='dashboard-view-icon' className={className} />;
    case ViewLayout.Document:
      return <DocumentSvg className={className} />;
    default:
      return null;
  }
}

export default PageIcon;
