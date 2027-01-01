import { motion } from 'framer-motion';
import { ArrowDown } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import InfiniteScroll from 'react-infinite-scroll-component';

import { savedPublicErrorMessage } from '@/application/errors/error-message';
import { useChatContext } from '@/components/chat/chat/context';
import LoadingDots from '@/components/chat/components/ui/loading-dots';
import { useUserLoader } from '@/components/chat/hooks/use-user-loader';
import { ANIMATION_PRESETS } from '@/components/chat/lib/animations';
import { useMessagesHandlerContext } from '@/components/chat/provider/messages-handler-provider';
import { AuthorType, User } from '@/components/chat/types';
import type { ChatMention } from '@/components/chat/types/mention';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { EmptyMessages } from '../chat-messages/empty-messages';
import { Message } from '../chat-messages/message';
import { useChatMessages } from '../chat-messages/use-chat-messages';

import HumanQuestion from './human-question';
import { hasRecordedSyncFailure, SourceFailureMessage } from './source-failure-message';
import { SourceReferenceMessage } from './source-reference-message';

const LoadingIndicator = () => (
  <div className="flex items-center justify-center w-full h-[48px]">
    <LoadingDots />
  </div>
);

export function ChatMessages({ currentUser, onEditQuestion }: {
  currentUser?: User;
  /** Gives a question that was not sent back to the message box, with the pages and people it mentions. */
  onEditQuestion: (question: string, mentions: readonly ChatMention[]) => void;
}) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const { t } = useTranslation();
  const {
    sourceChoice, pageAccessReply, resumableQuestionId, resumeUnansweredQuestion,
  } = useMessagesHandlerContext();
  const isFirstLoadRef = useRef(true);
  const [hoveredId, setHoveredId] = useState<number | null>(null);
  const [showScrollButton, setShowScrollButton] = useState(false);
  const {
    fetchMember,
  } = useUserLoader();
  const {
    selectionMode,
  } = useChatContext();

  const {
    messageIds, getMessage,
    hasMore,
    isLoading,
    fetchInitialMessages,
    loadMoreMessages,
  } = useChatMessages();

  // A provisional reply takes over its question's saved failure as soon as a retry starts.
  const questionsWithReplies = useMemo(() => {
    const replied = new Set<number>();

    for (const id of messageIds) {
      const message = getMessage(id);

      if ((message?.author.author_type === AuthorType.AI || message?.author.author_type === AuthorType.Assistant) &&
        typeof message.reply_message_id === 'number') replied.add(message.reply_message_id);
    }

    return replied;
  }, [messageIds, getMessage]);

  const scrollToBottom = useCallback((immediate = false) => {
    const container = scrollContainerRef.current;

    if(!container) return;

    if(immediate) {
      container.scrollTop = container.scrollHeight;
      return;
    }

    container.scroll({
      top: container.scrollHeight,
      behavior: 'smooth',
    });
  }, []);

  const waitingForSources = Boolean(sourceChoice);

  useEffect(() => {
    if (waitingForSources || pageAccessReply) scrollToBottom(true);
  }, [waitingForSources, pageAccessReply, scrollToBottom]);

  const checkScrollPosition = useCallback(() => {
    const container = scrollContainerRef.current;

    if(!container) return;

    const scrollTop = container.scrollTop;
    const distanceFromBottom = Math.abs(scrollTop);

    setShowScrollButton(distanceFromBottom > 100);
  }, []);

  useEffect(() => {
    const container = scrollContainerRef.current;

    if(!container) return;
    const scrollListenerOptions: AddEventListenerOptions = { passive: true };

    container.addEventListener('scroll', checkScrollPosition, scrollListenerOptions);
    return () => container.removeEventListener('scroll', checkScrollPosition);
  }, [checkScrollPosition]);

  useEffect(() => {
    const container = scrollContainerRef.current;

    if(!container || !isFirstLoadRef.current || messageIds.length === 0) return;
    const observer = new MutationObserver(() => {
      scrollToBottom(true);
      isFirstLoadRef.current = false;
      observer.disconnect();
    });

    observer.observe(scrollContainerRef.current, {
      childList: true,
      subtree: true,
    });

    return () => observer.disconnect();

  }, [scrollToBottom, messageIds]);

  useEffect(() => {
    isFirstLoadRef.current = true;
    void fetchInitialMessages();
  }, [fetchInitialMessages]);

  return (
    <div
      className="relative w-full flex-1 overflow-hidden"
    >
      <motion.div
        layout
        transition={ANIMATION_PRESETS.SPRING_GENTLE}
        id="messages-scroller"
        ref={scrollContainerRef}
        style={{ flexDirection: 'column-reverse' }}
        className={cn(
          "flex px-1 relative pt-8 appflowy-scrollbar overflow-x-hidden gap-4 h-full w-full overflow-auto",
          selectionMode ? 'pb-9' : 'pb-2',
        )}
      >
        {pageAccessReply && (
          <div className='message mb-4 shrink-0'>
            <SourceFailureMessage message={pageAccessReply} live />
          </div>
        )}
        {sourceChoice && (
          <div data-testid='chat-pending-turn' className='message mb-4 flex shrink-0 flex-col gap-6'>
            <HumanQuestion
              content={sourceChoice.message}
              mentions={sourceChoice.mentions}
              userId={currentUser?.uuid ?? ''}
              fetchMember={fetchMember}
            />
            <SourceReferenceMessage
              {...sourceChoice}
              onEdit={() => onEditQuestion(sourceChoice.message, sourceChoice.mentions)}
            />
          </div>
        )}
        <InfiniteScroll
          dataLength={messageIds.length}
          next={loadMoreMessages}
          hasMore={hasMore}
          loader={<LoadingIndicator />}
          inverse={true}
          scrollableTarget="messages-scroller"
          style={{ display: 'flex', flexDirection: 'column-reverse' }}
          className="flex flex-col-reverse"
          scrollThreshold="200px"
        >
          {messageIds.map((id) => {
            const message = getMessage(id);
            // Keep the streaming component mounted when its provisional ID becomes the saved reply ID.
            const key = message?.author.author_type === AuthorType.Assistant && message.reply_message_id ? `answer-${message.reply_message_id}` : id;
            const failure = hasRecordedSyncFailure(message, questionsWithReplies);
            const canRetry = id === resumableQuestionId && !selectionMode;

            return (
              <div
                onMouseMove={() => setHoveredId(id)}
                key={key}
                className={'overflow-x-hidden'}
              >
                <Message
                  id={id}
                  isHovered={hoveredId === id}
                  fetchMember={fetchMember}
                />
                {failure ? (
                  <div className='mb-9'>
                    <SourceFailureMessage
                      message={savedPublicErrorMessage('CHAT_WORKSPACE_SYNC_REQUIRED', { t })}
                      onRetry={canRetry ? () => void resumeUnansweredQuestion() : undefined}
                    />
                  </div>
                ) : canRetry && (
                  <div className='mb-4 flex flex-col items-start gap-2'>
                    <p className='text-sm text-text-secondary'>{t('chat.noSavedAnswer')}</p>
                    <Button variant='outline' size='sm' onClick={() => void resumeUnansweredQuestion()}>
                      {t('chat.retryAnswer')}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}

        </InfiniteScroll>
        {messageIds.length === 0 && !isLoading && !sourceChoice && !pageAccessReply &&
          <div className={'absolute top-0 left-0 w-full h-full'}>
            <EmptyMessages currentUser={currentUser} />
          </div>}

      </motion.div>
      {showScrollButton && (
        <div className={cn(
          'absolute left-1/2 transform -translate-x-1/2',
          selectionMode ? 'bottom-12' : 'bottom-6',
        )}>
          <Button
            variant={'outline'}
            size={'icon'}
            onClick={() => {
              scrollToBottom();
            }}
            className="w-8 h-8 rounded-full shadow-menu bg-surface-primary hover:bg-surface-primary-hover"
          >
            <ArrowDown size={24} />
          </Button>
        </div>

      )}
    </div>
  );
}
