import { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { TextDecoder, TextEncoder } from 'node:util';

import { waitFor } from '@testing-library/react';

import { OutputContent, OutputLayout, StreamType } from '@/components/chat/types/request';

import { ChatRequest } from '../chat-request';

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
  const payload = {
    question_id: 10,
    format: { output_layout: OutputLayout.Paragraph, output_content: OutputContent.TEXT },
  };

  beforeAll(() => {
    global.TextDecoder = TextDecoder as typeof global.TextDecoder;
  });
  afterAll(() => {
    global.TextDecoder = originalDecoder;
  });
  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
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
