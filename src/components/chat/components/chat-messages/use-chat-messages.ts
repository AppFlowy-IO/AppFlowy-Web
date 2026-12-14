import { useCallback, useMemo, useRef, useState } from 'react';

import { useMessagesHandlerContext } from '@/components/chat/provider/messages-handler-provider';
import { useChatMessagesContext } from '@/components/chat/provider/messages-provider';
import { AuthorType } from '@/components/chat/types';

const DEFAULT_LIMIT = 20;

interface FetchMessagesParams {
  limit?: number;
  before?: number;
}

export function useChatMessages() {
  const [hasMore, setHasMore] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const lastMessageId = useRef<number | null>(null);
  const loadingRef = useRef(false);

  const {
    messageIds, getMessage,
  } = useChatMessagesContext();
  const {
    fetchMessages,
  } = useMessagesHandlerContext();

  // A retry can finish several turns later. Display its saved reply next to the
  // linked question as soon as both are loaded. Pagination uses the server order.
  const displayIds = useMemo(() => {
    const answers = new Map<number, number>();
    const linked = new Set<number>();

    for (const id of messageIds) {
      const question = getMessage(id);
      const reply = question?.reply_message_id;

      if (question?.author.author_type !== AuthorType.Human || typeof reply !== 'number' || linked.has(reply)) continue;
      const author = getMessage(reply)?.author.author_type;

      if (author === AuthorType.AI || author === AuthorType.Assistant) {
        answers.set(id, reply);
        linked.add(reply);
      }
    }

    if (!answers.size) return messageIds;
    const ordered: number[] = [];

    for (const id of messageIds) {
      if (linked.has(id)) continue;
      const reply = answers.get(id);

      if (reply !== undefined) ordered.push(reply);
      ordered.push(id);
    }

    return ordered;
  }, [messageIds, getMessage]);

  const fetchMessagesWithParams = useCallback(async(params: FetchMessagesParams) => {
    if(loadingRef.current) return;
    loadingRef.current = true;

    try {
      setIsLoading(true);
      const data = await fetchMessages(params);

      if(data.messages.length > 0) {
        const messages = data.messages.map(message => message.message_id);

        lastMessageId.current = messages[messages.length - 1];
      }

      setHasMore(data.has_more);
      return data;
      // eslint-disable-next-line
    } catch(e: any) {
      // do nothing
    } finally {
      loadingRef.current = false;
      setIsLoading(false);
    }
  }, [fetchMessages]);

  const fetchInitialMessages = useCallback(() => fetchMessagesWithParams({ limit: DEFAULT_LIMIT }), [fetchMessagesWithParams]);

  const loadMoreMessages = useCallback(async() => {
    if(!lastMessageId.current) return;

    await fetchMessagesWithParams({
      limit: DEFAULT_LIMIT,
      before: lastMessageId.current,
    });
  }, [fetchMessagesWithParams]);

  return {
    messageIds: displayIds, getMessage,
    hasMore,
    isLoading,
    fetchInitialMessages,
    loadMoreMessages,
  };
}
