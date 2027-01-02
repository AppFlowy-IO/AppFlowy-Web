import { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { TextDecoder, TextEncoder } from 'node:util';

import { waitFor } from '@testing-library/react';
import i18next from 'i18next';

import { userFriendlyErrorMessage } from '@/application/errors/error-message';
import { OutputContent, OutputLayout, StreamType } from '@/components/chat/types/request';
import { updateServerInfo } from '@/utils/server-info';

import { ChatRequest } from '../chat-request';
import { isRetryableAnswerFailure } from '../stream-json-parser';

jest.mock('@/utils/cloud-base-url', () => ({ getCloudBaseURL: () => 'https://cloud.example' }));
jest.mock('@/components/chat/lib/requets', () => ({
  ...jest.requireActual('@/components/chat/lib/requets'),
  createInitialInstance: () => ({
    defaults: { baseURL: 'https://cloud.example' },
    interceptors: { request: { use: jest.fn() } },
  }),
  getAccessToken: () => 'test-token',
}));

describe('answer stream transport lifetime', () => {
  const originalFetch = global.fetch;
  const originalDecoder = global.TextDecoder;
  const originalEncoder = global.TextEncoder;
  const originalLanguage = i18next.language;
  const payload = {
    question_id: 10,
    format: { output_layout: OutputLayout.Paragraph, output_content: OutputContent.TEXT },
  };

  beforeAll(() => {
    global.TextDecoder = TextDecoder as typeof global.TextDecoder;
    global.TextEncoder = TextEncoder as typeof global.TextEncoder;
  });
  afterAll(() => {
    global.TextDecoder = originalDecoder;
    global.TextEncoder = originalEncoder;
  });
  afterEach(() => {
    global.fetch = originalFetch;
    i18next.language = originalLanguage;
    updateServerInfo('https://cloud.example', { status: 'loading' });
    jest.restoreAllMocks();
  });

  it('negotiates localized source errors with a capable Cloud through safelisted headers', async () => {
    updateServerInfo('https://cloud.example', {
      status: 'available', info: { enable_page_history: true, supported_error_schema_version: 1 },
    });
    i18next.language = 'fr_CA';
    const message = 'La discussion n’a pas pu lire les sources de l’espace de travail. Réessayez plus tard.';

    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Map(),
      json: async () => ({
        code: -5,
        message: "Chat couldn't read its workspace sources. Try again later.",
        user_error: { schema_version: 1, reason: 'CHAT_SOURCES_UNAVAILABLE', locale: 'fr', message },
      }),
    });

    await expect(new ChatRequest('workspace', 'chat').fetchAnswerStream(payload, jest.fn()))
      .rejects.toMatchObject({ code: -5, httpStatus: 503, message });
    const { headers } = jest.mocked(global.fetch).mock.calls[0][1] as { headers: Record<string, string> };

    expect(headers.Accept).toBe('application/x-ndjson; chat-progress=1, */*, application/json; appflowy-error-schema=1');
    expect(headers['Accept-Language']).toBe('fr-CA');
    expect(Object.keys(headers).map((name) => name.toLowerCase())).not.toContain('x-appflowy-error-schema');
  });

  it('shows the public error when the server rejects an answer before streaming', async () => {
    const message = 'Chat sources are temporarily unavailable. Try again.';

    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Map([['retry-after', '2'], ['x-request-id', 'answer-354']]),
      json: async () => ({
        code: -5,
        message: 'Internal evidence read diagnostic',
        user_error: { schema_version: 1, reason: 'SERVICE_BUSY', locale: 'en', message },
      }),
    });
    const onMessage = jest.fn();

    await expect(new ChatRequest('workspace', 'chat').fetchAnswerStream(payload, onMessage))
      .rejects.toMatchObject({ code: -5, httpStatus: 503, message, requestId: 'answer-354', retryAfterSecs: 2 });
    expect(onMessage).not.toHaveBeenCalled();
  });

  it('uses the HTTP error guidance when a proxy returns a non-JSON 503', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Map(),
      json: async () => {
        throw new SyntaxError('Unexpected proxy HTML');
      },
    });

    await expect(new ChatRequest('workspace', 'chat').fetchAnswerStream(payload, jest.fn()))
      .rejects.toMatchObject({
        code: 503,
        httpStatus: 503,
        sourceDomain: 'http',
        message: "AppFlowy isn't available right now. Try again later.",
      });
  });

  it('preserves a legacy action timeout when answer evidence retries are exhausted', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Map(),
      json: async () => ({ code: 1057, message: 'Page context is temporarily unavailable. Retry the question.' }),
    });

    await expect(new ChatRequest('workspace', 'chat').fetchAnswerStream(payload, jest.fn()))
      .rejects.toMatchObject({ code: 1057, httpStatus: 503, message: 'This action timed out.' });
    expect(jest.mocked(global.fetch).mock.calls[0][1]?.headers).toEqual(
      expect.objectContaining({ Accept: 'application/x-ndjson; chat-progress=1, */*' })
    );
  });

  it('aborts fetch before response headers arrive', async () => {
    global.fetch = jest.fn(
      (_url: string, options: RequestInit) =>
        new Promise((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true });
        })
    ) as jest.Mock;
    const controller = new AbortController();
    const pending = new ChatRequest('workspace', 'chat').fetchAnswerStream(
      payload,
      jest.fn(),
      undefined,
      controller.signal
    );

    expect(global.fetch).toHaveBeenCalledWith(
      'https://cloud.example/api/chat/workspace/chat/answer/stream',
      expect.objectContaining({ signal: controller.signal })
    );
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  function openStream() {
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const body = new NodeReadableStream<Uint8Array>({
      start(controller) {
        source = controller as unknown as typeof source;
      },
    });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => 'application/x-ndjson' },
      body,
    });

    return { body, source };
  }

  it.each([
    ['CHAT_WORKSPACE_SYNC_REQUIRED', 'Les droits d’accès de l’espace de travail ne sont pas synchronisés.', true],
    ['CHAT_SOURCES_UNAVAILABLE', 'Les sources sont temporairement indisponibles.', true],
    ['AI_UNAVAILABLE', 'L’IA est temporairement indisponible.', true],
    ['SERVICE_BUSY', 'Le service est occupé.', false],
  ] as const)('preserves the public reason %s after the first source-read event', async (reason, message, canRetry) => {
    const { source } = openStream();
    const onProgress = jest.fn();
    const { streamPromise } = await new ChatRequest('workspace', 'chat').fetchAnswerStream(payload, jest.fn(), onProgress);

    const frames = [
      { [StreamType.PROGRESS]: 'Reading pages for your question' },
      { code: -5, message: 'internal diagnostic', user_error: { schema_version: 1, reason, locale: 'fr', message } },
    ];

    source.enqueue(new TextEncoder().encode(frames.map(frame => JSON.stringify(frame)).join('\n') + '\n'));
    source.close();

    const error: unknown = await streamPromise.catch(cause => cause);

    expect(error).toMatchObject({ code: -5, user_error: { reason } });
    expect(onProgress).toHaveBeenCalledWith('Reading pages for your question');
    expect(userFriendlyErrorMessage(error, { locale: 'fr' })).toBe(message);
    expect(isRetryableAnswerFailure(error)).toBe(canRetry);
  });

  it('keeps the final partial answer when manually stopped during a pending read', async () => {
    const { source, body } = openStream();
    const onMessage = jest.fn();
    const { cancel, streamPromise } = await new ChatRequest('workspace', 'chat').fetchAnswerStream(payload, onMessage);

    source.enqueue(new TextEncoder().encode(JSON.stringify({ [StreamType.TEXT]: 'partial answer' })));
    await waitFor(() => expect(onMessage).toHaveBeenCalledWith('partial answer', [], false));
    cancel();
    await streamPromise;

    expect(onMessage).toHaveBeenLastCalledWith('partial answer', [], true);
    expect(body.locked).toBe(false);
  });

  it('ignores unknown progress payloads while streaming a legacy answer', async () => {
    const { source } = openStream();
    const onMessage = jest.fn();
    const onProgress = jest.fn();
    const { streamPromise } = await new ChatRequest('workspace', 'chat').fetchAnswerStream(payload, onMessage, onProgress);

    for (const frame of [{ '5': { future: 'field' } }, { '5': 'Reading pages for your question' }, { '1': 'Hello' }]) {
      source.enqueue(new TextEncoder().encode(JSON.stringify(frame) + '\n'));
    }
    source.close();
    await streamPromise;
    expect(onProgress.mock.calls).toEqual([['Reading pages for your question']]);
    expect(onMessage).toHaveBeenLastCalledWith('Hello', [], true);
  });

  it('skips a malformed part and keeps streaming the rest of the answer', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { source } = openStream();
    const onMessage = jest.fn();
    const { streamPromise } = await new ChatRequest('workspace', 'chat').fetchAnswerStream(payload, onMessage);
    const text = (value: string) => JSON.stringify({ [StreamType.TEXT]: value });

    source.enqueue(new TextEncoder().encode(`${text('Hello ')}\n{"1": broken}\n${text('there')}\n`));
    source.enqueue(new TextEncoder().encode(`${text('!')}\n`));
    source.close();
    await streamPromise;

    expect(onMessage).toHaveBeenLastCalledWith('Hello there!', [], true);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ code: 1054, message: 'Evidence changed', error: 'Evidence changed' }, 'Evidence changed'],
    [{ error: 'Invalid citation' }, 'Invalid citation'],
  ])('propagates terminal provider errors without finishing a partial reply', async (failure, message) => {
    const { source, body } = openStream();
    const onMessage = jest.fn();
    const { streamPromise } = await new ChatRequest('workspace', 'chat').fetchAnswerStream(payload, onMessage);

    source.enqueue(new TextEncoder().encode(JSON.stringify({ [StreamType.TEXT]: 'unverified' }) + '\n'));
    source.enqueue(new TextEncoder().encode(JSON.stringify(failure) + '\n'));
    source.close();

    await expect(streamPromise).rejects.toMatchObject({ message });
    expect(onMessage).toHaveBeenCalledWith('unverified', [], false);
    expect(onMessage).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), true);
    expect(body.locked).toBe(false);
  });

  it('allows cleanup to cancel an already errored body without an unhandled rejection', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { source, body } = openStream();
    const { cancel, streamPromise } = await new ChatRequest('workspace', 'chat').fetchAnswerStream(payload, jest.fn());

    // Aborting fetch errors its body before the provider invokes the cancel handle.
    source.error(new DOMException('Aborted', 'AbortError'));
    cancel();
    await streamPromise;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(body.locked).toBe(false);
  });
});
