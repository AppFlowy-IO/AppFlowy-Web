import { createContext, useContext, useMemo, useSyncExternalStore } from 'react';

import { readQuestionMentions, splitQuestionContent } from '@/components/chat/lib/mentions';
import type { ChatMessage } from '@/components/chat/types/request';

interface PageResolver {
  resolvePageId: (viewId: string, title: string) => string;
  watchOutline: (listener: () => void, savedPages: readonly { id: string; title: string }[]) => () => void;
}

export const QuestionPageResolverContext = createContext<PageResolver | null>(null);

const noSubscription = () => () => undefined;

/**
 * Older questions can pair a database title with its first tab id. Resolve the same page for
 * the bubble and follow-ups without changing saved messages. History can arrive before the outline.
 */
export function useQuestionMentions(message?: ChatMessage) {
  const resolver = useContext(QuestionPageResolverContext);
  const source = useMemo(() => {
    const mentions = message ? readQuestionMentions(message) : [];
    const unchanged = { subscribe: noSubscription, read: () => mentions };

    if (!resolver || !message || !mentions.length) return unchanged;
    const runs = splitQuestionContent(message.content, mentions);
    const pages = runs?.flatMap((run) =>
      run.kind === 'mention' && run.mention.type === 'page'
        ? [{ index: run.index, id: run.mention.view_id, title: run.text.slice(1).trim() }]
        : []
    );

    if (!pages?.length) return unchanged;

    // Keep the snapshot stable across unrelated outline updates and pointer moves over the chat.
    let current = mentions;

    return {
      subscribe: (listener: () => void) => resolver.watchOutline(listener, pages),
      read: () => {
        for (const { index, id, title } of pages) {
          const page = current[index];
          const viewId = resolver.resolvePageId(id, title);

          if (page.type === 'page' && viewId !== page.view_id) {
            current = current.slice();
            current[index] = { ...page, view_id: viewId };
          }
        }

        return current;
      },
    };
  }, [message, resolver]);

  return useSyncExternalStore(source.subscribe, source.read);
}
