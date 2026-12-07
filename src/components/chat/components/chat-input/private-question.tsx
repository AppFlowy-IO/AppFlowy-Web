import { FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuidv4 } from 'uuid';

import { isTokenSessionCurrent, TokenSessionWitness } from '@/application/session/token';
import { useChatContext } from '@/components/chat/chat/context';
import { PrivateAnswer } from '@/components/chat/components/chat-messages/private-answer';
import { useChatSession } from '@/components/chat/hooks/use-chat-session';
import { useMessagesHandlerContext } from '@/components/chat/provider/messages-handler-provider';
import { ChatParentEvidence, PrivateEvidenceAnswer, PrivateTurnPage } from '@/components/chat/request/private-evidence';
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

export function PrivateQuestion({ chatSettings }: { chatSettings?: ChatSettings | null }) {
  const { workspaceId, chatId, currentUser, openingViewId } = useChatContext();
  const session = useChatSession();

  // Every server shipping private evidence also reports the resolved source mode, including for legacy chats.
  if (!chatSettings?.source_mode || !currentUser?.uuid || currentUser.uuid !== session.userId) return null;
  return (
    <PrivateQuestionDialog
      key={`${workspaceId}:${chatId}:${session.userId}:${session.generation}:${openingViewId || ''}`}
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
  const { requestInstance, chatId, openingViewId } = useChatContext();
  const { resolveSavedChatSettings, selectedModelName } = useMessagesHandlerContext();
  const [query, setQuery] = useState('');
  const chatMode = chatSettings?.source_mode ?? (chatSettings?.full_workspace ? 'workspace' : 'selected');
  const chatSources = chatMode === 'selected' ? (chatSettings?.rag_ids ?? []).filter((id) => id !== chatId) : [];
  const [scope, setScope] = useState(
    openingViewId ? 'page' : 'chat'
  );
  const [answer, setAnswer] = useState<PrivateEvidenceAnswer>();
  const [save, setSave] = useState(false);
  const [history, setHistory] = useState<PrivateTurnPage>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const active = useRef<AbortController | null>(null);

  useEffect(() => () => active.current?.abort(), []);
  const tooLong = new Blob([query.trim()]).size > 4096;
  const validChatScope = chatMode === 'workspace' || chatMode === 'inherited_parent' || (chatSources.length > 0 && chatSources.length <= 20);
  const validScope = scope === 'workspace' || (scope === 'chat' ? validChatScope : Boolean(openingViewId));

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
      const saved = await resolveSavedChatSettings();

      if (signal.aborted || !isTokenSessionCurrent(session)) return;
      let evidenceScope: string[] | ChatParentEvidence = [];

      if (scope === 'page' && openingViewId) {
        evidenceScope = [openingViewId];
      } else if (scope === 'chat' && saved.source_mode === 'inherited_parent') {
        evidenceScope = { page_context_id: await requestInstance.fetchCurrentChatParentId(), context_chat_id: chatId };
      } else if (scope === 'chat' && saved.source_mode !== 'workspace') {
        evidenceScope = (saved.rag_ids ?? []).filter((id) => id !== chatId);
        if (saved.source_mode !== 'selected' || !evidenceScope.length || evidenceScope.length > 20) {
          throw new Error('Private chat sources are unavailable');
        }
      }

      if (signal.aborted || !isTokenSessionCurrent(session)) return;
      const next = await requestInstance.fetchPrivateEvidence(
        query.trim(),
        evidenceScope,
        session,
        signal,
        { saveTurnId: save ? uuidv4() : undefined, modelName: selectedModelName }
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
          value={scope === 'chat' && chatMode === 'workspace' ? 'workspace' : scope}
          disabled={pending}
          onChange={(e) => setScope(e.target.value)}
        >
          <option value='workspace'>{t('chat.privateQuestion.workspace')}</option>
          {openingViewId && <option value='page'>{t('chat.privateQuestion.page')}</option>}
          {chatMode !== 'workspace' && (validChatScope || scope === 'chat') && (
            <option value='chat' disabled={!validChatScope}>{t('chat.privateQuestion.chatSources')}</option>
          )}
        </select>
      </label>
      {!validScope && <p className='text-sm'>{t('chat.privateQuestion.scopeLimit')}</p>}
      <label className='flex flex-col gap-1 text-sm'>
        {t('chat.privateQuestion.question')}
        <textarea
          autoFocus
          readOnly={pending}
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
      {answer && <PrivateAnswer answer={answer} session={session} onNavigate={close} />}
    </form>
  );
}
