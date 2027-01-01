import { act, fireEvent, render, screen } from '@testing-library/react';
import { ReactNode, StrictMode } from 'react';

import { AssistantMessage } from '@/components/chat/components/chat-messages/assistant-message';
import { ERROR_CODE_NO_LIMIT } from '@/components/chat/lib/const';
import {
  MessagesHandlerProvider,
  useMessagesHandlerContext,
} from '@/components/chat/provider/messages-handler-provider';
import { AuthorType, OutputContent, OutputLayout, type ResponseFormat } from '@/components/chat/types';
import type { ChatMessageMetadata } from '@/components/chat/types/request';

const mockToastError = jest.fn();
const mockSaveMessageContent = jest.fn();
const mockSetResponseFormat = jest.fn();
const mockGetResponseFormat = jest.fn();
const mockStartFetchSuggestions = jest.fn();
const mockRemoveMessages = jest.fn(() => []);
const mockInsertMessage = jest.fn();
const mockTranslate = (key: string) => key;
const mockRequest = {
  getChatMessages: jest.fn(),
  fetchAnswerStream: jest.fn(),
  saveAnswer: jest.fn(),
};
let mockStarterPageId: string | undefined;
let mockChatId = 'chat-A';
let mockWorkspaceId = 'workspace-A';

jest.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => mockToastError(...args) } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockTranslate }) }));
jest.mock('@appflowyinc/editor', () => ({ EditorProvider: ({ children }: { children: ReactNode }) => children }));
jest.mock('@/components/app/app.hooks', () => ({ useIsOfficialHosted: () => false }));
jest.mock('@/components/chat/components/chat-messages/answer-md', () => ({
  AnswerMd: ({ mdContent }: { mdContent: string }) => <output data-testid='answer'>{mdContent}</output>,
}));
jest.mock('@/components/chat/components/chat-messages/message-actions', () => ({ MessageActions: () => null }));
jest.mock('@/components/chat/components/chat-messages/message-suggestions', () => ({ MessageSuggestions: () => null }));
jest.mock('@/components/chat/components/chat-messages/message-checkbox', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/components/chat/components/chat-messages/message-sources', () => ({
  useResolvedMessageSources: () => [],
  ResolvedMessageSources: () => null,
}));
jest.mock('@/components/chat/types', () => jest.requireActual('@/components/chat/types/request'));
jest.mock('@/components/chat/chat/context', () => ({
  useChatContext: () => ({ chatId: mockChatId, workspaceId: mockWorkspaceId, requestInstance: mockRequest, currentUser: { uuid: 'owner' } }),
}));
jest.mock('@/components/chat/hooks/use-chat-settings-loader', () => ({
  useChatSettingsLoader: () => ({ chatSettings: null }),
}));
jest.mock('@/components/chat/hooks/use-rag-scope-loader', () => ({
  useRagScopeLoader: () => ({ state: {}, waitUntilReady: jest.fn(), refresh: jest.fn() }),
}));
jest.mock('@/components/chat/provider/message-animation-provider', () => ({
  useMessageAnimation: () => ({ registerAnimation: jest.fn() }),
}));
jest.mock('@/components/chat/provider/messages-provider', () => ({
  useChatMessagesContext: () => ({
    messageIds: [11],
    getMessage: (id: number) => ({ reply_message_id: id === 10 ? 11 : 10, author: { meta: { starter_page_context_id: mockStarterPageId } } }),
    addMessages: jest.fn(),
    insertMessage: mockInsertMessage,
    removeMessages: mockRemoveMessages,
    saveMessageContent: mockSaveMessageContent,
  }),
}));
jest.mock('@/components/chat/provider/prompt-modal-provider', () => ({
  usePromptModal: () => ({ currentPromptId: null }),
}));
jest.mock('@/components/chat/provider/response-format-provider', () => ({
  useResponseFormatContext: () => ({ getMessageResponseFormat: mockGetResponseFormat, setResponseFormatWithId: mockSetResponseFormat }),
}));
jest.mock('@/components/chat/provider/suggestions-provider', () => ({
  useSuggestionsContext: () => ({
    registerFetchSuggestions: jest.fn(),
    startFetchSuggestions: mockStartFetchSuggestions,
    getMessageSuggestions: () => undefined,
  }),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

let messagesContext: ReturnType<typeof useMessagesHandlerContext>;

function Probe() {
  messagesContext = useMessagesHandlerContext();
  return null;
}

function renderHandler() {
  return render(
    <MessagesHandlerProvider>
      <Probe />
    </MessagesHandlerProvider>
  );
}

function createStream(pendingHandle = false) {
  const completion = deferred<void>();
  const handle = { cancel: jest.fn(), streamPromise: completion.promise };
  const response = deferred<typeof handle>();
  let emit!: (content: string, metadata: ChatMessageMetadata[], done?: boolean) => void;
  let progress!: (step: string) => void;

  mockRequest.fetchAnswerStream.mockImplementationOnce((_payload, onMessage, onProgress) => {
    emit = onMessage;
    progress = onProgress;
    return response.promise;
  });
  if (!pendingHandle) response.resolve(handle);

  return {
    handle,
    completion,
    response,
    emit: (content: string, metadata: ChatMessageMetadata[] = [], done = false) => emit(content, metadata, done),
    progress: (step: string) => progress(step),
  };
}

async function startStream(onMessage = jest.fn(), onProgress = jest.fn(), format?: ResponseFormat) {
  let pending!: Promise<void>;

  await act(async () => {
    pending = messagesContext.fetchAnswerStream(10, format, onMessage, onProgress);
    await Promise.resolve();
  });
  return { pending, onMessage, onProgress };
}

describe('MessagesHandlerProvider answer stream ownership', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetResponseFormat.mockReset();
    mockStarterPageId = undefined;
    mockChatId = 'chat-A';
    mockWorkspaceId = 'workspace-A';
    mockRequest.saveAnswer.mockResolvedValue({ message_id: 11 });
    mockStartFetchSuggestions.mockResolvedValue(undefined);
  });

  const unanswered = { message_id: 11, author: { author_type: AuthorType.Human, author_uuid: 'owner' } };

  it.each([
    ['an older page', { before: 20 }, unanswered],
    ['another reader’s question', { limit: 20 }, { ...unanswered, author: { author_type: AuthorType.Human, author_uuid: 'guest' } }],
    ['a question that already has a reply', { limit: 20 }, { ...unanswered, reply_message_id: 12 }],
    ['an assistant reply', { limit: 20 }, { ...unanswered, author: { author_type: AuthorType.AI, author_uuid: 'owner' } }],
  ] as const)('offers no history retry for %s', async (_name, params, head) => {
    mockRequest.getChatMessages.mockResolvedValueOnce({ messages: [head] });
    renderHandler();
    await act(async () => { await messagesContext.fetchMessages(params); });
    expect(messagesContext.resumableQuestionId).toBeUndefined();
    await act(async () => { await messagesContext.resumeUnansweredQuestion(); });
    expect(mockRequest.getChatMessages).toHaveBeenCalledTimes(1);
    expect(mockInsertMessage).not.toHaveBeenCalled();
  });

  it('rechecks the latest saved turn once when its owner double-clicks Retry', async () => {
    const verifying = deferred<{ messages: typeof unanswered[] }>();

    mockRequest.getChatMessages.mockResolvedValueOnce({ messages: [unanswered] }).mockReturnValueOnce(verifying.promise);
    renderHandler();
    await act(async () => { await messagesContext.fetchMessages({ limit: 20 }); });
    expect(messagesContext.resumableQuestionId).toBe(11);
    await act(async () => {
      const first = messagesContext.resumeUnansweredQuestion();

      await messagesContext.resumeUnansweredQuestion();
      verifying.resolve({ messages: [unanswered] });
      await first;
    });
    expect(mockRequest.getChatMessages).toHaveBeenCalledTimes(2);
    expect(mockInsertMessage).toHaveBeenCalledTimes(1);
    expect(mockInsertMessage).toHaveBeenCalledWith(expect.objectContaining({
      message_id: -11, reply_message_id: 11, author: expect.objectContaining({ author_type: AuthorType.Assistant }),
    }), 0);
    expect(messagesContext.resumableQuestionId).toBeUndefined();
  });

  it('leaves a reply saved by another browser intact when the owner clicks Retry', async () => {
    mockRequest.getChatMessages.mockResolvedValueOnce({ messages: [unanswered] }).mockResolvedValueOnce({
      messages: [{ message_id: 12, author: { author_type: AuthorType.AI } }, { ...unanswered, reply_message_id: 12 }],
    });
    renderHandler();
    await act(async () => { await messagesContext.fetchMessages({ limit: 20 }); });
    await act(async () => { await messagesContext.resumeUnansweredQuestion(); });
    expect(mockRequest.fetchAnswerStream).not.toHaveBeenCalled();
    expect(mockInsertMessage).toHaveBeenCalledWith(expect.objectContaining({ message_id: 11, reply_message_id: 12 }), 0);
    expect(mockInsertMessage).toHaveBeenCalledWith(expect.objectContaining({ message_id: 12 }), 0);
    expect(mockInsertMessage).not.toHaveBeenCalledWith(expect.objectContaining({ message_id: -11 }), 0);
    expect(messagesContext.resumableQuestionId).toBeUndefined();
  });

  it.each([
    [undefined, undefined, OutputLayout.Flex],
    [OutputLayout.SimpleTable, undefined, OutputLayout.SimpleTable],
    [OutputLayout.NumberedList, OutputLayout.BulletList, OutputLayout.NumberedList],
  ])('keeps the question layout %s when the composer layout is %s', async (saved, composer, expected) => {
    const stream = createStream();
    const format = (layout?: OutputLayout) => layout === undefined ? undefined : { output_layout: layout, output_content: OutputContent.TEXT };

    mockGetResponseFormat.mockReturnValue(format(saved));
    renderHandler();
    const { pending } = await startStream(undefined, undefined, format(composer));

    expect(mockRequest.fetchAnswerStream.mock.calls[0][0].format).toEqual(format(expected));
    await act(async () => {
      stream.completion.resolve(undefined);
      await pending;
    });
  });

  it('streams a saved starter as text even if the format changed after posting', async () => {
    mockStarterPageId = 'page-A';
    const stream = createStream();

    renderHandler();
    const format = { output_layout: OutputLayout.BulletList, output_content: OutputContent.IMAGE };
    const { pending } = await startStream(undefined, undefined, format);

    expect(mockSetResponseFormat).toHaveBeenCalledWith(10, { ...format, output_content: OutputContent.TEXT });
    expect(mockRequest.fetchAnswerStream.mock.calls[0][0].format.output_content).toBe(OutputContent.TEXT);
    await act(async () => {
      stream.completion.resolve(undefined);
      await pending;
    });
  });

  it('cancels on unmount and ignores late chunks, progress and completion', async () => {
    const stream = createStream();
    const view = renderHandler();
    const { pending, onMessage, onProgress } = await startStream();

    view.unmount();
    expect(stream.handle.cancel).toHaveBeenCalledTimes(1);
    await act(async () => {
      stream.emit('late chunk');
      stream.progress('late progress');
      stream.emit('late answer', [], true);
      stream.completion.resolve(undefined);
      await pending;
    });

    expect(onMessage).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
    expect(mockRequest.saveAnswer).not.toHaveBeenCalled();
    expect(mockStartFetchSuggestions).not.toHaveBeenCalled();
  });

  it('cancels a handle that arrives after unmount without waiting for its stream', async () => {
    const stream = createStream(true);
    const view = renderHandler();
    const { pending } = await startStream();

    view.unmount();
    await act(async () => {
      stream.response.resolve(stream.handle);
      await pending;
    });

    expect(stream.handle.cancel).toHaveBeenCalledTimes(1);
    stream.emit('late answer', [], true);
    expect(mockRequest.saveAnswer).not.toHaveBeenCalled();
    stream.completion.reject(new Error('cancelled transport'));
    await act(async () => undefined);
  });

  it('aborts the transport on unmount while response headers are still pending', async () => {
    const stream = createStream(true);
    const view = renderHandler();
    const { pending } = await startStream();
    const signal = mockRequest.fetchAnswerStream.mock.calls[0][3] as AbortSignal | undefined;

    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
    view.unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      stream.response.reject(new DOMException('Aborted', 'AbortError'));
      await pending;
    });

    expect(mockToastError).not.toHaveBeenCalled();
    expect(mockRequest.saveAnswer).not.toHaveBeenCalled();
  });

  it.each(['chat', 'workspace'])('invalidates the old stream after a %s change', async (identity) => {
    const stream = createStream();
    const view = renderHandler();
    const { pending, onMessage } = await startStream();
    const signal = mockRequest.fetchAnswerStream.mock.calls[0][3] as AbortSignal;

    if (identity === 'chat') mockChatId = 'chat-B';
    else mockWorkspaceId = 'workspace-B';
    view.rerender(
      <MessagesHandlerProvider>
        <Probe />
      </MessagesHandlerProvider>
    );
    await act(async () => {
      stream.emit('old response', [], true);
      stream.completion.reject(new Error('obsolete transport failure'));
      await pending;
    });

    expect(stream.handle.cancel).toHaveBeenCalledTimes(1);
    expect(signal.aborted).toBe(true);
    expect(onMessage).not.toHaveBeenCalled();
    expect(mockRequest.saveAnswer).not.toHaveBeenCalled();
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('does not apply a pending save or start suggestions after teardown', async () => {
    const stream = createStream();
    const saved = deferred<{ message_id: number }>();

    mockRequest.saveAnswer.mockReturnValue(saved.promise);
    const view = renderHandler();
    const { pending } = await startStream();

    await act(async () => stream.emit('complete answer', [], true));
    expect(mockRequest.saveAnswer).toHaveBeenCalledTimes(1);
    view.unmount();
    await act(async () => {
      saved.resolve({ message_id: 11 });
      stream.completion.resolve(undefined);
      await pending;
    });

    expect(mockSaveMessageContent).not.toHaveBeenCalled();
    expect(mockStartFetchSuggestions).not.toHaveBeenCalled();
  });

  it('uses the saved reply ID and preserves metadata and follow-up suggestions', async () => {
    mockRequest.saveAnswer.mockResolvedValue({ message_id: 37 });
    const stream = createStream();
    const view = renderHandler();
    const format = { output_content: OutputContent.TEXT, output_layout: OutputLayout.BulletList };
    const { pending, onMessage, onProgress } = await startStream(jest.fn(), jest.fn(), format);
    const metadata = [{ id: 'source', name: 'Source', source: 'document' }];

    await act(async () => {
      stream.progress('Searching');
      stream.emit('answer chunk');
      stream.emit('complete answer', metadata, true);
      stream.completion.resolve(undefined);
      await pending;
    });
    await act(async () => undefined);

    expect(onProgress).toHaveBeenCalledWith('Searching');
    expect(onMessage).toHaveBeenCalledWith('answer chunk', false);
    expect(mockRequest.saveAnswer).toHaveBeenCalledWith({
      question_message_id: 10,
      content: 'complete answer',
      metadata,
    });
    expect(mockSetResponseFormat).toHaveBeenCalledWith(10, format);
    expect(mockSaveMessageContent).toHaveBeenCalledWith(11, 'complete answer', metadata, 37);
    expect(mockStartFetchSuggestions).toHaveBeenCalledWith(10, expect.any(Function));
    const isCurrent = mockStartFetchSuggestions.mock.calls[0][1];

    expect(isCurrent()).toBe(true);
    expect(messagesContext.answerApplying).toBe(false);
    view.unmount();
    expect(isCurrent()).toBe(false);
    expect(stream.handle.cancel).not.toHaveBeenCalled();
  });

  it('preserves manual stop and persistence of a final partial answer', async () => {
    const stream = createStream();

    renderHandler();
    const { pending } = await startStream();

    await act(async () => messagesContext.cancelAnswerStream());
    expect(stream.handle.cancel).toHaveBeenCalledTimes(1);
    await act(async () => {
      stream.emit('partial answer', [], true);
      stream.completion.resolve(undefined);
      await pending;
    });
    expect(mockRequest.saveAnswer).toHaveBeenCalledWith({ question_message_id: 10, content: 'partial answer' });
  });

  it('keeps AI unavailability visible and retries only the saved question on request', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      mockRequest.fetchAnswerStream.mockRejectedValueOnce({ code: 1032, message: 'internal detail' });

      render(
        <MessagesHandlerProvider>
          <Probe />
          <AssistantMessage id={11} isHovered={false} />
        </MessagesHandlerProvider>
      );

      const retry = await screen.findByRole('button', { name: 'chat.retry' });

      expect(screen.getByRole('status').textContent).not.toContain('internal detail');
      expect(mockToastError).not.toHaveBeenCalled();
      expect(mockRemoveMessages).not.toHaveBeenCalled();
      expect(mockRequest.saveAnswer).not.toHaveBeenCalled();
      expect(mockRequest.fetchAnswerStream).toHaveBeenCalledTimes(1);
      expect(messagesContext.answerApplying).toBe(false);

      const next = createStream();

      await act(async () => { fireEvent.click(retry); });
      expect(mockRequest.fetchAnswerStream.mock.calls.map(([payload]) => payload.question_id)).toEqual([10, 10]);
      await act(async () => {
        next.emit('Recovered', [], true);
        next.completion.resolve(undefined);
      });
      expect(screen.queryByRole('button', { name: 'chat.retry' })).toBeNull();
      expect(screen.getByTestId('answer').textContent).toBe('Recovered');
      expect(mockRequest.saveAnswer).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
  });

  it('preserves current request limit errors for the assistant message to display', async () => {
    const error = { code: ERROR_CODE_NO_LIMIT, message: 'Response limit reached' };

    mockRequest.fetchAnswerStream.mockRejectedValueOnce(error);
    renderHandler();
    await act(async () => {
      await expect(messagesContext.fetchAnswerStream(10)).rejects.toBe(error);
    });

    expect(mockToastError).toHaveBeenCalledWith(error.message);
    expect(mockRemoveMessages).not.toHaveBeenCalled();
    expect(messagesContext.answerApplying).toBe(false);
  });

  it('preserves a typed source failure inline without saving partial output or repeating it as a toast', async () => {
    const stream = createStream();
    const message = "Chat couldn't read its workspace sources. Try again later.";
    const failure = Object.assign(new Error(message), {
      code: -5, user_error: { schema_version: 1, reason: 'CHAT_SOURCES_UNAVAILABLE', locale: 'en', message },
    });

    renderHandler();
    const { pending } = await startStream();

    await act(async () => {
      stream.emit('Partial answer', [], false);
      stream.completion.reject(failure);
      await expect(pending).rejects.toBe(failure);
    });

    expect(mockRequest.saveAnswer).not.toHaveBeenCalled();
    expect(mockRemoveMessages).not.toHaveBeenCalled();
    expect(mockToastError).not.toHaveBeenCalled();
    expect(messagesContext.answerApplying).toBe(false);
  });

  it('honors manual stop before the cancellation handle is available', async () => {
    const stream = createStream(true);

    renderHandler();
    const { pending } = await startStream();

    await act(async () => messagesContext.cancelAnswerStream());
    await act(async () => {
      stream.response.resolve(stream.handle);
    });
    expect(stream.handle.cancel).toHaveBeenCalledTimes(1);
    await act(async () => {
      stream.emit('partial answer', [], true);
      stream.completion.resolve(undefined);
      await pending;
    });
  });

  it('keeps a replacement stream active when an obsolete request finishes', async () => {
    const first = createStream(true);

    renderHandler();
    const old = await startStream();
    const second = createStream();
    const current = await startStream();

    await act(async () => {
      first.response.resolve(first.handle);
    });
    first.emit('obsolete answer', [], true);
    first.completion.resolve(undefined);
    await act(async () => old.pending);
    expect(first.handle.cancel).toHaveBeenCalledTimes(1);
    expect(old.onMessage).not.toHaveBeenCalled();
    expect(messagesContext.answerApplying).toBe(true);
    expect(second.handle.cancel).not.toHaveBeenCalled();
    await act(async () => {
      second.emit('replacement answer', [], true);
      second.completion.resolve(undefined);
      await current.pending;
    });
    expect(mockRequest.saveAnswer).toHaveBeenCalledTimes(1);
    expect(mockRequest.saveAnswer).toHaveBeenCalledWith({ question_message_id: 10, content: 'replacement answer' });
  });

  it('replaces the cancelled StrictMode request once and persists the actual assistant answer', async () => {
    const first = createStream();
    const second = createStream();
    const content = (isHovered: boolean) => (
      <StrictMode>
        <MessagesHandlerProvider>
          <Probe />
          <AssistantMessage id={11} isHovered={isHovered} />
        </MessagesHandlerProvider>
      </StrictMode>
    );
    const view = render(content(false));

    await act(async () => undefined);
    expect(mockRequest.fetchAnswerStream).toHaveBeenCalledTimes(2);
    expect(first.handle.cancel).toHaveBeenCalledTimes(1);
    expect(second.handle.cancel).not.toHaveBeenCalled();
    view.rerender(content(true));
    expect(mockRequest.fetchAnswerStream).toHaveBeenCalledTimes(2);

    await act(async () => second.emit('current'));
    expect(screen.getByTestId('answer').textContent).toBe('current');
    expect(mockRequest.saveAnswer).not.toHaveBeenCalled();

    await act(async () => {
      first.emit('obsolete replay answer', [], true);
      first.completion.resolve(undefined);
      second.emit('current answer', [], true);
      second.completion.resolve(undefined);
    });
    await act(async () => undefined);

    expect(screen.getByTestId('answer').textContent).toBe('current answer');
    expect(mockRequest.saveAnswer).toHaveBeenCalledTimes(1);
    expect(mockRequest.saveAnswer).toHaveBeenCalledWith({ question_message_id: 10, content: 'current answer' });
  });

  it('cancels when the assistant unmounts while its provider remains mounted', async () => {
    const stream = createStream();
    const content = (showAssistant: boolean) => (
      <MessagesHandlerProvider>
        <Probe />
        {showAssistant && <AssistantMessage id={11} isHovered={false} />}
      </MessagesHandlerProvider>
    );
    const view = render(content(true));

    await act(async () => undefined);
    view.rerender(content(false));
    expect(stream.handle.cancel).toHaveBeenCalledTimes(1);
    expect(messagesContext.answerApplying).toBe(false);
    await act(async () => {
      stream.emit('obsolete answer', [], true);
      stream.completion.resolve(undefined);
    });
    expect(mockRequest.saveAnswer).not.toHaveBeenCalled();
  });

  it('does not restart an actual assistant after manual stop or later rerenders', async () => {
    const stream = createStream();
    const content = (isHovered: boolean) => (
      <MessagesHandlerProvider>
        <Probe />
        <AssistantMessage id={11} isHovered={isHovered} />
      </MessagesHandlerProvider>
    );
    const view = render(content(false));

    await act(async () => undefined);
    await act(async () => {
      stream.progress('Searching the web');
      stream.emit('partial answer');
    });
    expect(screen.getByRole('log').textContent).toContain('Searching the web');
    await act(async () => messagesContext.cancelAnswerStream());
    expect(screen.queryByRole('log')).toBeNull();
    expect(screen.getByTestId('answer').textContent).toBe('partial answer');
    await act(async () => {
      stream.progress('Fetching web page');
      stream.emit('partial answer', [], true);
      stream.completion.resolve(undefined);
    });
    view.rerender(content(true));
    await act(async () => undefined);

    expect(mockRequest.fetchAnswerStream).toHaveBeenCalledTimes(1);
    expect(stream.handle.cancel).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('answer').textContent).toBe('partial answer');
    expect(mockRequest.saveAnswer).toHaveBeenCalledWith({ question_message_id: 10, content: 'partial answer' });
  });

  it('hides pending activity immediately when stopped before the response headers arrive', async () => {
    const stream = createStream(true);

    render(<MessagesHandlerProvider><Probe /><AssistantMessage id={11} isHovered={false} /></MessagesHandlerProvider>);
    await act(async () => undefined);
    expect(screen.getByRole('log')).toBeTruthy();
    await act(async () => messagesContext.cancelAnswerStream());
    expect(screen.queryByRole('log')).toBeNull();

    await act(async () => stream.response.resolve(stream.handle));
    expect(stream.handle.cancel).toHaveBeenCalledTimes(1);
    await act(async () => {
      stream.emit('', [], true);
      stream.completion.resolve(undefined);
    });
    expect(screen.queryByRole('log')).toBeNull();
    expect(mockRequest.saveAnswer).not.toHaveBeenCalled();
  });

  it('disposes a completing assistant before a pending save applies to its provider', async () => {
    const stream = createStream();
    const saved = deferred<{ message_id: number }>();

    mockRequest.saveAnswer.mockReturnValue(saved.promise);
    const content = (showAssistant: boolean) => (
      <MessagesHandlerProvider>
        <Probe />
        {showAssistant && <AssistantMessage id={11} isHovered={false} />}
      </MessagesHandlerProvider>
    );
    const view = render(content(true));

    await act(async () => undefined);
    await act(async () => stream.progress('Searching the web'));
    expect(screen.getByRole('log')).toBeTruthy();
    await act(async () => {
      stream.emit('complete answer', [], true);
      stream.completion.resolve(undefined);
    });
    expect(screen.queryByRole('log')).toBeNull();
    expect(screen.queryByText('Searching the web')).toBeNull();
    view.rerender(content(false));
    expect(messagesContext.answerApplying).toBe(false);
    expect(stream.handle.cancel).not.toHaveBeenCalled();
    await act(async () => saved.resolve({ message_id: 11 }));

    expect(mockSaveMessageContent).not.toHaveBeenCalled();
    expect(mockStartFetchSuggestions).not.toHaveBeenCalled();
  });
});
