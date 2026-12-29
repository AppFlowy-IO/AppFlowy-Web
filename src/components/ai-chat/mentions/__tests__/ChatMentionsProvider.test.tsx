import { EventEmitter } from 'events';

import { act, fireEvent, render, screen } from '@testing-library/react';

import { APP_EVENTS } from '@/application/constants';
import { ViewMetadataError } from '@/application/errors/view-metadata-error';
import {
  type MentionablePerson,
  MentionPersonRole,
  Role,
  type UserWorkspaceInfo,
  type View,
  ViewLayout,
  type Workspace,
} from '@/application/types';
import { AppOutlineContext, AppOutlineReaderContext } from '@/components/app/contexts/AppOutlineContext';
import { ChatContext } from '@/components/chat/chat/context';
import { QuestionContent } from '@/components/chat/components/chat-messages/question-content';
import type { ChatRequest } from '@/components/chat/request/chat-request';
import type { ChatMention } from '@/components/chat/types/mention';

import { ChatMentionsProvider } from '../ChatMentionsProvider';
import { MENTION_CARD_HIDE_MS, MENTION_CARD_SHOW_MS } from '../MentionPill';
import { renderQuestionMention } from '../QuestionMention';

// The repository's lodash mock runs a debounced function at once. The pause before a card is part of what is tested.
jest.unmock('lodash-es');

const WORKSPACE = 'team';
const PLAN = '11111111-1111-4111-8111-111111111111';
const BUDGET = '44444444-4444-4444-8444-444444444444';
const ROADMAP = '55555555-5555-4555-8555-555555555555';
const ANNIE = '22222222-2222-4222-8222-222222222222';

// The server's batched read of several pages.
const mockGetMultiple = jest.fn<Promise<View[]>, [string, string[], number]>();
// What the app offers: its lookup of one page and its roster, and what a pill must never use.
const mockLoadViewMeta = jest.fn<Promise<View | null>, [string, unknown?, unknown?]>();
const mockGetMentionUser = jest.fn<Promise<MentionablePerson | undefined>, [string]>();
const mockLoadView = jest.fn();
const mockToView = jest.fn();
const mockOpenPageModal = jest.fn();
let mockEmitter: EventEmitter | undefined;
let mockWorkspaceInfo: UserWorkspaceInfo | undefined;
let mockUser: { uuid: string; uid: string } | undefined;
// The app makes its page lookup anew when its trash changes. This is the one it offers now.
let mockLookup: typeof mockLoadViewMeta;

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: jest.requireActual('./english').inEnglish }),
}));
jest.mock('@/application/services/domains', () => ({
  ViewService: {
    getMultiple: (...args: [string, string[], number]) => mockGetMultiple(...args),
    getCachedMetadata: () => undefined,
    getCached: () => undefined,
  },
}));
jest.mock('@/components/app/app.hooks', () => ({
  useEventEmitterOptional: () => mockEmitter,
  useGetMentionUser: () => mockGetMentionUser,
  useUserWorkspaceInfo: () => mockWorkspaceInfo,
  useAppOperations: () => ({
    loadViewMeta: mockLookup,
    loadView: mockLoadView,
    toView: mockToView,
    openPageModal: mockOpenPageModal,
  }),
}));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUser: () => mockUser }));

function view(id: string, name: string, children: View[] = []): View {
  return {
    view_id: id,
    name,
    icon: null,
    layout: ViewLayout.Document,
    extra: null,
    children,
    is_published: false,
    is_private: false,
  };
}

function workspace(id: string, role: Role | undefined): Workspace {
  return {
    id,
    name: id,
    icon: '',
    memberCount: 3,
    databaseStorageId: 'storage',
    createdAt: '2026-01-01T00:00:00Z',
    owner: { uid: 900, name: 'Owner' },
    role,
  };
}

/** The app's list of workspaces for a reader with this role in the workspace of the chat. */
function workspaceInfo(role: Role | undefined): UserWorkspaceInfo {
  const selected = workspace(WORKSPACE, role);

  return { userId: 'reader', selectedWorkspace: selected, workspaces: [selected] };
}

const annie: MentionablePerson = {
  uid: '7',
  person_id: ANNIE,
  name: 'Annie Lee-Smith',
  email: 'annie@example.com',
  role: MentionPersonRole.Member,
  avatar_url: null,
  cover_image_url: null,
  custom_image_url: null,
  description: 'Leads planning',
  invited: false,
  last_mentioned_at: null,
};

const question = {
  content: '@Q3 Plan, @Budget and @Roadmap: what did @Annie Lee commit to?',
  mentions: [
    { type: 'page', view_id: PLAN, start: 0, end: 8 },
    { type: 'page', view_id: BUDGET, start: 10, end: 17 },
    { type: 'page', view_id: ROADMAP, start: 22, end: 30 },
    { type: 'person', person_id: ANNIE, start: 41, end: 51 },
  ] as ChatMention[],
};

const onOpenView = jest.fn();
const requestInstance = {} as ChatRequest;
let outline: View[];
// One function for as long as the app runs, as the app's own.
const readOutline = () => outline;

/** The AI chat's host around one sent question. */
function Host({ chatId = 'chat' }: { chatId?: string }) {
  return (
    <AppOutlineReaderContext.Provider value={readOutline}>
      <ChatMentionsProvider workspaceId={WORKSPACE} chatId={chatId}>
        <ChatContext.Provider
          value={{ workspaceId: WORKSPACE, chatId, requestInstance, onOpenView, renderQuestionMention }}
        >
          <p data-testid='bubble'>
            <QuestionContent content={question.content} mentions={question.mentions} />
          </p>
        </ChatContext.Provider>
      </ChatMentionsProvider>
    </AppOutlineReaderContext.Provider>
  );
}

/** Lets every answer that is on its way arrive. */
async function settle() {
  await act(async () => {
    for (let tick = 0; tick < 20; tick++) await Promise.resolve();
  });
}

const bubble = () => screen.getByTestId('bubble').textContent;
const pill = (name: string) => screen.getByRole('button', { name });
const card = () => screen.queryByTestId('chat-question-mention-card');
const pageRequests = () => ({ batched: mockGetMultiple.mock.calls.length, alone: mockLookup.mock.calls.length });

/** Rests the pointer on a pill until its card is open. */
function hover(element: HTMLElement) {
  fireEvent.mouseEnter(element);
  act(() => void jest.advanceTimersByTime(MENTION_CARD_SHOW_MS));
  return card() as HTMLElement;
}

beforeEach(() => {
  jest.clearAllMocks();
  // The store asks for pages in a microtask, which must run as it does in a browser.
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  outline = [view('space', 'General', [view(PLAN, 'Q3 Plan (final)')])];
  mockEmitter = new EventEmitter();
  mockWorkspaceInfo = workspaceInfo(Role.Member);
  mockUser = { uuid: 'reader', uid: '42' };
  mockLookup = mockLoadViewMeta;
  mockGetMultiple.mockResolvedValue([view(BUDGET, 'Budget 2027'), view(ROADMAP, 'Roadmap')]);
  mockLoadViewMeta.mockRejectedValue(new ViewMetadataError('not_found'));
  mockGetMentionUser.mockResolvedValue(annie);
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

describe('the pills of a chat, for a member', () => {
  it('are filled from the outline, one request for the other pages, and the roster', async () => {
    render(<Host />);
    await settle();

    expect(bubble()).toBe('Q3 Plan (final), Budget 2027 and Roadmap: what did @Annie Lee-Smith commit to?');
    expect(mockGetMultiple.mock.calls).toEqual([[WORKSPACE, [BUDGET, ROADMAP], 1]]);
    expect(mockLoadViewMeta).not.toHaveBeenCalled();
    expect(mockGetMentionUser.mock.calls).toEqual([[ANNIE]]);
  });

  it('show a card under the pointer without loading, opening or going to the page', async () => {
    render(<Host />);
    await settle();
    jest.clearAllMocks();

    expect(hover(pill('Page: Budget 2027')).textContent).toContain('Budget 2027');
    fireEvent.mouseLeave(pill('Page: Budget 2027'));
    act(() => void jest.advanceTimersByTime(MENTION_CARD_HIDE_MS));
    expect(hover(pill('Page: Q3 Plan (final)')).textContent).toContain('General');
    await settle();

    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
    for (const used of [mockLoadView, mockToView, mockOpenPageModal, onOpenView]) expect(used).not.toHaveBeenCalled();
  });

  it('open a page through the chat alone when they are clicked', async () => {
    render(<Host />);
    await settle();
    jest.clearAllMocks();

    fireEvent.click(pill('Page: Budget 2027'));
    await settle();

    expect(onOpenView.mock.calls).toEqual([[BUDGET]]);
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
    for (const used of [mockLoadView, mockToView, mockOpenPageModal]) expect(used).not.toHaveBeenCalled();
  });

  it('show the e-mail address of a person', async () => {
    render(<Host />);
    await settle();

    expect(hover(pill('Person: Annie Lee-Smith')).textContent).toContain('annie@example.com');
  });

  it('respect the trash list the app loaded before the chat opened', async () => {
    render(
      <AppOutlineContext.Provider value={{ trashList: [view(PLAN, 'Q3 Plan')] }}>
        <Host />
      </AppOutlineContext.Provider>
    );
    await settle();
    expect(bubble()).toContain('Page in Trash, Budget 2027');

    act(() => void mockEmitter?.emit(APP_EVENTS.TRASH_UPDATED, { workspaceId: WORKSPACE, trashItems: [] }));
    expect(bubble()).toContain('Q3 Plan (final), Budget 2027');
    expect(mockGetMultiple).toHaveBeenCalledTimes(1);
  });

  it('follow a rename that the app announces', async () => {
    render(<Host />);
    await settle();

    act(() => void mockEmitter?.emit(APP_EVENTS.VIEW_META_CHANGED, view(PLAN, 'Q4 Plan')));

    expect(bubble()).toBe('Q4 Plan, Budget 2027 and Roadmap: what did @Annie Lee-Smith commit to?');
  });

  it('ask through the page lookup the app offers now, and keep what they know when the app makes a new one', async () => {
    mockGetMultiple.mockResolvedValue([view(BUDGET, 'Budget 2027')]);
    mockLoadViewMeta.mockRejectedValue(new Error('Network Error'));
    const { rerender } = render(<Host />);

    await settle();
    expect(bubble()).toBe('Q3 Plan (final), Budget 2027 and Couldn’t load page: what did @Annie Lee-Smith commit to?');

    // The trash changed, so the app has a new lookup.
    mockLookup = jest.fn().mockResolvedValue(view(ROADMAP, 'Roadmap'));
    rerender(<Host />);
    await settle();
    // Nothing is asked for again because of that.
    expect(mockGetMultiple).toHaveBeenCalledTimes(1);
    expect(mockGetMentionUser).toHaveBeenCalledTimes(1);
    expect(mockLookup).not.toHaveBeenCalled();

    fireEvent.click(pill('Page: Couldn’t load page'));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await settle();

    expect(mockLookup.mock.calls).toEqual([[ROADMAP, undefined, { authoritative: true }]]);
    expect(bubble()).toBe('Q3 Plan (final), Budget 2027 and Roadmap: what did @Annie Lee-Smith commit to?');
  });
});

describe('the pills of a chat, for a guest', () => {
  beforeEach(() => {
    mockWorkspaceInfo = workspaceInfo(Role.Guest);
  });

  it('are filled from the outline alone: no page is asked for, and a page outside it reads No access', async () => {
    render(<Host />);
    await settle();

    expect(bubble()).toBe('Q3 Plan (final), No access and No access: what did @Annie Lee-Smith commit to?');
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
  });

  it('show a person without the e-mail address or the description', async () => {
    render(<Host />);
    await settle();

    const shown = hover(pill('Person: Annie Lee-Smith'));

    expect(shown.textContent).toBe('AAnnie Lee-SmithMember');
    expect(document.body.innerHTML).not.toContain('annie@example.com');
    expect(document.body.innerHTML).not.toContain('Leads planning');
  });
});

describe('the reader of a chat', () => {
  it('is a guest of the workspace of the chat, whatever they are in the workspace the app has selected', async () => {
    // A shared link opened this workspace. The reader's own, which they own, is still the selected one.
    const own = workspace('own', Role.Owner);

    mockWorkspaceInfo = { userId: 'reader', selectedWorkspace: own, workspaces: [own, workspace(WORKSPACE, Role.Guest)] };
    render(<Host />);
    await settle();

    expect(bubble()).toBe('Q3 Plan (final), No access and No access: what did @Annie Lee-Smith commit to?');
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
    expect(hover(pill('Person: Annie Lee-Smith')).textContent).not.toContain('annie@example.com');
  });

  it('is asked nothing for and shown no contact details until the app says what they are to the workspace', async () => {
    const own = workspace('own', Role.Owner);

    mockWorkspaceInfo = { userId: 'reader', selectedWorkspace: own, workspaces: [own] };
    const { rerender } = render(<Host />);

    await settle();
    expect(bubble()).toBe('Q3 Plan (final), Loading... and Loading...: what did @Annie Lee-Smith commit to?');
    expect(pageRequests()).toEqual({ batched: 0, alone: 0 });
    expect(hover(pill('Person: Annie Lee-Smith')).textContent).not.toContain('annie@example.com');

    // The app has opened the workspace for the reader, who is a member of it.
    mockWorkspaceInfo = workspaceInfo(Role.Member);
    rerender(<Host />);
    await settle();

    expect(bubble()).toBe('Q3 Plan (final), Budget 2027 and Roadmap: what did @Annie Lee-Smith commit to?');
    expect(mockGetMultiple).toHaveBeenCalledTimes(1);
  });

  it('sees nothing that was looked up for the reader before them', async () => {
    const { rerender } = render(<Host />);

    await settle();
    expect(bubble()).toContain('Budget 2027');

    // Another member signs in, in the same tab. The server lets them open one of the two pages.
    mockUser = { uuid: 'another-reader', uid: '43' };
    mockGetMultiple.mockResolvedValue([view(ROADMAP, 'Roadmap')]);
    mockLoadViewMeta.mockRejectedValue({ code: 403 });
    rerender(<Host />);
    await settle();

    expect(bubble()).toBe('Q3 Plan (final), No access and Roadmap: what did @Annie Lee-Smith commit to?');
    expect(mockGetMultiple).toHaveBeenCalledTimes(2);
    expect(mockGetMentionUser).toHaveBeenCalledTimes(2);
  });
});

describe('the store of a chat', () => {
  const events = [
    APP_EVENTS.OUTLINE_LOADED,
    APP_EVENTS.VIEW_META_CHANGED,
    APP_EVENTS.TRASH_UPDATED,
    APP_EVENTS.VIEW_ACCESS_REVOKED,
    APP_EVENTS.VIEW_ACCESS_RESTORED,
    APP_EVENTS.MENTIONABLE_PERSON_LIST_CHANGED,
    APP_EVENTS.WORKSPACE_MEMBER_PROFILE_CHANGED,
  ];
  const listeners = () => events.map((event) => mockEmitter?.listenerCount(event));

  it('listens to the app once, however many pills there are, and stops when the chat goes away', async () => {
    const { unmount } = render(<Host />);

    await settle();
    expect(screen.getAllByTestId('chat-question-mention')).toHaveLength(4);
    expect(listeners()).toEqual(events.map(() => 1));

    unmount();
    expect(listeners()).toEqual(events.map(() => 0));
  });

  it('is another one for another chat, and still listens once', async () => {
    const { rerender } = render(<Host chatId='first' />);

    await settle();
    rerender(<Host chatId='second' />);
    await settle();

    expect(listeners()).toEqual(events.map(() => 1));
    // The pages outside the outline are asked for again: the second chat starts with nothing.
    expect(mockGetMultiple).toHaveBeenCalledTimes(2);
  });

  it('works without the events of the app', async () => {
    mockEmitter = undefined;
    render(<Host />);
    await settle();

    expect(bubble()).toBe('Q3 Plan (final), Budget 2027 and Roadmap: what did @Annie Lee-Smith commit to?');
  });
});
