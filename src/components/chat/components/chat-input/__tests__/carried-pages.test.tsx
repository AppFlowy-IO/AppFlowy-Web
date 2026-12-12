import { fireEvent, render, screen, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';

import en from '@/@types/translations/en.json';
import { ChatContext } from '@/components/chat/chat/context';
import { CarriedPages } from '@/components/chat/components/chat-input/carried-pages';
import { RemovableMention } from '@/components/chat/components/chat-input/removable-mention';
import type { ChatRequest } from '@/components/chat/request/chat-request';
import type { ChatProps, QuestionMentionProps } from '@/components/chat/types';

const PLAN = '11111111-1111-4111-8111-111111111111';
const ROADMAP = '33333333-3333-4333-8333-333333333333';
const ANNIE = '22222222-2222-4222-8222-222222222222';
const TITLES: Record<string, string> = { [PLAN]: 'Q3 Plan (final)', [ROADMAP]: 'R&D Roadmap' };

const i18n = createInstance();
const onRemove = jest.fn();

/**
 * What the app around the chat draws for a mention: a pill with the name this reader may see now,
 * which the app alone knows. The chat hands over the page or person and the label of the message box.
 */
const renderQuestionMention = jest.fn(({ mention, label }: QuestionMentionProps) => {
  const name = mention.type === 'page' ? `Page: ${TITLES[mention.view_id]}` : `Person: ${label.slice(1)}`;

  return (
    <span role='button' data-testid='pill' aria-label={name}>
      {name.split(': ')[1]}
    </span>
  );
});

/** The chat, in an app that draws mentions (the default) or in one that does not (`null`). */
function chat(children: ReactNode, renderer: ChatProps['renderQuestionMention'] | null = renderQuestionMention) {
  return (
    <I18nextProvider i18n={i18n}>
      <ChatContext.Provider
        value={{
          workspaceId: 'workspace',
          chatId: 'chat',
          requestInstance: {} as ChatRequest,
          renderQuestionMention: renderer ?? undefined,
        }}
      >
        {children}
      </ChatContext.Provider>
    </I18nextProvider>
  );
}

beforeAll(async () => {
  await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
});

beforeEach(() => jest.clearAllMocks());

describe('the pages a question carries, above the message box', () => {
  it('take no room when there are none', () => {
    const { container } = render(chat(<CarriedPages viewIds={[]} disabled={false} onRemove={onRemove} />));

    expect(container.childElementCount).toBe(0);
  });

  it('are marked as coming from the last question, each drawn by the app', () => {
    render(chat(<CarriedPages viewIds={[PLAN, ROADMAP]} disabled={false} onRemove={onRemove} />));
    const row = screen.getByRole('group', { name: 'From your last question' });

    expect(within(row).getAllByTestId('pill').map((pill) => pill.textContent)).toEqual(['Q3 Plan (final)', 'R&D Roadmap']);
    // The chat knows the page and no title: a carried page has no label in any text.
    expect(renderQuestionMention.mock.calls.map(([props]) => props)).toEqual([
      { mention: { type: 'page', view_id: PLAN }, label: '' },
      { mention: { type: 'page', view_id: ROADMAP }, label: '' },
    ]);
  });

  it('have a button each that stops carrying the page, named by what the app shows for it', () => {
    render(chat(<CarriedPages viewIds={[PLAN, ROADMAP]} disabled={false} onRemove={onRemove} />));

    fireEvent.click(screen.getByRole('button', { name: 'Remove R&D Roadmap' }));
    expect(onRemove.mock.calls).toEqual([[ROADMAP]]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Q3 Plan (final)' }));
    expect(onRemove.mock.calls).toEqual([[ROADMAP], [PLAN]]);
  });

  it('leave the caret in the message box when a button is pressed', () => {
    render(chat(<CarriedPages viewIds={[PLAN]} disabled={false} onRemove={onRemove} />));

    // A press that is not cancelled moves the focus to the button, and out of the box.
    expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'Remove Q3 Plan (final)' }))).toBe(false);
  });

  it('cannot be taken out while a question is being sent', () => {
    render(chat(<CarriedPages viewIds={[PLAN]} disabled onRemove={onRemove} />));
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Remove Q3 Plan (final)' });

    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onRemove).not.toHaveBeenCalled();
  });
});

describe('a mention with a button that takes it out of the message', () => {
  it('hands the app the page or person and the label of the message box', () => {
    render(
      chat(<RemovableMention target={{ type: 'person', person_id: ANNIE }} label='@Annie Lee' onRemove={onRemove} />)
    );

    expect(renderQuestionMention).toHaveBeenCalledWith({
      mention: { type: 'person', person_id: ANNIE },
      label: '@Annie Lee',
    });
    expect(screen.getByTestId('chat-message-mention').dataset.mentionKind).toBe('person');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Annie Lee' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('shows the label of the message box in an app that draws no mentions', () => {
    render(
      chat(
        <RemovableMention target={{ type: 'person', person_id: ANNIE }} label='@Annie Lee' onRemove={onRemove} />,
        null
      )
    );

    expect(screen.getByTestId('chat-message-mention').textContent).toBe('@Annie Lee');
    fireEvent.click(screen.getByRole('button', { name: 'Remove @Annie Lee' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});
