import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { readErrorIdentity } from '@/application/errors/error-message';
import { serverErrorCodes } from '@/application/errors/shared-error-codes';
import { EventType, on } from '@/application/session/event';
import { isTokenSessionCurrent, type TokenSessionWitness } from '@/application/session/token';
import { useChatContext } from '@/components/chat/chat/context';
import { mentionedPageIds } from '@/components/chat/lib/mentions';
import { extractChatReferenceIds, isWikiDiscoveryQuestion } from '@/components/chat/lib/source-references';
import type { ChatSourceReference } from '@/components/chat/types';
import type { ChatMention } from '@/components/chat/types/mention';

export type SourceChoice = 'keep' | 'cancel' | { add: string[] };

export interface PendingSourceChoice {
  workspaceId: string;
  message: string;
  /** The pages and people the waiting question mentions. */
  mentions: readonly ChatMention[];
  busy: boolean;
  fallbackText?: string;
  suggested: boolean;
  references: ChatSourceReference[];
  onChoose: (choice: SourceChoice) => void;
}

export function useSourceReferenceConfirmation(refreshSettings: () => Promise<unknown>) {
  const { t } = useTranslation();
  const { chatId, workspaceId, currentUser, requestInstance } = useChatContext();
  const [pending, setPending] = useState<PendingSourceChoice | null>(null);
  const activeRequest = useRef<AbortController>();

  useLayoutEffect(() => () => {
    activeRequest.current?.abort();
  }, [chatId, workspaceId, currentUser?.uuid, requestInstance]);

  const confirmSources = useCallback(async (
    message: string, session: TokenSessionWitness, discoverWikiSources: boolean,
    mentions: readonly ChatMention[] = []
  ): Promise<boolean> => {
    const ids = extractChatReferenceIds(message, workspaceId, window.location.origin);
    // A mentioned page is read for this question alone. Discovery would offer it as a saved source.
    const mentionsPage = mentionedPageIds(mentions).length > 0;

    const suggested = !ids.length && discoverWikiSources && !mentionsPage && isWikiDiscoveryQuestion(message);

    if (!ids.length && !suggested) return true;
    const controller = new AbortController();
    const { signal } = controller;
    const isCurrent = () => !signal.aborted && isTokenSessionCurrent(session);
    const invalidateSession = () => {
      if (!isTokenSessionCurrent(session)) controller.abort();
    };

    const clearPending = () => {
      if (activeRequest.current === controller) setPending(null);
    };

    activeRequest.current = controller;
    const offRefresh = on(EventType.SESSION_REFRESH, invalidateSession);
    const offInvalid = on(EventType.SESSION_INVALID, invalidateSession);

    signal.addEventListener('abort', clearPending);
    window.addEventListener('storage', invalidateSession);
    try {
      // The check only offers more sources. Without its answer, the question uses the current ones.
      const preview = await requestInstance.resolveSourceReferences(
        { view_ids: ids, confirm: false, ...(suggested && { question: message }) }, signal
      ).catch((error) => {
        if (isCurrent()) console.warn('Could not check for more chat sources', error);
      });

      if (!isCurrent()) return false;
      if (!preview) return true;
      const { references, fallbackText } = preview;

      if (!references.length && fallbackText === undefined) return true;
      const choice = await new Promise<SourceChoice>((resolve) => {
        let answered = false;
        const dismiss = () => choose('cancel');
        const choose = (value: SourceChoice) => {
          if (answered) return;
          answered = true;
          signal.removeEventListener('abort', dismiss);
          if (typeof value === 'object') {
            setPending((current) => current?.onChoose === choose ? { ...current, busy: true } : current);
          }

          resolve(value);
        };

        signal.addEventListener('abort', dismiss, { once: true });
        setPending({
          workspaceId, message, mentions, busy: false, references, suggested, fallbackText, onChoose: choose,
        });
      });

      if (choice === 'cancel' || !isCurrent()) return false;
      if (choice !== 'keep') {
        const selected = new Set(choice.add);
        const offered = new Set(references.map(({ view_id }) => view_id));
        const viewIds = [...offered].filter((id) => selected.has(id));

        if (!viewIds.length) return false;
        await requestInstance.resolveSourceReferences(
          { view_ids: viewIds, confirm: true, ...(suggested && { discovery_question: message }) }, signal
        );
        if (!isCurrent()) return false;
        // Reload the complete saved selection, including additions made by another client.
        await refreshSettings();
      }

      return isCurrent();
    } catch (error) {
      if (!isCurrent()) return false;
      if (readErrorIdentity(error).code === serverErrorCodes.ServiceTemporaryUnavailable) {
        throw new Error(t('chat.sourceReferences.retry'));
      }

      throw error;
    } finally {
      offRefresh();
      offInvalid();
      signal.removeEventListener('abort', clearPending);
      window.removeEventListener('storage', invalidateSession);
      clearPending();
      if (activeRequest.current === controller) activeRequest.current = undefined;
    }
  }, [workspaceId, requestInstance, refreshSettings, t]);

  return { pending, confirmSources };
}
