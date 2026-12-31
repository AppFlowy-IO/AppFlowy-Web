import { useEffect, useRef, useState } from 'react';

import {
  type MeetingChatAnswer,
  type MeetingChatClient,
  type MeetingChatSource,
  type MeetingQuestion,
} from '@/application/services/js-services/http/meeting-chat-api';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import { determineErrorType, ErrorType } from '@/application/utils/error-utils';

interface Turn {
  question: MeetingQuestion;
  reply: MeetingChatAnswer;
}

type Pending = 'asking' | 'checking';

/** The editor keys this state to one meeting. No turns or drafts go into Slate or shared chat history. */
export function useMeetingChat(
  client: MeetingChatClient,
  workspaceId: string,
  sourceId: string,
  meetingBlockId: string
) {
  const [session] = useState(captureTokenSession);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<Pending>();
  const [error, setError] = useState<'unavailable' | 'failed'>();
  const active = useRef<AbortController>();
  const text = draft.trim();
  const tooLong = text.length > 0 && new TextEncoder().encode(text).length > 2000;

  useEffect(() => () => active.current?.abort(), []);

  function cancel() {
    active.current?.abort();
    active.current = undefined;
    setPending(undefined);
  }

  function clear() {
    cancel();
    setTurns([]);
    setDraft('');
    setError(undefined);
  }

  function unavailable() {
    clear();
    setError('unavailable');
  }

  // A login can change in a second tab while this editor stays mounted.
  function checkSession() {
    if (isTokenSessionCurrent(session)) return true;
    unavailable();
    return false;
  }

  async function run(action: Pending, request: (signal: AbortSignal) => Promise<void>) {
    if (active.current || !checkSession()) return;
    const controller = new AbortController();

    active.current = controller;
    setPending(action);
    setError(undefined);
    try {
      await request(controller.signal);
    } catch (cause) {
      if (controller.signal.aborted || !checkSession()) return;
      const { type } = determineErrorType(cause);

      if (action === 'checking' || [ErrorType.PageNotFound, ErrorType.Unauthorized, ErrorType.Forbidden, ErrorType.Gone].includes(type)) {
        unavailable();
      } else {
        // Keep the question for retry. Never display raw model or transport errors.
        setError('failed');
      }
    } finally {
      if (active.current === controller) {
        active.current = undefined;
        setPending(undefined);
      }
    }
  }

  function ask() {
    if (!text || tooLong) return;
    const question: MeetingQuestion = {
      source_id: sourceId,
      meeting_block_id: meetingBlockId,
      question: text,
      previous_questions: turns.slice(-3).map((turn) => turn.question.question),
    };

    return run('asking', async (signal) => {
      const reply = await client.ask(workspaceId, question, signal);

      if (signal.aborted || !checkSession()) return;
      setTurns([...turns, { question, reply }]);
      setDraft('');
    });
  }

  function openSource(question: MeetingQuestion, source: MeetingChatSource, reveal: () => boolean) {
    return run('checking', async (signal) => {
      const current = await client.checkSource(workspaceId, question, source, signal);

      if (!signal.aborted && checkSession() && (!current || !reveal())) {
        unavailable();
      }
    });
  }

  return { draft, setDraft, tooLong, turns, pending, error, ask, cancel, clear, checkSession, openSource };
}
