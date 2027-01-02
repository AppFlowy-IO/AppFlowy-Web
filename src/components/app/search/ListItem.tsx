import { IconButton, Paper, Tooltip } from '@mui/material';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { getBreadcrumbVerificationTarget } from '@/application/page-verification/breadcrumb';
import { UIVariant, View } from '@/application/types';
import { ReactComponent as PrivateIcon } from '@/assets/icons/lock.svg';
import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import { findBreadcrumbPath } from '@/components/_shared/breadcrumb/findBreadcrumbPath';
import { useBreadcrumbTitle } from '@/components/_shared/breadcrumb/useBreadcrumbTitle';
import { RichTooltip } from '@/components/_shared/popover';
import PageIcon from '@/components/_shared/view-icon/PageIcon';
import { useAppOutline, useToView } from '@/components/app/app.hooks';
import ResultEvidence from '@/components/app/search/ResultEvidence';
import type { SearchResultEvidence } from '@/components/app/search/search-evidence';
import { VerificationMark } from '@/components/page-verification/VerificationMark';

function ListItem({
  itemId,
  preview,
  evidence,
  query,
  selected,
  subtitle,
  title,
  view,
  rowId,
  onClick,
  onClose,
}: {
  itemId: string;
  preview?: string;
  evidence?: SearchResultEvidence;
  query?: string;
  selected: boolean;
  subtitle?: string;
  title?: string;
  view: View;
  /** The row that a database result opens; `view` is then the database that holds it. */
  rowId?: string | null;
  onClick: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const outline = useAppOutline();
  const [open, setOpen] = useState<boolean>(false);
  const toView = useToView();

  const ancestors = useMemo(() => {
    if (!outline) return [];
    return findBreadcrumbPath(outline, view.view_id)?.slice(0, -1) || [];
  }, [outline, view.view_id]);

  const renderBreadcrumb = useCallback(
    (view: View) => {
      const isPrivate = view.is_private && view.extra?.is_space;

      return (
        <Tooltip enterDelay={700} disableInteractive={true} title={view.name}>
          <div
            style={{
              cursor: view.extra?.is_space ? 'default' : 'pointer',
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (view.extra?.is_space) return;
              void toView(view.view_id);
              onClose();
            }}
            className={`min-w-0 max-w-[250px] overflow-hidden text-text-secondary ${
              view.extra?.is_space ? '' : 'hover:underline'
            } flex items-center gap-1`}
          >
            <span className={'truncate'}>{view.name || t('menuAppHeader.defaultNewPageName')}</span>
            {isPrivate && (
              <div className={'min-h-5 min-w-5 text-base text-text-primary opacity-80'}>
                <PrivateIcon className='h-5 w-5' />
              </div>
            )}
          </div>
        </Tooltip>
      );
    },
    [onClose, t, toView]
  );

  const breadcrumbs = useMemo(() => {
    if (!ancestors) return null;
    if (ancestors.length <= 3) {
      return ancestors.map((ancestor, index) => {
        return (
          <div key={ancestor.view_id} className={'flex min-w-0 items-center gap-2'}>
            {renderBreadcrumb(ancestor)}
            {index !== ancestors.length - 1 && <span>{'/'}</span>}
          </div>
        );
      });
    }

    const first = renderBreadcrumb(ancestors[0]);
    const last = renderBreadcrumb(ancestors[ancestors.length - 1]);

    return (
      <>
        {first}
        <div className={'flex shrink-0 items-center gap-2'}>
          <span>{'/'}</span>
          <RichTooltip
            open={open}
            placement='bottom'
            onClose={() => setOpen(false)}
            content={
              <Paper className={'p-1'}>
                {ancestors.slice(1, -1).map((ancestor) => {
                  return (
                    <div key={ancestor.view_id} className={'flex w-full items-center gap-2 p-1.5'}>
                      {renderBreadcrumb(ancestor)}
                    </div>
                  );
                })}
              </Paper>
            }
          >
            <IconButton
              onClick={(e) => {
                e.stopPropagation();
                setOpen((prev) => !prev);
              }}
              size={'small'}
            >
              <MoreIcon />
            </IconButton>
          </RichTooltip>
          <span>{'/'}</span>
          {last}
        </div>
      </>
    );
  }, [ancestors, open, renderBreadcrumb]);
  const displayTitle = title?.trim() || view.name.trim() || t('menuAppHeader.defaultNewPageName');
  const displaySubtitle = subtitle?.trim();

  return (
    <div
      data-item-id={itemId}
      style={{
        backgroundColor: selected ? 'var(--fill-list-active)' : undefined,
      }}
      onClick={onClick}
      className={'flex w-full cursor-pointer gap-3 px-4 py-3 hover:bg-fill-list-active'}
    >
      <div className={'flex h-[22px] w-5 shrink-0 items-center justify-center'}>
        <PageIcon view={view} className={'flex h-5 w-5 items-center justify-center'} />
      </div>

      <div className={'min-w-0 flex-1'}>
        <div className={'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5'}>
          <div className={'flex min-w-0 items-center gap-2'}>
            <div className={'min-w-0 truncate text-base font-medium leading-[22px] text-text-primary'}>
              {!title && !query && view.extra?.row_document?.source ? (
                <RecentRowTitle view={view} />
              ) : (
                <HighlightedText text={displayTitle} query={query} />
              )}
            </div>
            {/* A tab has the verification of its database, as in the breadcrumb of its page. */}
            <VerificationMark targetId={rowId || getBreadcrumbVerificationTarget([...ancestors, view])?.view_id} />
          </div>
          {!preview && !evidence && !displaySubtitle && ancestors.length > 0 && (
            <div className={'flex min-w-0 items-center gap-2 overflow-hidden text-sm text-text-secondary'}>
              {breadcrumbs}
            </div>
          )}
        </div>
        {evidence ? (
          <ResultEvidence
            evidence={evidence}
            matchedText={evidence.matchedText && <HighlightedText text={evidence.matchedText} query={query} />}
          />
        ) : preview ? (
          <div
            className={'mt-1 overflow-hidden whitespace-pre-line text-sm leading-[22px] text-text-secondary'}
            style={{
              display: '-webkit-box',
              WebkitBoxOrient: 'vertical',
              WebkitLineClamp: 2,
            }}
          >
            <HighlightedText text={preview} query={query} />
          </div>
        ) : displaySubtitle ? (
          <div className={'mt-1 flex w-full items-center gap-2 overflow-hidden text-sm text-text-secondary'}>
            <span className={'truncate'}>{displaySubtitle}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

// A recent row's Folder name may be its document id. Subscribe to the same
// primary cell as the header, but only for rows visible in the search list.
function RecentRowTitle({ view }: { view: View }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined');
  const title = useBreadcrumbTitle(view, visible ? UIVariant.App : undefined);

  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));

    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  const fallback = view.name === view.view_id ? '' : view.name.trim();

  return <span ref={ref}>{(visible && title) || fallback || t('menuAppHeader.defaultNewPageName')}</span>;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function HighlightedText({ text, query }: { text: string; query?: string }) {
  const keyword = query?.trim();

  if (!keyword) return <>{text}</>;

  const parts = text.split(new RegExp(`(${escapeRegExp(keyword)})`, 'ig'));

  return (
    <>
      {parts.map((part, index) =>
        part.toLowerCase() === keyword.toLowerCase() ? (
          <mark key={`${part}-${index}`} className={'bg-fill-theme-select px-0.5 text-text-primary'}>
            {part}
          </mark>
        ) : (
          <span key={`${part}-${index}`}>{part}</span>
        )
      )}
    </>
  );
}

export default ListItem;
