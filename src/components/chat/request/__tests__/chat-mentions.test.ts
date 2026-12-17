import axios, { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';

import { readErrorIdentity } from '@/application/errors/error-message';
import { chatMentionCapability } from '@/components/chat/lib/mentions';
import { type ChatMention } from '@/components/chat/types/mention';
import { MessageType, type SendQuestionPayload } from '@/components/chat/types/request';
import { getErrorMessage } from '@/utils/errors';

import { ChatRequest } from '../chat-request';
import { ChatMentionRejectedError } from '../mention-rejection';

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
const refusal = 'Some mentions cannot be used in this chat.';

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
const refused = (mentionErrors: unknown, more: Record<string, unknown> = {}): Reply => ({
  status: 400,
  data: { code: 1008, message: refusal, mention_errors: mentionErrors, ...more },
});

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

describe('a question the server refuses for its mentions', () => {
  it('names the refused mentions and the reason for each', async () => {
    const { chat } = chatAnswering(
      refused([
        { index: 0, reason: 'not_shared' },
        { index: 1, reason: 'not_member' },
        { index: 2, reason: 'unavailable' },
      ])
    );
    const error: unknown = await chat.submitQuestion(question).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(ChatMentionRejectedError);
    expect(error).toBeInstanceOf(Error);
    expect((error as ChatMentionRejectedError).rejections).toStrictEqual([
      { index: 0, reason: 'not_shared' },
      { index: 1, reason: 'not_member' },
      { index: 2, reason: 'unavailable' },
    ]);
  });

  it('names a chat that cannot use page mentions', async () => {
    const { chat } = chatAnswering(refused([{ index: 0, reason: 'unsupported' }]));

    await expect(chat.submitQuestion(question)).rejects.toMatchObject({
      name: 'ChatMentionRejectedError',
      rejections: [{ index: 0, reason: 'unsupported' }],
    });
  });

  it('keeps the identity of the failed request for shared error handling', async () => {
    const { chat, failures } = chatAnswering(refused([{ index: 0, reason: 'not_shared' }]));
    const error: unknown = await chat.submitQuestion(question).catch((reason: unknown) => reason);

    expect(failures).toHaveLength(1);
    expect(readErrorIdentity(error)).toStrictEqual(readErrorIdentity(failures[0]));
    expect(readErrorIdentity(error)).toMatchObject({
      code: 1008,
      httpStatus: 400,
      sourceDomain: 'appflowy.server',
      diagnosticMessage: refusal,
    });
    // The words a reader sees for the refusal are the ones the plain HTTP error gave.
    expect(getErrorMessage(error)).toBe(getErrorMessage(failures[0]));
    expect((error as Error).message).toBe(getErrorMessage(failures[0]));
  });

  it('keeps the public guidance and the request reference that came with the refusal', async () => {
    const guidance = 'Remove the pages that not everyone can open, then send again.';
    const { chat } = chatAnswering({
      ...refused([{ index: 0, reason: 'not_shared' }], {
        user_error: { schema_version: 1, reason: 'REQUEST_PROBLEM', message: guidance, locale: 'en' },
      }),
      headers: { 'x-request-id': 'question-77' },
    });
    const error: unknown = await chat.submitQuestion(question).catch((reason: unknown) => reason);

    expect(error).toMatchObject({ code: 1008, httpStatus: 400, requestId: 'question-77', message: guidance });
    expect(getErrorMessage(error)).toBe(guidance);
    expect(readErrorIdentity(error).requestId).toBe('question-77');
  });

  it('reads a refusal that has no server code as the HTTP error it is', async () => {
    const { chat } = chatAnswering({ status: 400, data: { mention_errors: [{ index: 2, reason: 'unavailable' }] } });

    await expect(chat.submitQuestion(question)).rejects.toMatchObject({
      rejections: [{ index: 2, reason: 'unavailable' }],
      code: 400,
      httpStatus: 400,
      sourceDomain: 'http',
    });
  });

  it('names each sent mention once, in the order of the list, and nothing it cannot act on', async () => {
    const { chat } = chatAnswering(
      refused([
        { index: 2, reason: 'unavailable' },
        { index: 3, reason: 'not_shared' },
        { index: -1, reason: 'not_shared' },
        { index: 1.5, reason: 'not_shared' },
        { index: '0', reason: 'not_shared' },
        { index: 1, reason: 'a reason from a newer server' },
        { index: 0, reason: 'not_shared' },
        { index: 0, reason: 'unavailable' },
        { reason: 'not_member' },
        'not_shared',
        null,
      ])
    );

    await expect(chat.submitQuestion(question)).rejects.toMatchObject({
      rejections: [
        { index: 0, reason: 'not_shared' },
        { index: 2, reason: 'unavailable' },
      ],
    });
  });

  it.each<[string, Reply]>([
    [
      'a malformed list, refused without naming a mention',
      { status: 400, data: { code: 1008, message: 'Invalid mentions' } },
    ],
    ['an empty list of refusals', refused([])],
    ['refusals that are not a list', refused({ index: 0, reason: 'not_shared' })],
    ['only reasons from a newer server', refused([{ index: 0, reason: 'archived' }])],
    ['only mentions that were not sent', refused([{ index: 3, reason: 'not_shared' }])],
    ['a body that is not JSON', { status: 400, data: '<html>Bad Request</html>' }],
    ['no body', { status: 400, data: undefined }],
    [
      'sources that cannot be read right now',
      { status: 503, data: { code: -5, message: 'Retry', mention_errors: [{ index: 0, reason: 'not_shared' }] } },
    ],
    [
      'a missing permission',
      { status: 403, data: { code: 1012, mention_errors: [{ index: 0, reason: 'not_shared' }] } },
    ],
  ])('leaves any other failure as it was: %s', async (_name, reply) => {
    const { chat, failures } = chatAnswering(reply);
    const error: unknown = await chat.submitQuestion(question).catch((reason: unknown) => reason);

    expect(error).toBe(failures[0]);
    expect(error).not.toBeInstanceOf(ChatMentionRejectedError);
  });

  it('leaves a refusal alone when the question had no mentions', async () => {
    const { chat, failures } = chatAnswering(refused([{ index: 0, reason: 'not_shared' }]));
    const sending = chat.submitQuestion({ content: 'Hello', message_type: MessageType.User });

    await expect(sending).rejects.toBe(failures[0]);
  });

  it('leaves an error in a successful response as it was', async () => {
    const body = { code: 1008, message: refusal, mention_errors: [{ index: 0, reason: 'not_shared' }] };
    const { chat } = chatAnswering({ status: 200, data: body });
    const error: unknown = await chat.submitQuestion(question).catch((reason: unknown) => reason);

    expect(error).toStrictEqual(body);
    expect(error).not.toBeInstanceOf(ChatMentionRejectedError);
  });

  it('leaves a request that never reached the server as it was', async () => {
    const offline = new AxiosError('Network Error', AxiosError.ERR_NETWORK);
    const client = axios.create({ adapter: () => Promise.reject(offline) });

    await expect(new ChatRequest('workspace', 'chat', client).submitQuestion(question)).rejects.toBe(offline);
  });
});

describe('the mentions a chat allows, from its settings', () => {
  const settings = { name: 'Chat', rag_ids: [], metadata: {}, web_search_enabled: false };
  const readCapability = async (data: unknown) => {
    const { chat } = chatAnswering({ status: 200, data: { code: 0, data } });

    return chatMentionCapability(await chat.getChatSettings());
  };

  it('offers no mentions on a server that does not say it has them', async () => {
    await expect(readCapability(settings)).resolves.toEqual({ pages: false, people: false });
    await expect(readCapability({ ...settings, source_mode: 'workspace' })).resolves.toEqual({
      pages: false,
      people: false,
    });
  });

  it.each([[{ pages: true, people: true }], [{ pages: false, people: true }], [{ pages: true, people: false }]])(
    'offers what the server allows this reader: %p',
    async (capability) => {
      await expect(readCapability({ ...settings, source_mode: 'selected', mentions: capability })).resolves.toEqual(
        capability
      );
    }
  );

  it('keeps the capability of a chat with an empty source list', async () => {
    // The request reads the chat's own id in `rag_ids` as "no sources" and rebuilds the settings.
    const capability = { pages: true, people: true };

    await expect(readCapability({ ...settings, rag_ids: ['chat'], mentions: capability })).resolves.toEqual(capability);
  });

  it('returns the settings of an older server unchanged', async () => {
    const { chat } = chatAnswering({ status: 200, data: { code: 0, data: settings } });

    await expect(chat.getChatSettings()).resolves.toStrictEqual(settings);
  });
});
