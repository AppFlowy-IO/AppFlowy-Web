import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { readErrorIdentity } from '@/application/errors/error-message';
import { serverErrorCodes } from '@/application/errors/shared-error-codes';
import { EventType, on } from '@/application/session/event';
import { isTokenSessionCurrent, type TokenSessionWitness } from '@/application/session/token';
import { useChatContext } from '@/components/chat/chat/context';
import type { SourceChoice } from '@/components/chat/components/source-reference-dialog';
import { extractChatReferenceIds } from '@/components/chat/lib/source-references';
import type { ChatSourceReference } from '@/components/chat/types';

interface PendingSourceChoice {
  references: ChatSourceReference[];
  choose: (choice: SourceChoice) => void;
}

export function useSourceReferenceConfirmation(refreshSettings: () => Promise<unknown>) {
  const { t } = useTranslation();
  const { chatId, workspaceId, currentUser, requestInstance } = useChatContext();
  const [pending, setPending] = useState<PendingSourceChoice | null>(null);
  const activeRequest = useRef<AbortController>();

  useLayoutEffect(() => () => {
    activeRequest.current?.abort();
    setPending(null);
  }, [chatId, workspaceId, currentUser?.uuid, requestInstance]);

  const confirmLinkedSources = useCallback(async (message: string, session: TokenSessionWitness): Promise<boolean> => {
    const ids = extractChatReferenceIds(message, workspaceId, window.location.origin);

    if (!ids.length) return true;
    const controller = new AbortController();
    const { signal } = controller;
    const isCurrent = () => !signal.aborted && isTokenSessionCurrent(session);
    const invalidateSession = () => {
      if (!isTokenSessionCurrent(session)) controller.abort();
    };

    activeRequest.current = controller;
    const offRefresh = on(EventType.SESSION_REFRESH, invalidateSession);
    const offInvalid = on(EventType.SESSION_INVALID, invalidateSession);

    window.addEventListener('storage', invalidateSession);
    try {
      const references = await requestInstance.resolveSourceReferences(ids, false, signal);

      if (!isCurrent()) return false;
      if (!references.length) return true;
      const choice = await new Promise<SourceChoice>((resolve) => {
        const dismiss = () => choose('cancel');
        const choose = (value: SourceChoice) => {
          signal.removeEventListener('abort', dismiss);
          setPending(null);
          resolve(value);
        };

        signal.addEventListener('abort', dismiss, { once: true });
        setPending({ references, choose });
      });

      if (choice === 'cancel' || !isCurrent()) return false;
      if (choice === 'add') {
        await requestInstance.resolveSourceReferences(references.map(({ view_id }) => view_id), true, signal);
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
      window.removeEventListener('storage', invalidateSession);
      if (activeRequest.current === controller) activeRequest.current = undefined;
    }
  }, [workspaceId, requestInstance, refreshSettings, t]);

  return { pending, confirmLinkedSources };
}
