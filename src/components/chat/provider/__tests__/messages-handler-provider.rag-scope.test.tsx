import { act, render } from '@testing-library/react';

import { captureTokenSession, saveGoTrueAuth } from '@/application/session/token';
import {
  MessagesHandlerProvider,
  useMessagesHandlerContext,
} from '@/components/chat/provider/messages-handler-provider';
import { AuthorType, MessageType } from '@/components/chat/types';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolvePromise: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });

  return { promise, resolve: resolvePromise };
}

const mockUpdateSettings = jest.fn();
const toastError = jest.fn();
const waitUntilReady = jest.fn<Promise<boolean>, []>();
const waitForPendingChatSettings = jest.fn<Promise<boolean>, []>();
const insertMessage = jest.fn();
const removeMessages = jest.fn<number[], [number[]]>(() => []);
const requestInstance = {
  submitQuestion: jest.fn().mockResolvedValue({
    message_id: 10,
    reply_message_id: 11,
    content: 'Question',
    author: { author_type: AuthorType.Human, author_uuid: 'user-id' },
  }),
  getCurrentView: jest.fn().mockResolvedValue(undefined),
};

jest.mock('@/application/sync-outbox', () => ({ purgeAllOutbox: jest.fn() }));
jest.mock('sonner', () => ({
  toast: { error: (...args: unknown[]) => toastError(...args) },
}));

jest.mock('@/components/chat/chat/context', () => ({
  useChatContext: () => ({
    chatId: 'chat-id',
    requestInstance,
    currentUser: { uuid: 'user-id' },
  }),
}));

jest.mock('@/components/chat/hooks/use-chat-settings-loader', () => ({
  useChatSettingsLoader: () => ({
    chatSettings: null,
    fetchChatSettings: jest.fn(),
    persistChatSettings: jest.fn(),
    waitForPendingChatSettings,
    updateChatSettings: mockUpdateSettings,
  }),
}));

jest.mock('@/components/chat/hooks/use-rag-scope-loader', () => ({
  useRagScopeLoader: () => ({
    state: { status: 'loading', parentView: null, scopedSettings: null },
    waitUntilReady,
    refresh: jest.fn(),
  }),
}));

jest.mock('@/components/chat/provider/message-animation-provider', () => ({
  useMessageAnimation: () => ({ registerAnimation: jest.fn() }),
}));

jest.mock('@/components/chat/provider/messages-provider', () => ({
  useChatMessagesContext: () => ({
    messageIds: [1],
    addMessages: jest.fn(),
    insertMessage,
    removeMessages,
    saveMessageContent: jest.fn(),
    getMessage: jest.fn(),
  }),
}));

jest.mock('@/components/chat/provider/prompt-modal-provider', () => ({
  usePromptModal: () => ({ currentPromptId: null }),
}));

jest.mock('@/components/chat/provider/response-format-provider', () => ({
  useResponseFormatContext: () => ({ setResponseFormatWithId: jest.fn() }),
}));

jest.mock('@/components/chat/provider/suggestions-provider', () => ({
  useSuggestionsContext: () => ({
    registerFetchSuggestions: jest.fn(),
    startFetchSuggestions: jest.fn(),
  }),
}));

let messagesContext: ReturnType<typeof useMessagesHandlerContext>;

function signIn(uuid: string) {
  saveGoTrueAuth(JSON.stringify({
    access_token: `token-${uuid}`, refresh_token: `refresh-${uuid}`, expires_at: 2000000000, user: { id: uuid },
  }));
  return captureTokenSession();
}

function ContextProbe() {
  messagesContext = useMessagesHandlerContext();
  return null;
}

describe('MessagesHandlerProvider RAG scope readiness', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    waitForPendingChatSettings.mockResolvedValue(true);
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  it('does not submit a question until scope validation succeeds', async () => {
    const readiness = deferred<boolean>();

    waitUntilReady.mockReturnValue(readiness.promise);
    render(
      <MessagesHandlerProvider>
        <ContextProbe />
      </MessagesHandlerProvider>
    );

    let submission!: Promise<boolean>;

    act(() => {
      submission = messagesContext.submitQuestion('Scoped question');
    });

    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
    expect(insertMessage).not.toHaveBeenCalled();

    await act(async () => {
      readiness.resolve(true);
      await submission;
    });

    expect(requestInstance.submitQuestion).toHaveBeenCalledWith({
      content: 'Scoped question',
      message_type: MessageType.User,
      prompt_id: undefined,
      model_name: undefined,
    });
  });

  it('sends a page starter as the user and adds both sides of its turn to the message list', async () => {
    const question = 'When will the harbor pilot launch?';
    const session = signIn('user-id');

    waitUntilReady.mockResolvedValue(true);
    const author = { author_type: AuthorType.Human, author_uuid: 'user-id', meta: { starter_page_context_id: 'page-abc' } };

    requestInstance.submitQuestion.mockResolvedValueOnce({ message_id: 10, reply_message_id: 11, content: question, author });
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);

    await act(async () => {
      await messagesContext.submitQuestion(question, { pageContextId: 'page-abc', session });
      jest.runOnlyPendingTimers();
    });

    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(1);
    expect(requestInstance.submitQuestion.mock.calls[0][0]).toMatchObject({
      content: question, message_type: MessageType.User, starter_page_context_id: 'page-abc',
    });
    expect(insertMessage).toHaveBeenCalledWith(expect.objectContaining({
      content: question, message_id: 10, author,
    }), 0);
    expect(insertMessage).toHaveBeenCalledWith(expect.objectContaining({
      message_id: 11, author: expect.objectContaining({ author_type: AuthorType.Assistant }),
    }), 0);
  });

  it.each(['user-id', 'another-reader'])('reconciles an accepted starter only for its active account (%s)', async (reader) => {
    const session = signIn('user-id');
    const posted = deferred<{ message_id: number; content: string; author: { author_type: AuthorType; author_uuid: string } }>();

    waitUntilReady.mockResolvedValue(true);
    requestInstance.submitQuestion.mockReturnValueOnce(posted.promise);
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    let sending!: Promise<boolean>;

    await act(async () => {
      sending = messagesContext.submitQuestion('Question', { pageContextId: 'page', session });
    });
    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(1);
    await act(async () => {
      localStorage.setItem('token', JSON.stringify({
        access_token: 'rotated', refresh_token: 'rotated-refresh', expires_at: 2000000000, user: { id: reader },
      }));
      window.dispatchEvent(new StorageEvent('storage', { key: 'token' }));
      posted.resolve({ message_id: 23, content: 'Question', author: { author_type: AuthorType.Human, author_uuid: 'user-id' } });
      await sending;
      jest.runOnlyPendingTimers();
    });
    const insertedIds = insertMessage.mock.calls.map(([message]) => message.message_id);

    expect(insertedIds.includes(23)).toBe(reader === 'user-id');
    expect(insertedIds.includes(-23)).toBe(reader === 'user-id');
  });

  it('drops a stale starter before posting when the signed-in reader changes during scope validation', async () => {
    const session = signIn('user-id');
    const ready = deferred<boolean>();

    waitUntilReady.mockReturnValue(ready.promise);
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    let send!: Promise<boolean>;

    act(() => {
      send = messagesContext.submitQuestion('Where is the transfer?', { pageContextId: 'page-abc', session });
    });
    await act(async () => {
      signIn('another-reader');
      ready.resolve(true);
      await send;
    });

    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
    expect(insertMessage).not.toHaveBeenCalled();
  });

  it('leaves no rejected starter in the transcript and allows the user to retry', async () => {
    const question = 'Which crew handles the transfer?';
    const options = { pageContextId: 'page-abc', session: signIn('user-id') };

    waitUntilReady.mockResolvedValue(true);
    requestInstance.submitQuestion.mockRejectedValueOnce(new Error('Could not verify the starter'));
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);

    await act(async () => {
      await expect(messagesContext.submitQuestion(question, options)).rejects.toBeDefined();
      jest.runOnlyPendingTimers();
    });

    // An implementation may wait for acceptance or roll back an optimistic bubble.
    const remaining = new Set(insertMessage.mock.calls.map(([msg]) => msg.message_id));

    for (const [ids] of removeMessages.mock.calls) {
      ids.forEach((id) => remaining.delete(id));
    }

    expect([...remaining]).toEqual([]);
    await act(async () => { await messagesContext.submitQuestion(question, options); });
    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(2);
  });

  it('retries a rejected initial prompt only after the reader asks', async () => {
    waitUntilReady.mockResolvedValue(true);
    requestInstance.submitQuestion.mockRejectedValueOnce(new Error('offline'));
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);

    await act(async () => { await messagesContext.submitInitialPrompt('Search question'); });
    expect(messagesContext.failedInitialPrompt).toBe('Search question');
    await act(async () => { await messagesContext.submitInitialPrompt('Search question'); });
    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(1);
    expect(mockUpdateSettings).not.toHaveBeenCalled();
    await act(async () => { await messagesContext.submitInitialPrompt('Search question', true); });
    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(2);
    expect(mockUpdateSettings).toHaveBeenCalledWith({ metadata: { initial_prompt_consumed: true } });
    expect(messagesContext.failedInitialPrompt).toBeNull();
    await act(async () => { await messagesContext.submitInitialPrompt('Search question', true); });
    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(2);
  });

  it('leaves an initial prompt unconsumed when its chat closes before posting', async () => {
    const ready = deferred<boolean>();

    waitUntilReady.mockReturnValue(ready.promise);
    const { unmount } = render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    let pending!: Promise<void>;

    act(() => { pending = messagesContext.submitInitialPrompt('Search question'); });
    unmount();
    await act(async () => { ready.resolve(true); await pending; });
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
    expect(mockUpdateSettings).not.toHaveBeenCalled();
  });

  it('blocks private scope resolution when an earlier saved picker change fails', async () => {
    waitUntilReady.mockResolvedValue(true);
    waitForPendingChatSettings.mockResolvedValue(false);
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    const flushPicker = jest.fn().mockResolvedValue(undefined);

    messagesContext.registerChatSettingsFlush(flushPicker);
    await expect(messagesContext.resolveSavedChatSettings()).rejects.toThrow('Unable to save');
    expect(flushPicker).toHaveBeenCalledTimes(1);
    expect(waitForPendingChatSettings).toHaveBeenCalledTimes(1);
  });

  it('fails closed when scope validation fails', async () => {
    waitUntilReady.mockResolvedValue(false);
    render(
      <MessagesHandlerProvider>
        <ContextProbe />
      </MessagesHandlerProvider>
    );

    await act(async () => {
      await expect(messagesContext.submitQuestion('Unsafe question')).rejects.toThrow(
        'Unable to validate the AI chat context'
      );
    });

    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
    expect(insertMessage).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith('Unable to validate the AI chat context');
  });

  it('flushes a pending source update before sending the question', async () => {
    const sourceWrite = deferred<void>();

    waitUntilReady.mockResolvedValue(true);
    render(
      <MessagesHandlerProvider>
        <ContextProbe />
      </MessagesHandlerProvider>
    );
    messagesContext.registerChatSettingsFlush(() => sourceWrite.promise);

    let submission!: Promise<boolean>;

    act(() => {
      submission = messagesContext.submitQuestion('Latest sources');
    });

    await act(async () => Promise.resolve());
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();

    await act(async () => {
      sourceWrite.resolve(undefined);
      await submission;
    });

    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(1);
  });

  it('fails closed when a pending settings write failed', async () => {
    waitUntilReady.mockResolvedValue(true);
    waitForPendingChatSettings.mockResolvedValue(false);
    render(
      <MessagesHandlerProvider>
        <ContextProbe />
      </MessagesHandlerProvider>
    );

    await act(async () => {
      await expect(messagesContext.submitQuestion('Unsaved sources')).rejects.toThrow(
        'Unable to save the AI chat context'
      );
    });

    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
    expect(insertMessage).not.toHaveBeenCalled();
  });

  it('rejects a concurrent question before it can share the readiness wait', async () => {
    const readiness = deferred<boolean>();

    waitUntilReady.mockReturnValue(readiness.promise);
    render(
      <MessagesHandlerProvider>
        <ContextProbe />
      </MessagesHandlerProvider>
    );

    let firstSubmission!: Promise<boolean>;

    act(() => {
      firstSubmission = messagesContext.submitQuestion('First question');
    });

    await act(async () => {
      await expect(messagesContext.submitQuestion('Duplicate question')).rejects.toThrow(
        'A question is already being sent'
      );
    });
    expect(waitUntilReady).toHaveBeenCalledTimes(1);

    await act(async () => {
      readiness.resolve(true);
      await firstSubmission;
    });

    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(1);
  });
});
