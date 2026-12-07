import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuidv4 } from 'uuid';

import { isTokenSessionCurrent, TokenSessionWitness } from '@/application/session/token';
import { ReactComponent as LockIcon } from '@/assets/icons/lock.svg';
import { useChatContext } from '@/components/chat/chat/context';
import { PrivateAnswer } from '@/components/chat/components/chat-messages/private-answer';
import { PrivateEvidenceAnswer } from '@/components/chat/request/private-evidence';
import { Button } from '@/components/ui/button';

type StarterReply =
  | { status: 'reading' | 'error'; question: string }
  | { status: 'answered'; question: string; answer: PrivateEvidenceAnswer };

export function StarterQuestions({ pageContextId, session }: { pageContextId: string; session: TokenSessionWitness }) {
  const { t } = useTranslation();
  const { requestInstance, chatId } = useChatContext();
  const [questions, setQuestions] = useState<string[]>([]);
  const [save, setSave] = useState(false);
  const [reply, setReply] = useState<StarterReply>();
  const activeAnswer = useRef<AbortController | null>(null);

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

    const abort = () => {
      lookup.abort();
      activeAnswer.current?.abort();
      activeAnswer.current = null;
    };

    const hide = () => {
      abort();
      setReply(undefined);
      setQuestions([]);
    };

    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) load();
    };

    load();
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', restore);
    return () => {
      abort();
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', restore);
    };
  }, [pageContextId, requestInstance, session]);

  async function ask(question: string) {
    if (activeAnswer.current || !isTokenSessionCurrent(session)) return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && isTokenSessionCurrent(session);

    activeAnswer.current = controller;
    setReply({ status: 'reading', question });
    try {
      const answer = await requestInstance.fetchPrivateEvidence(
        question,
        { page_context_id: pageContextId, context_chat_id: chatId },
        session,
        controller.signal,
        save ? uuidv4() : undefined
      );

      if (current()) setReply({ status: 'answered', question, answer });
    } catch {
      if (current()) setReply({ status: 'error', question });
    } finally {
      if (activeAnswer.current === controller) activeAnswer.current = null;
    }
  }

  if (!questions.length) return null;

  return (
    <div className='flex w-full max-w-2xl flex-col items-center gap-3'>
      <p className='flex items-center gap-1 text-sm font-medium'>
        <LockIcon aria-hidden='true' className='h-4 w-4' /> {t('chat.privateQuestion.title')}
      </p>
      <p className='text-center text-sm text-text-secondary'>{t('chat.privateQuestion.description')}</p>
      {questions.map((question) => (
        <Button
          key={question}
          type='button'
          onClick={() => void ask(question)}
          disabled={reply?.status === 'reading'}
          title={t('chat.privateQuestion.title')}
          variant={'outline'}
          className={'h-auto max-w-full whitespace-normal rounded-full px-4 py-2 shadow-sm'}
        >
          {question}
        </Button>
      ))}
      <label className='flex items-center gap-2 text-sm text-text-secondary'>
        <input
          type='checkbox'
          checked={save}
          disabled={reply?.status === 'reading'}
          onChange={(event) => setSave(event.target.checked)}
        />
        {t('chat.privateQuestion.save')}
      </label>
      {reply && (
        <div className='flex w-full flex-col gap-2 px-2'>
          <p className='font-medium'>{reply.question}</p>
          {reply.status === 'reading' && <p role='status'>{t('chat.privateQuestion.reading')}</p>}
          {reply.status === 'error' && <p role='alert'>{t('chat.privateQuestion.error')}</p>}
          {reply.status === 'answered' && <PrivateAnswer answer={reply.answer} session={session} />}
        </div>
      )}
    </div>
  );
}
