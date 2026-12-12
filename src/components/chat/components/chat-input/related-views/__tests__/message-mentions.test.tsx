import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';

import en from '@/@types/translations/en.json';
import { ChatContext, useChatContext } from '@/components/chat/chat/context';
import { RelatedViews } from '@/components/chat/components/chat-input/related-views';
import { type SerializedQuestion, withCarriedPages } from '@/components/chat/lib/mentions';
import type { ChatRequest } from '@/components/chat/request/chat-request';
import { type QuestionMentionProps, type View, ViewLayout } from '@/components/chat/types';
import type { ChatMention } from '@/components/chat/types/mention';

const PLAN = '11111111-1111-4111-8111-111111111111';
const ROADMAP = '33333333-3333-4333-8333-333333333333';
const ANNIE = '22222222-2222-4222-8222-222222222222';
const TITLES: Record<string, string> = { [PLAN]: 'Q3 Plan (final)', [ROADMAP]: 'Roadmap' };

const i18n = createInstance();
const onRemoveMention = jest.fn();
const onOpenView = jest.fn();

function page(id: string, children: View[] = []): View {
  return { view_id: id, name: id, icon: null, layout: ViewLayout.Document, extra: { is_space: false }, children, is_private: false };
}

jest.mock('@/components/chat/components/ui/search-input', () => ({
  SearchInput: () => <input aria-label='Search the sources of this chat' />,
}));
jest.mock('@/components/chat/components/chat-input/related-views/spaces', () => ({
  Spaces: () => <div data-testid='sources-of-chat' />,
}));
// One object for every render, as the chat gives: the picker follows its settings and its pages by identity.
const mockChat = {
  chatSettings: { name: 'Chat', source_mode: 'workspace', rag_ids: [], metadata: {}, web_search_enabled: false },
  updateChatSettings: jest.fn(),
  registerChatSettingsFlush: () => () => undefined,
  questionSending: false,
  ragScopeState: { status: 'ready', parentView: page('parent', [page('notes')]), scopedSettings: null },
  refreshRagScope: jest.fn(),
};

jest.mock('@/components/chat/provider/messages-handler-provider', () => ({
  useMessagesHandlerContext: () => mockChat,
}));

/**
 * What the app around the chat draws for a mention. As in the AI chat, a page shows the title the
 * reader may see now and opens beside the chat when it is pressed, and a person shows a name.
 */
function Pill({ mention, label }: QuestionMentionProps) {
  const chat = useChatContext();

  if (mention.type === 'person') return <span data-testid='pill'>{label}</span>;
  const viewId = mention.view_id;

  return (
    <span role='button' tabIndex={0} data-testid='pill' onClick={() => chat.onOpenView?.(viewId)}>
      {TITLES[viewId]}
    </span>
  );
}

/** '@Q3 Plan' is 0 to 8 and '@Annie Lee' is 18 to 28. The roadmap comes from the reader's last question. */
const question: SerializedQuestion = {
  content: '@Q3 Plan what did @Annie Lee commit to?',
  mentions: withCarriedPages(
    [
      { type: 'page', view_id: PLAN, start: 0, end: 8 },
      { type: 'person', person_id: ANNIE, start: 18, end: 28 },
    ],
    [ROADMAP]
  ),
};

function sources(message?: SerializedQuestion) {
  return (
    <I18nextProvider i18n={i18n}>
      <ChatContext.Provider
        value={{
          workspaceId: 'workspace',
          chatId: 'chat',
          requestInstance: {} as ChatRequest,
          onOpenView,
          renderQuestionMention: (props) => <Pill {...props} />,
        }}
      >
        {message ? <RelatedViews message={message} onRemoveMention={onRemoveMention} /> : <RelatedViews />}
      </ChatContext.Provider>
    </I18nextProvider>
  );
}

const chip = () => screen.getByTestId('chat-input-related-views');
const popover = () => screen.queryByTestId('chat-related-views-popover');
const group = () => screen.getByRole('list', { name: 'This message' });
const rows = () => within(group()).getAllByRole('listitem');

/** Opens the popover of the sources chip, as a press on the chip does. */
function openSources(message?: SerializedQuestion) {
  const view = render(sources(message));

  fireEvent.click(chip());
  expect(popover()).not.toBeNull();
  return view;
}

/** Lets a popover that was closed hand the keyboard back, which it does a moment later. */
function settle() {
  act(() => void jest.runOnlyPendingTimers());
}

beforeAll(async () => {
  await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

describe('the sources popover of a chat whose message mentions nothing', () => {
  it.each<[string, SerializedQuestion | undefined]>([
    ['there is no message box with mentions', undefined],
    ['the box is empty', { content: '', mentions: [] }],
    ['the box holds text alone', { content: 'mail @ noon', mentions: [] }],
  ])('is the saved sources as before, under no heading, when %s', (_case, message) => {
    openSources(message);

    expect(screen.queryByText('This message')).toBeNull();
    expect(screen.queryByText('This chat')).toBeNull();
    expect(popover()?.firstElementChild).toBe(screen.getByRole('textbox', { name: 'Search the sources of this chat' }));
    expect(screen.queryByTestId('sources-of-chat')).not.toBeNull();
  });
});

describe('the sources popover of a chat whose message mentions pages and people', () => {
  it('lists them under "This message", above the saved sources under "This chat"', () => {
    openSources(question);
    const order = (first: Element, second: Element) =>
      Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    const savedSources = screen.getByTestId('sources-of-chat');

    expect(popover()?.firstElementChild?.textContent).toBe('This message');
    expect(order(group(), screen.getByText('This chat'))).toBe(true);
    // The tertiary grey does not reach 4.5:1 on the popover.
    for (const heading of ['This message', 'This chat']) {
      expect(screen.getByText(heading).className).toContain('text-text-secondary');
    }

    expect(order(screen.getByText('This chat'), screen.getByRole('textbox'))).toBe(true);
    expect(order(screen.getByRole('textbox'), savedSources)).toBe(true);
    // The saved sources are where they were, and none of them is in the group.
    expect(group().contains(savedSources)).toBe(false);
  });

  it('shows the pages of the text, the pages from the last question, then the people', () => {
    openSources(question);

    expect(rows().map((row) => within(row).getByTestId('pill').textContent)).toEqual([
      'Q3 Plan (final)',
      'Roadmap',
      '@Annie Lee',
    ]);
    // Only the carried page says where it comes from.
    expect(rows().map((row) => within(row).queryByText('From your last question') !== null)).toEqual([
      false,
      true,
      false,
    ]);
    expect(screen.getByText('From your last question').className).toContain('text-text-secondary');
  });

  it('lists people without counting them on the chip', () => {
    openSources(question);

    expect(rows()).toHaveLength(3);
    expect(chip().textContent).toBe('All + 2');
    // The open popover hides the rest of the page from a screen reader, the chip included.
    expect(
      screen.getByRole('button', {
        hidden: true,
        name: 'All + 2',
        description: 'All workspace sources and 2 mentioned pages',
      })
    ).toBe(chip());
  });

  it.each<[string, string, ChatMention]>([
    ['a page of the text', 'Remove Q3 Plan (final)', { type: 'page', view_id: PLAN }],
    ['a page from the last question', 'Remove Roadmap', { type: 'page', view_id: ROADMAP }],
    ['a person', 'Remove @Annie Lee', { type: 'person', person_id: ANNIE }],
  ])('takes %s out of the message, and stays open', (_what, button, target) => {
    openSources(question);
    fireEvent.click(within(group()).getByRole('button', { name: button }));

    expect(onRemoveMention.mock.calls).toEqual([[target]]);
    expect(popover()).not.toBeNull();
  });

  it('follows the message as mentions are taken out of it, until none is left', () => {
    const view = openSources(question);

    // The page of the text and the carried page are gone. The person is left, nine units further left.
    view.rerender(
      sources({
        content: 'what did @Annie Lee commit to?',
        mentions: [{ type: 'person', person_id: ANNIE, start: 9, end: 19 }],
      })
    );
    expect(rows().map((row) => row.textContent)).toEqual(['@Annie Lee']);

    view.rerender(sources({ content: 'what did commit to?', mentions: [] }));
    expect(screen.queryByText('This message')).toBeNull();
    expect(screen.queryByText('This chat')).toBeNull();
    expect(popover()).not.toBeNull();
  });

  it('offers nothing but taking a mention out: a mentioned page is no source of the chat', () => {
    openSources(question);
    const offered = within(group())
      .getAllByRole('button')
      .filter((button) => button.dataset.testid !== 'pill')
      .map((button) => button.getAttribute('aria-label'));

    expect(offered).toEqual(['Remove', 'Remove', 'Remove']);
  });

  it('closes before a page of the list opens beside the chat, and hands the keyboard to the chip first', () => {
    openSources(question);
    fireEvent.click(within(rows()[0]).getByTestId('pill'));

    // The page would open under the popover, which keeps the keyboard while it is open.
    expect(popover()).toBeNull();
    expect(onOpenView).not.toHaveBeenCalled();

    settle();
    expect(onOpenView.mock.calls).toEqual([[PLAN, undefined]]);
    expect(document.activeElement).toBe(chip());
  });

  it('opens no page when the popover is closed some other way', () => {
    openSources(question);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    settle();

    expect(popover()).toBeNull();
    expect(onOpenView).not.toHaveBeenCalled();
  });
});
