import { FormEvent, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuidv4 } from 'uuid';

import { EventType, on } from '@/application/session/event';
import { captureTokenSession, isTokenSessionCurrent, TokenSessionWitness } from '@/application/session/token';
import { useChatContext } from '@/components/chat/chat/context';
import { PrivateEvidenceAnswer, PrivateTurnPage } from '@/components/chat/request/private-evidence';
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
  const [save, setSave] = useState(false);
  const [history, setHistory] = useState<PrivateTurnPage>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const active = useRef<AbortController | null>(null);

  useEffect(() => () => active.current?.abort(), []);
  const sourceIds = scope === 'chat' ? chatSources : scope === 'page' && openingViewId ? [openingViewId] : [];
  const tooLong = new Blob([query.trim()]).size > 4096;
  const validScope = scope === 'workspace' || (sourceIds.length > 0 && sourceIds.length <= 20);

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (active.current || !isTokenSessionCurrent(session)) return;
    const controller = new AbortController();

    active.current = controller;
    setPending(true);
    setAnswer(undefined);
    setError(false);
    try {
      await action(controller.signal);
    } catch {
      if (!controller.signal.aborted && isTokenSessionCurrent(session)) setError(true);
    } finally {
      if (!controller.signal.aborted) setPending(false);
      active.current = null;
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!query.trim() || tooLong || !validScope) return;
    void run(async (signal) => {
      const next = await requestInstance.fetchPrivateEvidence(
        query.trim(),
        sourceIds,
        session,
        signal,
        save ? uuidv4() : undefined
      );

      if (signal.aborted || !isTokenSessionCurrent(session)) return;
      setAnswer(next);
      if (save) setHistory(undefined);
    });
  }

  function list(before?: string) {
    setQuery('');
    void run(async (signal) => {
      const page = await requestInstance.listPrivateTurns(session, signal, before);

      if (signal.aborted || !isTokenSessionCurrent(session)) return;
      setHistory((previous) => ({ items: [...(before ? previous?.items ?? [] : []), ...page.items], next: page.next }));
    });
  }

  function read(id: string) {
    setQuery('');
    void run(async (signal) => {
      const turn = await requestInstance.readPrivateTurn(id, session, signal);

      if (signal.aborted || !isTokenSessionCurrent(session)) return;
      setQuery(turn.question);
      setAnswer(turn.answer);
    });
  }

  function remove(id: string) {
    setQuery('');
    void run(async (signal) => {
      await requestInstance.deletePrivateTurn(id, session, signal);
      if (!signal.aborted && isTokenSessionCurrent(session)) setHistory(undefined);
    });
  }

  return (
    <form autoComplete='off' className='flex min-h-0 flex-col gap-3 overflow-auto' onSubmit={submit}>
      <Button type='button' variant='ghost' disabled={pending} onClick={() => list()}>
        {t('chat.privateQuestion.history')}
      </Button>
      {history && (
        <section aria-label={t('chat.privateQuestion.history')}>
          {!history.items.length && <p>{t('chat.privateQuestion.empty')}</p>}
          {history.items.map((turn) => (
            <div className='flex items-center justify-between' key={turn.turn_id}>
              <Button type='button' variant='ghost' disabled={pending} onClick={() => read(turn.turn_id)}>
                {new Date(turn.created_at).toLocaleString()}
              </Button>
              <Button type='button' variant='ghost' disabled={pending} onClick={() => remove(turn.turn_id)}>
                {t('chat.privateQuestion.remove')}
              </Button>
            </div>
          ))}
          {history.next && (
            <Button type='button' variant='ghost' disabled={pending} onClick={() => list(history.next ?? undefined)}>
              {t('chat.privateQuestion.more')}
            </Button>
          )}
        </section>
      )}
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
      <label className='flex items-center gap-2 text-sm'>
        <input type='checkbox' checked={save} disabled={pending} onChange={(e) => setSave(e.target.checked)} />
        {t('chat.privateQuestion.save')}
      </label>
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
