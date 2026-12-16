import { EventEmitter } from 'events';

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import { type ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';

import en from '@/@types/translations/en.json';
import { APP_EVENTS } from '@/application/constants';
import { saveGoTrueAuth } from '@/application/session/token';
import {
  type MentionablePerson,
  MentionPersonRole,
  type MentionSearchRequest,
  MentionTargetKind,
  Role,
  type UserWorkspaceInfo,
  type View,
  ViewIconType,
  ViewLayout,
  type Workspace,
} from '@/application/types';
import { AIChat } from '@/components/ai-chat/AIChat';
import type { ChatComposerEditor } from '@/components/ai-chat/mentions/composer-model';
import { AppOutlineReaderContext } from '@/components/app/contexts/AppOutlineContext';
import { ChatMentionRejectedError } from '@/components/chat/request/mention-rejection';
import {
  AuthorType,
  type ChatMessage,
  type ChatSettings,
  MessageType,
  type SendQuestionPayload,
} from '@/components/chat/types';
import type { ChatMention } from '@/components/chat/types/mention';
import { clearMentionSearchCacheForTests } from '@/components/editor/components/panels/mention-panel/mentionSearchCache';
import * as selectionToolbarUtils from '@/components/editor/components/toolbar/selection-toolbar/utils';

/**
 * The AI chat as a reader has it, from the '@' they type to the question every reader sees: the
 * chat, its message box with the @ menu, the request, the pills of a sent question with their
 * cards, the sources chip and the pages a question carries are the real ones, put together as the
 * app puts them together. Only the server and what the app knows of the workspace (its outline,
 * its roster, the search behind the @ menu) are stand-ins.
 */

// The repository's stand-ins for lodash run a debounced function at once and call any two values equal.
jest.unmock('lodash-es');
jest.unmock('lodash-es/debounce');
// The whole AI chat with the real message box, menu, pills and cards: give a loaded CI runner room.
jest.setTimeout(15_000);

const WORKSPACE = 'workspace';
const CHAT = 'dispatch-chat';
const PLAN = '11111111-1111-4111-8111-111111111111';
const ANNIE = '22222222-2222-4222-8222-222222222222';
const READER = '33333333-3333-4333-8333-333333333333';

const i18n = createInstance();
const mockToastError = jest.fn();
const mockSearch = jest.fn();
const mockUpdatePageMention = jest.fn();
const mockOpenPagePreview = jest.fn();
const mockLoadViewMeta = jest.fn(async (): Promise<View | null> => null);
const mockGetMentionUser = jest.fn<Promise<MentionablePerson | undefined>, [string]>();
// The message boxes the chat has drawn. A test types into the last one.
const mockEditors: ChatComposerEditor[] = [];
let mockEmitter: EventEmitter;
let mockWorkspaceInfo: UserWorkspaceInfo | undefined;
let settings: ChatSettings;
let history: ChatMessage[];
let nextMessageId: number;
let outline: View[];
/** Answers the question the server is holding: it is saved, or refused with `refusal`. */
let answerQuestion: ((refusal?: Error) => void) | undefined;

const mockUser = { uuid: READER, uid: '900', name: 'Nathan', email: 'nathan@example.com' };

jest.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => mockToastError(...args) } }));
jest.mock('@/application/sync-outbox', () => ({ purgeAllOutbox: jest.fn() }));
jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => ({}) }));
jest.mock('@/application/services/domains', () => ({
  WorkspaceService: {
    searchMentions: (...args: unknown[]) => mockSearch(...args),
    updatePageMention: (...args: unknown[]) => mockUpdatePageMention(...args),
  },
  ViewService: { getMultiple: jest.fn(async () => []), getCachedMetadata: () => undefined, getCached: () => undefined },
}));
jest.mock('@/components/ai-chat/AIChatProvider', () => ({
  useAIChatContext: () => ({ selectionMode: false, drawerOpen: false, onOpenView: jest.fn(), onCloseView: jest.fn() }),
}));
jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({ loadViewMeta: mockLoadViewMeta }),
  useOpenPageModal: () => mockOpenPagePreview,
  useCurrentWorkspaceId: () => 'workspace',
  useEventEmitterOptional: () => mockEmitter,
  useGetMentionUser: () => mockGetMentionUser,
  useUserWorkspaceInfo: () => mockWorkspaceInfo,
}));
jest.mock('@/components/app/useWorkspaceMemberProfile', () => ({ useCurrentUserWorkspaceAvatar: () => undefined }));
jest.mock('@/components/main/app.hooks', () => ({
  useCurrentUser: () => mockUser,
  useCurrentUserOptional: () => mockUser,
}));
// The chat asks the server through this. The stand-in below answers in its place.
jest.mock('@/components/chat/request/chat-request', () => ({ ChatRequest: jest.fn(() => mockServer) }));
// The @ menu is placed by measuring the page, which jsdom does not lay out.
jest.mock('@/components/_shared/popover', () => ({
  Popover: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div data-testid='mention-panel'>{children}</div> : null,
  calculateOptimalOrigins: () => ({ transformOrigin: { vertical: 'top', horizontal: 'left' } }),
}));
jest.mock('@/components/ai-chat/mentions/composer-model', () => {
  const actual = jest.requireActual('@/components/ai-chat/mentions/composer-model');

  return {
    ...actual,
    withChatComposer: (...args: Parameters<typeof actual.withChatComposer>) => {
      const editor = actual.withChatComposer(...args);

      mockEditors.push(editor);
      return editor;
    },
  };
});
jest.mock('@/components/chat/components/chat-input/model-selector', () => ({ ModelSelector: () => null }));
jest.mock('@/components/chat/components/chat-input/prompt-modal', () => ({ PromptModal: () => null }));
jest.mock('@/components/chat/components/ui/format-group', () => ({ FormatGroup: () => null }));
// Answers are not the subject here, and drawing one takes the document editor.
jest.mock('@/components/chat/components/chat-messages/ai-answer', () => ({ AIAnswer: () => null }));
jest.mock('@/components/chat/components/chat-messages/assistant-message', () => ({ AssistantMessage: () => null }));
jest.mock('@/components/chat/components/chat-messages/empty-messages', () => ({ EmptyMessages: () => null }));

function view(id: string, name: string, more: Partial<View> = {}): View {
  return {
    view_id: id,
    name,
    icon: null,
    layout: ViewLayout.Document,
    extra: null,
    children: [],
    is_published: false,
    is_private: false,
    ...more,
  };
}

/** The reader's outline: the space "General" holds the page that is called `planTitle` now. */
function outlineWith(planTitle: string): View[] {
  return [view('space', 'General', { extra: { is_space: true }, children: [view(PLAN, planTitle)] })];
}

const annie: MentionablePerson = {
  uid: '7',
  person_id: ANNIE,
  name: 'Annie Lee',
  email: 'annie@example.com',
  role: MentionPersonRole.Member,
  avatar_url: null,
  cover_image_url: null,
  custom_image_url: null,
  description: null,
  invited: false,
  last_mentioned_at: null,
};

/** The app's list of workspaces, for a reader with this role in the workspace of the chat. */
function workspaceInfo(role: Role): UserWorkspaceInfo {
  const workspace: Workspace = {
    id: WORKSPACE,
    name: 'Harbor',
    icon: '',
    memberCount: 3,
    databaseStorageId: 'storage',
    createdAt: '2026-01-01T00:00:00Z',
    owner: { uid: 900, name: 'Nathan' },
    role,
  };

  return { userId: READER, selectedWorkspace: workspace, workspaces: [workspace] };
}

/** A question as the server stores it: the mentions that were sent go into `author.meta`, ids and ranges only. */
function savedQuestion({ content, mentions }: SendQuestionPayload): ChatMessage {
  return {
    message_id: nextMessageId++,
    content,
    author: {
      author_type: AuthorType.Human,
      author_uuid: READER,
      meta: { user_text: true, ...(mentions && { mentions: JSON.parse(JSON.stringify(mentions)) }) },
    },
  };
}

/** The server of one chat. A question waits until the test answers it, so that what shows meanwhile can be read. */
const mockServer = {
  getChatSettings: jest.fn(async () => settings),
  updateChatSettings: jest.fn(async () => undefined),
  fetchCurrentChatParentScope: jest.fn(async () => view('parent', 'Parent', { extra: { is_space: false } })),
  getChatMessages: jest.fn(async () => ({ messages: history, has_more: false, total: history.length })),
  getMember: jest.fn(async () => ({ uuid: READER, name: 'Nathan', email: '', avatar: '' })),
  submitQuestion: jest.fn(
    (payload: SendQuestionPayload) =>
      new Promise<ChatMessage>((resolve, reject) => {
        answerQuestion = (refusal) => (refusal ? reject(refusal) : resolve(savedQuestion(payload)));
      })
  ),
  getCurrentView: jest.fn(async () => undefined),
  resolveSourceReferences: jest.fn(),
  createViewWithContent: jest.fn(),
};

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const messageBox = () => screen.getByTestId('chat-input-message');
const sourcesChip = () => screen.getByTestId<HTMLButtonElement>('chat-input-related-views');

/** Opens the chat as the app does, and waits for what it reads first. */
async function openChat() {
  render(
    <I18nextProvider i18n={i18n}>
      <AppOutlineReaderContext.Provider value={() => outline}>
        <AIChat chatId={CHAT} />
      </AppOutlineReaderContext.Provider>
    </I18nextProvider>
  );
  await waitFor(() => expect(mockServer.getChatSettings).toHaveBeenCalled());
  await waitFor(() => expect(mockServer.getChatMessages).toHaveBeenCalled());
  await waitFor(() => expect(sourcesChip().disabled).toBe(false));
  // The box takes the focus as it appears.
  await flush();
}

async function type(text: string) {
  await act(async () => {
    mockEditors[mockEditors.length - 1].insertText(text);
  });
}

/** Picks an item of the open @ menu, as a click does. */
async function pick(name: RegExp) {
  const item = await screen.findByRole('button', { name });

  await act(async () => {
    fireEvent.mouseDown(item);
    fireEvent.click(item);
  });
  await flush();
}

async function pressEnter() {
  await act(async () => {
    fireEvent.keyDown(messageBox(), { key: 'Enter' });
  });
}

/** The server saves the question it holds, or refuses it. */
async function serverAnswers(refusal?: Error) {
  await act(async () => {
    answerQuestion?.(refusal);
    answerQuestion = undefined;
  });
  await waitFor(() => expect(sourcesChip().disabled).toBe(false));
  await flush();
}

/** What an element reads as, without the zero-width characters the box keeps the caret's places with. */
function shownText(element: Element | null) {
  return (element?.textContent ?? '').split(String.fromCharCode(0xfeff)).join('');
}

const boxPills = () => screen.queryAllByTestId('chat-input-mention');
const sentPayload = () => mockServer.submitQuestion.mock.calls[mockServer.submitQuestion.mock.calls.length - 1][0];

/** The pills the app drew in `element`: what each names, and what this reader may know of it. */
function pillsIn(element: Element | null) {
  return Array.from(element?.querySelectorAll<HTMLElement>('[data-testid="chat-question-mention"]') ?? [], (pill) => ({
    kind: pill.dataset.mentionKind,
    status: pill.dataset.status,
    text: pill.textContent,
  }));
}

/** The questions of the thread, oldest first: the id, text and inline pills of each. */
function thread() {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-message-id]'))
    .filter((row) => row.querySelector('.whitespace-pre-wrap'))
    .map((row) => ({
      id: Number(row.dataset.messageId),
      text: row.querySelector('.whitespace-pre-wrap')?.textContent,
      pills: pillsIn(row.querySelector('.whitespace-pre-wrap')),
    }))
    .reverse();
}

const carriedRow = () => screen.queryByRole('group', { name: 'From your last question' });
const card = () => screen.queryByTestId('chat-question-mention-card');

const ANNIE_PILL = { kind: 'person', status: 'member', text: '@Annie Lee' };
const PLAN_PILL = { kind: 'page', status: 'available', text: 'Q3 Plan' };

beforeAll(async () => {
  await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
  jest
    .spyOn(selectionToolbarUtils, 'getRangeRect')
    .mockReturnValue({ top: 10, left: 10, width: 1, height: 10 } as DOMRect);
  // jsdom has no `isContentEditable`, which Slate reads before it takes a key or the focus.
  Object.defineProperty(HTMLElement.prototype, 'isContentEditable', {
    configurable: true,
    get(this: HTMLElement) {
      return this.closest('[contenteditable]')?.getAttribute('contenteditable') === 'true';
    },
  });
});

// Keep the cost of loading the editor out of the first test that opens the menu.
beforeAll(async () => {
  await import('@/components/ai-chat/mentions/ChatComposerMentionMenu');
}, 60_000);

afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'isContentEditable');
});

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  clearMentionSearchCacheForTests();
  mockEditors.length = 0;
  mockEmitter = new EventEmitter();
  mockWorkspaceInfo = workspaceInfo(Role.Owner);
  answerQuestion = undefined;
  nextMessageId = 100;
  history = [];
  outline = outlineWith('Q3 Plan');
  settings = {
    name: 'Chat',
    source_mode: 'workspace',
    full_workspace: true,
    rag_ids: [],
    metadata: {},
    web_search_enabled: false,
    mentions: { pages: true, people: true },
  };
  mockGetMentionUser.mockResolvedValue(annie);
  mockSearch.mockImplementation(async (_workspaceId: string, request: MentionSearchRequest) => ({
    sections: [
      ...(request.include?.includes(MentionTargetKind.Person)
        ? [
            {
              kind: 'people',
              title: 'People',
              items: [
                {
                  kind: 'person',
                  object_id: ANNIE,
                  title: 'Annie Lee',
                  subtitle: 'annie@example.com',
                  mention: { type: 'person', person_id: ANNIE, person_name: 'Annie Lee', page_id: CHAT },
                },
              ],
            },
          ]
        : []),
      ...(request.include?.includes(MentionTargetKind.Page)
        ? [
            {
              kind: 'pages',
              title: 'Pages',
              items: [{ kind: 'page', object_id: PLAN, title: 'Q3 Plan', mention: { type: 'page', page_id: PLAN } }],
            },
          ]
        : []),
    ],
  }));
  saveGoTrueAuth(
    JSON.stringify({ access_token: 'token', refresh_token: 'refresh', expires_at: 2000000000, user: { id: READER } })
  );
});

afterEach(cleanup);

/** Writes "@Annie Lee what about @Q3 Plan?" with both mentions picked from the @ menu. */
async function writeQuestion() {
  await type('@');
  await pick(/Annie Lee/);
  await type(' what about ');
  await type('@');
  await pick(/Q3 Plan/);
  await type('?');
}

const QUESTION = '@Annie Lee what about @Q3 Plan?';
/** The question as its bubble reads: a person by '@' and their name, a page by its icon and title. */
const QUESTION_SHOWN = '@Annie Lee what about Q3 Plan?';
const QUESTION_MENTIONS: ChatMention[] = [
  { type: 'person', person_id: ANNIE, start: 0, end: 10 },
  { type: 'page', view_id: PLAN, start: 22, end: 30 },
];
/** The question as a chat that is opened again has it in its history. */
const sentBefore = (): ChatMessage =>
  savedQuestion({ content: QUESTION, message_type: MessageType.User, mentions: QUESTION_MENTIONS });

describe('a database whose first tab has a different name', () => {
  const projects = '44444444-4444-4444-8444-444444444444';
  const completed = '55555555-5555-4555-8555-555555555555';
  const databaseId = '66666666-6666-4666-8666-666666666666';
  const extra = { is_space: false, database_id: databaseId };
  const tab = view(completed, 'Completed Project', { layout: ViewLayout.Grid, extra });
  const database = view(projects, 'projects', {
    layout: ViewLayout.Grid,
    extra: { ...extra, is_database_container: true },
    children: [tab],
  });

  beforeEach(() => {
    outline = [view('space', 'General', { extra: { is_space: true }, children: [database] })];
  });

  it.each([false, true])('sends the picked database for both questions (late outline: %s)', async (late) => {
    const loaded = outline;

    if (late) outline = [];
    mockSearch.mockResolvedValue({
      sections: [
        {
          kind: 'databases',
          title: 'Databases',
          items: [{
            kind: 'database',
            object_id: databaseId,
            title: 'projects',
            mention: { type: 'database', database_id: databaseId, database_view_id: completed },
          }],
        },
      ],
    });
    await openChat();
    await type('summarize ');
    await type('@');
    await pick(/projects/);
    if (late) {
      outline = loaded;
      await act(async () => {
        mockEmitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
      });
    }

    await pressEnter();
    expect(sentPayload().content).toBe('summarize @projects');
    expect(sentPayload().mentions).toEqual([{ type: 'page', view_id: projects, start: 10, end: 19 }]);
    await serverAnswers();
    expect(thread()[0].text).toBe('summarize projects');

    await type('How many?');
    await pressEnter();
    expect(sentPayload().mentions).toEqual([{ type: 'page', view_id: projects }]);
    await serverAnswers();
  });

  it('rechecks the container after the reader gets access again', async () => {
    history = [
      savedQuestion({
        content: 'summarize @projects',
        message_type: MessageType.User,
        mentions: [{ type: 'page', view_id: completed, start: 10, end: 19 }],
      }),
    ];
    await openChat();
    expect(thread()[0].text).toBe('summarize projects');
    act(() => void mockEmitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: projects }));
    expect(thread()[0].text).toBe('summarize Completed Project');
    mockLoadViewMeta.mockResolvedValueOnce(database);
    await act(async () => {
      mockEmitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: projects });
      mockEmitter.emit(APP_EVENTS.OUTLINE_LOADED, outline);
    });
    expect(mockLoadViewMeta.mock.calls).toEqual([[projects, undefined, { authoritative: true }]]);
    expect(thread()[0].text).toBe('summarize projects');
    await type('How many?');
    await pressEnter();
    expect(sentPayload().mentions).toEqual([{ type: 'page', view_id: projects }]);
    await serverAnswers();
  });

  it('resolves a saved database when its outline arrives after the chat', async () => {
    const loaded = outline;

    mockLoadViewMeta.mockResolvedValue(null);
    outline = [];
    history = [
      savedQuestion({
        content: 'summarize @projects',
        message_type: MessageType.User,
        mentions: [{ type: 'page', view_id: completed, start: 10, end: 19 }],
      }),
    ];
    await openChat();
    outline = loaded;
    act(() => void mockEmitter.emit(APP_EVENTS.OUTLINE_LOADED, outline));
    expect(thread()[0].text).toBe('summarize projects');
    await type('How many?');
    await pressEnter();
    expect(sentPayload().mentions).toEqual([{ type: 'page', view_id: projects }]);
    await serverAnswers();
  });

  it.each([
    ['projects', 'General', projects],
    ['Completed Project', 'General / projects', completed],
  ])('shows a saved @%s in the question, Sources and the preview card', async (title, path, target) => {
    const content = 'summarize @' + title;

    history = [savedQuestion({
      content,
      message_type: MessageType.User,
      mentions: [{ type: 'page', view_id: completed, start: 10, end: content.length }],
    })];
    await openChat();
    expect(thread()[0].text).toBe('summarize ' + title);
    expect(screen.queryByTestId('chat-question-context')).toBeNull();
    expect(carriedRow()).toBeNull();
    fireEvent.click(sourcesChip());
    const list = await screen.findByRole('list', { name: 'This message' });
    const pill = within(list).getByRole('button', { name: 'Page: ' + title });

    act(() => pill.focus());
    fireEvent.keyDown(pill, { key: 'ArrowDown' });
    expect(screen.getByTestId('chat-mention-page-title').textContent).toBe(title);
    expect(screen.getByTestId('chat-mention-page-path').textContent).toBe(path);
    fireEvent.click(within(card() as HTMLElement).getByRole('button', { name: 'Open' }));
    await waitFor(() => expect(mockOpenPagePreview).toHaveBeenCalledWith(target, { placement: 'side', rowId: undefined }));
    expect(history[0].author.meta?.mentions).toEqual([{ type: 'page', view_id: completed, start: 10, end: content.length }]);
  });
});

describe('a question that mentions a person and a page', () => {
  it('is sent with what the @ menu picked, and shows it as pills from the moment it is sent', async () => {
    await openChat();
    expect(sourcesChip().textContent).toBe('All');

    await writeQuestion();
    // The box holds the question as it will be sent, and the chip counts the page. A person is no source.
    expect(shownText(messageBox())).toBe(QUESTION_SHOWN);
    expect(boxPills().map((pill) => [pill.dataset.mentionKind, shownText(pill)])).toEqual([
      ['person', '@Annie Lee'],
      ['page', 'Q3 Plan'],
    ]);
    expect(sourcesChip().textContent).toBe('All + 1');
    expect(screen.getByRole('button', { name: 'All + 1', description: 'All workspace sources and 1 mentioned page' })).toBe(
      sourcesChip()
    );

    await pressEnter();
    expect(mockServer.submitQuestion).toHaveBeenCalledTimes(1);
    expect(sentPayload()).toEqual({
      content: QUESTION,
      message_type: MessageType.User,
      prompt_id: undefined,
      model_name: undefined,
      mentions: QUESTION_MENTIONS,
    });
    await flush();

    // The server has not answered. The question is in the chat with its pills, and the box is empty.
    expect(thread()).toEqual([
      { id: expect.any(Number), text: QUESTION_SHOWN, pills: [ANNIE_PILL, PLAN_PILL] },
    ]);
    expect(thread()[0].id).not.toBe(100);
    expect(shownText(messageBox())).toBe('');

    await serverAnswers();
    // The saved question has the mentions the server stored, and shows the same pills.
    expect(thread()).toEqual([{ id: 100, text: QUESTION_SHOWN, pills: [ANNIE_PILL, PLAN_PILL] }]);

    // The sources chip counts the page without adding a second row above the composer.
    expect(carriedRow()).toBeNull();
    expect(sourcesChip().textContent).toBe('All + 1');
    await type('And hiring?');
    await pressEnter();
    expect(sentPayload().mentions).toEqual([{ type: 'page', view_id: PLAN }]);
    await flush();
    await serverAnswers();
    expect(screen.queryByTestId('chat-question-context')).toBeNull();
    expect(thread()).toEqual([
      { id: 100, text: QUESTION_SHOWN, pills: [ANNIE_PILL, PLAN_PILL] },
      { id: 101, text: 'And hiring?', pills: [] },
    ]);

    // A mention notifies no one, saves no source, and reports nothing.
    expect(mockUpdatePageMention).not.toHaveBeenCalled();
    expect(mockServer.updateChatSettings).not.toHaveBeenCalled();
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('names the page by the title it has now, for as long as the chat is open', async () => {
    history = [sentBefore()];
    await openChat();
    expect(thread()[0].pills).toEqual([ANNIE_PILL, PLAN_PILL]);

    outline = outlineWith('Q3 Plan (final)');
    act(() => void mockEmitter.emit(APP_EVENTS.OUTLINE_LOADED, outline));

    // What was sent is unchanged. What the reader sees is the page as it is.
    expect(thread()[0]).toMatchObject({
      text: '@Annie Lee what about Q3 Plan (final)?',
      pills: [ANNIE_PILL, { ...PLAN_PILL, text: 'Q3 Plan (final)' }],
    });
    fireEvent.click(sourcesChip());
    const sources = await screen.findByRole('list', { name: 'This message' });

    expect(pillsIn(sources)).toEqual([{ ...PLAN_PILL, text: 'Q3 Plan (final)' }]);
  });

  it('opens the page beside the chat from its card, and shows who the person is', async () => {
    history = [sentBefore()];
    await openChat();
    const [bubble] = Array.from(document.querySelectorAll<HTMLElement>('[data-message-id="100"] .whitespace-pre-wrap'));
    const [person, page] = within(bubble).getAllByTestId('chat-question-mention');

    act(() => page.focus());
    fireEvent.keyDown(page, { key: 'F10', shiftKey: true });
    const pageCard = within(card() as HTMLElement);

    expect(card()?.getAttribute('aria-label')).toBe('Page: Q3 Plan');
    expect(pageCard.getByTestId('chat-mention-page-title').textContent).toBe('Q3 Plan');
    expect(pageCard.getByTestId('chat-mention-page-path').textContent).toBe('General');
    expect(pageCard.getByTestId('chat-mention-page-layout').textContent).toBe('Document');
    fireEvent.click(pageCard.getByRole('button', { name: 'Open' }));
    // Beside the chat, as the sources of an answer open. The chat stays where it is.
    expect(mockOpenPagePreview.mock.calls).toEqual([[PLAN, { placement: 'side', rowId: undefined }]]);
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(page);

    act(() => person.focus());
    fireEvent.keyDown(person, { key: 'ArrowDown' });
    const personCard = within(card() as HTMLElement);

    expect(card()?.getAttribute('aria-label')).toBe('Person: Annie Lee');
    expect(personCard.getByTestId('chat-mention-person-name').textContent).toBe('Annie Lee');
    // The owner of the workspace may see how to reach a member.
    expect(personCard.getByTestId('chat-mention-person-email').textContent).toBe('annie@example.com');
    expect(personCard.getByTestId('chat-mention-person-role').textContent).toBe('Member');
    fireEvent.keyDown(card() as HTMLElement, { key: 'Escape' });
    expect(card()).toBeNull();
    expect(document.activeElement).toBe(person);
    // Nothing of the page was loaded for either card.
    expect(mockLoadViewMeta).not.toHaveBeenCalled();
  });

  it('keeps the closed picker and the sent page pill out of ordinary text edits', async () => {
    const panelModule = await import('@/components/editor/components/panels/mention-panel/MentionPanel');
    const pageModule = await import('@/components/ai-chat/mentions/QuestionPagePill');
    const panel = jest.spyOn(panelModule, 'MentionPanel');
    const page = jest.spyOn(pageModule, 'QuestionPagePill');

    try {
      history = [sentBefore()];
      await openChat();
      expect(thread()[0].pills).toEqual([ANNIE_PILL, PLAN_PILL]);
      expect(carriedRow()).toBeNull();
      expect(screen.queryByTestId('mention-panel')).toBeNull();
      expect(panel).not.toHaveBeenCalled();
      page.mockClear();
      for (const letter of 'hello world!') await type(letter);
      expect(shownText(messageBox())).toBe('hello world!');
      expect(mockSearch).not.toHaveBeenCalled();
      expect(panel).not.toHaveBeenCalled();
      expect(page).not.toHaveBeenCalled();
    } finally {
      panel.mockRestore();
      page.mockRestore();
    }
  });

  it('updates an open page card when the page moves to a private space', async () => {
    history = [sentBefore()];
    await openChat();
    const page = screen.getByRole('button', { name: 'Page: Q3 Plan' });

    act(() => page.focus());
    fireEvent.keyDown(page, { key: 'ArrowDown' });
    expect(screen.getByTestId('chat-mention-page-path').textContent).toBe('General');
    outline = [
      view('space2', 'Finance', { extra: { is_space: true }, is_private: true, children: [view(PLAN, 'Q3 Plan')] }),
    ];
    act(() => void mockEmitter.emit(APP_EVENTS.OUTLINE_LOADED, outline));
    await flush();
    expect(screen.getByTestId('chat-mention-page-path').textContent).toBe('Finance');
    expect(screen.getByTestId('chat-mention-page-private')).toBeTruthy();
  });

  it('updates just the draft icon as the page appears and leaves the outline, without looking it up', async () => {
    outline = [];
    await openChat();
    await type('@');
    await pick(/Q3 Plan/);
    const pill = boxPills()[0];

    outline = [view(PLAN, 'Renamed', { icon: { ty: ViewIconType.Emoji, value: '📊' } })];
    act(() => void mockEmitter.emit(APP_EVENTS.OUTLINE_LOADED, outline));
    expect(shownText(pill)).toBe('📊Q3 Plan');
    outline = [];
    act(() => void mockEmitter.emit(APP_EVENTS.OUTLINE_LOADED, outline));
    await flush();
    expect(shownText(pill)).toBe('Q3 Plan');
    expect(mockLoadViewMeta).not.toHaveBeenCalled();
  });

  it('closes the open menu on a newer draft when source confirmation makes the box read-only', async () => {
    settings = { ...settings, source_mode: 'selected', full_workspace: false, rag_ids: [PLAN] };
    let answer!: (preview: { references: []; fallbackText: string }) => void;

    mockServer.resolveSourceReferences.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    await openChat();
    await type('question');
    await pressEnter();
    await waitFor(() => expect(mockServer.resolveSourceReferences).toHaveBeenCalled());
    await type(' ');
    await type('@');
    await screen.findByRole('button', { name: /Annie Lee/ });
    await act(async () => answer({ references: [], fallbackText: 'Choose sources' }));
    await flush();

    expect(messageBox().getAttribute('aria-readonly')).toBe('true');
    expect(screen.queryByTestId('mention-panel')).toBeNull();
    expect(shownText(messageBox())).toBe('question @');
  });

  it('retries with only the person after the server disables page mentions', async () => {
    await openChat();
    await writeQuestion();
    await pressEnter();
    await flush();
    expect(sentPayload().mentions).toEqual(QUESTION_MENTIONS);

    settings = { ...settings, mentions: { pages: false, people: true } };
    await serverAnswers(
      new ChatMentionRejectedError({ code: 1008, message: 'Invalid' }, [{ index: 1, reason: 'unsupported' }])
    );
    expect(screen.getByTestId('chat-input-mention-refusals')).toBeTruthy();
    expect(sourcesChip().textContent).toBe('All');
    await pressEnter();
    await flush();
    expect(sentPayload()).toMatchObject({ content: QUESTION, mentions: [QUESTION_MENTIONS[0]] });
    expect(shownText(messageBox())).toBe('');
  });

  it('shows a private reply for a page revoked between picking and sending', async () => {
    await openChat();
    await writeQuestion();
    await pressEnter();
    await flush();
    await serverAnswers(
      new ChatMentionRejectedError({ code: 1008, message: 'Invalid' }, [{ index: 1, reason: 'unavailable' }])
    );

    expect(screen.getByTestId('chat-source-failure').textContent).toContain('You don’t have permission to read the page “Q3 Plan”');
    expect(thread()).toEqual([]);
    expect(shownText(messageBox())).toBe(QUESTION_SHOWN);
    expect(mockToastError).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Remove the mention of Q3 Plan' }));
    await pressEnter();
    await flush();
    expect(screen.queryByTestId('chat-source-failure')).toBeNull();
    await serverAnswers();
  });

  it('comes back to the box when the server refuses the page, with the pill marked and the reason given', async () => {
    await openChat();
    await writeQuestion();
    await pressEnter();
    await flush();
    expect(thread()).toHaveLength(1);

    await serverAnswers(
      new ChatMentionRejectedError({ code: 1008, message: 'This request isn’t valid.' }, [{ index: 1, reason: 'not_shared' }])
    );

    // Nothing was stored, so nothing stays in the chat and no page is carried.
    expect(thread()).toEqual([]);
    expect(carriedRow()).toBeNull();
    expect(shownText(messageBox())).toBe(QUESTION_SHOWN);
    expect(boxPills().map((pill) => pill.dataset.refused)).toEqual([undefined, 'not_shared']);
    const refusals = within(screen.getByTestId('chat-input-mention-refusals'));

    expect(refusals.getByRole('listitem').textContent).toContain(
      '@Q3 Plan Not everyone in this chat can open this page'
    );
    // The reason stands beside what caused it, so no toast repeats it.
    expect(mockToastError).not.toHaveBeenCalled();

    fireEvent.click(refusals.getByRole('button', { name: 'Remove the mention of Q3 Plan' }));
    await flush();
    expect(shownText(messageBox())).toBe('@Annie Lee what about ?');
    expect(screen.queryByTestId('chat-input-mention-refusals')).toBeNull();
    expect(sourcesChip().textContent).toBe('All');

    await pressEnter();
    expect(sentPayload().mentions).toEqual([QUESTION_MENTIONS[0]]);
  });
});

describe('a chat whose server knows no mentions', () => {
  it('keeps the plain message box, and sends a question as it always did', async () => {
    settings = { ...settings, mentions: undefined };
    await openChat();

    const box = messageBox();

    expect(box.tagName).toBe('TEXTAREA');
    fireEvent.change(box, { target: { value: 'mail @annie about the plan' } });
    expect(screen.queryByTestId('mention-panel')).toBeNull();
    expect(mockSearch).not.toHaveBeenCalled();
    expect(sourcesChip().textContent).toBe('All');

    fireEvent.click(screen.getByTestId('chat-input-send'));
    await waitFor(() => expect(mockServer.submitQuestion).toHaveBeenCalledTimes(1));
    expect(sentPayload()).toEqual({
      content: 'mail @annie about the plan',
      message_type: MessageType.User,
      prompt_id: undefined,
      model_name: undefined,
    });
    await flush();
    await serverAnswers();

    expect(thread()).toEqual([{ id: 100, text: 'mail @annie about the plan', pills: [] }]);
    expect(carriedRow()).toBeNull();
  });

  it('explains a refusal when mentions become unsupported and clears a successful plain retry', async () => {
    await openChat();
    await writeQuestion();
    await pressEnter();
    await flush();
    settings = { ...settings, mentions: undefined };
    await serverAnswers(
      new ChatMentionRejectedError({ code: 1008, message: 'Invalid request' }, [{ index: 1, reason: 'unsupported' }])
    );
    expect(messageBox().tagName).toBe('TEXTAREA');
    expect((messageBox() as HTMLTextAreaElement).value).toBe(QUESTION);
    expect(screen.getByRole('alert').textContent).toContain('@Q3 Plan Pages can’t be mentioned in this chat');
    expect(mockToastError).not.toHaveBeenCalled();

    await pressEnter();
    await flush();
    expect(sentPayload().mentions).toBeUndefined();
    await serverAnswers();
    expect(thread()).toHaveLength(1);
    expect(thread()[0]).toMatchObject({ text: QUESTION, pills: [] });
    expect(screen.queryByRole('alert')).toBeNull();
    expect((messageBox() as HTMLTextAreaElement).value).toBe('');
  });
});
