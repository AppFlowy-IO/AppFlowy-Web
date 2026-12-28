import { useContext } from 'react';
import { useTranslation } from 'react-i18next';

import type { View } from '@/application/types';
import { isDashboardOwnedView } from '@/application/view-utils';
import { findAncestors } from '@/components/_shared/outline/utils';
import PageIcon from '@/components/_shared/view-icon/PageIcon';
import { pathCrumbs } from '@/components/ai-chat/mentions/page-card-details';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import ViewCoverContent from '@/components/view-meta/ViewCoverContent';
import { cn } from '@/lib/utils';
import { resolveViewCover } from '@/utils/cover';

import { MentionPageIcon } from './MentionLabel';
import { descriptions, labels } from './PageReferenceError';

import type { ReferenceError } from './usePageReferenceMetadata';

const card =
  'w-72 max-w-[90vw] break-words rounded-400 border border-border-primary bg-surface-primary p-3 text-text-primary shadow-popover';

function LocationPreview({ view, name }: { view: View; name: string }) {
  const outline = useContext(AppOutlineContext)?.outline;
  const pages =
    findAncestors(outline ?? [], view.view_id)?.slice(0, -1) ??
    (view.parent_view_id && findAncestors(outline ?? [], view.parent_view_id));
  const path = pages && pages.filter((page) => !isDashboardOwnedView(page));
  const cover = resolveViewCover(view.extra?.cover);

  return (
    <>
      <div className='flex items-center gap-2 font-medium'>
        <PageIcon view={view} className='flex h-5 w-5 shrink-0 items-center' />
        <span className='line-clamp-2'>{name}</span>
      </div>
      {path && path.length > 0 && (
        <div className='ml-7 mt-1 text-text-secondary'>{pathCrumbs(path.map((item) => item.name)).join(' / ')}</div>
      )}
      {cover && (
        <div className='mt-3 h-32 overflow-hidden rounded-300'>
          <ViewCoverContent {...cover} coverOffset={view.extra?.cover?.offset} />
        </div>
      )}
    </>
  );
}

// An unbroken name can otherwise move wholesale to the line after its icon.
// Keep normal word boundaries for titles that already contain spaces.
function pageNameWrap(name?: string) {
  return name && !/\s/.test(name) ? 'break-all' : undefined;
}

function TrashedPage({ pageId }: { pageId: string }) {
  const { t } = useTranslation();
  // The workspace refreshes this list on mount and on folder changes.
  const view = useContext(AppOutlineContext)?.trashList?.find((item) => item.view_id === pageId);
  const deletedAt = view?.deleted_at && new Date(view.deleted_at);

  return (
    <Tooltip delayDuration={500}>
      <TooltipTrigger asChild>
        <span className={cn('cursor-default', pageNameWrap(view?.name))}>
          {view && (
            <span className='relative mr-1 inline-flex align-text-bottom [&_svg]:text-text-tertiary'>
              <MentionPageIcon view={view} />
            </span>
          )}
          {view?.name || t(labels.in_trash)}
        </span>
      </TooltipTrigger>
      <TooltipContent side='bottom' sideOffset={4}>
        {t(labels.in_trash)}
        {deletedAt && Number.isFinite(deletedAt.getTime()) && <span>{deletedAt.toLocaleString()}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

export function CellPagePreview({
  pageId,
  view,
  error,
  name,
}: {
  pageId: string;
  view: View | null;
  error: ReferenceError | null;
  name: string;
}) {
  const { t } = useTranslation();

  if (error === 'in_trash') return <TrashedPage pageId={pageId} />;

  return (
    <Tooltip delayDuration={500}>
      <TooltipTrigger asChild>
        <span className={error ? undefined : cn('rounded-200 hover:bg-fill-content-hover', pageNameWrap(name))}>
          {view && (
            <span className='cell-reference-icon relative mr-1 inline-flex align-text-bottom [&_svg]:text-icon-secondary'>
              <MentionPageIcon view={view} />
            </span>
          )}
          {error ? t(labels[error]) : name}
        </span>
      </TooltipTrigger>
      {(error || view) && (
        <TooltipContent
          aria-label={error ? t(descriptions[error]) : name}
          side='bottom'
          sideOffset={4}
          className={error ? 'max-w-xs break-words' : card}
        >
          {error ? t(descriptions[error]) : view && <LocationPreview view={view} name={name} />}
        </TooltipContent>
      )}
    </Tooltip>
  );
}
