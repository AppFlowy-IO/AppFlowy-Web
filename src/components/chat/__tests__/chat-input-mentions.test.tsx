import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { type ReactNode, useImperativeHandle } from 'react';

import { saveGoTrueAuth } from '@/application/session/token';
import Main from '@/components/chat/chat/main';
import type { SerializedQuestion } from '@/components/chat/lib/mentions';
import type { ChatRequest } from '@/components/chat/request/chat-request';
import { ChatMentionRejectedError } from '@/components/chat/request/mention-rejection';
import type { ChatMentionComposerProps } from '@/components/chat/types/composer';
import type { ChatMention, ChatMentionTarget } from '@/components/chat/types/mention';
import type { QuestionMentionProps } from '@/components/chat/types/question-mention';
import { TooltipProvider } from '@/components/ui/tooltip';

const PAGE = '11111111-1111-4111-8111-111111111111';
const OTHER_PAGE = '33333333-3333-4333-8333-333333333333';
const PERSON = '22222222-2222-4222-8222-222222222222';
const EMPTY: SerializedQuestion = { content: '', mentions: [] };

// The example of the wire contract.
const question: SerializedQuestion = {
  content: '@Q3 Plan what did @Annie Lee commit to?',
  mentions: [
    { type: 'page', view_id: PAGE, start: 0, end: 8 },
    { type: 'person', person_id: PERSON, start: 18, end: 28 },
  ],
};

const mockSubmit = jest.fn();
const mockToastError = jest.fn();
const mockFocus = jest.fn();
const mockStopCarrying = jest.fn();
const mockTranslate = (key: string) => key;
const request = {} as ChatRequest;
let mockSettings: Record<string, unknown> = {};
let mockSourceChoice: { message: string } | null = null;
let mockEdit: { question: string; mentions?: ChatMention[] } = { question: '' };
// What the chat last gave its message box, when that box is the one with the @ menu.
let mockBox: ChatMentionComposerProps | undefined;
let mockBoxFails = false;
// The pages the next question carries from the reader's last one, and whether a question is on its way.
let mockCarried: string[] = [];
let mockSending = false;
// What the chat last told its sources chip of the message that is being written.
let mockSources: { message: SerializedQuestion; onRemoveMention: (target: ChatMentionTarget) => void } | undefined;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockTranslate }) }));
jest.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => mockToastError(...args) } }));
jest.mock('@/application/sync-outbox', () => ({ purgeAllOutbox: jest.fn() }));
jest.mock('@/components/chat/types', () => jest.requireActual('@/components/chat/types/request'));
jest.mock('@/components/chat/components/chat-messages', () => ({
  ChatMessages: ({ onEditQuestion }: { onEditQuestion: (question: string, mentions?: ChatMention[]) => void }) => (
    <button onClick={() => onEditQuestion(mockEdit.question, mockEdit.mentions)}>Edit message</button>
  ),
}));
jest.mock('@/components/chat/components/chat-input/model-selector', () => ({ ModelSelector: () => null }));
jest.mock('@/components/chat/components/chat-input/prompt-modal', () => ({
  PromptModal: ({
    onUsePrompt,
    returnFocus,
  }: {
    onUsePrompt: (prompt: { id: string; content: string }) => void;
    returnFocus: () => void;
  }) => (
    <button
      onClick={() => {
        onUsePrompt({ id: 'prompt', content: 'Summarize this page' });
        returnFocus();
      }}
    >
      Use prompt
    </button>
  ),
}));
jest.mock('@/components/chat/components/chat-input/related-views', () => ({
  RelatedViews: (props: typeof mockSources) => {
    mockSources = props;
    return null;
  },
}));
jest.mock('@/components/chat/components/ui/format-group', () => ({ FormatGroup: () => null }));
jest.mock('@/components/chat/provider/messages-handler-provider', () => ({
  MessagesHandlerProvider: ({ children }: { children: ReactNode }) => children,
  useMessagesHandlerContext: () => ({
    submitQuestion: mockSubmit,
    questionSending: mockSending,
    sourceChoice: mockSourceChoice,
    chatSettings: { web_search_enabled: false, source_mode: 'workspace', ...mockSettings },
    updateChatSettings: jest.fn(),
    ragScopeState: { status: 'ready' },
    carriedPages: mockCarried,
    stopCarryingPage: mockStopCarrying,
  }),
}));

function MentionBox(props: ChatMentionComposerProps) {
  mockBox = props;
  useImperativeHandle(props.handle, () => ({ focus: mockFocus }));
  if (mockBoxFails) throw new Error('the editor could not draw');
  return <div data-testid='mention-box'>{props.value.content}</div>;
}

/** What the app around the chat draws for a mention. Here: the id of the page or person, marked as a pill. */
function renderQuestionMention({ mention }: QuestionMentionProps) {
  return <span data-testid='pill'>{mention.type === 'page' ? mention.view_id : mention.person_id}</span>;
}

/** The chat, in an app that supplies a message box with an @ menu, or (`null`) in one that does not. */
function chat(mentionComposer: typeof MentionBox | null = MentionBox) {
  return (
    <TooltipProvider>
      <Main
        workspaceId='workspace'
        chatId='chat'
        requestInstance={request}
        mentionComposer={mentionComposer ?? undefined}
        renderQuestionMention={renderQuestionMention}
      />
    </TooltipProvider>
  );
}

function plainBox() {
  return screen.queryByRole<HTMLTextAreaElement>('textbox');
}

/** Sends what the box holds. The returned steps decide what becomes of that question. */
function send(by: 'button' | 'Enter' = 'button') {
  let showInChat!: () => void;
  let resolve!: (saved: boolean) => void;
  let reject!: (error: unknown) => void;

  mockSubmit.mockImplementationOnce((_content: string, _starter: undefined, onShown: () => void) => {
    showInChat = onShown;
    return new Promise<boolean>((accept, refuse) => {
      resolve = accept;
      reject = refuse;
    });
  });
  if (by === 'button') fireEvent.click(screen.getByTestId('chat-input-send'));
  else act(() => mockBox?.onSubmit(mockBox.value));
  return {
    show: () => act(() => showInChat()),
    finish: (saved: boolean) => act(async () => resolve(saved)),
    refuse: (error: unknown) => act(async () => reject(error)),
  };
}

function refusal(...rejections: ChatMentionRejectedError['rejections']) {
  return new ChatMentionRejectedError({ code: 1002, message: 'This request isn’t valid.' }, rejections);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSettings = { mentions: { pages: true, people: true } };
  mockSourceChoice = null;
  mockEdit = { question: '' };
  mockBox = undefined;
  mockBoxFails = false;
  mockCarried = [];
  mockSending = false;
  mockSources = undefined;
  saveGoTrueAuth(
    JSON.stringify({ access_token: 'token', refresh_token: 'refresh', expires_at: 2000000000, user: { id: 'ada' } })
  );
});

describe('which message box a chat has', () => {
  it.each<[string, Record<string, unknown>, typeof MentionBox | null]>([
    ['its server knows no mentions', {}, MentionBox],
    ['this reader may mention nothing', { mentions: { pages: false, people: false } }, MentionBox],
    ['its settings carry something else in the place of the flags', { mentions: 'yes' }, MentionBox],
    ['the app around it supplies none with an @ menu', { mentions: { pages: true, people: true } }, null],
  ])('is the plain one when %s', (_reason, settings, composer) => {
    mockSettings = settings;
    render(chat(composer));
    const box = plainBox();

    expect(box?.tagName).toBe('TEXTAREA');
    expect(box?.getAttribute('data-testid')).toBe('chat-input-message');
    expect(document.activeElement).toBe(box);
    expect(screen.queryByTestId('mention-box')).toBeNull();

    // And it sends as it always did: the text, and no mention of anything.
    fireEvent.change(box as HTMLTextAreaElement, { target: { value: '@Q3 Plan what is new?' } });
    mockSubmit.mockResolvedValue(true);
    fireEvent.keyDown(box as HTMLTextAreaElement, { key: 'Enter' });
    expect(mockSubmit).toHaveBeenCalledWith('@Q3 Plan what is new?', undefined, expect.any(Function), []);
  });

  it.each([[{ pages: true, people: true }], [{ pages: false, people: true }], [{ pages: true, people: false }]])(
    'is the one with the @ menu when the chat allows %j',
    (capability) => {
      mockSettings = { mentions: capability };
      render(chat());

      expect(plainBox()).toBeNull();
      expect(mockBox).toMatchObject({
        workspaceId: 'workspace',
        chatId: 'chat',
        capability,
        value: EMPTY,
        refusals: [],
        placeholder: 'chat.input.placeholder',
        readOnly: false,
        autoFocus: true,
      });
    }
  );

  it('changes once the settings arrive, with what was typed and the focus', () => {
    mockSettings = {};
    const view = render(chat());

    fireEvent.change(plainBox() as HTMLTextAreaElement, { target: { value: 'typed early' } });
    mockSettings = { mentions: { pages: true, people: true } };
    view.rerender(chat());

    expect(plainBox()).toBeNull();
    expect(mockBox?.value).toEqual({ content: 'typed early', mentions: [] });
    expect(mockBox?.autoFocus).toBe(true);
  });

  it('leaves the focus where the reader moved it', () => {
    mockSettings = {};
    const view = render(chat());

    fireEvent.blur(plainBox() as HTMLTextAreaElement);
    mockSettings = { mentions: { pages: true, people: true } };
    view.rerender(chat());

    expect(mockBox?.autoFocus).toBe(false);
  });

  it('waits for an input method to end its text before it changes', () => {
    mockSettings = {};
    const view = render(chat());
    const box = plainBox() as HTMLTextAreaElement;

    fireEvent.compositionStart(box);
    mockSettings = { mentions: { pages: true, people: true } };
    view.rerender(chat());
    expect(plainBox()).toBe(box);
    fireEvent.change(box, { target: { value: '港口' } });
    fireEvent.compositionEnd(box);

    expect(plainBox()).toBeNull();
    expect(mockBox?.value).toEqual({ content: '港口', mentions: [] });
  });

  it.each(['editor failure', 'capability removal'])('clears sent text after %s', async (why) => {
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      const view = render(chat());

      act(() => mockBox?.onChange(question));
      if (why === 'editor failure') mockBoxFails = true;
      else mockSettings = {};
      view.rerender(chat());
      expect(plainBox()?.value).toBe(question.content);
      const sent = send();

      expect(mockSubmit).toHaveBeenCalledWith(question.content, undefined, expect.any(Function), []);
      sent.show();
      expect(plainBox()?.value).toBe('');
      await sent.finish(true);
      expect(plainBox()?.value).toBe('');
    } finally {
      errorLog.mockRestore();
    }
  });
});

describe('a question with mentions', () => {
  it.each(['button', 'Enter'] as const)(
    'is sent with them by %s, and leaves the box once the chat shows it',
    async (by) => {
      render(chat());
      act(() => mockBox?.onChange(question));
      const sent = send(by);

      expect(mockSubmit).toHaveBeenCalledWith(question.content, undefined, expect.any(Function), question.mentions);
      expect(mockBox?.value).toEqual(question);
      sent.show();
      expect(mockBox?.value).toEqual(EMPTY);
      await sent.finish(true);
      expect(mockBox?.value).toEqual(EMPTY);
    }
  );

  it('is sent as Enter found it, before the box reported its last change', () => {
    render(chat());
    mockSubmit.mockResolvedValue(true);
    act(() => mockBox?.onSubmit(question));

    expect(mockSubmit).toHaveBeenCalledWith(question.content, undefined, expect.any(Function), question.mentions);
  });

  it('leaves what was typed after it, with the pills of that text in their new places', async () => {
    render(chat());
    act(() => mockBox?.onChange(question));
    const sent = send();

    act(() =>
      mockBox?.onChange({
        content: `${question.content} and @Q3 Plan?`,
        mentions: [...question.mentions, { type: 'page', view_id: PAGE, start: 44, end: 52 }],
      })
    );
    sent.show();

    expect(mockBox?.value).toEqual({
      content: ' and @Q3 Plan?',
      mentions: [{ type: 'page', view_id: PAGE, start: 5, end: 13 }],
    });
    await sent.finish(true);
  });

  it('returns to the box with its pills, above anything typed since, when it is not saved', async () => {
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    render(chat());
    act(() => mockBox?.onChange(question));
    const sent = send();

    sent.show();
    act(() =>
      mockBox?.onChange({
        content: 'ask @Annie Lee',
        mentions: [{ type: 'person', person_id: PERSON, start: 4, end: 14 }],
      })
    );
    await sent.refuse(new Error('network unavailable'));

    expect(mockBox?.value).toEqual({
      content: `${question.content}\nask @Annie Lee`,
      mentions: [...question.mentions, { type: 'person', person_id: PERSON, start: 44, end: 54 }],
    });
    expect(mockBox?.refusals).toEqual([]);
    expect(screen.queryByTestId('chat-input-mention-refusals')).toBeNull();
    errorLog.mockRestore();
  });

  it('is not sent with more pages than a question may mention', () => {
    const pages = ['1', '2', '3', '4', '5', '6'].map((digit) => PAGE.replace(/1/g, digit));
    const content = pages.map(() => '@P').join(' ');

    render(chat());
    act(() =>
      mockBox?.onChange({
        content,
        mentions: pages.map((view_id, index) => ({ type: 'page', view_id, start: index * 3, end: index * 3 + 2 })),
      })
    );
    fireEvent.click(screen.getByTestId('chat-input-send'));

    expect(mockToastError).toHaveBeenCalledWith('chat.mentions.tooManyPages');
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(mockBox?.value.content).toBe(content);
  });
});

describe('a question the server refuses for what it mentions', () => {
  async function refuse(...rejections: ChatMentionRejectedError['rejections']) {
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    render(chat());
    act(() => mockBox?.onChange(question));
    const sent = send();

    sent.show();
    await sent.refuse(refusal(...rejections));
    // The refusal is shown in the box. It is no failure to log.
    expect(errorLog).not.toHaveBeenCalled();
    errorLog.mockRestore();
  }

  it('returns to the box, where the refused pills are marked and the reason is given', async () => {
    await refuse({ index: 0, reason: 'not_shared' });

    expect(mockBox?.value).toEqual(question);
    expect(mockBox?.refusals).toEqual([{ target: { type: 'page', view_id: PAGE }, reason: 'not_shared' }]);
    const reasons = screen.getByRole('alert');

    // A list of reasons, read as one: the alert holds the list and leaves it a list.
    expect(within(within(reasons).getByRole('list')).getAllByRole('listitem')).toHaveLength(1);
    expect(reasons.textContent).toContain('@Q3 Plan');
    expect(reasons.textContent).toContain('chat.mentions.refused.notShared');
    // The warning sign says nothing that the words do not.
    expect(reasons.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it.each([
    ['unavailable', 0, '@Q3 Plan', 'chat.mentions.refused.unavailable'],
    ['unsupported', 0, '@Q3 Plan', 'chat.mentions.refused.unsupported'],
    ['not_member', 1, '@Annie Lee', 'chat.mentions.refused.notMember'],
  ] as const)('says why for %s', async (reason, index, label, words) => {
    await refuse({ index, reason });

    expect(screen.getByRole('alert').textContent).toBe(`${label} ${words}chat.mentions.remove`);
  });

  it('takes a refused mention out of the box when the sender removes it', async () => {
    await refuse({ index: 0, reason: 'not_shared' }, { index: 1, reason: 'not_member' });

    expect(screen.getByRole('alert').querySelectorAll('li')).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'chat.mentions.removeNamed' })[0]);

    expect(mockBox?.value).toEqual({
      content: 'what did @Annie Lee commit to?',
      mentions: [{ type: 'person', person_id: PERSON, start: 9, end: 19 }],
    });
    expect(screen.getByRole('alert').querySelectorAll('li')).toHaveLength(1);
    expect(mockFocus).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'chat.mentions.removeNamed' }));
    expect(mockBox?.value).toEqual({ content: 'what did commit to?', mentions: [] });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the mark while the sender edits around it, and drops it with the next send', async () => {
    await refuse({ index: 0, reason: 'not_shared' });

    act(() =>
      mockBox?.onChange({
        content: `please read ${question.content}`,
        mentions: question.mentions.map((mention) => ({
          ...mention,
          start: (mention.start ?? 0) + 12,
          end: (mention.end ?? 0) + 12,
        })),
      })
    );
    expect(screen.getByRole('alert').textContent).toContain('@Q3 Plan');

    const again = send();

    expect(mockBox?.refusals).toEqual([]);
    expect(screen.queryByRole('alert')).toBeNull();
    again.show();
    await again.finish(true);
    expect(mockBox?.value).toEqual(EMPTY);
  });

  it('does not duplicate a failed plain retry after unsupported mentions', async () => {
    const view = render(chat());

    act(() => mockBox?.onChange(question));
    const first = send();

    first.show();
    await first.refuse(refusal({ index: 0, reason: 'unsupported' }));
    mockSettings = {};
    view.rerender(chat());
    expect(plainBox()?.value).toBe(question.content);
    expect(screen.getByRole('alert').textContent).toContain('chat.mentions.refused.unsupported');
    const retry = send();

    retry.show();
    expect(plainBox()?.value).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
    await retry.finish(false);
    expect(plainBox()?.value).toBe(question.content);
  });

  it('keeps page ranges and newer text through a failed send after people mentions are disabled', async () => {
    const view = render(chat());

    act(() => mockBox?.onChange(question));
    mockSettings = { mentions: { pages: true, people: false } };
    view.rerender(chat());
    const sent = send();
    const mentions = [question.mentions[0]];

    expect(mockSubmit).toHaveBeenCalledWith(question.content, undefined, expect.any(Function), mentions);
    act(() => mockBox?.onChange({ content: question.content + 'next', mentions }));
    sent.show();
    expect(mockBox?.value).toEqual({ content: 'next', mentions: [] });
    await sent.finish(false);
    expect(mockBox?.value).toEqual({ content: question.content + '\nnext', mentions });
  });

  it('keeps new pills if the rich box returns while a plain send is pending', async () => {
    const view = render(chat());

    act(() => mockBox?.onChange(question));
    mockSettings = {};
    view.rerender(chat());
    const sent = send();

    mockSettings = { mentions: { pages: true } };
    view.rerender(chat());
    expect(mockBox?.value).toEqual({ content: question.content, mentions: [] });
    act(() =>
      mockBox?.onChange({
        content: `${question.content} and @Q3 Plan?`,
        mentions: [{ type: 'page', view_id: PAGE, start: 44, end: 52 }],
      })
    );
    sent.show();
    expect(mockBox?.value).toEqual({
      content: ' and @Q3 Plan?',
      mentions: [{ type: 'page', view_id: PAGE, start: 5, end: 13 }],
    });
    await sent.finish(true);
  });
});

describe('the pages the next question carries from the last one', () => {
  const pages = ['1', '2', '3', '4', '5', '6'].map((digit) => PAGE.replace(/1/g, digit));
  const carriedRow = () => screen.queryByTestId('chat-input-carried-pages');
  /** A box that holds one pill for each of these pages. */
  const typed = (viewIds: string[]): SerializedQuestion => ({
    content: viewIds.map(() => '@P').join(' '),
    mentions: viewIds.map((view_id, index) => ({ type: 'page', view_id, start: index * 3, end: index * 3 + 2 })),
  });

  it('take no room above the box when there are none', () => {
    render(chat());

    expect(carriedRow()).toBeNull();
  });

  it('are shown above the box, drawn by the app, each with a button that stops carrying it', () => {
    mockCarried = [PAGE, OTHER_PAGE];
    render(chat());

    expect(carriedRow()?.textContent).toContain('chat.mentions.fromLastQuestion');
    expect(screen.getAllByTestId('pill').map((pill) => pill.textContent)).toEqual([PAGE, OTHER_PAGE]);
    // The row is no part of the box: it stands above the frame that holds the box.
    expect(carriedRow()?.contains(screen.getByTestId('mention-box'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: `chat.mentions.remove ${OTHER_PAGE}` }));
    expect(mockStopCarrying.mock.calls).toEqual([[OTHER_PAGE]]);
    // The sender goes on typing.
    expect(mockFocus).toHaveBeenCalledTimes(1);
  });

  it('are shown with the plain box as well, which mentions nothing itself', () => {
    mockCarried = [PAGE];
    render(chat(null));

    expect(plainBox()).not.toBeNull();
    expect(screen.getAllByTestId('pill').map((pill) => pill.textContent)).toEqual([PAGE]);
  });

  it('cannot be taken out while a question is being sent', () => {
    mockCarried = [PAGE];
    mockSending = true;
    render(chat());

    expect(screen.getByRole<HTMLButtonElement>('button', { name: `chat.mentions.remove ${PAGE}` }).disabled).toBe(true);
  });

  it('are added by the chat when the question is sent: the box passes on what it holds itself', () => {
    mockCarried = [OTHER_PAGE];
    render(chat());
    act(() => mockBox?.onChange(question));
    mockSubmit.mockResolvedValue(true);
    fireEvent.click(screen.getByTestId('chat-input-send'));

    expect(mockSubmit).toHaveBeenCalledWith(question.content, undefined, expect.any(Function), question.mentions);
  });

  it('count towards the pages that one question may mention', () => {
    mockCarried = pages.slice(0, 3);
    render(chat());
    act(() => mockBox?.onChange(typed(pages.slice(3))));
    fireEvent.click(screen.getByTestId('chat-input-send'));

    // Three pages in the box are fine by themselves. With the three it carries, the question has six.
    expect(mockToastError).toHaveBeenCalledWith('chat.mentions.tooManyPagesWithCarried');
    expect(mockSubmit).not.toHaveBeenCalled();
    expect(mockBox?.value).toEqual(typed(pages.slice(3)));
  });

  it('count towards the mentions that one question may have', () => {
    mockCarried = pages.slice(1, 4);
    render(chat());
    // Eighteen pills of one page are fine by themselves. With the three pages it carries, the question has 21.
    act(() => mockBox?.onChange(typed(Array<string>(18).fill(pages[0]))));
    fireEvent.click(screen.getByTestId('chat-input-send'));

    expect(mockToastError).toHaveBeenCalledWith('chat.mentions.tooManyWithCarried');
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('are not blamed for a box that has too many mentions by itself', () => {
    mockCarried = [pages[1]];
    render(chat());
    act(() => mockBox?.onChange(typed(Array<string>(21).fill(pages[0]))));
    fireEvent.click(screen.getByTestId('chat-input-send'));

    expect(mockToastError).toHaveBeenCalledWith('chat.mentions.tooMany');
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('count once when the box mentions the same page again', () => {
    mockCarried = pages.slice(0, 3);
    render(chat());
    // Two of the three carried pages are typed again, with two new ones: five pages in all.
    act(() => mockBox?.onChange(typed([pages[0], pages[1], pages[3], pages[4]])));
    mockSubmit.mockResolvedValue(true);
    fireEvent.click(screen.getByTestId('chat-input-send'));

    expect(mockToastError).not.toHaveBeenCalled();
    expect(mockSubmit).toHaveBeenCalledTimes(1);
  });

  it('are not blamed for a box that mentions too many pages by itself', () => {
    mockCarried = [pages[0]];
    render(chat());
    act(() => mockBox?.onChange(typed(pages)));
    fireEvent.click(screen.getByTestId('chat-input-send'));

    expect(mockToastError).toHaveBeenCalledWith('chat.mentions.tooManyPages');
    expect(mockSubmit).not.toHaveBeenCalled();
  });
});

describe('what the chat tells its sources chip of the message that is being written', () => {
  const carried: ChatMention = { type: 'page', view_id: OTHER_PAGE };

  it('is the box as it would be sent: its mentions, then the pages it carries', () => {
    mockCarried = [OTHER_PAGE];
    render(chat());
    expect(mockSources?.message).toEqual({ content: '', mentions: [carried] });

    act(() => mockBox?.onChange(question));
    expect(mockSources?.message).toEqual({ content: question.content, mentions: [...question.mentions, carried] });
  });

  it('names a carried page once when the box mentions it too', () => {
    mockCarried = [PAGE, OTHER_PAGE];
    render(chat());
    act(() => mockBox?.onChange(question));

    expect(mockSources?.message.mentions).toEqual([...question.mentions, carried]);
  });

  it('is text that mentions nothing itself, for the plain box', () => {
    mockCarried = [OTHER_PAGE];
    render(chat(null));
    fireEvent.change(plainBox() as HTMLTextAreaElement, { target: { value: '@Q3 Plan what is new?' } });

    expect(mockSources?.message).toEqual({ content: '@Q3 Plan what is new?', mentions: [carried] });
  });

  it('is empty of text while the question waits in the chat for its sources', () => {
    mockCarried = [OTHER_PAGE];
    const view = render(chat());

    act(() => mockBox?.onChange(question));
    mockSourceChoice = { message: question.content };
    view.rerender(chat());

    expect(mockSources?.message).toEqual({ content: '', mentions: [carried] });
  });

  it('takes a page out of the box, and out of what the next question carries, when the popover asks', () => {
    mockCarried = [PAGE, OTHER_PAGE];
    render(chat());
    act(() => mockBox?.onChange(question));
    act(() => mockSources?.onRemoveMention({ type: 'page', view_id: PAGE }));

    expect(mockBox?.value).toEqual({
      content: 'what did @Annie Lee commit to?',
      mentions: [{ type: 'person', person_id: PERSON, start: 9, end: 19 }],
    });
    expect(mockStopCarrying.mock.calls).toEqual([[PAGE]]);
    // The popover stays open, so the box is not given the focus.
    expect(mockFocus).not.toHaveBeenCalled();
  });

  it('takes a person out of the box when the popover asks', () => {
    render(chat());
    act(() => mockBox?.onChange(question));
    act(() => mockSources?.onRemoveMention({ type: 'person', person_id: PERSON }));

    expect(mockBox?.value).toEqual({
      content: '@Q3 Plan what did commit to?',
      mentions: [{ type: 'page', view_id: PAGE, start: 0, end: 8 }],
    });
    expect(mockStopCarrying).not.toHaveBeenCalled();
  });

  it('stops carrying a page that the box does not mention', () => {
    mockCarried = [OTHER_PAGE];
    render(chat());
    act(() => mockBox?.onChange(question));
    act(() => mockSources?.onRemoveMention(carried));

    expect(mockBox?.value).toEqual(question);
    expect(mockStopCarrying.mock.calls).toEqual([[OTHER_PAGE]]);
  });
});

describe('what else the chat does with the box', () => {
  it('hides a question while its sources are chosen, and shows it again with its pills', () => {
    const view = render(chat());

    act(() => mockBox?.onChange(question));
    mockSourceChoice = { message: question.content };
    view.rerender(chat());
    expect(mockBox).toMatchObject({ value: EMPTY, readOnly: true });

    mockSourceChoice = null;
    view.rerender(chat());
    expect(mockBox).toMatchObject({ value: question, readOnly: false });
  });

  it('takes back a question for editing with the mentions in its text, unless it holds a newer draft', () => {
    mockEdit = { question: question.content, mentions: [...question.mentions, { type: 'page', view_id: OTHER_PAGE }] };
    render(chat());
    const edit = screen.getByRole('button', { name: 'Edit message' });

    fireEvent.click(edit);
    // A page that the question only carried has no place in its text.
    expect(mockBox?.value).toEqual(question);
    expect(mockFocus).toHaveBeenCalledTimes(1);

    act(() => mockBox?.onChange({ content: 'a newer draft', mentions: [] }));
    fireEvent.click(edit);
    expect(mockBox?.value).toEqual({ content: 'a newer draft', mentions: [] });
  });

  it('takes back a question as text when its mentions do not fit it', () => {
    mockEdit = { question: 'what is new?', mentions: [{ type: 'page', view_id: PAGE, start: 0, end: 4 }] };
    render(chat());
    fireEvent.click(screen.getByRole('button', { name: 'Edit message' }));

    expect(mockBox?.value).toEqual({ content: 'what is new?', mentions: [] });
  });

  it('puts a chosen prompt in place of the draft and gives the box the focus', () => {
    jest.useFakeTimers();
    render(chat());
    act(() => mockBox?.onChange(question));
    fireEvent.click(screen.getByRole('button', { name: 'Use prompt' }));

    expect(mockBox?.value).toEqual({ content: 'Summarize this page', mentions: [] });
    act(() => {
      jest.runOnlyPendingTimers();
    });
    expect(mockFocus).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('disables Send for a box without words, and enables it for a pill alone', () => {
    render(chat());
    const sendButton = screen.getByTestId<HTMLButtonElement>('chat-input-send');

    expect(sendButton.disabled).toBe(true);
    act(() => mockBox?.onChange({ content: '  \n', mentions: [] }));
    expect(sendButton.disabled).toBe(true);
    act(() => mockBox?.onChange({ content: '@Q3 Plan', mentions: [{ type: 'page', view_id: PAGE, start: 0, end: 8 }] }));
    expect(sendButton.disabled).toBe(false);
  });
});
