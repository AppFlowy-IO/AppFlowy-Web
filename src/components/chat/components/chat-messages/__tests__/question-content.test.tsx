import { act, render, screen, within } from '@testing-library/react';
import { type ReactNode, useState } from 'react';

import { ChatContext } from '@/components/chat/chat/context';
import { MessageAnimationProvider } from '@/components/chat/provider/message-animation-provider';
import { ChatMessagesProvider, useChatMessagesContext } from '@/components/chat/provider/messages-provider';
import { SelectionModeContext } from '@/components/chat/provider/selection-mode-provider';
import type { ChatRequest } from '@/components/chat/request/chat-request';
import { AuthorType, type ChatMessage, type ChatProps, type QuestionMentionProps } from '@/components/chat/types';
import type { ChatMention } from '@/components/chat/types/mention';

import { ChatMessages } from '../index';
import { Message } from '../message';
import { QuestionContent } from '../question-content';

const PAGE = '11111111-1111-4111-8111-111111111111';
const OTHER_PAGE = '33333333-3333-4333-8333-333333333333';
const PERSON = '22222222-2222-4222-8222-222222222222';

// The example of the wire contract.
const content = '@Q3 Plan what did @Annie Lee commit to?';
const mentions: ChatMention[] = [
  { type: 'page', view_id: PAGE, start: 0, end: 8 },
  { type: 'person', person_id: PERSON, start: 18, end: 28 },
];

let mockSourceChoice: { message: string; mentions: readonly ChatMention[] } | null = null;

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('../ai-answer', () => ({ AIAnswer: () => null }));
jest.mock('../assistant-message', () => ({ AssistantMessage: () => null }));
jest.mock('../empty-messages', () => ({ EmptyMessages: () => null }));
jest.mock('../source-reference-message', () => ({ SourceReferenceMessage: () => null }));
jest.mock('../use-chat-messages', () => ({
  useChatMessages: () => ({
    messageIds: [],
    getMessage: () => undefined,
    hasMore: false,
    isLoading: false,
    fetchInitialMessages: jest.fn(),
    loadMoreMessages: jest.fn(),
  }),
}));
jest.mock('@/components/chat/provider/messages-handler-provider', () => ({
  useMessagesHandlerContext: () => ({
    sourceChoice: mockSourceChoice,
    resumableQuestionId: undefined,
    resumeUnansweredQuestion: jest.fn(),
  }),
}));

const requestInstance = { getMember: jest.fn().mockResolvedValue({ name: 'Nathan' }) } as unknown as ChatRequest;

/** What the app around the chat draws for a mention: here, the label the sender saw, marked as a pill. */
const renderQuestionMention = jest.fn(({ mention, label }: QuestionMentionProps) => (
  <span data-testid='pill' data-kind={mention.type} data-id={mention.type === 'page' ? mention.view_id : mention.person_id}>
    {label}
  </span>
));

/** The chat, in an app that draws mentions (the default) or in one that does not (`null`). */
function chat(children: ReactNode, renderer: ChatProps['renderQuestionMention'] | null = renderQuestionMention) {
  return (
    <ChatContext.Provider
      value={{ workspaceId: 'workspace', chatId: 'chat', requestInstance, renderQuestionMention: renderer ?? undefined }}
    >
      {children}
    </ChatContext.Provider>
  );
}

function renderContent(text: string, list: readonly ChatMention[], renderer?: ChatProps['renderQuestionMention'] | null) {
  return render(chat(<div data-testid='bubble'><QuestionContent content={text} mentions={list} /></div>, renderer));
}

const bubble = () => screen.getByTestId('bubble');
const pills = (within_: HTMLElement = document.body) => within(within_).queryAllByTestId('pill');
/** The pieces of the bubble in reading order: a pill as `[its text]`, text as it is. */
const pieces = () =>
  Array.from(bubble().childNodes, (node) => (node instanceof HTMLElement ? `[${node.textContent}]` : node.textContent));

beforeEach(() => {
  jest.clearAllMocks();
  mockSourceChoice = null;
});

describe('the text of a question bubble', () => {
  it('is the question as it was sent when the app draws no mentions', () => {
    renderContent(content, mentions, null);

    expect(bubble().childNodes).toHaveLength(1);
    expect(bubble().firstChild?.nodeType).toBe(Node.TEXT_NODE);
    expect(bubble().textContent).toBe(content);
  });

  it('is the question as it was sent when it mentions nothing', () => {
    renderContent('What is our Q3 plan? @nobody', []);

    expect(pieces()).toEqual(['What is our Q3 plan? @nobody']);
    expect(renderQuestionMention).not.toHaveBeenCalled();
  });

  it('draws each mention where the sender put it, between the text around it', () => {
    renderContent(content, mentions);

    expect(pieces()).toEqual(['[@Q3 Plan]', ' what did ', '[@Annie Lee]', ' commit to?']);
  });

  it('hands the app the page or person, and the label the sender saw', () => {
    renderContent(content, mentions);

    expect(renderQuestionMention.mock.calls.map(([props]) => props)).toEqual([
      { mention: mentions[0], label: '@Q3 Plan' },
      { mention: mentions[1], label: '@Annie Lee' },
    ]);
  });

  it('keeps the line breaks and the spaces of the question', () => {
    const text = '  First line\n\n@Q3 Plan  and\ttabs \n  @Annie Lee\n';
    const list: ChatMention[] = [
      { type: 'page', view_id: PAGE, start: 14, end: 22 },
      { type: 'person', person_id: PERSON, start: 36, end: 46 },
    ];

    renderContent(text, list);

    expect(pieces()).toEqual(['  First line\n\n', '[@Q3 Plan]', '  and\ttabs \n  ', '[@Annie Lee]', '\n']);
    expect(bubble().textContent).toBe(text);
  });

  it('counts the place of a mention in UTF-16 units, as the sender did', () => {
    // The thumb is two units and the family of three is eight.
    renderContent('👍 @Q3 Plan 👨‍👩‍👧 @Annie Lee', [
      { type: 'page', view_id: PAGE, start: 3, end: 11 },
      { type: 'person', person_id: PERSON, start: 21, end: 31 },
    ]);

    expect(pieces()).toEqual(['👍 ', '[@Q3 Plan]', ' 👨‍👩‍👧 ', '[@Annie Lee]']);
  });

  it('draws the same page each time the question mentions it', () => {
    renderContent('@Q3 Plan and again @Q3 Plan', [
      { type: 'page', view_id: PAGE, start: 0, end: 8 },
      { type: 'page', view_id: PAGE, start: 19, end: 27 },
    ]);

    expect(pieces()).toEqual(['[@Q3 Plan]', ' and again ', '[@Q3 Plan]']);
  });

  it('draws no pill for a page that the question carries without a place in its text', () => {
    renderContent(content, [...mentions, { type: 'page', view_id: OTHER_PAGE }]);

    expect(pieces()).toEqual(['[@Q3 Plan]', ' what did ', '[@Annie Lee]', ' commit to?']);
  });

  it.each<[string, string, ChatMention[]]>([
    ['runs past the end of the text', content, [{ type: 'page', view_id: PAGE, start: 30, end: 60 }]],
    ['does not start at an @', content, [{ type: 'page', view_id: PAGE, start: 1, end: 8 }]],
    ['is empty', content, [{ type: 'page', view_id: PAGE, start: 0, end: 0 }]],
    [
      'overlaps the one before it',
      content,
      [
        { type: 'page', view_id: PAGE, start: 0, end: 8 },
        { type: 'page', view_id: OTHER_PAGE, start: 0, end: 8 },
      ],
    ],
    ['comes before the one it follows in the list', content, [mentions[1], mentions[0]]],
    ['cuts an emoji in two', '@Plan 👍 done', [{ type: 'page', view_id: PAGE, start: 0, end: 7 }]],
    ['runs over a line break', '@Q3\nPlan', [{ type: 'page', view_id: PAGE, start: 0, end: 8 }]],
    ['has only one end', content, [{ type: 'page', view_id: PAGE, start: 0 }]],
    ['is missing for a person', content, [{ type: 'person', person_id: PERSON }]],
  ])('is the question as it was sent when the place of a mention %s', (_fault, text, list) => {
    renderContent(text, list);

    expect(pieces()).toEqual([text]);
    expect(renderQuestionMention).not.toHaveBeenCalled();
  });

  it('draws none of the mentions when one of them is out of place', () => {
    // The person is where the sender put her. The page is not, so no place can be trusted.
    renderContent(content, [{ type: 'page', view_id: PAGE, start: 1, end: 8 }, mentions[1]]);

    expect(pieces()).toEqual([content]);
    expect(renderQuestionMention).not.toHaveBeenCalled();
  });
});

let messages: ReturnType<typeof useChatMessagesContext>;

/** The questions the chat holds, each drawn as the chat draws it. */
function Thread() {
  messages = useChatMessagesContext();
  return (
    <>
      {messages.messageIds.map((id) => (
        <Message key={id} id={id} isHovered={false} fetchMember={(uuid) => requestInstance.getMember(uuid)} />
      ))}
    </>
  );
}

function renderThread() {
  return render(
    chat(
      <ChatMessagesProvider>
        <MessageAnimationProvider>
          <SelectionModeContext.Provider value={{ messages: [], toggleMessage: jest.fn() }}>
            <Thread />
          </SelectionModeContext.Provider>
        </MessageAnimationProvider>
      </ChatMessagesProvider>
    )
  );
}

function question(id: number, meta?: NonNullable<ChatMessage['author']['meta']>): ChatMessage {
  return { message_id: id, content, author: { author_type: AuthorType.Human, author_uuid: 'sender', ...(meta && { meta }) } };
}

const row = (id: number) => document.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
const pillIds = (id: number) => pills(row(id) ?? undefined).map((pill) => `${pill.dataset.kind}:${pill.dataset.id}`);

describe('a question in the chat', () => {
  it('shows its mentions as soon as it is sent, and again as the server saved it', async () => {
    const shown = 1765500000000;

    renderThread();
    // What the sender sees while the question is on its way: the list the message box made.
    await act(async () => messages.insertMessage(question(shown, { mentions }), 0));

    expect(pillIds(shown)).toEqual([`page:${PAGE}`, `person:${PERSON}`]);

    // What every reader gets: the server's copy of the list, among what else it stores with a question.
    const stored = JSON.parse(JSON.stringify({ workspace_evidence_used: false, user_text: true, mentions }));

    await act(async () => {
      messages.removeMessages([shown]);
      messages.insertMessage(question(10, stored), 0);
    });

    expect(row(shown)).toBeNull();
    expect(pillIds(10)).toEqual([`page:${PAGE}`, `person:${PERSON}`]);
    expect(row(10)?.textContent).toContain(content);
  });

  it('shows a question that was saved without mentions as its text, in a bubble that holds nothing else', async () => {
    renderThread();
    await act(async () => messages.insertMessage(question(10, { starter_page_context_id: PAGE }), 0));

    // The bubble keeps white space as it is written, so it must hold the question and not a space more.
    const bubbleOfQuestion = row(10)?.querySelector('.whitespace-pre-wrap');

    expect(pills()).toEqual([]);
    expect(bubbleOfQuestion?.childNodes).toHaveLength(1);
    expect(bubbleOfQuestion?.firstChild?.nodeType).toBe(Node.TEXT_NODE);
    expect(bubbleOfQuestion?.textContent).toBe(content);
  });

  it('keeps the line breaks of a question with mentions in its bubble', async () => {
    const multiline = '@Q3 Plan\n\n  what changed?\n';

    renderThread();
    await act(async () =>
      messages.insertMessage(
        {
          ...question(10, { mentions: [{ type: 'page', view_id: PAGE, start: 0, end: 8 }] }),
          content: multiline,
        },
        0
      )
    );

    expect(pillIds(10)).toEqual([`page:${PAGE}`]);
    expect(row(10)?.querySelector('.whitespace-pre-wrap')?.textContent).toBe(multiline);
  });

  it('shows a question as its text when what was stored with it cannot be read', async () => {
    const unreadable = [{ type: 'page', view_id: PAGE, start: 0, end: 8 }, { type: 'date', start: 18, end: 28 }];

    renderThread();
    await act(async () => messages.insertMessage(question(10, { mentions: unreadable }), 0));

    expect(pills()).toEqual([]);
    expect(row(10)?.textContent).toContain(content);
  });
});

describe('the questions of a chat that is drawn again', () => {
  // The chat asks for a member once, by a function that stays the same (`useUserLoader`).
  const fetchMember = (uuid: string) => requestInstance.getMember(uuid);
  let hover!: (id: number) => void;

  /** The questions as the chat lists them: it draws every message again when the pointer moves to another. */
  function HoveredThread() {
    const [hoveredId, setHoveredId] = useState<number>();

    messages = useChatMessagesContext();
    hover = setHoveredId;
    return (
      <>
        {messages.messageIds.map((id) => (
          <Message key={id} id={id} isHovered={hoveredId === id} fetchMember={fetchMember} />
        ))}
      </>
    );
  }

  it('do not draw their mentions again as the pointer moves from one message to another', async () => {
    render(
      chat(
        <ChatMessagesProvider>
          <MessageAnimationProvider>
            <SelectionModeContext.Provider value={{ messages: [], toggleMessage: jest.fn() }}>
              <HoveredThread />
            </SelectionModeContext.Provider>
          </MessageAnimationProvider>
        </ChatMessagesProvider>
      )
    );
    await act(async () => {
      messages.insertMessage(question(10, { mentions }), 0);
      messages.insertMessage(question(11, { mentions }), 0);
    });
    renderQuestionMention.mockClear();

    act(() => hover(10));
    act(() => hover(11));

    expect(renderQuestionMention).not.toHaveBeenCalled();
    expect(pillIds(10)).toEqual([`page:${PAGE}`, `person:${PERSON}`]);
  });
});

describe('a question that carries a page from the one before it', () => {
  const carried: ChatMention = { type: 'page', view_id: OTHER_PAGE };

  it('shows only inline mentions while sending and after the server saves it', async () => {
    const shown = 1765500000000;
    const sent = [...mentions, carried];

    renderThread();
    await act(async () => messages.insertMessage(question(shown, { mentions: sent }), 0));
    expect(pillIds(shown)).toEqual([`page:${PAGE}`, `person:${PERSON}`]);
    expect(screen.queryByTestId('chat-question-context')).toBeNull();

    await act(async () => {
      messages.removeMessages([shown]);
      messages.insertMessage(question(10, JSON.parse(JSON.stringify({ user_text: true, mentions: sent }))), 0);
    });
    expect(pillIds(10)).toEqual([`page:${PAGE}`, `person:${PERSON}`]);
    expect(screen.queryByTestId('chat-question-context')).toBeNull();
    expect(renderQuestionMention).not.toHaveBeenCalledWith({ mention: carried, label: '' });
  });

  it('shows a suggested follow-up as plain text without a context row', async () => {
    renderThread();
    await act(async () =>
      messages.insertMessage({ ...question(10, { mentions: [carried] }), content: 'What about hiring?' }, 0)
    );

    expect(screen.queryByTestId('chat-question-context')).toBeNull();
    expect(renderQuestionMention).not.toHaveBeenCalled();
    expect(row(10)?.querySelector('.whitespace-pre-wrap')?.textContent).toBe('What about hiring?');
  });
});

describe('a question that waits for the sender to choose its sources', () => {
  it('shows only the pages and people mentioned in its text', async () => {
    mockSourceChoice = { message: content, mentions: [...mentions, { type: 'page', view_id: OTHER_PAGE }] };
    await act(async () => {
      render(chat(<ChatMessages onEditQuestion={jest.fn()} />));
    });

    const turn = screen.getByTestId('chat-pending-turn');

    expect(screen.queryByTestId('chat-question-context')).toBeNull();
    expect(pills(turn).map((pill) => pill.textContent)).toEqual(['@Q3 Plan', '@Annie Lee']);
    expect(turn.textContent).toContain(content);
  });

  it('is its text in an app that draws no mentions', async () => {
    mockSourceChoice = { message: content, mentions: [...mentions, { type: 'page', view_id: OTHER_PAGE }] };
    await act(async () => {
      render(chat(<ChatMessages onEditQuestion={jest.fn()} />, null));
    });

    expect(pills()).toEqual([]);
    expect(screen.getByTestId('chat-pending-turn').textContent).toContain(content);
  });
});
