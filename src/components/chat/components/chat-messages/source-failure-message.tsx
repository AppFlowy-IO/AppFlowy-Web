import { RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { AuthorType, type ChatMessage } from '@/components/chat/types';
import { Button } from '@/components/ui/button';

export function hasRecordedSyncFailure(question: ChatMessage | undefined, questionsWithReplies: ReadonlySet<number>) {
  return question?.author.author_type === AuthorType.Human &&
    typeof question.reply_message_id !== 'number' && !questionsWithReplies.has(question.message_id) &&
    question.author.meta?.answer_failure?.reason === 'CHAT_WORKSPACE_SYNC_REQUIRED';
}

export function SourceFailureMessage({ message, onRetry, busy, live }: {
  message: string;
  onRetry?: () => void;
  busy?: boolean;
  live?: boolean;
}) {
  const { t } = useTranslation();

  return (
    <div data-testid='chat-source-failure' className='chat-message flex w-full flex-col items-start gap-2 pl-0.5'>
      <p className='py-1 text-foreground' role={live ? 'status' : undefined}>{message}</p>
      {onRetry && (
        <Button variant='ghost' size='sm' disabled={busy} onClick={onRetry}>
          <RotateCcw aria-hidden='true' className='h-4 w-4' />
          {t('chat.retry')}
        </Button>
      )}
    </div>
  );
}
