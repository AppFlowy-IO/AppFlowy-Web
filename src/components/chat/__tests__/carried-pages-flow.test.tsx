import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';

import en from '@/@types/translations/en.json';
import { saveGoTrueAuth } from '@/application/session/token';
import Main from '@/components/chat/chat/main';
import type { ChatRequest } from '@/components/chat/request/chat-request';
import {
  AuthorType,
  type ChatMentionComposerProps,
  type ChatMessage,
  type ChatSettings,
  type QuestionMentionProps,
  type SendQuestionPayload,
  ViewLayout,
} from '@/components/chat/types';
import type { ChatMention } from '@/components/chat/types/mention';
import { TooltipProvider } from '@/components/ui/tooltip';

/**
 * The chat as a whole, from its history to the request it sends: the message box, the sources
 * chip, the thread and what keeps them together are the real ones. Only the server, the answers
 * and what the app around the chat supplies (the message box with the @ menu, and how a mention
 * is drawn) are stand-ins.
 */

// The whole chat with its provider, message box, chip and thread: give a loaded CI runner room.
jest.setTimeout(15_000);

const PLAN = '11111111-1111-4111-8111-111111111111';
const ROADMAP = '33333333-3333-4333-8333-333333333333';
const READER = 'reader';
const TITLES: Record<string, string> = { [PLAN]: 'Q3 Plan', [ROADMAP]: 'Roadmap' };

const i18n = createInstance();
const mockToastError = jest.fn();
let settings: ChatSettings;
let history: ChatMessage[];
let nextMessageId: number;
// What the chat last gave its message box.
let mockBox: ChatMentionComposerProps | undefined;

jest.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => mockToastError(...args) } }));
jest.mock('@/application/sync-outbox', () => ({ purgeAllOutbox: jest.fn() }));
// The repository's stand-in saves on every flush, with nothing to save. This one waits for a choice.
jest.mock('lodash-es/debounce', () => ({
  __esModule: true,
  default: (save: (...args: unknown[]) => unknown) => {
    let pending: unknown[] | undefined;
    const flush = () => {
      const args = pending;

      pending = undefined;
      return args && save(...args);
    };

    return Object.assign((...args: unknown[]) => void (pending = args), { flush, cancel: () => void (pending = undefined) });
  },
}));
jest.mock('@/components/chat/components/chat-input/model-selector', () => ({ ModelSelector: () => null }));
jest.mock('@/components/chat/components/chat-input/prompt-modal', () => ({ PromptModal: () => null }));
jest.mock('@/components/chat/components/ui/format-group', () => ({ FormatGroup: () => null }));
// Answers are not the subject here, and drawing one takes the document editor.
jest.mock('@/components/chat/components/chat-messages/ai-answer', () => ({ AIAnswer: () => null }));
jest.mock('@/components/chat/components/chat-messages/assistant-message', () => ({ AssistantMessage: () => null }));
jest.mock('@/components/chat/components/chat-messages/empty-messages', () => ({ EmptyMessages: () => null }));

const page = (viewId: string, start?: number, end?: number): ChatMention =>
  start === undefined ? { type: 'page', view_id: viewId } : { type: 'page', view_id: viewId, start, end };

function question(id: number, content: string, mentions?: ChatMention[], author = READER): ChatMessage {
  return {
    message_id: id,
    content,
    author: {
      author_type: AuthorType.Human,
      author_uuid: author,
      meta: { user_text: true, ...(mentions && { mentions: JSON.parse(JSON.stringify(mentions)) }) },
    },
  };
}

function answer(id: number): ChatMessage {
  return { message_id: id, content: 'An answer', author: { author_type: AuthorType.AI, author_uuid: 'ai' } };
}

/** The server: it keeps the settings and the history of one chat, and stores a question with what was sent. */
const server = {
  getChatSettings: jest.fn(async () => settings),
  updateChatSettings: jest.fn(async () => undefined),
  fetchCurrentChatParentScope: jest.fn(async () => ({
    view_id: 'parent',
    name: 'Parent',
    icon: null,
    layout: ViewLayout.Document,
    extra: { is_space: false },
    children: [],
    is_private: false,
  })),
  getChatMessages: jest.fn(async () => ({ messages: history, has_more: false, total: history.length })),
  getMember: jest.fn(async () => ({ uuid: READER, name: 'Nathan', email: '', avatar: '' })),
  submitQuestion: jest.fn(async (payload: SendQuestionPayload) =>
    question(nextMessageId++, payload.content, payload.mentions)
  ),
  getCurrentView: jest.fn(async () => undefined),
  resolveSourceReferences: jest.fn(),
};

/** The app's message box with the @ menu. The test types into it through what the chat gave it. */
function MentionBox(props: ChatMentionComposerProps) {
  mockBox = props;
  return <div data-testid='mention-box'>{props.value.content}</div>;
}

/** What the app draws for a mention: a pill with the title this reader may see now. */
function renderQuestionMention({ mention }: QuestionMentionProps) {
  return <span data-testid='pill'>{mention.type === 'page' ? TITLES[mention.view_id] : mention.person_id}</span>;
}

/** Opens the chat and waits for what it reads first. `withMentions`: its settings give it the box with the @ menu. */
async function openChat(withMentions = true) {
  render(
    <I18nextProvider i18n={i18n}>
      <TooltipProvider>
        <Main
          workspaceId='workspace'
          chatId='chat'
          requestInstance={server as unknown as ChatRequest}
          currentUser={{ uuid: READER, name: 'Nathan', email: '', avatar: '' }}
          mentionComposer={MentionBox}
          renderQuestionMention={renderQuestionMention}
        />
      </TooltipProvider>
    </I18nextProvider>
  );
  // The settings say what the chat allows, and the history says what was asked last.
  await waitFor(() => expect(server.getChatSettings).toHaveBeenCalled());
  await waitFor(() => expect(server.getChatMessages).toHaveBeenCalled());
  await waitFor(() => expect(screen.getByTestId<HTMLButtonElement>('chat-input-related-views').disabled).toBe(false));
  if (withMentions) await waitFor(() => expect(mockBox).toBeDefined());
}

async function ask(content: string, mentions: ChatMention[] = []) {
  act(() => mockBox?.onChange({ content, mentions }));
  fireEvent.click(screen.getByTestId('chat-input-send'));
  await waitFor(() => expect(screen.getByTestId<HTMLButtonElement>('chat-input-related-views').disabled).toBe(false));
}

const carriedRow = () => screen.queryByRole('group', { name: 'From your last question' });
const carriedTitles = () =>
  within(carriedRow() as HTMLElement)
    .getAllByTestId('pill')
    .map((pill) => pill.textContent);
const sourcesChip = () => screen.getByTestId('chat-input-related-views').textContent;
const sentMentions = () => server.submitQuestion.mock.calls[server.submitQuestion.mock.calls.length - 1][0].mentions;
/** The questions of the thread, oldest first: the pages each carried, and its text. */
const thread = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-message-id]'))
    .filter((row) => row.querySelector('.whitespace-pre-wrap'))
    .map((row) => ({
      context: Array.from(
        row.querySelectorAll('[data-testid="chat-question-context"] [data-testid="pill"]'),
        (pill) => pill.textContent
      ),
      text: row.querySelector('.whitespace-pre-wrap')?.textContent,
    }))
    .reverse();

beforeAll(async () => {
  await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
});

beforeEach(() => {
  jest.clearAllMocks();
  mockBox = undefined;
  nextMessageId = 100;
  settings = {
    name: 'Chat',
    source_mode: 'workspace',
    full_workspace: true,
    rag_ids: [],
    metadata: {},
    web_search_enabled: false,
    mentions: { pages: true, people: true },
  };
  history = [];
  saveGoTrueAuth(
    JSON.stringify({ access_token: 'token', refresh_token: 'refresh', expires_at: 2000000000, user: { id: READER } })
  );
});

describe('a chat whose reader mentions a page and asks on', () => {
  it('carries the page from one question to the next, on screen all the way', async () => {
    await openChat();
    expect(carriedRow()).toBeNull();
    expect(sourcesChip()).toBe('All');

    // While the page is a pill in the box, the chip counts it.
    act(() => mockBox?.onChange({ content: '@Q3 Plan summarize', mentions: [page(PLAN, 0, 8)] }));
    expect(sourcesChip()).toBe('All + 1');

    await ask('@Q3 Plan summarize', [page(PLAN, 0, 8)]);
    expect(sentMentions()).toStrictEqual([page(PLAN, 0, 8)]);
    // The box is empty again, and the page stays above it for the next question.
    expect(mockBox?.value).toEqual({ content: '', mentions: [] });
    expect(carriedTitles()).toEqual(['Q3 Plan']);
    expect(sourcesChip()).toBe('All + 1');

    await ask('What about hiring?');
    expect(sentMentions()).toStrictEqual([{ type: 'page', view_id: PLAN }]);
    expect(carriedTitles()).toEqual(['Q3 Plan']);

    await ask('Compare with @Roadmap', [page(ROADMAP, 13, 21)]);
    expect(sentMentions()).toStrictEqual([page(ROADMAP, 13, 21), { type: 'page', view_id: PLAN }]);
    expect(carriedTitles()).toEqual(['Roadmap', 'Q3 Plan']);
    expect(sourcesChip()).toBe('All + 2');

    // Every question shows what it was sent with: a pill in its text, or the row above it.
    expect(thread()).toEqual([
      { context: [], text: 'Q3 Plan summarize' },
      { context: ['Q3 Plan'], text: 'What about hiring?' },
      { context: ['Q3 Plan'], text: 'Compare with Roadmap' },
    ]);
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('stops carrying a page that the reader takes out, and sends the next question without it', async () => {
    await openChat();
    await ask('@Q3 Plan against @Roadmap', [page(PLAN, 0, 8), page(ROADMAP, 17, 25)]);
    expect(carriedTitles()).toEqual(['Q3 Plan', 'Roadmap']);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Q3 Plan' }));
    expect(carriedTitles()).toEqual(['Roadmap']);
    expect(sourcesChip()).toBe('All + 1');

    await ask('What about hiring?');
    expect(sentMentions()).toStrictEqual([{ type: 'page', view_id: ROADMAP }]);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Roadmap' }));
    expect(carriedRow()).toBeNull();
    expect(sourcesChip()).toBe('All');

    await ask('And the budget?');
    expect(sentMentions()).toBeUndefined();
    expect(carriedRow()).toBeNull();
    expect(thread().map(({ context }) => context)).toEqual([[], ['Roadmap'], []]);
  });
});

describe('the sources popover of a chat whose message mentions pages', () => {
  const group = () => screen.getByRole('list', { name: 'This message' });
  const listed = () => within(group()).getAllByTestId('pill').map((pill) => pill.textContent);

  it('lists what the message would be sent with, and takes a page out of the box or out of what is carried', async () => {
    await openChat();
    await ask('@Q3 Plan summarize', [page(PLAN, 0, 8)]);
    // The next message mentions the roadmap itself and carries the plan.
    act(() => mockBox?.onChange({ content: 'Compare with @Roadmap', mentions: [page(ROADMAP, 13, 21)] }));
    fireEvent.click(screen.getByTestId('chat-input-related-views'));
    // The popover reads the pages of the chat again as it opens.
    await waitFor(() => expect(server.fetchCurrentChatParentScope).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId<HTMLButtonElement>('chat-input-related-views').disabled).toBe(false));

    expect(listed()).toEqual(['Roadmap', 'Q3 Plan']);
    expect(within(group()).getAllByText('From your last question')).toHaveLength(1);

    // The carried page: its chip above the box goes too.
    fireEvent.click(within(group()).getByRole('button', { name: 'Remove Q3 Plan' }));
    expect(listed()).toEqual(['Roadmap']);
    expect(carriedRow()).toBeNull();
    expect(mockBox?.value.content).toBe('Compare with @Roadmap');
    expect(sourcesChip()).toBe('All + 1');

    // The page of the text: its pill leaves the box, and with it the group.
    fireEvent.click(within(group()).getByRole('button', { name: 'Remove Roadmap' }));
    expect(mockBox?.value).toEqual({ content: 'Compare with ', mentions: [] });
    expect(screen.queryByText('This message')).toBeNull();
    expect(sourcesChip()).toBe('All');
    // The saved sources of the chat were never touched.
    expect(server.updateChatSettings).not.toHaveBeenCalled();
  });
});

describe('a chat that is opened again', () => {
  it("shows the pages of the reader's last question above the message box, and sends them with the next one", async () => {
    history = [
      answer(9),
      question(8, '@Roadmap is late', [page(ROADMAP, 0, 8)], 'someone-else'),
      answer(7),
      question(6, 'And hiring?', [page(PLAN)]),
      answer(5),
      question(4, '@Q3 Plan summarize', [page(PLAN, 0, 8)]),
    ];
    await openChat();

    expect(carriedTitles()).toEqual(['Q3 Plan']);
    expect(sourcesChip()).toBe('All + 1');
    // The history shows what each question was sent with, for every reader of the chat.
    expect(thread()).toEqual([
      { context: [], text: 'Q3 Plan summarize' },
      { context: ['Q3 Plan'], text: 'And hiring?' },
      { context: [], text: 'Roadmap is late' },
    ]);

    await ask('And the budget?');
    expect(sentMentions()).toStrictEqual([{ type: 'page', view_id: PLAN }]);
  });

  it.each<[string, Partial<ChatSettings>]>([
    ['its server knows no mentions', { mentions: undefined }],
    ['this reader may mention no pages in it', { mentions: { pages: false, people: true } }],
  ])('carries nothing when %s, and reads "All" as any chat of the whole workspace', async (_case, change) => {
    settings = { ...settings, ...change };
    history = [answer(7), question(6, '@Q3 Plan summarize', [page(PLAN, 0, 8)])];
    await openChat(false);

    expect(carriedRow()).toBeNull();
    expect(sourcesChip()).toBe('All');
    // The question that was sent with a page still shows it, to every reader.
    expect(thread()).toEqual([{ context: [], text: 'Q3 Plan summarize' }]);
  });
});
