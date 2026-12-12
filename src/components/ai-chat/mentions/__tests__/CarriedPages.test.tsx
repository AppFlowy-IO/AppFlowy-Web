import { act, fireEvent, screen, within } from '@testing-library/react';

import { type View, ViewLayout } from '@/application/types';
import { CarriedPages } from '@/components/chat/components/chat-input/carried-pages';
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

describe('the pages the next question carries, drawn by the AI chat', () => {
  /** The chips above the message box, for a reader whose last question mentioned the plan and the budget. */
  async function renderChips(reader?: Reader) {
    renderForReader(
      <CarriedPages viewIds={[PLAN, BUDGET]} disabled={false} onRemove={onRemove} />,
      reader,
      renderQuestionMention
    );
    await settle();
    return screen.getByRole('group', { name: 'From your last question' });
  }

  it('are pills with the title each page has now, which the chat never knew', async () => {
    const chips = await renderChips();

    // The sender saw "Q3 Plan" when they picked it. A carried page comes with its id alone.
    expect(pillTexts(chips)).toEqual(['Q3 Plan (final)', 'Budget 2027']);
    expect(within(chips).getAllByTestId('chat-question-mention').map((pill) => pill.dataset.mentionKind)).toEqual([
      'page',
      'page',
    ]);
  });

  it('have a button each that names the page and stops carrying it', async () => {
    const chips = await renderChips();

    fireEvent.click(within(chips).getByRole('button', { name: 'Remove Budget 2027' }));
    expect(onRemove.mock.calls).toEqual([[BUDGET]]);
    // The pill beside it is a button of its own, which the app names.
    expect(within(chips).getByRole('button', { name: 'Page: Budget 2027' }).dataset.status).toBe('available');
  });

  it('open the page beside the chat when a pill is pressed, as a pill of a sent question does', async () => {
    const chips = await renderChips();

    fireEvent.click(within(chips).getByRole('button', { name: 'Page: Q3 Plan (final)' }));
    expect(app.onOpenView.mock.calls).toEqual([[PLAN]]);
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('show no title of a page the reader can no longer open, and can still be taken out', async () => {
    const chips = await renderChips({ reader: 'guest' });

    expect(pillTexts(chips)).toEqual(['Q3 Plan (final)', 'No access']);
    fireEvent.click(within(chips).getByRole('button', { name: 'Remove No access' }));
    expect(onRemove.mock.calls).toEqual([[BUDGET]]);
  });
});

describe('the pages a sent question carried, drawn by the AI chat', () => {
  // A follow-up without mentions of its own. It was sent with the plan and the budget.
  const carried: ChatMention[] = [
    { type: 'page', view_id: PLAN },
    { type: 'page', view_id: BUDGET },
  ];

  it('are pills in a row marked "Context:", above a bubble that holds the question alone', async () => {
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
    const context = screen.getByTestId('chat-question-context');

    expect(context.textContent).toBe('Context:Q3 Plan (final)Budget 2027');
    expect(pillTexts(context)).toEqual(['Q3 Plan (final)', 'Budget 2027']);
    expect(screen.getByText('What about hiring?').querySelector('[data-testid="chat-question-mention"]')).toBeNull();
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

  async function openSources() {
    // The popover hands the keyboard back a moment after it closes.
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    renderForReader(<RelatedViews message={message} onRemoveMention={onRemove} />, undefined, renderQuestionMention);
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
