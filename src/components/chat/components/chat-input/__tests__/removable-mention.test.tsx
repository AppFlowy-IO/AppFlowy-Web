import { fireEvent, render, screen } from '@testing-library/react';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';

import en from '@/@types/translations/en.json';
import { ChatContext } from '@/components/chat/chat/context';
import { RemovableMention } from '@/components/chat/components/chat-input/removable-mention';
import type { ChatRequest } from '@/components/chat/request/chat-request';
import type { ChatProps, QuestionMentionProps } from '@/components/chat/types';

import type { ReactNode } from 'react';

const PLAN = '11111111-1111-4111-8111-111111111111';
const ANNIE = '22222222-2222-4222-8222-222222222222';
const TITLES: Record<string, string> = { [PLAN]: 'Q3 Plan (final)' };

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

describe('a mention with a button that takes it out of the message', () => {
  it('names a carried page by its current title and keeps focus in the list on mouse down', () => {
    render(chat(<RemovableMention target={{ type: 'page', view_id: PLAN }} label='' onRemove={onRemove} />));

    expect(renderQuestionMention).toHaveBeenCalledWith({ mention: { type: 'page', view_id: PLAN }, label: '' });
    const button = screen.getByRole('button', { name: 'Remove Q3 Plan (final)' });

    expect(fireEvent.mouseDown(button)).toBe(false);
    fireEvent.click(button);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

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
