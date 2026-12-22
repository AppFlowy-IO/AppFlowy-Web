import { act, render } from '@testing-library/react';

import { saveGoTrueAuth } from '@/application/session/token';
import {
  MessagesHandlerProvider,
  useMessagesHandlerContext,
} from '@/components/chat/provider/messages-handler-provider';
import { ChatMentionRejectedError } from '@/components/chat/request/mention-rejection';
import { AuthorType, MessageType } from '@/components/chat/types';
import type { ChatMention } from '@/components/chat/types/mention';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const PAGE = '44444444-4444-4444-8444-444444444444';
const PERSON = '22222222-2222-4222-8222-222222222222';
const LINKED = '33333333-3333-4333-8333-333333333333';

// The example of the wire contract.
const content = '@Q3 Plan what did @Annie Lee commit to?';
const mentions: ChatMention[] = [
  { type: 'page', view_id: PAGE, start: 0, end: 8 },
  { type: 'person', person_id: PERSON, start: 18, end: 28 },
];
const personOnly: ChatMention[] = [{ type: 'person', person_id: PERSON, start: 18, end: 28 }];
// What the server stores with the question, which is more than the list it was sent.
const savedMeta = { workspace_evidence_used: false, user_text: true, mentions: [...mentions] };

const toastError = jest.fn();
const insertMessage = jest.fn();
const removeMessages = jest.fn<number[], [number[]]>(() => []);
const fetchChatSettings = jest.fn();
const readCurrentSettings = jest.fn();
const requestInstance = {
  resolveSourceReferences: jest.fn(),
  submitQuestion: jest.fn(),
  getCurrentView: jest.fn(),
  updateViewName: jest.fn(),
};
let mockMessageIds: number[] = [1];

jest.mock('@/application/sync-outbox', () => ({ purgeAllOutbox: jest.fn() }));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => toastError(...args) } }));
jest.mock('@/components/chat/chat/context', () => ({
  useChatContext: () => ({ chatId: 'chat-id', workspaceId, requestInstance, currentUser: { uuid: 'user-id' } }),
}));
jest.mock('@/components/chat/hooks/use-chat-settings-loader', () => ({
  useChatSettingsLoader: () => ({
    chatSettings: null,
    readCurrentSettings,
    fetchChatSettings,
    persistChatSettings: jest.fn(),
    waitForPendingChatSettings: jest.fn().mockResolvedValue(true),
    updateChatSettings: jest.fn(),
  }),
}));
jest.mock('@/components/chat/hooks/use-rag-scope-loader', () => ({
  useRagScopeLoader: () => ({
    state: { status: 'ready', parentView: null, scopedSettings: null },
    waitUntilReady: jest.fn().mockResolvedValue(true),
    refresh: jest.fn(),
  }),
}));
jest.mock('@/components/chat/provider/message-animation-provider', () => ({
  useMessageAnimation: () => ({ registerAnimation: jest.fn() }),
}));
jest.mock('@/components/chat/provider/messages-provider', () => ({
  useChatMessagesContext: () => ({
    messageIds: mockMessageIds,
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
  useSuggestionsContext: () => ({ registerFetchSuggestions: jest.fn(), startFetchSuggestions: jest.fn() }),
}));

let messagesContext: ReturnType<typeof useMessagesHandlerContext>;

function ContextProbe() {
  messagesContext = useMessagesHandlerContext();
  return null;
}

function renderProvider() {
  render(
    <MessagesHandlerProvider>
      <ContextProbe />
    </MessagesHandlerProvider>
  );
}

function savedQuestion(meta?: Record<string, unknown>) {
  return {
    message_id: 10,
    reply_message_id: 11,
    content,
    author: { author_type: AuthorType.Human, author_uuid: 'user-id', ...(meta && { meta }) },
  };
}

function refusal(...rejections: ChatMentionRejectedError['rejections']) {
  return new ChatMentionRejectedError({ code: 1002, message: 'This request isn’t valid.' }, rejections);
}

describe('MessagesHandlerProvider and the mentions of a question', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockMessageIds = [1];
    readCurrentSettings.mockReturnValue({ source_mode: 'workspace', rag_ids: [] });
    requestInstance.submitQuestion.mockResolvedValue(savedQuestion(savedMeta));
    requestInstance.getCurrentView.mockResolvedValue(undefined);
    saveGoTrueAuth(
      JSON.stringify({
        access_token: 'token',
        refresh_token: 'refresh',
        expires_at: 2000000000,
        user: { id: 'user-id' },
      })
    );
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  it('shows the mentions at once, sends them, and keeps what the server stored with the question', async () => {
    const onShown = jest.fn();

    renderProvider();
    await act(async () => {
      expect(await messagesContext.submitQuestion(content, undefined, onShown, mentions)).toBe(true);
    });

    // The question as the sender sees it before the server answers.
    const [shown] = insertMessage.mock.calls[0];

    expect(shown).toEqual({
      message_id: expect.any(Number),
      content,
      author: { author_uuid: 'user-id', author_type: AuthorType.Human, meta: { mentions } },
    });
    expect(insertMessage.mock.invocationCallOrder[0]).toBeLessThan(onShown.mock.invocationCallOrder[0]);
    expect(requestInstance.submitQuestion).toHaveBeenCalledWith({
      content,
      message_type: MessageType.User,
      prompt_id: undefined,
      model_name: undefined,
      mentions,
    });
    expect(removeMessages).toHaveBeenCalledWith([shown.message_id]);

    // And as every reader gets it from the server.
    const [saved] = insertMessage.mock.calls[1];

    expect(saved).toEqual({
      message_id: 10,
      reply_message_id: 11,
      content,
      author: { author_uuid: 'user-id', author_type: AuthorType.Human, meta: savedMeta },
    });
    // It is the server's own list, not the one that was shown while the question was sent.
    expect(saved.author.meta).toBe(savedMeta);
    expect(saved.author.meta.mentions).not.toBe(mentions);
  });

  it('does not put the mentions it showed on a saved question whose server stored none', async () => {
    requestInstance.submitQuestion.mockResolvedValue(savedQuestion());
    renderProvider();
    await act(async () => {
      await messagesContext.submitQuestion(content, undefined, undefined, mentions);
    });

    const [saved] = insertMessage.mock.calls[1];

    expect(saved.author).toEqual({ author_uuid: 'user-id', author_type: AuthorType.Human });
    expect('meta' in saved.author).toBe(false);
  });

  it.each<[string, ChatMention[] | undefined]>([
    ['no list', undefined],
    ['an empty list', []],
  ])('sends and shows a question with %s of mentions as it did before there were any', async (_list, none) => {
    requestInstance.submitQuestion.mockResolvedValue(savedQuestion());
    renderProvider();
    await act(async () => {
      await messagesContext.submitQuestion(content, undefined, undefined, none);
    });

    const [payload] = requestInstance.submitQuestion.mock.calls[0];
    const [shown] = insertMessage.mock.calls[0];

    expect(Object.keys(payload).sort()).toEqual(['content', 'message_type', 'model_name', 'prompt_id']);
    expect(Object.keys(shown.author).sort()).toEqual(['author_type', 'author_uuid']);
  });

  it('names a new chat by its first question, without the "@" of each mention', async () => {
    const view = { view_id: 'chat-id', name: '' };

    mockMessageIds = [];
    requestInstance.getCurrentView.mockResolvedValue(view);
    renderProvider();
    await act(async () => {
      await messagesContext.submitQuestion(content, undefined, undefined, mentions);
    });

    expect(requestInstance.updateViewName).toHaveBeenCalledWith(view, 'Q3 Plan what did Annie Lee commit to?');
  });

  it('keeps an "@" that is no mention in the name of a new chat', async () => {
    const view = { view_id: 'chat-id', name: '' };

    mockMessageIds = [];
    requestInstance.getCurrentView.mockResolvedValue(view);
    renderProvider();
    await act(async () => {
      await messagesContext.submitQuestion('mail @ noon?');
    });

    expect(requestInstance.updateViewName).toHaveBeenCalledWith(view, 'mail @ noon?');
  });

  describe('when the server refuses a mention', () => {
    it('hands the refusal to the sender of the question, says nothing itself, and takes the question out of the chat', async () => {
      const refused = refusal({ index: 0, reason: 'not_shared' });
      const onShown = jest.fn();

      requestInstance.submitQuestion.mockRejectedValue(refused);
      renderProvider();
      await act(async () => {
        await expect(messagesContext.submitQuestion(content, undefined, onShown, mentions)).rejects.toBe(refused);
      });

      const [shown] = insertMessage.mock.calls[0];

      expect(onShown).toHaveBeenCalledTimes(1);
      expect(insertMessage).toHaveBeenCalledTimes(1);
      expect(removeMessages).toHaveBeenCalledWith([shown.message_id]);
      expect(toastError).not.toHaveBeenCalled();
      expect(fetchChatSettings).not.toHaveBeenCalled();
      expect(messagesContext.questionSending).toBe(false);
    });

    it('reads again what this chat allows when pages cannot be mentioned in it after all', async () => {
      requestInstance.submitQuestion.mockRejectedValue(refusal({ index: 0, reason: 'unsupported' }));
      renderProvider();
      await act(async () => {
        await expect(messagesContext.submitQuestion(content, undefined, undefined, mentions)).rejects.toBeInstanceOf(
          ChatMentionRejectedError
        );
      });

      expect(fetchChatSettings).toHaveBeenCalledTimes(1);
      expect(toastError).not.toHaveBeenCalled();
    });

    it('still reports any other failure of a question with mentions', async () => {
      requestInstance.submitQuestion.mockRejectedValue(new Error('network unavailable'));
      renderProvider();
      await act(async () => {
        await expect(messagesContext.submitQuestion(content, undefined, undefined, mentions)).rejects.toThrow(
          'network unavailable'
        );
      });

      expect(toastError).toHaveBeenCalledTimes(1);
    });
  });

  describe('in a chat that reads chosen pages only', () => {
    beforeEach(() => {
      readCurrentSettings.mockReturnValue({ source_mode: 'selected', rag_ids: ['inside'] });
      requestInstance.resolveSourceReferences.mockResolvedValue({ references: [] });
    });

    it('does not look for pages to add when the question mentions a page', async () => {
      renderProvider();
      await act(async () => {
        expect(await messagesContext.submitQuestion(content, undefined, undefined, mentions)).toBe(true);
      });

      expect(requestInstance.resolveSourceReferences).not.toHaveBeenCalled();
      expect(requestInstance.submitQuestion).toHaveBeenCalledTimes(1);
    });

    it.each<[string, ChatMention[] | undefined]>([
      ['mentions people only', personOnly],
      ['mentions nothing', undefined],
    ])('still looks for them when the question %s', async (_case, list) => {
      renderProvider();
      await act(async () => {
        expect(await messagesContext.submitQuestion(content, undefined, undefined, list)).toBe(true);
      });

      expect(requestInstance.resolveSourceReferences).toHaveBeenCalledWith(
        { view_ids: [], confirm: false, question: content },
        expect.any(AbortSignal)
      );
    });

    it('still asks about a linked page, and keeps the mentions with the question that waits', async () => {
      const linked = `${content} ${window.location.origin}/app/${workspaceId}/${LINKED}`;

      requestInstance.resolveSourceReferences.mockResolvedValue({ references: [{ view_id: LINKED, title: 'Roadmap' }] });
      renderProvider();
      let submission!: Promise<boolean>;

      await act(async () => {
        submission = messagesContext.submitQuestion(linked, undefined, undefined, mentions);
      });

      expect(requestInstance.resolveSourceReferences).toHaveBeenCalledWith(
        { view_ids: [LINKED], confirm: false },
        expect.any(AbortSignal)
      );
      expect(messagesContext.sourceChoice).toMatchObject({ message: linked, mentions });
      await act(async () => {
        messagesContext.sourceChoice?.onChoose('cancel');
        expect(await submission).toBe(false);
      });
      expect(requestInstance.submitQuestion).not.toHaveBeenCalled();
    });
  });
});
