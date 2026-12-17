import { act, render } from '@testing-library/react';

import { captureTokenSession, saveGoTrueAuth } from '@/application/session/token';
import {
  MessagesHandlerProvider,
  useMessagesHandlerContext,
} from '@/components/chat/provider/messages-handler-provider';
import { ChatMessagesProvider, useChatMessagesContext } from '@/components/chat/provider/messages-provider';
import { ChatMentionRejectedError } from '@/components/chat/request/mention-rejection';
import { AuthorType, type ChatMessage, MessageType, type SendQuestionPayload } from '@/components/chat/types';
import type { ChatMention } from '@/components/chat/types/mention';

const PLAN = '11111111-1111-4111-8111-111111111111';
const ROADMAP = '33333333-3333-4333-8333-333333333333';
const NOTES = '55555555-5555-4555-8555-555555555555';
const ANNIE = '22222222-2222-4222-8222-222222222222';
const READER = 'reader';

const page = (viewId: string, start?: number, end?: number): ChatMention =>
  start === undefined ? { type: 'page', view_id: viewId } : { type: 'page', view_id: viewId, start, end };

const toastError = jest.fn();
const fetchChatSettings = jest.fn();
const requestInstance = {
  getChatMessages: jest.fn(),
  resolveSourceReferences: jest.fn(),
  submitQuestion: jest.fn(),
  getCurrentView: jest.fn(),
  updateViewName: jest.fn(),
};
let mockSettings: Record<string, unknown> | null;
// Whether the app around the chat draws mentions.
let mockDrawsMentions: boolean;
let nextMessageId: number;

jest.mock('@/application/sync-outbox', () => ({ purgeAllOutbox: jest.fn() }));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string, options?: { name?: string }) => options?.name ?? key }),
}));
jest.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => toastError(...args) } }));
jest.mock('@/components/chat/chat/context', () => ({
  useChatContext: () => ({
    chatId: 'chat-id',
    workspaceId: 'workspace-id',
    requestInstance,
    currentUser: { uuid: 'reader' },
    renderQuestionMention: mockDrawsMentions ? () => null : undefined,
  }),
}));
jest.mock('@/components/chat/hooks/use-chat-settings-loader', () => ({
  useChatSettingsLoader: () => ({
    chatSettings: mockSettings,
    readCurrentSettings: () => mockSettings,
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
jest.mock('@/components/chat/provider/prompt-modal-provider', () => ({
  usePromptModal: () => ({ currentPromptId: null }),
}));
jest.mock('@/components/chat/provider/response-format-provider', () => ({
  useResponseFormatContext: () => ({ getMessageResponseFormat: () => undefined, setResponseFormatWithId: jest.fn() }),
}));
jest.mock('@/components/chat/provider/suggestions-provider', () => ({
  useSuggestionsContext: () => ({ registerFetchSuggestions: jest.fn(), startFetchSuggestions: jest.fn() }),
}));

let chat: ReturnType<typeof useMessagesHandlerContext>;
let messages: ReturnType<typeof useChatMessagesContext>;

function Probe() {
  chat = useMessagesHandlerContext();
  messages = useChatMessagesContext();
  return null;
}

/** The chat with the messages it really holds: what a question carries is read from them. */
function renderChat() {
  render(
    <ChatMessagesProvider>
      <MessagesHandlerProvider>
        <Probe />
      </MessagesHandlerProvider>
    </ChatMessagesProvider>
  );
}

function question(id: number, mentions?: ChatMention[], author = READER): ChatMessage {
  return {
    message_id: id,
    content: 'A question',
    author: {
      author_type: AuthorType.Human,
      author_uuid: author,
      // What the server stores with a question, which is more than its mentions.
      meta: { user_text: true, ...(mentions && { mentions: JSON.parse(JSON.stringify(mentions)) }) },
    },
  };
}

function answer(id: number): ChatMessage {
  return { message_id: id, content: 'An answer', author: { author_type: AuthorType.AI, author_uuid: 'ai' } };
}

/** The chat as it opens: the newest messages of its history, newest first. */
async function open(...history: ChatMessage[]) {
  requestInstance.getChatMessages.mockResolvedValue({ messages: history, has_more: false, total: history.length });
  renderChat();
  await act(async () => {
    await chat.fetchMessages();
  });
}

async function ask(content: string, mentions?: ChatMention[]) {
  let saved = false;

  await act(async () => {
    saved = await chat.submitQuestion(content, undefined, undefined, mentions);
  });
  return saved;
}

/** What went to the server with the last question. */
function sentPayload(): SendQuestionPayload {
  const { calls } = requestInstance.submitQuestion.mock;

  return calls[calls.length - 1][0];
}

function refusal(...rejections: ChatMentionRejectedError['rejections']) {
  return new ChatMentionRejectedError({ code: 1002, message: 'This request isn’t valid.' }, rejections);
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  mockSettings = { source_mode: 'workspace', rag_ids: [], mentions: { pages: true, people: true } };
  mockDrawsMentions = true;
  nextMessageId = 100;
  // The server saves a question with what was sent, as the wire contract says.
  requestInstance.submitQuestion.mockImplementation(async (payload: SendQuestionPayload) => ({
    ...question(nextMessageId++, payload.mentions),
    content: payload.content,
  }));
  requestInstance.getCurrentView.mockResolvedValue(undefined);
  saveGoTrueAuth(
    JSON.stringify({ access_token: 'token', refresh_token: 'refresh', expires_at: 2000000000, user: { id: READER } })
  );
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

describe('the pages a question carries, after a question is sent', () => {
  it('are the pages of that question, from the moment the chat shows it', async () => {
    let resolve!: (saved: ChatMessage) => void;

    requestInstance.submitQuestion.mockImplementationOnce(
      (payload: SendQuestionPayload) =>
        new Promise<ChatMessage>((done) => {
          resolve = () => done(question(100, payload.mentions));
        })
    );
    renderChat();
    expect(chat.carriedPages).toEqual([]);

    let sending!: Promise<boolean>;

    await act(async () => {
      sending = chat.submitQuestion('@Q3 Plan and @Annie Lee', undefined, undefined, [
        page(PLAN, 0, 8),
        { type: 'person', person_id: ANNIE, start: 13, end: 23 },
      ]);
    });

    // The question is in the chat and on its way to the server. People are not carried.
    expect(chat.questionSending).toBe(true);
    expect(chat.carriedPages).toEqual([PLAN]);

    await act(async () => {
      resolve(question(100));
      expect(await sending).toBe(true);
    });
    expect(chat.carriedPages).toEqual([PLAN]);
  });

  it('go with the next question without a range, after the mentions of its own text', async () => {
    renderChat();
    await ask('@Q3 Plan summarize', [page(PLAN, 0, 8)]);
    await ask('And how does @Roadmap compare?', [page(ROADMAP, 13, 21)]);

    expect(sentPayload()).toStrictEqual({
      content: 'And how does @Roadmap compare?',
      message_type: MessageType.User,
      prompt_id: undefined,
      model_name: undefined,
      mentions: [page(ROADMAP, 13, 21), { type: 'page', view_id: PLAN }],
    });
    // Both are pages of the reader's last question now.
    expect(chat.carriedPages).toEqual([ROADMAP, PLAN]);
  });

  it('go with a question that has no mentions of its own, such as a suggested one', async () => {
    renderChat();
    await ask('@Q3 Plan summarize', [page(PLAN, 0, 8)]);
    await ask('What about hiring?');

    expect(sentPayload().mentions).toStrictEqual([{ type: 'page', view_id: PLAN }]);
    // The question shows what it carried, as it is sent and as it is saved.
    const [shown] = messages.messageIds.map(messages.getMessage);

    expect(shown?.author.meta?.mentions).toEqual([{ type: 'page', view_id: PLAN }]);
    // And the question after it carries the page too.
    expect(chat.carriedPages).toEqual([PLAN]);
    await ask('And the budget?');
    expect(sentPayload().mentions).toStrictEqual([{ type: 'page', view_id: PLAN }]);
  });

  it('are sent once, in the text, when the next question mentions the same page again', async () => {
    renderChat();
    await ask('@Q3 Plan summarize', [page(PLAN, 0, 8), page(ROADMAP, 9, 17)]);
    await ask('Is @Q3 Plan final?', [page(PLAN, 3, 11)]);

    expect(sentPayload().mentions).toStrictEqual([page(PLAN, 3, 11), { type: 'page', view_id: ROADMAP }]);
  });

  it('are no longer carried once the reader takes them out', async () => {
    renderChat();
    await ask('@Q3 Plan against @Roadmap', [page(PLAN, 0, 8), page(ROADMAP, 17, 25)]);
    act(() => chat.stopCarryingPage(PLAN));

    expect(chat.carriedPages).toEqual([ROADMAP]);
    await ask('What about hiring?');
    expect(sentPayload().mentions).toStrictEqual([{ type: 'page', view_id: ROADMAP }]);

    act(() => chat.stopCarryingPage(ROADMAP));
    expect(chat.carriedPages).toEqual([]);
    await ask('And the budget?');
    // A question that mentions and carries nothing is sent as it was before there were mentions.
    expect(Object.keys(sentPayload()).sort()).toEqual(['content', 'message_type', 'model_name', 'prompt_id']);
    expect(chat.carriedPages).toEqual([]);
  });

  it('are not sent with a starter question, which takes no mentions', async () => {
    const session = captureTokenSession();

    renderChat();
    await ask('@Q3 Plan summarize', [page(PLAN, 0, 8)]);
    await act(async () => {
      await chat.submitQuestion('What is in this page?', { pageContextId: NOTES, session });
    });

    expect(sentPayload()).toStrictEqual({
      content: 'What is in this page?',
      message_type: MessageType.User,
      starter_page_context_id: NOTES,
      prompt_id: undefined,
      model_name: undefined,
    });
  });

  it('cannot be changed while a question is on its way', async () => {
    let finish!: () => void;

    renderChat();
    await ask('@Q3 Plan summarize', [page(PLAN, 0, 8)]);
    requestInstance.submitQuestion.mockImplementationOnce(
      (payload: SendQuestionPayload) =>
        new Promise<ChatMessage>((done) => {
          finish = () => done(question(nextMessageId++, payload.mentions));
        })
    );
    let sending!: Promise<boolean>;

    await act(async () => {
      sending = chat.submitQuestion('What about hiring?');
    });
    act(() => chat.stopCarryingPage(PLAN));
    expect(chat.carriedPages).toEqual([PLAN]);

    await act(async () => {
      finish();
      await sending;
    });
    expect(chat.carriedPages).toEqual([PLAN]);
    act(() => chat.stopCarryingPage(PLAN));
    expect(chat.carriedPages).toEqual([]);
  });
});

describe('the pages a question carries, when a chat is opened again', () => {
  it("are those of the reader's last question in the history, in its text or carried", async () => {
    await open(
      answer(9),
      question(8, [page(NOTES, 0, 6)], 'someone-else'),
      answer(7),
      question(6, [page(PLAN, 0, 8), page(ROADMAP)]),
      answer(5),
      question(4, [page(NOTES, 0, 6)])
    );

    expect(chat.carriedPages).toEqual([PLAN, ROADMAP]);
    await ask('What about hiring?');
    expect(sentPayload().mentions).toStrictEqual([
      { type: 'page', view_id: PLAN },
      { type: 'page', view_id: ROADMAP },
    ]);
  });

  it.each<[string, ChatMessage[]]>([
    ['mentioned no page', [answer(7), question(6), answer(5), question(4, [page(PLAN, 0, 8)])]],
    ['was asked by someone else', [answer(7), question(6, [page(PLAN, 0, 8)], 'someone-else')]],
    ['is not there, in a new chat', []],
  ])('are none when the last question %s', async (_case, history) => {
    await open(...history);

    expect(chat.carriedPages).toEqual([]);
    await ask('What about hiring?');
    expect('mentions' in sentPayload()).toBe(false);
  });

  it('come back after the reader took one out and opened the chat again without asking', async () => {
    await open(answer(7), question(6, [page(PLAN, 0, 8)]));
    act(() => chat.stopCarryingPage(PLAN));
    expect(chat.carriedPages).toEqual([]);

    // Nothing of what was taken out is stored: the chat is read anew from its history.
    await open(answer(7), question(6, [page(PLAN, 0, 8)]));
    expect(chat.carriedPages).toEqual([PLAN]);
  });
});

describe('the pages a question carries, when the question is not sent', () => {
  it('go back to what they were when the server could not save it', async () => {
    renderChat();
    await ask('@Q3 Plan summarize', [page(PLAN, 0, 8)]);
    requestInstance.submitQuestion.mockRejectedValueOnce(new Error('network unavailable'));

    await act(async () => {
      await expect(
        chat.submitQuestion('Compare with @Roadmap', undefined, undefined, [page(ROADMAP, 13, 21)])
      ).rejects.toThrow('network unavailable');
    });

    expect(chat.carriedPages).toEqual([PLAN]);
    // The same question goes out again with the same pages.
    await ask('Compare with @Roadmap', [page(ROADMAP, 13, 21)]);
    expect(sentPayload().mentions).toStrictEqual([page(ROADMAP, 13, 21), { type: 'page', view_id: PLAN }]);
  });

  it('lose the page that the server refused, with a word to the reader, so the next try can pass', async () => {
    const refused = refusal({ index: 1, reason: 'unavailable' });

    renderChat();
    await ask('@Q3 Plan against @Roadmap', [page(PLAN, 0, 8), page(ROADMAP, 17, 25)]);
    requestInstance.submitQuestion.mockRejectedValueOnce(refused);

    await act(async () => {
      // The two pages follow the question as its first and second mention.
      await expect(chat.submitQuestion('What about hiring?')).rejects.toBe(refused);
    });

    expect(toastError).not.toHaveBeenCalled();
    expect(chat.pageAccessReply).toBe('Roadmap chat.mentions.carriedRefused');
    expect(chat.carriedPages).toEqual([PLAN]);
    await ask('What about hiring?');
    expect(chat.pageAccessReply).toBeUndefined();
    expect(sentPayload().mentions).toStrictEqual([{ type: 'page', view_id: PLAN }]);
  });

  it('leave the name out when the last question only carried the page', async () => {
    const refused = refusal({ index: 0, reason: 'unavailable' });

    await open(answer(7), question(6, [page(PLAN)]));
    requestInstance.submitQuestion.mockRejectedValueOnce(refused);
    await act(async () => {
      await expect(chat.submitQuestion('What about hiring?')).rejects.toBe(refused);
    });

    expect(chat.pageAccessReply).toBe('chat.mentions.cannotReadUnnamedPage chat.mentions.carriedRefused');
    expect(chat.carriedPages).toEqual([]);
    expect(toastError).not.toHaveBeenCalled();
  });

  it('keep every page when the server refused only what the question mentions itself', async () => {
    const refused = refusal({ index: 0, reason: 'not_shared' });

    renderChat();
    await ask('@Q3 Plan summarize', [page(PLAN, 0, 8)]);
    requestInstance.submitQuestion.mockRejectedValueOnce(refused);

    await act(async () => {
      await expect(
        chat.submitQuestion('Compare with @Roadmap', undefined, undefined, [page(ROADMAP, 13, 21)])
      ).rejects.toBe(refused);
    });

    // The message box says why, beside the mention that the sender wrote.
    expect(toastError).not.toHaveBeenCalled();
    expect(chat.pageAccessReply).toBeUndefined();
    expect(chat.carriedPages).toEqual([PLAN]);
  });

  it('lose a page that the question mentions as well, which the message box marks, with no word of their own', async () => {
    const refused = refusal({ index: 0, reason: 'not_shared' });

    renderChat();
    await ask('@Q3 Plan summarize', [page(PLAN, 0, 8)]);
    requestInstance.submitQuestion.mockRejectedValueOnce(refused);

    await act(async () => {
      // The page is typed again, so it is sent once, in the text.
      await expect(chat.submitQuestion('@Q3 Plan again', undefined, undefined, [page(PLAN, 0, 8)])).rejects.toBe(
        refused
      );
    });

    // The pill in the box says why. Sending again would be refused again while it is there.
    expect(toastError).not.toHaveBeenCalled();
    expect(chat.carriedPages).toEqual([]);
  });

  it('tell of a carried page they lost without asking to send again, when the message box marks a refusal too', async () => {
    renderChat();
    await ask('@Q3 Plan summarize', [page(PLAN, 0, 8)]);
    requestInstance.submitQuestion.mockRejectedValueOnce(
      refusal({ index: 0, reason: 'unsupported' }, { index: 1, reason: 'unsupported' })
    );

    await act(async () => {
      await expect(
        chat.submitQuestion('Is @Roadmap done?', undefined, undefined, [page(ROADMAP, 3, 11)])
      ).rejects.toBeInstanceOf(ChatMentionRejectedError);
    });

    expect(toastError.mock.calls).toEqual([['chat.mentions.carriedRemoved']]);
    expect(chat.carriedPages).toEqual([]);
  });

  it('lose every page once the server says that this chat takes no page mention', async () => {
    renderChat();
    await ask('@Q3 Plan against @Roadmap', [page(PLAN, 0, 8), page(ROADMAP, 17, 25)]);
    requestInstance.submitQuestion.mockRejectedValueOnce(refusal({ index: 0, reason: 'unsupported' }));

    await act(async () => {
      await expect(chat.submitQuestion('What about hiring?')).rejects.toBeInstanceOf(ChatMentionRejectedError);
    });

    expect(fetchChatSettings).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith('chat.mentions.carriedRefused');
    expect(chat.carriedPages).toEqual([]);
  });
});

describe('the pages a question carries, in a chat that reads chosen pages only', () => {
  const discovery = 'What does the onboarding wiki say about laptops?';

  beforeEach(() => {
    mockSettings = { source_mode: 'selected', rag_ids: [NOTES], mentions: { pages: true, people: true } };
    requestInstance.resolveSourceReferences.mockResolvedValue({ references: [] });
  });

  it('leave the check for more sources to a question that mentions no page itself', async () => {
    await open(answer(7), question(6, [page(PLAN, 0, 8)]));
    await ask(discovery);

    // Every later question carries the page. It must not keep the chat from offering its wiki pages.
    expect(requestInstance.resolveSourceReferences).toHaveBeenCalledWith(
      { view_ids: [], confirm: false, question: discovery },
      expect.any(AbortSignal)
    );
    expect(sentPayload().mentions).toStrictEqual([{ type: 'page', view_id: PLAN }]);
  });

  it('go with the question that waits for a choice of sources, and are sent with it', async () => {
    requestInstance.resolveSourceReferences.mockResolvedValue({ references: [{ view_id: ROADMAP, title: 'Wiki' }] });
    await open(answer(7), question(6, [page(PLAN, 0, 8)]));
    let sending!: Promise<boolean>;

    await act(async () => {
      sending = chat.submitQuestion(discovery);
    });
    expect(chat.sourceChoice).toMatchObject({ message: discovery, mentions: [{ type: 'page', view_id: PLAN }] });

    await act(async () => {
      chat.sourceChoice?.onChoose('keep');
      expect(await sending).toBe(true);
    });
    expect(sentPayload().mentions).toStrictEqual([{ type: 'page', view_id: PLAN }]);
  });

  it('do not bring the check back to a question that mentions a page itself', async () => {
    await open(answer(7), question(6, [page(PLAN, 0, 8)]));
    await ask('Is @Roadmap done?', [page(ROADMAP, 3, 11)]);

    expect(requestInstance.resolveSourceReferences).not.toHaveBeenCalled();
    expect(sentPayload().mentions).toStrictEqual([page(ROADMAP, 3, 11), { type: 'page', view_id: PLAN }]);
  });
});

describe('a chat that carries no pages', () => {
  const history = [answer(7), question(6, [page(PLAN, 0, 8)])];

  it.each<[string, () => void]>([
    ['its server knows no mentions', () => (mockSettings = { source_mode: 'workspace', rag_ids: [] })],
    [
      'this reader may mention no pages in it',
      () => (mockSettings = { source_mode: 'workspace', rag_ids: [], mentions: { pages: false, people: true } }),
    ],
    ['its settings are not read yet', () => (mockSettings = null)],
    ['the app around it draws no mentions', () => (mockDrawsMentions = false)],
  ])('shows and sends none when %s', async (_case, arrange) => {
    arrange();
    await open(...history);

    expect(chat.carriedPages).toEqual([]);
    act(() => chat.stopCarryingPage(PLAN));
    await ask('What about hiring?');
    expect(Object.keys(sentPayload()).sort()).toEqual(['content', 'message_type', 'model_name', 'prompt_id']);
  });
});
