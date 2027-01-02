import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuid } from 'uuid';

import {
  meetingHistoryLimit,
  type MeetingChatClient,
  type MeetingChatSource,
  type MeetingHistory,
  type MeetingQuestion,
  type MeetingScope,
  type MeetingSkill,
  type MeetingTurn,
} from '@/application/services/js-services/http/meeting-chat-api';
import { EventType, on } from '@/application/session/event';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import { determineErrorType, ErrorType } from '@/application/utils/error-utils';
import { useLatest } from '@/components/_shared/hooks/useLatest';

import { type PageDatabaseTab, PageDatabaseTabs, resolvePageDatabase } from './PageDatabases';

type Pending = 'loading' | 'asking' | 'checking' | 'clearing';
type ChatError = 'unavailable' | 'checkFailed' | 'failed' | 'historyChanged' | 'historyFailed';

// A skill confirmation needs the same request slot as a follow-up question.
export const MeetingChatPendingContext = createContext(false);

// This hint belongs to one open conversation. Never broadcast it, persist it, or
// reconstruct it from generated text, draft selections or previous questions.
export const MeetingTaskDestinationContext = createContext<{ current?: string } | null>(null);

function exceedsLimit(question: string) {
  return new TextEncoder().encode(question).length > 2000;
}

/** The server resolves the owner from the current login. Never write these turns to Slate or browser storage. */
export function useMeetingChat(
  client: MeetingChatClient,
  workspaceId: string,
  sourceId: string,
  meetingBlockId: string | undefined,
  ownsChat: boolean,
  suspended: boolean,
  selectedBlockIds?: string[],
  context: NonNullable<MeetingScope['context']> = 'page'
) {
  const database = context === 'database';
  // The owner changes with the login. The editor remounts this chat when the scope changes.
  const [session] = useState(captureTokenSession);
  const blocked = useLatest(suspended);
  const scope = useMemo<MeetingScope>(() => meetingBlockId === undefined
    ? { source_id: sourceId, context }
    : { source_id: sourceId, meeting_block_id: meetingBlockId }, [sourceId, meetingBlockId, context]);
  const [history, setHistory] = useState<MeetingHistory>();
  const tabs = useContext(PageDatabaseTabs);
  const [embedded, setEmbedded] = useState<{ tab: PageDatabaseTab; question: string; turns: MeetingTurn[] }>();
  // Restoring private history must not discover destinations for past requests.
  const [freshRequest, setFreshRequest] = useState<string>();
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<Pending>();
  const [error, setError] = useState<ChatError>();
  const lastDestination = useRef<string>();
  const active = useRef<AbortController>();
  const retry = useRef<MeetingQuestion>();
  const channel = useRef<BroadcastChannel>();
  const text = draft.trim();
  const tooLong = exceedsLimit(text);

  useEffect(() => () => active.current?.abort(), []);

  const cancel = useCallback(() => {
    active.current?.abort();
    active.current = undefined;
    setPending(undefined);
  }, []);

  const reset = useCallback((reason?: ChatError) => {
    cancel();
    retry.current = undefined;
    lastDestination.current = undefined;
    setHistory(undefined);
    setEmbedded(undefined);
    setFreshRequest(undefined);
    setError(reason);
    setDraft('');
  }, [cancel]);

  // Another meeting can take the side panel without firing this trigger's
  // close handler. Cancel in-flight work and release the previous private text.
  useLayoutEffect(() => {
    if (!ownsChat) reset();
    else if (!isTokenSessionCurrent(session)) reset('unavailable');
    else if (suspended && (pending === 'checking' || pending === 'asking')) cancel();
  }, [ownsChat, session, suspended, pending, reset, cancel]);

  // Unmount, permission loss, tab changes and newly ambiguous names revoke the
  // temporary display and any pending request before another frame is painted.
  useLayoutEffect(() => {
    if (!embedded || (!selectedBlockIds?.length &&
      resolvePageDatabase(embedded.question, tabs, workspaceId)?.tab === embedded.tab)) return;
    cancel();
    setEmbedded(undefined);
    setError(undefined);
    setDraft('');
  }, [embedded, tabs, workspaceId, selectedBlockIds, cancel]);

  function checkSession() {
    if (session.userId && isTokenSessionCurrent(session)) return true;
    reset('unavailable');
    return false;
  }

  useEffect(() => {
    if (!ownsChat) return;
    // A different tab can log out or switch users without unmounting this editor.
    const invalidate = () => reset('unavailable');
    const changed = () => {
      if (!isTokenSessionCurrent(session)) invalidate();
    };

    const stopInvalid = on(EventType.SESSION_INVALID, invalidate);
    const stopRefresh = on(EventType.SESSION_REFRESH, changed);

    window.addEventListener('storage', changed);
    window.addEventListener('pagehide', invalidate);
    if (!database && typeof BroadcastChannel !== 'undefined') {
      const channelKind = context === 'meetings' ? 'meetings-chat' : 'meeting-chat';
      const name = [channelKind, session.userId, workspaceId, sourceId, meetingBlockId].join(':');

      channel.current = new BroadcastChannel(name);
    }

    return () => {
      stopInvalid();
      stopRefresh();
      window.removeEventListener('storage', changed);
      window.removeEventListener('pagehide', invalidate);
      channel.current?.close();
      channel.current = undefined;
    };
  }, [ownsChat, session, workspaceId, sourceId, meetingBlockId, context, database, reset]);

  async function run(action: Pending, request: (signal: AbortSignal) => Promise<boolean>, temporary = database): Promise<boolean> {
    if (active.current || !checkSession()) return false;
    const controller = new AbortController();

    active.current = controller;
    setPending(action);
    setError(undefined);
    try {
      return await request(controller.signal);
    } catch (cause) {
      if (controller.signal.aborted || !checkSession()) return false;
      const { type, statusCode } = determineErrorType(cause);

      if (!temporary && (statusCode === 409 || type === ErrorType.AlreadyExists)) {
        // A clear or another device's write won the race. Never replay a request
        // against a new version without the user's review.
        retry.current = undefined;
        lastDestination.current = undefined;
        setHistory(undefined);
        setFreshRequest(undefined);
        setPending('loading');
        try {
          const latest = await client.history(workspaceId, scope, controller.signal);

          if (controller.signal.aborted || !checkSession()) return false;
          setHistory(latest);
          setError('historyChanged');
        } catch {
          if (!controller.signal.aborted) reset('historyFailed');
        }
      } else if (
        // Respect revoked access even if Cloud returns a newer, unrecognized application code.
        [401, 403, 404, 410].includes(statusCode ?? 0) ||
        [ErrorType.PageNotFound, ErrorType.Unauthorized, ErrorType.Forbidden, ErrorType.Gone].includes(type)
      ) {
        reset('unavailable');
      } else if (action === 'checking') {
        // A failed check never authorizes a write. Keep the review mounted for
        // retryable failures so the next confirmation checks its source again.
        const temporaryFailure = [ErrorType.NetworkError, ErrorType.Timeout, ErrorType.ServerError, ErrorType.RateLimited].includes(type) ||
          statusCode === 408 || statusCode === 429 || (statusCode !== undefined && statusCode >= 500 && statusCode < 600);

        if (temporaryFailure) setError('checkFailed');
        else reset('unavailable');
      } else if (action === 'asking' || (action === 'loading' && retry.current)) {
        // Preserve the retry ID and draft, never server diagnostics.
        setError('failed');
      } else {
        reset('historyFailed');
      }

      return false;
    } finally {
      if (active.current === controller) {
        active.current = undefined;
        setPending(undefined);
      }
    }
  }

  async function submit(signal: AbortSignal, current: MeetingHistory, question: string, skill?: MeetingSkill) {
    if (!question || exceedsLimit(question)) return false;
    const previous = retry.current;
    // Preserve an explicit shortcut on retry. Editing the text starts a new agent turn.
    const body: MeetingQuestion = previous?.question === question && previous.history_version === current.version
      ? previous
      : {
        ...scope, question, request_id: uuid(), history_version: current.version, ...(skill && { skill }),
        ...(database && { previous_questions: current.turns.slice(-3).map((turn) => turn.question) }),
        ...(!skill && scope.context === 'page' && selectedBlockIds?.length && { selected_block_ids: selectedBlockIds }),
      };

    retry.current = body;
    // A skill can finish loading history while its editor is hidden. Keep the
    // prompt and skill for Send once the source grants access again.
    if (blocked.current) return false;
    const { history_version: version, ...reply } = await client.ask(workspaceId, body, signal);

    if (signal.aborted || !checkSession()) return false;
    const turn = { question, reply, request_id: body.request_id, skill: body.skill };

    // A hidden exchange still occupies a server slot. Only the server knows
    // whether this append evicted a visible or a hidden request.
    const updated = scope.context === 'meetings' && current.has_hidden_turns
      ? await client.history(workspaceId, scope, signal)
      : { ...current, version, turns: [...current.turns, turn].slice(-meetingHistoryLimit(scope)) };

    if (signal.aborted || !checkSession()) return false;
    setFreshRequest(turn.request_id);
    setHistory(updated);
    setDraft('');
    retry.current = undefined;
    return true;
  }

  function ask() {
    if (!history || !text || tooLong) return;
    const target = scope.context === 'page' && !selectedBlockIds?.length && retry.current?.question !== text
      ? resolvePageDatabase(text, tabs, workspaceId) : undefined;

    void run('asking', async (signal) => {
      if (!target) {
        setEmbedded(undefined);
        return submit(signal, history, text);
      }

      // Database answers have no document lifetime. Keep the page's revision,
      // messages and citation IDs out of this read and preserve them for the next page question.
      const { tab, question } = target;

      retry.current = undefined;
      setEmbedded({ tab, question: text, turns: [] });
      const id = uuid();
      const reply = await client.ask(workspaceId, {
        context: 'database', source_id: tab.viewId, request_id: id, history_version: uuid(),
        // A short quoted title can be smaller than its neutral replacement.
        question: exceedsLimit(question) ? text : question,
      }, signal);

      if (signal.aborted || !checkSession()) return false;
      setEmbedded({ tab, question: text, turns: [{ question: text, reply, request_id: id }] });
      setDraft('');
      return true;
    }, database || !!target);
  }

  function resume(question?: string, skill?: MeetingSkill) {
    reset();
    if (database) {
      if (checkSession()) setHistory({ version: uuid(), turns: [] });
      return;
    }

    void run('loading', async (signal) => {
      const saved = await client.history(workspaceId, scope, signal);

      if (signal.aborted || !checkSession()) return false;
      setHistory(saved);
      if (question && skill) {
        setDraft(question);
        // A skill opens a chat and asks in one cancellable operation.
        setPending('asking');
        return submit(signal, saved, question.trim(), skill);
      }

      return true;
    });
  }

  // Use the current request handlers without reopening the channel on each keystroke.
  useEffect(() => {
    if (!channel.current) return;
    channel.current.onmessage = (event) => {
      if (event.data === 'cleared') resume();
    };
  });

  function clear() {
    if (!history || database || embedded) return;
    void run('clearing', async (signal) => {
      const empty = await client.clear(workspaceId, scope, history.version, signal);

      if (signal.aborted || !checkSession()) return false;
      setFreshRequest(undefined);
      lastDestination.current = undefined;
      setHistory(empty);
      setDraft('');
      retry.current = undefined;
      // Other tabs invalidate locally. No questions, answers or tokens cross tabs.
      channel.current?.postMessage('cleared');
      return true;
    });
  }

  function authorize(turn: MeetingTurn, source: MeetingChatSource, reveal?: (signal: AbortSignal) => boolean | Promise<boolean>) {
    if (!history || embedded || !source || (source.meeting_section === 'database' && context !== 'meetings')) return Promise.resolve(false);
    const question = {
      ...scope,
      question: turn.question,
      request_id: turn.request_id,
      history_version: history.version,
    };

    return run('checking', async (signal) => {
      const current = await client.checkSource(workspaceId, question, source, signal);

      if (signal.aborted || !checkSession()) return false;
      if (!current || (reveal && !(await reveal(signal)))) {
        if (signal.aborted) return false;
        reset('unavailable');
        return false;
      }

      return true;
    });
  }

  return {
    lastDestination, freshRequest, ready: !!history, draft, setDraft, pending, error,
    embeddedTitle: embedded?.tab.title, turns: embedded?.turns ?? history?.turns ?? [],
    canClear: !database && !embedded && !!history && (history.turns.length > 0 || !!history.has_hidden_turns),
    tooLong, ask,
    cancel, clear, resume, authorize,
  };
}
