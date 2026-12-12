import axios, { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';

import { type ChatMention } from '@/components/chat/types/mention';
import { MessageType, type SendQuestionPayload } from '@/components/chat/types/request';

import { ChatRequest } from '../chat-request';

jest.mock('@/utils/cloud-base-url', () => ({ getCloudBaseURL: () => 'https://cloud.example' }));

const plan = '10000000-0000-4000-8000-000000000001';
const roadmap = '10000000-0000-4000-8000-000000000002';
const annie = '20000000-0000-4000-8000-000000000001';
const content = '@Q3 Plan what did @Annie Lee commit to?';
const mentions: ChatMention[] = [
  { type: 'page', view_id: plan, start: 0, end: 8 },
  { type: 'person', person_id: annie, start: 18, end: 28 },
  { type: 'page', view_id: roadmap },
];
const question = { content, message_type: MessageType.User, mentions };

interface Reply {
  status: number;
  data: unknown;
  headers?: Record<string, string>;
}

/** A chat whose server gives `reply` to every request. `sent` and `failures` record what happened. */
function chatAnswering(reply: Reply) {
  const sent: InternalAxiosRequestConfig[] = [];
  const failures: AxiosError[] = [];
  const client = axios.create({
    baseURL: 'https://cloud.example',
    adapter: async (config) => {
      sent.push(config);
      const response: AxiosResponse = {
        config,
        data: reply.data,
        headers: reply.headers ?? {},
        status: reply.status,
        statusText: '',
      };

      if (reply.status < 400) return response;
      // What Axios rejects with for an error status.
      const failure = new AxiosError(
        `Request failed with status code ${reply.status}`,
        reply.status < 500 ? AxiosError.ERR_BAD_REQUEST : AxiosError.ERR_BAD_RESPONSE,
        config,
        undefined,
        response
      );

      failures.push(failure);
      throw failure;
    },
  });

  return { chat: new ChatRequest('workspace', 'chat', client), sent, failures };
}

const saved = { status: 200, data: { code: 0, data: { message_id: 7, content } } };
describe('the request that creates a question', () => {
  it.each<[string, SendQuestionPayload]>([
    ['no mention list', { content: 'Hello', message_type: MessageType.User, prompt_id: 'prompt', model_name: 'Auto' }],
    ['an empty mention list', { content: 'Hello', message_type: MessageType.User, mentions: [] }],
    ['a starter', { content: 'Hello', message_type: MessageType.User, starter_page_context_id: plan }],
  ])('is what it was before mentions, with %s', async (_name, payload) => {
    const { chat, sent } = chatAnswering(saved);
    const { mentions: _mentions, ...before } = payload;

    await chat.submitQuestion(payload);

    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe('/api/chat/workspace/chat/message/question');
    expect(JSON.parse(sent[0].data)).toStrictEqual(before);
    expect(sent[0].data).not.toContain('mentions');
  });

  it('sends each mention with its range, and a carried page without one', async () => {
    const { chat, sent } = chatAnswering(saved);

    await chat.submitQuestion(question);

    expect(JSON.parse(sent[0].data)).toStrictEqual({
      content,
      message_type: 1,
      mentions: [
        { type: 'page', view_id: plan, start: 0, end: 8 },
        { type: 'person', person_id: annie, start: 18, end: 28 },
        { type: 'page', view_id: roadmap },
      ],
    });
    // A carried page is sent without `start` and `end`, not with empty ones.
    expect(sent[0].data).not.toContain('null');
  });

  it('sends the mentions beside everything else a question carries', async () => {
    const { chat, sent } = chatAnswering(saved);

    await chat.submitQuestion({ ...question, prompt_id: 'prompt', model_name: 'Auto' });

    expect(JSON.parse(sent[0].data)).toStrictEqual({ ...question, prompt_id: 'prompt', model_name: 'Auto' });
  });

  it('returns the saved question as the server stored it', async () => {
    const stored = {
      message_id: 7,
      content,
      author: { author_type: 1, author_uuid: annie, meta: { user_text: true, mentions } },
    };
    const { chat } = chatAnswering({ status: 200, data: { code: 0, data: stored } });

    await expect(chat.submitQuestion(question)).resolves.toStrictEqual(stored);
  });
});
