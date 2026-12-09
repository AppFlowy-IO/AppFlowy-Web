import { EditorProvider } from '@appflowyinc/editor';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as Error } from '@/assets/icons/error.svg';
import { useIsOfficialHosted } from '@/components/app/app.hooks';
import { Alert, AlertDescription } from '@/components/chat/components/ui/alert';
import LoadingDots from '@/components/chat/components/ui/loading-dots';
import { ERROR_CODE_NO_LIMIT } from '@/components/chat/lib/const';
import { useMessagesHandlerContext } from '@/components/chat/provider/messages-handler-provider';
import { useChatMessagesContext } from '@/components/chat/provider/messages-provider';
import { useResponseFormatContext } from '@/components/chat/provider/response-format-provider';
import { useSuggestionsContext } from '@/components/chat/provider/suggestions-provider';
import { isChatSourceReadFailure } from '@/components/chat/request/stream-json-parser';
import { ChatInputMode } from '@/components/chat/types';
import { Button } from '@/components/ui/button';
import { getErrorMessage, isAPIErrorCode } from '@/utils/errors';

import { AnswerMd } from '../chat-messages/answer-md';
import { MessageActions } from '../chat-messages/message-actions';
import { ResolvedMessageSources, useResolvedMessageSources } from '../chat-messages/message-sources';
import { MessageSuggestions } from '../chat-messages/message-suggestions';

import MessageCheckbox from './message-checkbox';

const MAX_PROGRESS_STEPS = 5;
const PUBLIC_PROGRESS = new Set([
  'Reading pages for your question', 'Search update queued', 'Search update pending',
  'Searching the web', 'Web search is temporarily unavailable', 'Web search found no results',
  'Verifying public quote', 'Searching workspace documents', 'Listing attached documents', 'Fetching web page',
]);

function publicProgressText(step: string) {
  if (PUBLIC_PROGRESS.has(step)) return step;
  // Older servers include the query or destination in tool progress.
  if (step.startsWith('Searching the web for ')) return 'Searching the web';
  if (step.startsWith('Searching workspace documents for ')) return 'Searching workspace documents';
  if (step.startsWith('Fetching http')) return 'Fetching web page';
}

export function AssistantMessage({ id, isHovered }: { id: number; isHovered: boolean }) {
  const isOfficialHosted = useIsOfficialHosted();
  const { getMessage } = useChatMessagesContext();
  const { responseFormat, responseMode } = useResponseFormatContext();
  const { fetchAnswerStream, answerApplying } = useMessagesHandlerContext();

  const { getMessageSuggestions } = useSuggestionsContext();

  const message = getMessage(id);

  const questionId = message?.reply_message_id;
  const sources = message?.meta_data;
  const resolvedSources = useResolvedMessageSources(sources);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; isResponseLimit: boolean; canRetry: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [content, setContent] = useState<string>('');
  const [done, setDone] = useState<boolean>(false);
  const [progressSteps, setProgressSteps] = useState<{ id: number; text: string }[]>([]);
  const stepIdRef = useRef(0);

  const { t } = useTranslation();

  const handleProgress = useCallback((step: string) => {
    const text = publicProgressText(step);

    if (!text) return;
    const id = ++stepIdRef.current;

    setProgressSteps((prev) => {
      if (prev[prev.length - 1]?.text === text) return prev;
      const next = [...prev, { id, text }];

      return next.length > MAX_PROGRESS_STEPS ? next.slice(-MAX_PROGRESS_STEPS) : next;
    });
  }, []);

  const requestRef = useRef({ fetchAnswerStream, responseMode, responseFormat, handleProgress, t });

  requestRef.current = { fetchAnswerStream, responseMode, responseFormat, handleProgress, t };

  useEffect(() => {
    if (!questionId) return;
    const controller = new AbortController();
    const request = requestRef.current;

    // A question owns one request per mounted effect. StrictMode may replay it;
    // unrelated context renders and a manual stop must not start another answer.
    setLoading(true);
    setError(null);
    setContent('');
    setDone(false);
    setProgressSteps([]);
    stepIdRef.current = 0;
    void (async () => {
      try {
        await request.fetchAnswerStream(
          questionId,
          request.responseMode === ChatInputMode.FormatResponse
            ? {
                output_content: request.responseFormat.output_content,
                output_layout: request.responseFormat.output_layout,
              }
            : undefined,
          (text, done) => {
            if (controller.signal.aborted) return;
            if (done || text) {
              setLoading(false);
            }

            setDone(done || false);
            setContent(text);
          },
          (step) => {
            if (!controller.signal.aborted) request.handleProgress(step);
          },
          controller.signal
        );
      } catch (e) {
        if (controller.signal.aborted) return;
        console.error(e);
        setError({
          message: getErrorMessage(e, '') || request.t('chat.errors.responseUnavailable'),
          isResponseLimit: isAPIErrorCode(e, ERROR_CODE_NO_LIMIT),
          canRetry: isChatSourceReadFailure(e),
        });
        setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [questionId, attempt]);

  const suggestions = useMemo(() => {
    if (!questionId) return null;
    return getMessageSuggestions(questionId);
  }, [questionId, getMessageSuggestions]);

  return (
    <div className={'assistant-message relative flex w-full transform flex-col gap-1 transition-transform'}>
      {error ? (
        <div className={`flex w-full items-center justify-center`}>
          <div className='max-w-[480px]'>
            <Alert className={'border-none bg-fill-error-light text-foreground'}>
              <AlertDescription>
                <div className='flex items-center gap-3'>
                  <Error className='!min-h-5 !min-w-5 text-icon-error-thick' />
                  {isOfficialHosted && error.isResponseLimit ? t('chat.errors.responseLimit') : error.message}
                  {error.canRetry && (
                    <Button variant='outline' size='sm' disabled={answerApplying} onClick={() => setAttempt((value) => value + 1)}>
                      {t('chat.retry')}
                    </Button>
                  )}
                </div>
              </AlertDescription>
            </Alert>
          </div>
        </div>
      ) : loading ? (
        <div role='log' aria-live='polite' aria-relevant='additions text' className={'flex flex-col gap-1 overflow-hidden pl-0.5'}>
          {progressSteps.length > 0 ? (
            <>
              {progressSteps.map((step, i) => (
                <div
                  key={step.id}
                  className={`flex items-center gap-2 ${i === progressSteps.length - 1 ? 'opacity-100' : 'opacity-50'}`}
                >
                  <span className={'text-sm text-foreground'}>{step.text}</span>
                </div>
              ))}
              <LoadingDots />
            </>
          ) : (
            <div className={'flex items-center gap-2'}>
              <span className={'text-sm text-foreground opacity-60'}>{t('chat.generating')}</span>
              <LoadingDots />
            </div>
          )}
        </div>
      ) : (
        content && (
          <div className={'flex w-full gap-2 overflow-hidden py-1 pl-0.5'}>
            <MessageCheckbox id={id} />
            <EditorProvider>
              <AnswerMd id={id} mdContent={content} sources={resolvedSources} />
            </EditorProvider>
          </div>
        )
      )}
      {resolvedSources.length > 0 ? <ResolvedMessageSources sources={resolvedSources} /> : null}
      {done && <MessageActions id={id} isHovered={isHovered} />}
      {suggestions && <MessageSuggestions suggestions={suggestions} />}
    </div>
  );
}
