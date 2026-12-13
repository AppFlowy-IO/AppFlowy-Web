import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import type { View } from '@/application/types';
import { ReactComponent as LockIcon } from '@/assets/icons/lock.svg';
import { ReactComponent as PrivateIcon } from '@/assets/icons/private-space.svg';
import PageIcon from '@/components/_shared/view-icon/PageIcon';
import {
  descriptions as PAGE_PROBLEM_DESCRIPTIONS,
  labels as PAGE_PROBLEM_LABELS,
} from '@/components/editor/components/leaf/mention/PageReferenceError';
import { Button } from '@/components/ui/button';
import ViewCoverContent from '@/components/view-meta/ViewCoverContent';
import { cn } from '@/lib/utils';
import { resolveViewCover } from '@/utils/cover';

import { useChatMentions } from './chat-mentions-context';
import { pageLayoutName, pathCrumbs } from './page-card-details';

import type { PageMentionFailure } from './chat-mention-store';

// The keyboard opens a card with the focus on its button, which the app's button does not mark.
const BUTTON_FOCUS_RING =
  'focus-visible:ring-2 focus-visible:ring-border-theme-thick focus-visible:ring-offset-2 focus-visible:ring-offset-surface-layer-04';

/**
 * The card of a mentioned page the reader can open: its cover, icon and title, where it is, what
 * kind of page it is, and whether it is private or locked.
 *
 * All of it is what the reader's outline and the page's own entry in the folder already say. The
 * card never loads the page itself: that is what `onOpen` is for.
 */
export function PageMentionCard({ viewId, view, onOpen }: { viewId: string; view: View; onOpen?: () => void }) {
  const { t } = useTranslation();
  const { store } = useChatMentions();
  const untitled = t('menuAppHeader.defaultNewPageName');
  const ancestors = useSyncExternalStore(store.watchOutline, () => store.pageAncestors(viewId));
  const crumbs = pathCrumbs(ancestors.map(({ name }) => name || untitled));
  const cover = resolveViewCover(view.extra?.cover);
  const layout = pageLayoutName(view.layout);
  const isPrivate = view.is_private || ancestors.some((ancestor) => ancestor.is_private);

  return (
    <div data-testid='chat-mention-page-card'>
      {cover && (
        <div data-testid='chat-mention-page-cover' className='h-[72px] w-full overflow-hidden'>
          <ViewCoverContent {...cover} coverOffset={view.extra?.cover?.offset} decodeAtDisplaySize='cover' />
        </div>
      )}
      <div className='flex flex-col gap-2 p-3'>
        <div className='flex items-start gap-2'>
          <PageIcon view={view} className='flex h-5 w-5 shrink-0 items-center justify-center text-icon-primary' />
          <div data-testid='chat-mention-page-title' className='line-clamp-2 min-w-0 flex-1 break-words font-medium'>
            {view.name || untitled}
          </div>
        </div>
        {crumbs.length > 0 && (
          <div data-testid='chat-mention-page-path' className='truncate text-xs text-text-primary opacity-80'>
            {crumbs.join(' / ')}
          </div>
        )}
        <div className='flex items-center gap-2'>
          <div className='flex min-w-0 flex-1 flex-wrap items-center gap-2 text-xs'>
            {layout && (
              <span data-testid='chat-mention-page-layout' className='text-text-primary opacity-80'>
                {t(layout)}
              </span>
            )}
            {isPrivate && (
              <span
                data-testid='chat-mention-page-private'
                className='inline-flex items-center gap-1 text-text-primary opacity-80'
              >
                <PrivateIcon aria-hidden='true' className='h-4 w-4 text-icon-tertiary' />
                {t('private')}
              </span>
            )}
            {view.is_locked && (
              <span
                data-testid='chat-mention-page-locked'
                className='inline-flex items-center gap-1 rounded-200 border border-border-warning-thick bg-fill-warning-light px-1 text-text-warning-on-fill'
              >
                <LockIcon aria-hidden='true' className='h-3.5 w-3.5 text-icon-warning-thick' />
                {t('lockPage.lockPage')}
              </span>
            )}
          </div>
          {onOpen && (
            <Button size='sm' className={cn('shrink-0', BUTTON_FOCUS_RING)} onClick={onOpen}>
              {t('chat.mentions.openPage')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The card of a mentioned page the reader cannot open. It says why, in the words a document uses
 * for a page reference that fails the same way, and it names no page.
 */
export function PageMentionProblemCard({ reason, onRetry }: { reason: PageMentionFailure; onRetry: () => void }) {
  const { t } = useTranslation();

  return (
    <div data-testid='chat-mention-page-problem' className='flex flex-col gap-2 p-3'>
      <div className='font-medium'>{t(PAGE_PROBLEM_LABELS[reason])}</div>
      <p className='text-xs text-text-primary opacity-80'>{t(PAGE_PROBLEM_DESCRIPTIONS[reason])}</p>
      {reason === 'load_failed' && (
        <div>
          <Button size='sm' className={BUTTON_FOCUS_RING} onClick={onRetry}>
            {t('button.retry')}
          </Button>
        </div>
      )}
    </div>
  );
}
