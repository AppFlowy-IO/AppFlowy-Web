import { fireEvent, screen, within } from '@testing-library/react';

import type { View } from '@/application/types';
import { CarriedPages } from '@/components/chat/components/chat-input/carried-pages';
import HumanQuestion from '@/components/chat/components/chat-messages/human-question';
import type { ChatMention } from '@/components/chat/types/mention';

import { renderQuestionMention } from '../QuestionMention';

import { app, BUDGET, PLAN, type Reader, renderForReader, resetApp, settle, view } from './mention-fixtures';

// The server's batched read of several pages.
const mockGetMultiple = jest.fn<Promise<View[]>, [string, string[], number]>();
const onRemove = jest.fn();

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
