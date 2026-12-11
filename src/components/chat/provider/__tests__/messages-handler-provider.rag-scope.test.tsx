import { act, fireEvent, render, screen } from '@testing-library/react';

import { captureTokenSession, saveGoTrueAuth } from '@/application/session/token';
import { SourceReferenceMessage } from '@/components/chat/components/chat-messages/source-reference-message';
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
const workspaceId = '11111111-1111-4111-8111-111111111111';
const outsideId = '22222222-2222-4222-8222-222222222222';
const reference = { view_id: outsideId, title: 'Dispatch schedule' };
const linkedQuestion = `Summarize ${window.location.origin}/app/${workspaceId}/${outsideId}`;
const fetchChatSettings = jest.fn();
const readCurrentSettings = jest.fn();
const requestInstance = {
  resolveSourceReferences: jest.fn(),
  submitQuestion: jest.fn().mockResolvedValue({
    message_id: 10,
    reply_message_id: 11,
    content: 'Question',
    author: { author_type: AuthorType.Human, author_uuid: 'user-id' },
  }),
  getCurrentView: jest.fn().mockResolvedValue(undefined),
};

jest.mock('@/application/sync-outbox', () => ({ purgeAllOutbox: jest.fn() }));
jest.mock('react-i18next', () => ({ ...jest.requireActual('react-i18next'), useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('sonner', () => ({
  toast: { error: (...args: unknown[]) => toastError(...args) },
}));

jest.mock('@/components/chat/chat/context', () => ({
  useChatContext: () => ({
    chatId: 'chat-id',
    workspaceId,
    requestInstance,
    currentUser: { uuid: 'user-id' },
  }),
}));

jest.mock('@/components/chat/hooks/use-chat-settings-loader', () => ({
  useChatSettingsLoader: () => ({
    chatSettings: null,
    readCurrentSettings,
    fetchChatSettings,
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
  useResponseFormatContext: () => ({ getMessageResponseFormat: () => undefined, setResponseFormatWithId: jest.fn() }),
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
  return messagesContext.sourceChoice && <SourceReferenceMessage {...messagesContext.sourceChoice} />;
}

describe('MessagesHandlerProvider RAG scope readiness', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    readCurrentSettings.mockReturnValue(null);
    requestInstance.resolveSourceReferences.mockReset();
    jest.useFakeTimers();
    waitForPendingChatSettings.mockResolvedValue(true);
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  async function openSourceConfirmation(references = [reference]) {
    readCurrentSettings.mockReturnValue({ source_mode: 'selected', rag_ids: ['inside'] });
    requestInstance.resolveSourceReferences.mockResolvedValueOnce({ references });
    waitUntilReady.mockResolvedValue(true);
    const ui = render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    let submission!: Promise<boolean>;

    await act(async () => { submission = messagesContext.submitQuestion(linkedQuestion); });
    const sourceLink = screen.getByRole('link', { name: reference.title });

    expect(messagesContext.sourceChoice?.message).toBe(linkedQuestion);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sourceLink.getAttribute('href')).toBe(`/app/${workspaceId}/${outsideId}`);
    expect(sourceLink.getAttribute('target')).toBe('_blank');
    expect(sourceLink.getAttribute('rel')).toContain('noopener');
    expect(insertMessage).not.toHaveBeenCalled();
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
    expect(requestInstance.resolveSourceReferences).toHaveBeenCalledWith({ view_ids: [outsideId], confirm: false }, expect.any(AbortSignal));
    return { ui, submission };
  }

  it.each(['add', 'keep'] as const)('lets a sender %s the wiki suggestion for a plain question', async (choice) => {
    const question = 'Which inspections are due to be completed at North Pier?';

    readCurrentSettings.mockReturnValue({ source_mode: 'selected', rag_ids: ['inside'] });
    waitUntilReady.mockResolvedValue(true);
    requestInstance.resolveSourceReferences.mockResolvedValueOnce({ references: [reference] }).mockResolvedValueOnce({ references: [] });
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    let submission!: Promise<boolean>;

    await act(async () => { submission = messagesContext.submitQuestion(question); });
    expect(screen.getByRole('group', { name: 'chat.sourceReferences.suggestedTitle' })).toBeTruthy();
    expect(requestInstance.resolveSourceReferences).toHaveBeenCalledWith(
      { view_ids: [], confirm: false, question }, expect.any(AbortSignal)
    );
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByText(`chat.sourceReferences.${choice}`));
      expect(await submission).toBe(true);
    });
    if (choice === 'add') {
      expect(requestInstance.resolveSourceReferences).toHaveBeenLastCalledWith(
        { view_ids: [outsideId], confirm: true, discovery_question: question }, expect.any(AbortSignal)
      );
    } else {
      expect(requestInstance.resolveSourceReferences).toHaveBeenCalledTimes(1);
    }

    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(1);
    expect(requestInstance.submitQuestion).toHaveBeenCalledWith(expect.objectContaining({ content: question }));
  });

  it('keeps an alias question unsent if its original link disappears before approval', async () => {
    const question = 'What is the current status of Harbor rollout?';

    readCurrentSettings.mockReturnValue({ source_mode: 'selected', rag_ids: ['inside'] });
    waitUntilReady.mockResolvedValue(true);
    requestInstance.resolveSourceReferences.mockResolvedValueOnce({ references: [reference] })
      .mockRejectedValueOnce({ code: 1054, message: 'Source changed' });
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    let submission!: Promise<boolean>;

    await act(async () => { submission = messagesContext.submitQuestion(question); });
    await act(async () => {
      fireEvent.click(screen.getByText('chat.sourceReferences.add'));
      await expect(submission).rejects.toThrow('chat.sourceReferences.retry');
    });
    expect(requestInstance.resolveSourceReferences).toHaveBeenCalledTimes(2);
    expect(requestInstance.resolveSourceReferences).toHaveBeenLastCalledWith(
      { view_ids: [outsideId], confirm: true, discovery_question: question }, expect.any(AbortSignal)
    );
    expect(fetchChatSettings).not.toHaveBeenCalled();
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
  });

  it.each([
    { source_mode: 'workspace', rag_ids: [] },
    { source_mode: 'none', rag_ids: [] },
    { source_mode: 'inherited_parent', rag_ids: [] },
    { source_mode: 'selected', rag_ids: [] },
    { rag_ids: ['old-client-source'] },
  ])('skips wiki discovery with saved settings %j', async (scope) => {
    readCurrentSettings.mockReturnValue(scope);
    waitUntilReady.mockResolvedValue(true);
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    await act(async () => { expect(await messagesContext.submitQuestion('What is due?')).toBe(true); });
    expect(requestInstance.resolveSourceReferences).not.toHaveBeenCalled();
  });

  it('sends a normal selected-scope question when the wiki finds no outside page', async () => {
    readCurrentSettings.mockReturnValue({ source_mode: 'selected', rag_ids: ['inside'] });
    waitUntilReady.mockResolvedValue(true);
    requestInstance.resolveSourceReferences.mockResolvedValueOnce({ references: [] });
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    await act(async () => { expect(await messagesContext.submitQuestion('What is due?')).toBe(true); });
    expect(requestInstance.resolveSourceReferences).toHaveBeenCalledTimes(1);
    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(1);
    expect(messagesContext.sourceChoice).toBeNull();
  });

  it('still sends the entire question when it exceeds the wiki query byte limit', async () => {
    const question = '港'.repeat(1366);

    readCurrentSettings.mockReturnValue({ source_mode: 'selected', rag_ids: ['inside'] });
    waitUntilReady.mockResolvedValue(true);
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    await act(async () => { expect(await messagesContext.submitQuestion(question)).toBe(true); });
    expect(requestInstance.resolveSourceReferences).not.toHaveBeenCalled();
    expect(requestInstance.submitQuestion).toHaveBeenCalledWith(expect.objectContaining({ content: question }));
  });

  it('skips wiki discovery for a verified starter or an external URL in a selected chat', async () => {
    const session = signIn('user-id');

    readCurrentSettings.mockReturnValue({ source_mode: 'selected', rag_ids: ['inside'] });
    waitUntilReady.mockResolvedValue(true);
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    await act(async () => {
      await messagesContext.submitQuestion('Which action is overdue?', { pageContextId: 'inside', session });
      await messagesContext.submitQuestion('Consult https://other.example/dispatch');
    });
    expect(requestInstance.resolveSourceReferences).not.toHaveBeenCalled();
    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(2);
  });

  it('adds the confirmed sources before saving the original shared question exactly once', async () => {
    const { submission } = await openSourceConfirmation();
    const write = deferred<unknown>();
    const refresh = deferred<unknown>();

    requestInstance.resolveSourceReferences.mockReturnValueOnce(write.promise);
    fetchChatSettings.mockReturnValueOnce(refresh.promise);
    await act(async () => { fireEvent.click(screen.getByText('chat.sourceReferences.add')); });
    expect(requestInstance.resolveSourceReferences).toHaveBeenLastCalledWith({ view_ids: [outsideId], confirm: true }, expect.any(AbortSignal));
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
    expect(messagesContext.sourceChoice?.busy).toBe(true);
    await act(async () => { write.resolve({ references: [] }); });
    expect(messagesContext.sourceChoice?.busy).toBe(true);
    expect(screen.getByRole('button', { name: 'chat.sourceReferences.add' }).hasAttribute('disabled')).toBe(true);
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
    await act(async () => { refresh.resolve({}); expect(await submission).toBe(true); });
    expect(messagesContext.sourceChoice).toBeNull();
    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(1);
    expect(requestInstance.submitQuestion).toHaveBeenCalledWith(expect.objectContaining({ content: linkedQuestion }));
    expect(fetchChatSettings).toHaveBeenCalledTimes(1);
  });

  it.each(['keep', 'edit'] as const)('handles the %s choice for unsupported source controls locally', async (action) => {
    const fallback = '<button>Open a suggested page</button>';

    readCurrentSettings.mockReturnValue({ source_mode: 'selected', rag_ids: ['inside'] });
    waitUntilReady.mockResolvedValue(true);
    requestInstance.resolveSourceReferences.mockResolvedValueOnce({ references: [], fallbackText: fallback });
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    let submission!: Promise<boolean>;

    await act(async () => { submission = messagesContext.submitQuestion(linkedQuestion); });
    expect(screen.getByText(fallback).textContent).toBe(fallback);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button', { name: 'chat.sourceReferences.add' })).toBeNull();
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
    await act(async () => {
      const button = screen.getByRole('button', { name: `chat.sourceReferences.${action}` });

      fireEvent.click(button);
      fireEvent.click(button);
      expect(await submission).toBe(action === 'keep');
    });
    expect(requestInstance.resolveSourceReferences).toHaveBeenCalledTimes(1);
    expect(fetchChatSettings).not.toHaveBeenCalled();
    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(action === 'keep' ? 1 : 0);
    if (action === 'keep') expect(requestInstance.submitQuestion).toHaveBeenCalledWith(expect.objectContaining({ content: linkedQuestion }));
  });

  it('sends using the current sources when the sender declines to add a page', async () => {
    const { submission } = await openSourceConfirmation();

    await act(async () => { fireEvent.click(screen.getByText('chat.sourceReferences.keep')); await submission; });
    expect(requestInstance.resolveSourceReferences).toHaveBeenCalledTimes(1);
    expect(requestInstance.submitQuestion).toHaveBeenCalledWith(expect.objectContaining({ content: linkedQuestion }));
  });

  it('tells the sender when the question joins the chat, before the server has saved it', async () => {
    const saved = deferred<unknown>();
    const onShown = jest.fn();

    readCurrentSettings.mockReturnValue({ source_mode: 'selected', rag_ids: ['inside'] });
    waitUntilReady.mockResolvedValue(true);
    requestInstance.resolveSourceReferences.mockResolvedValueOnce({ references: [reference] });
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    let submission!: Promise<boolean>;

    await act(async () => { submission = messagesContext.submitQuestion(linkedQuestion, undefined, onShown); });
    expect(messagesContext.sourceChoice).not.toBeNull();
    expect(onShown).not.toHaveBeenCalled();
    requestInstance.submitQuestion.mockReturnValueOnce(saved.promise);
    await act(async () => { fireEvent.click(screen.getByText('chat.sourceReferences.keep')); });
    expect(onShown).toHaveBeenCalledTimes(1);
    expect(insertMessage.mock.invocationCallOrder[0]).toBeLessThan(onShown.mock.invocationCallOrder[0]);
    await act(async () => {
      saved.resolve({ message_id: 10, content: linkedQuestion, author: { author_type: AuthorType.Human, author_uuid: 'user-id' } });
      expect(await submission).toBe(true);
    });
    expect(onShown).toHaveBeenCalledTimes(1);
  });

  it('does not say a refused question joined the chat', async () => {
    const onShown = jest.fn();

    waitUntilReady.mockResolvedValue(false);
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    await act(async () => {
      await expect(messagesContext.submitQuestion('Unsafe question', undefined, onShown)).rejects.toThrow('Unable to validate');
    });
    expect(onShown).not.toHaveBeenCalled();
  });

  it('clears the reply immediately if the account changes during source confirmation', async () => {
    signIn('original-user');
    const { submission } = await openSourceConfirmation();
    const write = deferred<unknown>();

    requestInstance.resolveSourceReferences.mockReturnValueOnce(write.promise);
    await act(async () => { fireEvent.click(screen.getByText('chat.sourceReferences.add')); });
    expect(messagesContext.sourceChoice?.busy).toBe(true);
    await act(async () => { signIn('next-user'); });
    expect(messagesContext.sourceChoice).toBeNull();
    await act(async () => { write.resolve({ references: [] }); expect(await submission).toBe(false); });
    expect(fetchChatSettings).not.toHaveBeenCalled();
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
  });

  it('only adds selected pages from the preview, and consumes the choice exactly once', async () => {
    const secondPage = { view_id: '33333333-3333-4333-8333-333333333333', title: 'Radio briefing' };
    const { submission } = await openSourceConfirmation([reference, secondPage]);
    const pending = messagesContext.sourceChoice!;

    requestInstance.resolveSourceReferences.mockResolvedValueOnce({ references: [] });
    await act(async () => {
      pending.onChoose({ add: ['unoffered-page', secondPage.view_id, secondPage.view_id] });
      pending.onChoose({ add: [reference.view_id] });
      expect(await submission).toBe(true);
    });

    expect(requestInstance.resolveSourceReferences).toHaveBeenCalledTimes(2);
    expect(requestInstance.resolveSourceReferences).toHaveBeenLastCalledWith(
      { view_ids: [secondPage.view_id], confirm: true }, expect.any(AbortSignal)
    );
    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(1);
    expect(requestInstance.submitQuestion).toHaveBeenCalledWith(expect.objectContaining({ content: linkedQuestion }));
  });

  it('does not save sources or send when a selection contains no offered pages', async () => {
    const { submission } = await openSourceConfirmation();

    await act(async () => {
      messagesContext.sourceChoice!.onChoose({ add: ['unoffered-page'] });
      expect(await submission).toBe(false);
    });
    expect(requestInstance.resolveSourceReferences).toHaveBeenCalledTimes(1);
    expect(fetchChatSettings).not.toHaveBeenCalled();
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
  });

  it('ignores an action from a dismissed reply while another question awaits its choice', async () => {
    const { submission } = await openSourceConfirmation();
    const firstReply = messagesContext.sourceChoice!;

    await act(async () => {
      firstReply.onChoose('cancel');
      expect(await submission).toBe(false);
    });
    requestInstance.resolveSourceReferences.mockResolvedValueOnce({ references: [reference] });
    let next!: Promise<boolean>;

    await act(async () => { next = messagesContext.submitQuestion(linkedQuestion); });
    const nextReply = messagesContext.sourceChoice!;

    await act(async () => firstReply.onChoose({ add: [outsideId] }));
    expect(messagesContext.sourceChoice).toBe(nextReply);
    expect(requestInstance.resolveSourceReferences).toHaveBeenCalledTimes(2);
    await act(async () => {
      nextReply.onChoose('keep');
      expect(await next).toBe(true);
    });
    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(1);
  });

  it.each(['dismiss', 'navigate', 'switch account'])('cancels pending confirmation on %s', async (action) => {
    const { ui, submission } = await openSourceConfirmation();

    await act(async () => {
      if (action === 'navigate') ui.unmount();
      else if (action === 'dismiss') fireEvent.click(screen.getByRole('button', { name: 'chat.sourceReferences.edit' }));
      else {
        signIn('other-account');
      }

      expect(await submission).toBe(false);
    });
    expect(requestInstance.resolveSourceReferences).toHaveBeenCalledTimes(1);
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
  });

  it('keeps the question unsent when access is revoked before confirmation', async () => {
    const { submission } = await openSourceConfirmation();

    requestInstance.resolveSourceReferences.mockRejectedValueOnce(new Error('Source access changed'));
    await act(async () => {
      fireEvent.click(screen.getByText('chat.sourceReferences.add'));
      await expect(submission).rejects.toThrow('Source access changed');
    });
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
    expect(insertMessage).not.toHaveBeenCalled();
  });

  it('keeps the question unsent and Send available when saving the chosen sources fails', async () => {
    const { submission } = await openSourceConfirmation();

    requestInstance.resolveSourceReferences.mockRejectedValueOnce({ code: 1054, message: 'Source topology changed' });
    await act(async () => {
      fireEvent.click(screen.getByText('chat.sourceReferences.add'));
      await expect(submission).rejects.toThrow('chat.sourceReferences.retry');
    });

    expect(messagesContext.questionSending).toBe(false);
    expect(toastError).toHaveBeenCalledWith('chat.sourceReferences.retry');
    expect(insertMessage).not.toHaveBeenCalled();
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
  });

  it.each([
    ['this Cloud does not have the check', { code: 404, message: 'Not found' }],
    ['Cloud is busy', { code: 1054, message: 'Source topology changed' }],
    ['the network is down', new Error('Network Error')],
    ['the check takes too long', Object.assign(new Error('timeout of 12000ms exceeded'), { code: 'ECONNABORTED' })],
  ])('sends the question with the current sources when %s', async (_reason, failure) => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    readCurrentSettings.mockReturnValue({ source_mode: 'selected', rag_ids: ['inside'] });
    waitUntilReady.mockResolvedValue(true);
    requestInstance.resolveSourceReferences.mockRejectedValue(failure);
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);

    try {
      // One names a page outside the sources, the other is checked against the wiki.
      for (const question of [linkedQuestion, 'What is due?']) {
        await act(async () => { expect(await messagesContext.submitQuestion(question)).toBe(true); });
        expect(requestInstance.submitQuestion).toHaveBeenLastCalledWith(expect.objectContaining({ content: question }));
      }
    } finally {
      warn.mockRestore();
    }

    expect(requestInstance.resolveSourceReferences.mock.calls.map(([payload]) => payload.confirm)).toEqual([false, false]);
    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(2);
    expect(toastError).not.toHaveBeenCalled();
    expect(messagesContext.sourceChoice).toBeNull();
    expect(messagesContext.questionSending).toBe(false);
  });

  it('does not send a question from the previous account when its check fails', async () => {
    let fail!: (error: Error) => void;

    signIn('original-reader');
    waitUntilReady.mockResolvedValue(true);
    requestInstance.resolveSourceReferences.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    let submission!: Promise<boolean>;

    await act(async () => { submission = messagesContext.submitQuestion(linkedQuestion); });
    await act(async () => {
      signIn('next-reader');
      fail(new Error('Request aborted'));
      expect(await submission).toBe(false);
    });
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
  });

  it('sends immediately after Cloud finds no eligible outside reference', async () => {
    requestInstance.resolveSourceReferences.mockResolvedValueOnce({ references: [] });
    waitUntilReady.mockResolvedValue(true);
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    await act(async () => { expect(await messagesContext.submitQuestion(linkedQuestion)).toBe(true); });
    expect(messagesContext.sourceChoice).toBeNull();
    expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(1);
  });

  it('abandons a typed link before preview if the account changes while settings flush', async () => {
    signIn('original-reader');
    const ready = deferred<boolean>();

    waitUntilReady.mockReturnValue(ready.promise);
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    let submission!: Promise<boolean>;

    act(() => { submission = messagesContext.submitQuestion(linkedQuestion); });
    await act(async () => {
      signIn('next-reader');
      ready.resolve(true);
      expect(await submission).toBe(false);
    });
    expect(requestInstance.resolveSourceReferences).not.toHaveBeenCalled();
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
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

  it.each([
    { source_mode: 'workspace', rag_ids: [] },
    { source_mode: 'inherited_parent', rag_ids: ['legacy-child-snapshot'] },
    // A server without source modes.
    { full_workspace: true, rag_ids: [] },
  ])('sends typed questions using the saved %j scope while the parent is unavailable', async (scope) => {
    readCurrentSettings.mockReturnValue(scope);
    waitUntilReady.mockResolvedValue(false);
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    const question = 'How many employees do we have?';

    await act(async () => { expect(await messagesContext.submitQuestion(question)).toBe(true); });
    expect(waitUntilReady).not.toHaveBeenCalled();
    expect(waitForPendingChatSettings).toHaveBeenCalledTimes(1);
    expect(requestInstance.submitQuestion).toHaveBeenCalledWith({
      message_type: MessageType.User, content: question, model_name: undefined, prompt_id: undefined,
    });
    expect(mockUpdateSettings).not.toHaveBeenCalled();
  });

  it('still requires the resolved parent when a user clicks a starter in an automatic chat', async () => {
    readCurrentSettings.mockReturnValue({ source_mode: 'inherited_parent', rag_ids: [] });
    waitUntilReady.mockResolvedValue(false);
    const session = signIn('user-id');

    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    await act(async () => {
      await expect(messagesContext.submitQuestion('Which dispatch tasks are due?', {
        pageContextId: 'dispatch', session,
      })).rejects.toThrow('Unable to validate');
    });
    expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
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

  it('shows the public reason when a failed question POST includes guidance with its 503', async () => {
    const publicMessage = 'Workspace access information is out of sync.';
    const failure = {
      response: { status: 503, data: {
        code: 1057, message: 'storage: internal detail',
        user_error: { schema_version: 1, reason: 'CHAT_WORKSPACE_SYNC_REQUIRED', message: publicMessage, locale: 'en' },
      } },
    };

    waitUntilReady.mockResolvedValue(true);
    requestInstance.submitQuestion.mockRejectedValueOnce(failure);
    render(<MessagesHandlerProvider><ContextProbe /></MessagesHandlerProvider>);
    await act(async () => {
      await expect(messagesContext.submitQuestion('Who is on our team?')).rejects.toBe(failure);
    });

    expect(toastError).toHaveBeenCalledWith(publicMessage);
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

  it.each([
    null,
    { source_mode: 'selected', rag_ids: ['selected-page'] },
    { source_mode: 'selected', rag_ids: [] },
    { source_mode: 'none', rag_ids: [] },
    { rag_ids: ['chat-id'] },
    { full_workspace: false, rag_ids: ['selected-page'] },
    { source_mode: 'selected', full_workspace: true, rag_ids: ['selected-page'] },
  ])('preserves the scope validation barrier for saved settings %j', async (scope) => {
    readCurrentSettings.mockReturnValue(scope);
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

  it.each([null, { source_mode: 'workspace', rag_ids: [] }])('fails closed when a pending settings write failed with %j', async (scope) => {
    readCurrentSettings.mockReturnValue(scope);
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
