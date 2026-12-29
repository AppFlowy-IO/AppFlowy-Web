import { debounce } from 'lodash-es';
import { type MouseEvent, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useInRouterContext, useNavigate } from 'react-router-dom';

import { listenForHoverDismissal } from '@/components/_shared/mention/hover-dismissal';
import { AppNavigationContext } from '@/components/app/contexts/AppNavigationContext';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import type { EditorContextState } from '@/components/editor/EditorContext';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

import { MentionPageIcon } from './MentionLabel';
import './style.css';

import type { ReferenceError } from './usePageReferenceMetadata';

/** What stands in place of a page that could not be read. It never names the page. */
export const labels = {
  not_found: 'document.mention.pageNotFound',
  deleted: 'document.mention.pageNotFound',
  in_trash: 'document.mention.pageInTrash',
  denied: 'document.mention.noAccess',
  unauthorized: 'landingPage.unauthorized.title',
  load_failed: 'document.mention.loadFailed',
} as const;

/** What tells the reader why the page could not be read. */
export const descriptions = {
  not_found: 'document.mention.pageNotFoundDescription',
  deleted: 'document.mention.pageNotFoundDescription',
  in_trash: 'document.mention.pageInTrashDescription',
  denied: 'document.mention.noAccessDescription',
  unauthorized: 'landingPage.unauthorized.description',
  load_failed: 'document.mention.loadFailedDescription',
} as const;

// Chat uses the full explanations. Only inline references use compact hints.
export const hintDescriptions = {
  ...descriptions,
  denied: 'document.mention.noAccessHint',
  load_failed: 'document.mention.loadFailedHint',
} as const;

export const missingPageCardClass =
  'mention-missing-card flex w-[280px] min-w-0 max-w-[90vw] flex-col gap-2 break-normal !rounded-300 bg-surface-layer-03 p-3 text-left text-text-primary';

export const statusHintClass =
  'mention-status-hint flex w-[320px] min-w-0 max-w-[90vw] flex-col break-normal !rounded-300 bg-surface-inverse px-3 py-2 text-left text-sm font-normal leading-5 text-text-on-fill shadow-tooltip';

export function TrashHint({ deletedAt }: { deletedAt?: string }) {
  const { t } = useTranslation();
  const date = deletedAt && new Date(deletedAt);

  return (
    <>
      <span>{t('document.mention.movedToTrash')}</span>
      {date && Number.isFinite(date.getTime()) && (
        <time className='text-text-tertiary' dateTime={deletedAt}>
          {t('document.mention.trashedAt', {
            interpolation: { escapeValue: false },
            date: date.toDateString() === new Date().toDateString() ? t('relativeDates.today') : date.toLocaleDateString(),
            time: date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
          })}
        </time>
      )}
    </>
  );
}

export function isMissingPage(error: ReferenceError) {
  return error === 'not_found' || error === 'deleted';
}

export function MissingPageMessage() {
  const { t } = useTranslation();

  return (
    <>
      <span className='text-sm font-bold leading-5'>{t(labels.not_found)}</span>
      <span className='mention-missing-description text-xs font-normal leading-4 tracking-[0.1px]'>
        {t(descriptions.not_found)}
      </span>
    </>
  );
}

function OpenTrashButton() {
  const navigate = useNavigate();
  const navigation = useContext(AppNavigationContext);
  const { t } = useTranslation();

  const openTrash = () => {
    // The app provider (and its page modal) survives workspace navigation.
    navigation?.closePageModal?.();
    navigate('/app/trash');
  };

  return <Button size='sm' onClick={openTrash}>{t('document.mention.openTrash')}</Button>;
}

export function PageReferenceError({
  pageId,
  error,
  accessFenced,
  loading,
  retry,
  loadTrashViews,
}: {
  pageId: string;
  error: ReferenceError;
  accessFenced?: boolean;
  loading: boolean;
  retry: () => void;
  loadTrashViews?: EditorContextState['loadTrashViews'];
}) {
  const { t } = useTranslation();
  const inRouter = useInRouterContext();
  const outline = useContext(AppOutlineContext);
  const trash = error === 'in_trash' ? outline?.trashList?.find((page) => page.view_id === pageId) : undefined;
  const label = trash?.name || t(labels[error]);
  const missing = isMissingPage(error);
  const [open, setOpen] = useState(false);
  const [canOpenTrash, setCanOpenTrash] = useState(false);
  const [actionsRevealed, setActionsRevealed] = useState(false);
  const mayHaveActions = error === 'load_failed' || error === 'in_trash';
  const hasActions = error === 'load_failed' || (error === 'in_trash' && canOpenTrash);
  const contentRef = useRef<HTMLDivElement>(null);
  const openedByHover = useRef(false);
  const [waiting, setWaiting] = useState(false);
  const hideAfterHover = useMemo(() => debounce(() => {
    // A keyboard user may still be interacting with a popup action after the
    // pointer leaves. Blur or an explicit dismissal closes that popup instead.
    if (!contentRef.current?.contains(document.activeElement)) setOpen(false);
  }, 240), []);

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => {
      openedByHover.current = true;
      setWaiting(false);
      setActionsRevealed(false);
      setCanOpenTrash(false);
      setOpen(true);
    }, 120);
    const stop = listenForHoverDismissal(() => setWaiting(false));

    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [waiting]);

  useEffect(() => () => hideAfterHover.cancel(), [hideAfterHover]);

  const enterReference = (event: MouseEvent) => {
    if (event.buttons > 0) return;
    hideAfterHover.cancel();
    if (!open) setWaiting(true);
  };

  const enterContent = () => {
    hideAfterHover.cancel();
    if (mayHaveActions) setActionsRevealed(true);
  };

  const leaveReference = () => {
    setWaiting(false);
    hideAfterHover();
  };

  const retryPage = () => {
    setWaiting(false);
    hideAfterHover.cancel();
    setOpen(false);
    retry();
  };

  useEffect(() => {
    if (!open || error !== 'in_trash' || !inRouter || !loadTrashViews) return;
    let current = true;

    // The Trash list is filtered by the server. A reference alone does not
    // establish that this viewer can open its target in Trash.
    void loadTrashViews().then((views) => {
      if (current) setCanOpenTrash(views.some((view) => view.view_id === pageId));
    }).catch(() => {
      if (current) setCanOpenTrash(false);
    });
    return () => { current = false; };
  }, [error, inRouter, loadTrashViews, open, pageId]);

  return (
    <>
      <Popover open={open} onOpenChange={(nextOpen) => {
        setWaiting(false);
        hideAfterHover.cancel();
        setCanOpenTrash(false);
        setActionsRevealed(false);
        setOpen(nextOpen);
      }}>
        <PopoverTrigger asChild>
          <button
            type='button'
            data-cell-copy-label={error === 'load_failed' && !accessFenced ? undefined : label}
            className={cn(
              'mention-unpublished min-w-0 cursor-pointer truncate font-normal leading-normal underline',
              missing ? 'mention-missing-label' : 'px-1 py-0.5 text-text-secondary',
              error === 'in_trash' && 'inline-flex items-center gap-1 text-text-tertiary'
            )}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={enterReference}
            onMouseLeave={leaveReference}
            onClick={() => { openedByHover.current = false; }}
          >
            {trash && <span className='relative flex shrink-0'><MentionPageIcon view={trash} documentLabel /></span>}
            {label}
          </button>
        </PopoverTrigger>
        <PopoverContent
          ref={contentRef}
          role='dialog'
          aria-label={t(labels[error])}
          data-reference-page-id={pageId}
          align='start'
          // Reserve the small button and its gap during collision detection only.
          // Keep the reservation during a pending Trash permission check, even
          // when the pointer has already moved into the hint.
          collisionPadding={mayHaveActions && !(hasActions && actionsRevealed) ? { bottom: 28 + 8 } : undefined}
          data-actions-revealed={actionsRevealed || undefined}
          className={missing ? missingPageCardClass : cn(statusHintClass, error === 'in_trash' && 'w-fit max-w-[min(320px,90vw)]')}
          onOpenAutoFocus={(event) => { if (openedByHover.current) event.preventDefault(); }}
          onCloseAutoFocus={(event) => { if (openedByHover.current) event.preventDefault(); }}
          onClick={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onMouseEnter={enterContent}
          onMouseLeave={leaveReference}
          onFocusCapture={enterContent}
          onBlurCapture={leaveReference}
        >
          {missing ? <MissingPageMessage /> : error === 'in_trash' ? (
            <TrashHint deletedAt={trash?.deleted_at} />
          ) : (
            <p>{t(hintDescriptions[error])}</p>
          )}
          {hasActions && (
            <div className='mention-reference-actions'>
              {error === 'in_trash' && canOpenTrash && <OpenTrashButton />}
              {error === 'load_failed' && (
                <Button size='sm' disabled={loading} aria-busy={loading} onClick={retryPage}>
                  {t('button.retry')}
                </Button>
              )}
            </div>
          )}
        </PopoverContent>
      </Popover>
      {error === 'load_failed' && (
        <button
          type='button'
          className='mention-reference-retry ml-2 shrink-0 cursor-pointer text-text-action underline disabled:cursor-wait disabled:opacity-50'
          disabled={loading}
          aria-busy={loading}
          onMouseDown={(event) => { event.preventDefault(); event.stopPropagation(); }}
          onClick={(event) => { event.stopPropagation(); retryPage(); }}
        >
          {t('button.retry')}
        </button>
      )}
    </>
  );
}
