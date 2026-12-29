import { act, fireEvent, render, screen } from '@testing-library/react';
import { EventEmitter } from 'events';
import type { ReactNode } from 'react';

import { ViewMetadataError } from '@/application/errors/view-metadata-error';
import { type MentionablePerson, MentionPersonRole, type View, ViewLayout } from '@/application/types';
import { ChatContext } from '@/components/chat/chat/context';
import type { ChatRequest } from '@/components/chat/request/chat-request';
import type { ChatProps } from '@/components/chat/types';

import { type ChatMentionReader, type ChatMentionStore, createChatMentionStore } from '../chat-mention-store';
import { ChatMentionsContext } from '../chat-mentions-context';
import { MENTION_CARD_SHOW_MS } from '../MentionPill';

export const WORKSPACE = 'workspace';
export const PLAN = '11111111-1111-4111-8111-111111111111';
export const BUDGET = '44444444-4444-4444-8444-444444444444';
export const ROADMAP = '55555555-5555-4555-8555-555555555555';
export const ANNIE = '22222222-2222-4222-8222-222222222222';
/** Who owns the workspace of the chat. */
export const OWNER_UID = '900';

export function view(id: string, name: string, more: Partial<View> = {}): View {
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

/** Annie as the roster has her now. A question that mentions her was sent when she was "Annie Lee". */
export function person(more: Partial<MentionablePerson> = {}): MentionablePerson {
  return {
    uid: '7',
    person_id: ANNIE,
    name: 'Annie Lee-Smith',
    email: 'annie@example.com',
    role: MentionPersonRole.Member,
    avatar_url: null,
    cover_image_url: null,
    custom_image_url: null,
    description: 'Leads **planning** for the product team',
    invited: false,
    last_mentioned_at: null,
    ...more,
  };
}

/** What the app offers the pills: its outline, its lookup of one page, its roster, and how a page opens beside the chat. */
export const app = {
  outline: [] as View[],
  loadViewMeta: jest.fn<Promise<View | null>, [string, unknown?, unknown?]>(),
  getMentionUser: jest.fn<Promise<MentionablePerson | undefined>, [string]>(),
  onOpenView: jest.fn(),
  emitter: new EventEmitter(),
};

/**
 * Before each test: a workspace whose space "General" holds "Plans", which holds the page that
 * the sender saw as "Q3 Plan" and that is "Q3 Plan (final)" now. No other page exists.
 */
export function resetApp() {
  jest.clearAllMocks();
  app.outline = [
    view('space', 'General', {
      extra: { is_space: true },
      children: [view('plans', 'Plans', { children: [view(PLAN, 'Q3 Plan (final)')] })],
    }),
  ];
  app.loadViewMeta.mockRejectedValue(new ViewMetadataError('not_found'));
  app.getMentionUser.mockResolvedValue(person());
}

export interface Reader {
  reader?: ChatMentionReader;
  /** Whether a person's card shows this reader the description and the e-mail address. */
  seesContactDetails?: boolean;
}

/** Draws `children` as the AI chat draws the pills of one reader, with a store of their own. */
export function renderForReader(
  children: ReactNode,
  { reader = 'member', seesContactDetails = reader === 'member' }: Reader = {},
  renderQuestionMention?: ChatProps['renderQuestionMention']
): ChatMentionStore {
  const store = createChatMentionStore({
    workspaceId: WORKSPACE,
    reader,
    readOutline: () => app.outline,
    loadViewMeta: app.loadViewMeta,
    getMentionUser: app.getMentionUser,
  });

  app.emitter = new EventEmitter();
  store.connect(app.emitter);
  render(
    <ChatContext.Provider
      value={{
        workspaceId: WORKSPACE,
        chatId: 'chat',
        requestInstance: {} as ChatRequest,
        onOpenView: app.onOpenView,
        renderQuestionMention,
      }}
    >
      <ChatMentionsContext.Provider value={{ store, readerSeesContactDetails: seesContactDetails, ownerUid: OWNER_UID }}>
        {children}
      </ChatMentionsContext.Provider>
    </ChatContext.Provider>
  );
  return store;
}

/** Lets every answer that is on its way arrive. */
export async function settle() {
  await act(async () => {
    for (let tick = 0; tick < 20; tick++) await Promise.resolve();
  });
}

export const pills = () => screen.getAllByTestId('chat-question-mention');
export const card = () => screen.queryByTestId('chat-question-mention-card');

/** Rests the pointer on a pill until its card is open. The test runs on fake timers. */
export function hover(pill: HTMLElement): HTMLElement {
  fireEvent.mouseEnter(pill);
  act(() => void jest.advanceTimersByTime(MENTION_CARD_SHOW_MS));
  return card() as HTMLElement;
}
