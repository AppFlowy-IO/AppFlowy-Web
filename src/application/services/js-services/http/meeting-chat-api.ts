import { executeAPIRequest, getAxios } from './core';

/** A row document is authorized by its row ID, a standalone note by its view ID. */
export interface MeetingQuestion {
  source_id: string;
  meeting_block_id: string;
  question: string;
  previous_questions?: string[];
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

export interface MeetingChatAnswer {
  answer: string;
  sources: MeetingChatSource[];
  complete: boolean;
}

export interface MeetingChatClient {
  ask(workspaceId: string, question: MeetingQuestion, signal: AbortSignal): Promise<MeetingChatAnswer>;
  checkSource(
    workspaceId: string,
    question: MeetingQuestion,
    source: MeetingChatSource,
    signal: AbortSignal
  ): Promise<boolean>;
}

function post<T>(workspaceId: string, body: MeetingQuestion, signal: AbortSignal, source?: MeetingChatSource) {
  const path = '/api/ai/' + encodeURIComponent(workspaceId) + '/meeting-chat' + (source ? '/source' : '');
  const payload = source ? { ...body, block_id: source.block_id, revision: source.revision } : body;

  return executeAPIRequest<T>(
    () => getAxios()?.post(path, payload, { signal, timeout: source ? 15_000 : 120_000 }),
    { suppressResponseDataLogging: true }
  );
}

export const meetingChatClient: MeetingChatClient = {
  async ask(workspaceId, question, signal) {
    const reply = await post<MeetingChatAnswer>(workspaceId, question, signal);

    if (
      typeof reply?.answer !== 'string' || !reply.answer.trim() || typeof reply.complete !== 'boolean' ||
      !Array.isArray(reply.sources) || !reply.sources.every((source) =>
        typeof source?.block_id === 'string' && source.block_id &&
        typeof source.revision === 'string' && source.revision &&
        ['notes', 'summary', 'transcript'].includes(source.meeting_section) &&
        (source.speaker?.name === undefined || source.speaker.name === null || typeof source.speaker.name === 'string')
      )
    ) throw new Error('Invalid meeting chat response');
    return reply;
  },

  async checkSource(workspaceId, question, source, signal) {
    const result = await post<{ block_id: string }>(workspaceId, question, signal, source);

    return result?.block_id === source.block_id;
  },
};
