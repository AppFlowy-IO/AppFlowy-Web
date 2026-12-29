import { useTranslation } from 'react-i18next';

import { useChatContext } from '@/components/chat/chat/context';
import {
  MentionPageIcon,
  pageMentionClassName,
  PageMentionLabel,
} from '@/components/editor/components/leaf/mention/MentionLabel';
import { labels as PAGE_PROBLEM_LABELS } from '@/components/editor/components/leaf/mention/PageReferenceError';

import { useChatMentions, usePageMention } from './chat-mentions-context';
import { MentionPill } from './MentionPill';
import { PageMentionCard, PageMentionProblemCard } from './PageMentionCard';

/**
 * A page that a sent question mentions, as this reader may see it: its icon and the title it has
 * now, or the reason the reader cannot open it. What the sender saw as the title is never shown:
 * the page may have been renamed since, and the reader may not be allowed to know it.
 *
 * A click opens the page beside the chat, the way the sources of an answer open. Resting the
 * pointer on the pill shows its card, and loads nothing of the page.
 */
export function QuestionPagePill({ viewId }: { viewId: string }) {
  const { t } = useTranslation();
  const { onOpenView } = useChatContext();
  const { store } = useChatMentions();
  const state = usePageMention(viewId);
  // React escapes a title where it is written. Escaped twice, "R&D" would read "R&amp;D".
  const named = (name: string) => t('chat.mentions.pageLabel', { name, interpolation: { escapeValue: false } });

  switch (state.status) {
    case 'resolving':
      return <MentionPill kind='page' pending />;
    case 'available': {
      const { view } = state;
      const title = view.name || t('menuAppHeader.defaultNewPageName');
      const open = onOpenView && (() => onOpenView(viewId));

      return (
        <MentionPill
          kind='page'
          status='available'
          tone='mention'
          name={named(title)}
          onActivate={open}
          card={(close) => (
            <PageMentionCard
              viewId={viewId}
              view={view}
              onOpen={
                open &&
                (() => {
                  // The pill has the focus again before the page opens, so that closing the page returns to it.
                  close();
                  open();
                })
              }
            />
          )}
        >
          <span className={pageMentionClassName}>
            <PageMentionLabel icon={<MentionPageIcon view={view} />}>{title}</PageMentionLabel>
          </span>
        </MentionPill>
      );
    }

    case 'unavailable': {
      const { reason } = state;
      const label = t(PAGE_PROBLEM_LABELS[reason]);

      return (
        <MentionPill
          kind='page'
          status={reason}
          tone='unavailable'
          name={named(label)}
          card={(close) => (
            <PageMentionProblemCard
              reason={reason}
              onRetry={() => {
                close();
                store.retryPage(viewId);
              }}
            />
          )}
        >
          <span className='truncate'>{label}</span>
        </MentionPill>
      );
    }
  }
}
