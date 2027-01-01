import { NIL, validate as isUuid } from 'uuid';

import { executeAPIRequest, getAxios } from './core';

/** A row document is authorized by its row ID, a standalone note by its view ID. */
export type MeetingScope = { source_id: string } & (
  | { context: 'page' | 'database'; meeting_block_id?: never }
  | { context?: never; meeting_block_id: string }
);

/** The server returns the most recent exchanges in chronological order. */
export const MAX_MEETING_TURNS = 30;

export type MeetingSkill = 'recap' | 'detail' | 'tasks' | 'custom';

export type MeetingQuestion = MeetingScope & {
  selected_block_ids?: string[];
  previous_questions?: string[];
  question: string;
  skill?: MeetingSkill;
  request_id: string;
  history_version: string;
};

export interface MeetingChatSource {
  block_id: string;
  revision: string;
  meeting_section: 'notes' | 'summary' | 'transcript' | 'page' | 'database';
  meeting_block_id?: string;
  checked?: boolean;
  speaker?: {
    block_id: string;
    name?: string | null;
    start_seconds?: number | null;
    end_seconds?: number | null;
  } | null;
}

/** Suggested values only. Shared tasks require a separately chosen workspace member ID. */
export interface MeetingChatTask {
  title: string;
  speaker?: string;
  due_date?: string;
  source_block_id: string;
}

export interface MeetingChatAnswer {
  tasks?: MeetingChatTask[];
  /** Keep unrecognized protocol versions readable without enabling actions. */
  outcome?: unknown;
  answer: string;
  sources: MeetingChatSource[];
  complete: boolean;
}

type MeetingOutcome = { version: 1; replayed?: boolean } & (
  | { kind: 'answer' | 'clarify' }
  | { kind: 'proposal'; skill: 'recap' | 'detail' }
  | { kind: 'proposal'; skill: 'tasks'; database_id?: string; target_name?: string }
);

/** Only a supported proposal can expose editing controls. A destination is always a hint. */
export function meetingOutcome(reply: MeetingChatAnswer): MeetingOutcome | undefined {
  const raw = reply.outcome;

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const data = raw as Record<string, unknown>;
  const { version, kind, replayed, skill, database_id, target_name } = data;

  if (version !== 1 || (replayed !== undefined && typeof replayed !== 'boolean')) return;
  if (Object.keys(data).some((key) => !['version', 'kind', 'replayed', 'skill', 'database_id', 'target_name'].includes(key))) return;
  if (kind === 'proposal' && skill === 'tasks') {
    if (!reply.tasks?.length) return;
    if (database_id !== undefined && (typeof database_id !== 'string' || !isUuid(database_id) || database_id === NIL)) return;
    if (target_name !== undefined && (typeof target_name !== 'string' || !target_name.trim() ||
      new TextEncoder().encode(target_name).length > 256)) return;
    return { version, kind, skill, replayed, database_id, target_name };
  }

  if (database_id !== undefined || target_name !== undefined || reply.tasks !== undefined) return;
  if (kind === 'proposal' && (skill === 'recap' || skill === 'detail')) return { version, kind, skill, replayed };
  if ((kind === 'answer' || kind === 'clarify') && skill === undefined) return { version, kind, replayed };
}

export interface MeetingTurn {
  question: string;
  request_id: string;
  skill?: MeetingSkill | null;
  reply: MeetingChatAnswer;
}

export interface MeetingHistory {
  version: string;
  turns: MeetingTurn[];
  /** The owner can still clear messages withheld after a change to the meeting. */
  has_hidden_turns?: boolean;
}

type NewAnswer = MeetingChatAnswer & { history_version: string };

export interface MeetingChatClient {
  history(workspaceId: string, scope: MeetingScope, signal: AbortSignal): Promise<MeetingHistory>;
  clear(workspaceId: string, scope: MeetingScope, version: string, signal: AbortSignal): Promise<MeetingHistory>;
  ask(workspaceId: string, question: MeetingQuestion, signal: AbortSignal): Promise<NewAnswer>;
  checkSource(
    workspaceId: string,
    question: MeetingQuestion,
    source: MeetingChatSource,
    signal: AbortSignal
  ): Promise<boolean>;
}

const privateResponse = { suppressResponseDataLogging: true };

function path(workspaceId: string) {
  return '/api/ai/' + encodeURIComponent(workspaceId) + '/meeting-chat';
}

// Match the browser's local calendar when rendering saved database formulas.
// An offset alone cannot account for daylight saving on the date being read.
function databaseTimezoneParams() {
  try {
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();

    if (timeZone && timeZone !== 'Etc/Unknown' && !/^[+-]/.test(timeZone)) return { timezone: timeZone };
  } catch {
    // Missing Intl support should not prevent asking about a view.
  }
}

function validSource(source: MeetingChatSource, scope: MeetingScope) {
  const name = source?.speaker?.name;
  const start = source?.speaker?.start_seconds;

  if (scope.context === 'database') {
    return source?.meeting_section === 'database' && !source.meeting_block_id && !source.speaker &&
      typeof source.block_id === 'string' && isUuid(source.block_id) && source.block_id !== NIL &&
      typeof source.revision === 'string' && !!source.revision;
  }

  return typeof source?.block_id === 'string' && !!source.block_id &&
    typeof source.revision === 'string' && !!source.revision &&
    (source.checked === undefined || (typeof source.checked === 'boolean' &&
      (source.meeting_section === 'page' || source.meeting_section === 'notes'))) &&
    (source.meeting_section === 'page'
      ? scope.context === 'page' && !source.meeting_block_id && !source.speaker
      : ['notes', 'summary', 'transcript'].includes(source.meeting_section) && (scope.context === 'page'
        ? typeof source.meeting_block_id === 'string' && !!source.meeting_block_id
        : !source.meeting_block_id || source.meeting_block_id === scope.meeting_block_id)) &&
    (name === undefined || name === null || typeof name === 'string') &&
    (start === undefined || start === null || Number.isFinite(start));
}

function validAnswer(reply: MeetingChatAnswer, scope: MeetingScope) {
  return typeof reply?.answer === 'string' && !!reply.answer.trim() && typeof reply.complete === 'boolean' &&
    Array.isArray(reply.sources) && reply.sources.every((source) => validSource(source, scope)) &&
    (reply.tasks === undefined || (Array.isArray(reply.tasks) && reply.tasks.length <= 100 && reply.tasks.every((task) =>
      typeof task?.title === 'string' && !!task.title.trim() && !/[\r\n]/.test(task.title) &&
      (task.speaker === undefined || typeof task.speaker === 'string') &&
      (task.due_date === undefined || typeof task.due_date === 'string') &&
      reply.sources.some((source) => source.block_id === task.source_block_id)
    )));
}

function validHistory(data: MeetingHistory, scope: MeetingScope) {
  return typeof data?.version === 'string' && !!data.version && Array.isArray(data.turns) && data.turns.length <= MAX_MEETING_TURNS &&
    (data.has_hidden_turns === undefined || typeof data.has_hidden_turns === 'boolean') &&
    data.turns.every((turn) =>
      typeof turn?.request_id === 'string' && turn.request_id &&
      typeof turn.question === 'string' && turn.question.trim() && validAnswer(turn.reply, scope) &&
      (turn.skill === undefined || turn.skill === null || ['recap', 'detail', 'tasks', 'custom'].includes(turn.skill))
    );
}

export const meetingChatClient: MeetingChatClient = {
  async history(workspaceId, scope, signal) {
    const data = await executeAPIRequest<MeetingHistory>(
      () => getAxios()?.get(path(workspaceId) + '/history', { params: scope, signal, timeout: 15_000 }),
      privateResponse
    );

    if (!validHistory(data, scope)) throw new Error('Invalid meeting history');
    return data;
  },

  async clear(workspaceId, scope, version, signal) {
    const params = { ...scope, history_version: version };
    const data = await executeAPIRequest<MeetingHistory>(
      () => getAxios()?.delete(path(workspaceId) + '/history', { params, signal, timeout: 15_000 }),
      privateResponse
    );

    if (!validHistory(data, scope) || data.turns.length || data.has_hidden_turns) throw new Error('Invalid cleared history');
    return data;
  },

  async ask(workspaceId, question, signal) {
    if (question.context === 'database') {
      // A database view has no document lifetime. The open panel owns its
      // short conversation and never sends a history version or request ID.
      const { source_id, context, previous_questions, question: text } = question;
      const payload = { source_id, context, previous_questions, question: text };
      const params = databaseTimezoneParams();
      const reply = await executeAPIRequest<MeetingChatAnswer>(
        () => getAxios()?.post(path(workspaceId), payload, { params, signal, timeout: 120_000 }),
        privateResponse
      );

      if (!validAnswer(reply, question) || reply.tasks || reply.outcome) throw new Error('Invalid database response');
      return { ...reply, history_version: question.request_id };
    }

    // The composer delegates routing to AI. Shortcut skills keep their existing endpoint.
    const params = question.skill ? undefined : { agent: 1 };
    const reply = await executeAPIRequest<NewAnswer>(
      () => getAxios()?.post(path(workspaceId), question, { params, signal, timeout: 120_000 }),
      privateResponse
    );

    if (!validAnswer(reply, question) || typeof reply.history_version !== 'string' || !reply.history_version) {
      throw new Error('Invalid meeting chat response');
    }

    return reply;
  },

  async checkSource(workspaceId, question, source, signal) {
    const { source_id, meeting_block_id, question: text, history_version, request_id } = question;
    const payload = {
      source_id, ...(question.context ? { context: question.context } : { meeting_block_id }),
      question: text, history_version, request_id,
      block_id: source.block_id, revision: source.revision,
    };
    const result = await executeAPIRequest<{ block_id: string }>(
      () => getAxios()?.post(path(workspaceId) + '/source', payload, { signal, timeout: 15_000 }),
      privateResponse
    );

    return result?.block_id === source.block_id;
  },
};
