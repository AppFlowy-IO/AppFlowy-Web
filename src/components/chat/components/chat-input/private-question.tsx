import { FormEvent, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { EventType, on } from '@/application/session/event';
import { captureTokenSession, isTokenSessionCurrent, TokenSessionWitness } from '@/application/session/token';
import { useChatContext } from '@/components/chat/chat/context';
import { PrivateEvidenceAnswer } from '@/components/chat/request/private-evidence';
import { ChatSettings } from '@/components/chat/types/request';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

function subscribeSession(update: () => void) {
  const off = [EventType.SESSION_REFRESH, EventType.SESSION_INVALID, EventType.SESSION_VALID].map((event) =>
    on(event, update)
  );

  window.addEventListener('storage', update);
  window.addEventListener('pageshow', update);
  return () => {
    off.forEach((unsubscribe) => unsubscribe());
    window.removeEventListener('storage', update);
    window.removeEventListener('pageshow', update);
  };
}

const sessionGeneration = () => captureTokenSession().generation;

export function PrivateQuestion({ chatSettings }: { chatSettings?: ChatSettings | null }) {
  const { workspaceId, chatId, currentUser, openingViewId } = useChatContext();
  const generation = useSyncExternalStore(subscribeSession, sessionGeneration);
  const session = captureTokenSession();

  if (!currentUser?.uuid || currentUser.uuid !== session.userId) return null;
  return (
    <PrivateQuestionDialog
      key={`${workspaceId}:${chatId}:${session.userId}:${generation}:${openingViewId || ''}`}
      session={session}
      chatSettings={chatSettings}
    />
  );
}

function PrivateQuestionDialog({
  session,
  chatSettings,
}: {
  session: TokenSessionWitness;
  chatSettings?: ChatSettings | null;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const closeOnLeave = () => setOpen(false);

    window.addEventListener('pagehide', closeOnLeave);
    return () => window.removeEventListener('pagehide', closeOnLeave);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type='button' size='sm' variant='ghost'>
          {t('chat.privateQuestion.title')}
        </Button>
      </DialogTrigger>
      {open && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('chat.privateQuestion.title')}</DialogTitle>
            <DialogDescription>{t('chat.privateQuestion.description')}</DialogDescription>
          </DialogHeader>
          <PrivateTurn session={session} chatSettings={chatSettings} close={() => setOpen(false)} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function PrivateTurn({
  session,
  chatSettings,
  close,
}: {
  session: TokenSessionWitness;
  chatSettings?: ChatSettings | null;
  close: () => void;
}) {
  const { t } = useTranslation();
  const { requestInstance, openingViewId, onOpenView } = useChatContext();
  const [query, setQuery] = useState('');
  const chatSources = chatSettings?.rag_ids ?? [];
  const [scope, setScope] = useState(
    openingViewId ? 'page' : chatSettings?.full_workspace === false ? 'chat' : 'workspace'
  );
  const [answer, setAnswer] = useState<PrivateEvidenceAnswer>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const active = useRef<AbortController | null>(null);

  useEffect(() => () => active.current?.abort(), []);
  const sourceIds = scope === 'chat' ? chatSources : scope === 'page' && openingViewId ? [openingViewId] : [];
  const tooLong = new Blob([query.trim()]).size > 4096;
  const validScope = scope === 'workspace' || (sourceIds.length > 0 && sourceIds.length <= 20);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (active.current || !query.trim() || tooLong || !validScope || !isTokenSessionCurrent(session)) return;
    const controller = new AbortController();

    active.current = controller;
    setPending(true);
    setAnswer(undefined);
    setError(false);
    try {
      const next = await requestInstance.fetchPrivateEvidence(query.trim(), sourceIds, session, controller.signal);

      if (!controller.signal.aborted && isTokenSessionCurrent(session)) setAnswer(next);
    } catch {
      if (!controller.signal.aborted && isTokenSessionCurrent(session)) setError(true);
    } finally {
      if (!controller.signal.aborted) setPending(false);
      active.current = null;
    }
  };

  return (
    <form autoComplete='off' className='flex min-h-0 flex-col gap-3 overflow-auto' onSubmit={submit}>
      <label className='flex flex-col gap-1 text-sm'>
        {t('chat.privateQuestion.sources')}
        <select
          className='rounded border border-border-primary bg-surface-primary p-2'
          value={scope}
          disabled={pending}
          onChange={(e) => setScope(e.target.value)}
        >
          <option value='workspace'>{t('chat.privateQuestion.workspace')}</option>
          {openingViewId && <option value='page'>{t('chat.privateQuestion.page')}</option>}
          {(chatSources.length > 0 || scope === 'chat') && (
            <option value='chat'>{t('chat.privateQuestion.chatSources')}</option>
          )}
        </select>
      </label>
      {!validScope && <p className='text-sm'>{t('chat.privateQuestion.scopeLimit')}</p>}
      <label className='flex flex-col gap-1 text-sm'>
        {t('chat.privateQuestion.question')}
        <textarea
          autoFocus
          className='min-h-20 resize-y rounded border border-border-primary bg-surface-primary p-2'
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          maxLength={4096}
        />
      </label>
      {tooLong && <p className='text-sm'>{t('chat.privateQuestion.tooLong')}</p>}
      <Button type='submit' className='self-end' disabled={pending || tooLong || !validScope || !query.trim()}>
        {t(pending ? 'chat.privateQuestion.reading' : 'chat.privateQuestion.ask')}
      </Button>
      {error && <p role='alert'>{t('chat.privateQuestion.error')}</p>}
      {answer && (
        <section aria-live='polite' className='flex flex-col gap-2'>
          <p className='whitespace-pre-wrap break-words'>{answer.text}</p>
          {answer.sources.map((source) => (
            <Button
              key={source.citation_id}
              type='button'
              variant='ghost'
              className='justify-start'
              onClick={() => {
                if (!isTokenSessionCurrent(session)) return;
                close();
                onOpenView?.(source.view_id, source.database_row_id || source.block_id || undefined);
              }}
            >
              [{source.citation_id}] {source.source_kind.replaceAll('_', ' ')}
            </Button>
          ))}
        </section>
      )}
    </form>
  );
}
