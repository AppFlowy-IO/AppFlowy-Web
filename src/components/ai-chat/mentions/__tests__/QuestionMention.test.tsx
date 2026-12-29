import { act, screen } from '@testing-library/react';
import { useState } from 'react';

import type { View } from '@/application/types';
import { QuestionContent } from '@/components/chat/components/chat-messages/question-content';
import { readQuestionMentions } from '@/components/chat/lib/mentions';
import type { ChatMention } from '@/components/chat/types/mention';
import { AuthorType, type ChatMessage } from '@/components/chat/types/request';

import { renderQuestionMention } from '../QuestionMention';

import { ANNIE, app, BUDGET, PLAN, type Reader, renderForReader, resetApp, ROADMAP, settle, view, WORKSPACE } from './mention-fixtures';

// The server's batched read of several pages.
const mockGetMultiple = jest.fn<Promise<View[]>, [string, string[], number]>();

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

// The questions of one chat, as they were sent. "Q3 Plan" is in the reader's outline. The other pages are not.
const questions: { content: string; mentions: ChatMention[] }[] = [
  {
    content: '@Budget and @Roadmap',
    mentions: [
      { type: 'page', view_id: BUDGET, start: 0, end: 7 },
      { type: 'page', view_id: ROADMAP, start: 12, end: 20 },
    ],
  },
  {
    content: '@Q3 Plan against @Budget',
    mentions: [
      { type: 'page', view_id: PLAN, start: 0, end: 8 },
      { type: 'page', view_id: BUDGET, start: 17, end: 24 },
    ],
  },
  {
    content: 'Is @Roadmap still right, @Annie Lee?',
    mentions: [
      { type: 'page', view_id: ROADMAP, start: 3, end: 11 },
      { type: 'person', person_id: ANNIE, start: 25, end: 35 },
    ],
  },
];

/** The chat's own question bubbles, with the AI chat's renderer of mentions. */
async function renderChat(reader?: Reader) {
  renderForReader(
    questions.map((question) => (
      <p key={question.content} data-testid='bubble'>
        <QuestionContent content={question.content} mentions={question.mentions} />
      </p>
    )),
    reader,
    renderQuestionMention
  );
  await settle();
}

const bubbles = () => screen.getAllByTestId('bubble').map((bubble) => bubble.textContent);

beforeEach(() => {
  resetApp();
  mockGetMultiple.mockResolvedValue([view(BUDGET, 'Budget 2027'), view(ROADMAP, 'Roadmap')]);
});

describe('the questions of a chat, drawn for one reader', () => {
  it('show each page and person where the sender put it, by the name the reader may see now', async () => {
    await renderChat();

    expect(bubbles()).toEqual([
      'Budget 2027 and Roadmap',
      'Q3 Plan (final) against Budget 2027',
      'Is Roadmap still right, @Annie Lee-Smith?',
    ]);
    expect(screen.getAllByTestId('chat-question-mention').map((pill) => pill.dataset.mentionKind)).toEqual([
      'page',
      'page',
      'page',
      'page',
      'page',
      'person',
    ]);
  });

  it('ask for the pages outside the outline in one request, and for nobody twice', async () => {
    await renderChat();

    expect(mockGetMultiple.mock.calls).toEqual([[WORKSPACE, [BUDGET, ROADMAP], 1]]);
    expect(app.loadViewMeta).not.toHaveBeenCalled();
    expect(app.getMentionUser.mock.calls).toEqual([[ANNIE]]);
  });

  it('show a question as it is sent and again as the server saved it, and ask for nothing twice', async () => {
    const { content, mentions } = questions[2];
    const author = { author_type: AuthorType.Human, author_uuid: 'sender' };
    // What the sender sees at once: the list the message box made, on a message with a made-up id.
    const sent: ChatMessage = { message_id: 1765500000000, content, author: { ...author, meta: { mentions } } };
    // What every reader gets: the server's copy, among what else it stores with a question.
    const saved: ChatMessage = {
      message_id: 10,
      content,
      author: { ...author, meta: JSON.parse(JSON.stringify({ user_text: true, mentions })) },
    };
    let showSaved!: () => void;

    // One page alone is asked for through the app's own lookup.
    app.loadViewMeta.mockResolvedValue(view(ROADMAP, 'Roadmap'));

    /** The chat shows the question it sent until the saved one takes its place. */
    function Thread() {
      const [message, setMessage] = useState(sent);

      showSaved = () => setMessage(saved);
      return (
        <p key={message.message_id} data-testid='bubble' data-message-id={message.message_id}>
          <QuestionContent content={message.content} mentions={readQuestionMentions(message)} />
        </p>
      );
    }

    renderForReader(<Thread />, undefined, renderQuestionMention);
    await settle();
    expect(bubbles()).toEqual(['Is Roadmap still right, @Annie Lee-Smith?']);
    const pillsOfSent = screen.getAllByTestId('chat-question-mention');

    act(() => showSaved());
    await settle();

    expect(screen.getByTestId('bubble').dataset.messageId).toBe('10');
    expect(bubbles()).toEqual(['Is Roadmap still right, @Annie Lee-Smith?']);
    // The saved question is drawn anew, from what the store learnt for the one that was sent.
    expect(screen.getAllByTestId('chat-question-mention')[0]).not.toBe(pillsOfSent[0]);
    expect(app.loadViewMeta.mock.calls).toEqual([[ROADMAP]]);
    expect(app.getMentionUser.mock.calls).toEqual([[ANNIE]]);
  });

  it('ask the server for no page at all when the reader is a guest', async () => {
    await renderChat({ reader: 'guest' });

    expect(mockGetMultiple).not.toHaveBeenCalled();
    expect(app.loadViewMeta).not.toHaveBeenCalled();
    expect(bubbles()).toEqual([
      'No access and No access',
      'Q3 Plan (final) against No access',
      'Is No access still right, @Annie Lee-Smith?',
    ]);
  });
});
