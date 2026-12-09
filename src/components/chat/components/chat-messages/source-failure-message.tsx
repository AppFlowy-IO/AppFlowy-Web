import { RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { AuthorType, type ChatMessage } from '@/components/chat/types';
import { Button } from '@/components/ui/button';

import { AnswerActivity, readingPagesStep } from './answer-activity';

export function recordedSyncFailure(question: ChatMessage | undefined, questionsWithReplies: ReadonlySet<number>) {
  const failure = question?.author.meta?.answer_failure;

  if (question?.author.author_type !== AuthorType.Human || typeof question.reply_message_id === 'number' ||
    questionsWithReplies.has(question.message_id) || failure?.reason !== 'CHAT_WORKSPACE_SYNC_REQUIRED') return;

  // Shared history carries public identifiers. Unknown activities have no display text.
  return { steps: Array.isArray(failure.activity) && failure.activity.includes('reading_pages') ? [readingPagesStep] : [] };
}

export function SourceFailureMessage({ message, steps, onRetry, busy, live }: {
  message: string;
  steps: string[];
  onRetry?: () => void;
  busy?: boolean;
  live?: boolean;
}) {
  const { t } = useTranslation();

  return (
    <div data-testid='chat-source-failure' className='chat-message flex w-full flex-col items-start gap-2 pl-0.5'>
      <AnswerActivity steps={steps} finished />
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
