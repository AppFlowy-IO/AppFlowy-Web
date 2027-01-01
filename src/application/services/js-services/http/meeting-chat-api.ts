import { executeAPIRequest, getAxios } from './core';

/** A row document is authorized by its row ID, a standalone note by its view ID. */
export interface MeetingScope {
  source_id: string;
  meeting_block_id: string;
}

/** The server returns the most recent exchanges in chronological order. */
export const MAX_MEETING_TURNS = 30;

export type MeetingSkill = 'recap' | 'detail' | 'tasks' | 'custom';

export interface MeetingQuestion extends MeetingScope {
  question: string;
  skill?: MeetingSkill;
  request_id: string;
  history_version: string;
}

export interface MeetingChatSource {
  block_id: string;
  revision: string;
  meeting_section: 'notes' | 'summary' | 'transcript';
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
  answer: string;
  sources: MeetingChatSource[];
  complete: boolean;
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

function validSource(source: MeetingChatSource) {
  const name = source?.speaker?.name;
  const start = source?.speaker?.start_seconds;

  return typeof source?.block_id === 'string' && !!source.block_id &&
    typeof source.revision === 'string' && !!source.revision &&
    ['notes', 'summary', 'transcript'].includes(source.meeting_section) &&
    (name === undefined || name === null || typeof name === 'string') &&
    (start === undefined || start === null || Number.isFinite(start));
}

function validAnswer(reply: MeetingChatAnswer) {
  return typeof reply?.answer === 'string' && !!reply.answer.trim() && typeof reply.complete === 'boolean' &&
    Array.isArray(reply.sources) && reply.sources.every(validSource) &&
    (reply.tasks === undefined || (Array.isArray(reply.tasks) && reply.tasks.length <= 100 && reply.tasks.every((task) =>
      typeof task?.title === 'string' && !!task.title.trim() && !/[\r\n]/.test(task.title) &&
      (task.speaker === undefined || typeof task.speaker === 'string') &&
      (task.due_date === undefined || typeof task.due_date === 'string') &&
      reply.sources.some((source) => source.block_id === task.source_block_id)
    )));
}

function validHistory(data: MeetingHistory) {
  return typeof data?.version === 'string' && !!data.version && Array.isArray(data.turns) && data.turns.length <= MAX_MEETING_TURNS &&
    (data.has_hidden_turns === undefined || typeof data.has_hidden_turns === 'boolean') &&
    data.turns.every((turn) =>
      typeof turn?.request_id === 'string' && turn.request_id &&
      typeof turn.question === 'string' && turn.question.trim() && validAnswer(turn.reply) &&
      (turn.skill === undefined || turn.skill === null || ['recap', 'detail', 'tasks', 'custom'].includes(turn.skill))
    );
}

export const meetingChatClient: MeetingChatClient = {
  async history(workspaceId, scope, signal) {
    const data = await executeAPIRequest<MeetingHistory>(
      () => getAxios()?.get(path(workspaceId) + '/history', { params: scope, signal, timeout: 15_000 }),
      privateResponse
    );

    if (!validHistory(data)) throw new Error('Invalid meeting history');
    return data;
  },

  async clear(workspaceId, scope, version, signal) {
    const params = { ...scope, history_version: version };
    const data = await executeAPIRequest<MeetingHistory>(
      () => getAxios()?.delete(path(workspaceId) + '/history', { params, signal, timeout: 15_000 }),
      privateResponse
    );

    if (!validHistory(data) || data.turns.length || data.has_hidden_turns) throw new Error('Invalid cleared history');
    return data;
  },

  async ask(workspaceId, question, signal) {
    const reply = await executeAPIRequest<NewAnswer>(
      () => getAxios()?.post(path(workspaceId), question, { signal, timeout: 120_000 }),
      privateResponse
    );

    if (!validAnswer(reply) || typeof reply.history_version !== 'string' || !reply.history_version) {
      throw new Error('Invalid meeting chat response');
    }

    return reply;
  },

  async checkSource(workspaceId, question, source, signal) {
    const { source_id, meeting_block_id, question: text, history_version, request_id } = question;
    const payload = {
      source_id, meeting_block_id, question: text, history_version, request_id,
      block_id: source.block_id, revision: source.revision,
    };
    const result = await executeAPIRequest<{ block_id: string }>(
      () => getAxios()?.post(path(workspaceId) + '/source', payload, { signal, timeout: 15_000 }),
      privateResponse
    );

    return result?.block_id === source.block_id;
  },
};
