import { useEffect, useRef, useState } from 'react';

import { isTokenSessionCurrent, TokenSessionWitness } from '@/application/session/token';
import { useChatContext } from '@/components/chat/chat/context';
import { useMessagesHandlerContext } from '@/components/chat/provider/messages-handler-provider';
import { useResponseFormatContext } from '@/components/chat/provider/response-format-provider';
import { ChatInputMode, OutputContent } from '@/components/chat/types/request';
import { Button } from '@/components/ui/button';

export function StarterQuestions({ pageContextId, session }: { pageContextId: string; session: TokenSessionWitness }) {
  const { requestInstance } = useChatContext();
  const { submitQuestion, questionSending } = useMessagesHandlerContext();
  const { responseMode, responseFormat } = useResponseFormatContext();
  const textSupported = responseMode !== ChatInputMode.FormatResponse || responseFormat.output_content === OutputContent.TEXT;
  const [questions, setQuestions] = useState<string[]>([]);
  const submitting = useRef(false);

  useEffect(() => {
    let lookup: AbortController;
    const load = () => {
      lookup?.abort();
      lookup = new AbortController();
      const { signal } = lookup;

      void requestInstance.getStarterQuestions(pageContextId, signal).then((items) => {
        if (!signal.aborted && isTokenSessionCurrent(session)) setQuestions(items);
      }).catch(() => {
        if (!signal.aborted) setQuestions([]);
      });
    };

    const hide = () => {
      lookup.abort();
      setQuestions([]);
    };

    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) load();
    };

    load();
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', restore);
    return () => {
      lookup.abort();
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', restore);
    };
  }, [pageContextId, requestInstance, session]);

  async function ask(question: string) {
    if (submitting.current || !isTokenSessionCurrent(session)) return;
    submitting.current = true;
    try {
      await submitQuestion(question, { pageContextId, session });
    } catch {
      // The shared send handler reports failures and rolls back its optimistic message.
    } finally {
      submitting.current = false;
    }
  }

  if (!questions.length) return null;

  return (
    <div
      data-testid='chat-starter-questions'
      className='flex w-full max-w-2xl flex-col items-center gap-4 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200 motion-safe:ease-out'
    >
      {questions.map((question) => (
        <Button
          key={question}
          type='button'
          onClick={() => void ask(question)}
          disabled={questionSending || !textSupported}
          variant={'outline'}
          className={'h-auto max-w-full whitespace-normal rounded-full px-4 py-2 shadow-sm'}
        >
          {question}
        </Button>
      ))}
    </div>
  );
}
