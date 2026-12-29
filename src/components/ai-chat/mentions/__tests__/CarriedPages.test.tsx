import { act, fireEvent, screen, within } from '@testing-library/react';

import { type View, ViewLayout } from '@/application/types';
import { RelatedViews } from '@/components/chat/components/chat-input/related-views';
import HumanQuestion from '@/components/chat/components/chat-messages/human-question';
import { withCarriedPages } from '@/components/chat/lib/mentions';
import type { ChatMention } from '@/components/chat/types/mention';

import { renderQuestionMention } from '../QuestionMention';

import { ANNIE, app, BUDGET, PLAN, type Reader, renderForReader, resetApp, settle, view } from './mention-fixtures';

// The server's batched read of several pages.
const mockGetMultiple = jest.fn<Promise<View[]>, [string, string[], number]>();
const onRemove = jest.fn();
// What the sources chip reads of its chat: one object for every render, as the chat gives.
const mockChat = {
  chatSettings: { name: 'Chat', source_mode: 'workspace', rag_ids: [], metadata: {}, web_search_enabled: false },
  updateChatSettings: jest.fn(),
  registerChatSettingsFlush: () => () => undefined,
  questionSending: false,
  ragScopeState: {
    status: 'ready',
    parentView: {
      view_id: 'parent',
      name: 'Parent',
      icon: null,
      layout: ViewLayout.Document,
      extra: { is_space: false },
      children: [],
      is_private: false,
    },
    scopedSettings: null,
  },
  refreshRagScope: jest.fn(),
};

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

jest.mock('@/components/chat/provider/messages-handler-provider', () => ({
  useMessagesHandlerContext: () => mockChat,
}));
jest.mock('@/components/chat/components/chat-input/related-views/spaces', () => ({ Spaces: () => null }));
jest.mock('@/components/chat/components/ui/search-input', () => ({ SearchInput: () => null }));

const pillTexts = (within_: HTMLElement) =>
  within(within_)
    .getAllByTestId('chat-question-mention')
    .map((pill) => pill.textContent);

beforeEach(() => {
  resetApp();
  // "Q3 Plan" is in the reader's outline. The budget is a page the server has to be asked for.
  app.loadViewMeta.mockResolvedValue(view(BUDGET, 'Budget 2027'));
});

describe('the pages a sent question carried, drawn by the AI chat', () => {
  // A follow-up without mentions of its own. It was sent with the plan and the budget.
  const carried: ChatMention[] = [
    { type: 'page', view_id: PLAN },
    { type: 'page', view_id: BUDGET },
  ];

  it('stay out of the bubble and require no page lookups', async () => {
    renderForReader(
      <HumanQuestion
        content='What about hiring?'
        mentions={carried}
        userId='sender'
        fetchMember={jest.fn().mockResolvedValue({ name: 'Nathan' })}
      />,
      undefined,
      renderQuestionMention
    );
    await settle();
    expect(screen.getByText('What about hiring?')).toBeTruthy();
    expect(screen.queryByTestId('chat-question-context')).toBeNull();
    expect(screen.queryByTestId('chat-question-mention')).toBeNull();
    expect(app.loadViewMeta).not.toHaveBeenCalled();
  });
});

describe('the pages and people of a message in the sources popover, drawn by the AI chat', () => {
  // '@Q3 Plan' is 0 to 8 and '@Annie Lee' is 18 to 28. The budget comes from the reader's last question.
  const message = {
    content: '@Q3 Plan what did @Annie Lee commit to?',
    mentions: withCarriedPages(
      [
        { type: 'page', view_id: PLAN, start: 0, end: 8 },
        { type: 'person', person_id: ANNIE, start: 18, end: 28 },
      ],
      [BUDGET]
    ),
  };

  async function openSources(reader?: Reader) {
    // The popover hands the keyboard back a moment after it closes.
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    renderForReader(<RelatedViews message={message} onRemoveMention={onRemove} />, reader, renderQuestionMention);
    fireEvent.click(screen.getByTestId('chat-input-related-views'));
    await settle();
    return screen.getByRole('list', { name: 'This message' });
  }

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  it('are pills with the titles and names the reader may see now, each with a button that names it', async () => {
    const list = await openSources();

    expect(pillTexts(list)).toEqual(['Q3 Plan (final)', 'Budget 2027', '@Annie Lee-Smith']);
    expect(within(list).getAllByRole('button', { name: /^Remove / })).toHaveLength(3);
    // The '@' of a person is an element of its own in the pill, which a name may or may not set apart.
    fireEvent.click(within(list).getByRole('button', { name: /^Remove @ ?Annie Lee-Smith$/ }));
    expect(onRemove.mock.calls).toEqual([[{ type: 'person', person_id: ANNIE }]]);
  });

  it('let a member remove a carried page by its current title', async () => {
    const list = await openSources();

    expect(within(list).getByRole('button', { name: 'Page: Budget 2027' }).dataset.status).toBe('available');
    fireEvent.click(within(list).getByRole('button', { name: 'Remove Budget 2027' }));
    expect(onRemove.mock.calls).toEqual([[{ type: 'page', view_id: BUDGET }]]);
  });

  it('let guests remove a carried page they cannot open without revealing its title', async () => {
    const list = await openSources({ reader: 'guest' });

    expect(list.textContent).not.toContain('Budget 2027');
    expect(app.loadViewMeta).not.toHaveBeenCalled();
    fireEvent.click(within(list).getByRole('button', { name: 'Remove No access' }));
    expect(onRemove.mock.calls).toEqual([[{ type: 'page', view_id: BUDGET }]]);
  });

  it.each<[string, string, string, () => HTMLElement]>([
    // The popover keeps the keyboard inside itself. The card is a layer of its own, which it lets in.
    ['a page, on ArrowDown', 'Page: Q3 Plan (final)', 'ArrowDown', () => screen.getByRole('button', { name: 'Open' })],
    // A person's card has nothing to press, so it takes the focus itself.
    ['a person, on Enter', 'Person: Annie Lee-Smith', 'Enter', () => screen.getByTestId('chat-question-mention-card')],
  ])('give the keyboard to the card of %s', async (_case, name, key, focused) => {
    const list = await openSources();
    const pill = within(list).getByRole('button', { name });

    act(() => pill.focus());
    fireEvent.keyDown(pill, { key });

    expect(pill.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(focused());
  });

  it('close the popover before a page opens beside the chat, where the popover would keep the keyboard', async () => {
    const list = await openSources();

    fireEvent.click(within(list).getByRole('button', { name: 'Page: Q3 Plan (final)' }));
    expect(screen.queryByTestId('chat-related-views-popover')).toBeNull();
    expect(app.onOpenView).not.toHaveBeenCalled();

    act(() => void jest.runOnlyPendingTimers());
    expect(app.onOpenView.mock.calls).toEqual([[PLAN, undefined]]);
    expect(document.activeElement).toBe(screen.getByTestId('chat-input-related-views'));
  });
});
