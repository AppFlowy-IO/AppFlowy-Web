import { fireEvent, render, screen, within } from '@testing-library/react';

import { Regenerations } from '@/components/chat/components/chat-messages/regenerations';
import { ChatMessagesProvider, useChatMessagesContext } from '@/components/chat/provider/messages-provider';
import { AuthorType, OutputContent, OutputLayout } from '@/components/chat/types';

const mockRegenerate = jest.fn();

jest.mock('@/components/chat/chat/context', () => ({ useChatContext: () => ({ chatId: 'chat' }) }));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'), useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/chat/provider/messages-handler-provider', () => ({
  useMessagesHandlerContext: () => ({ regenerateAnswer: mockRegenerate }),
}));
jest.mock('@/components/chat/provider/response-format-provider', () => ({
  useResponseFormatContext: () => ({ setResponseFormat: jest.fn(), getMessageResponseFormat: () => undefined }),
}));

const message = (id: number, type: AuthorType, reply?: number) => ({
  message_id: id, content: 'message', author: { author_type: type, author_uuid: 'reader' }, reply_message_id: reply,
});

function History() {
  const { addMessages } = useChatMessagesContext();

  return (
    <>
      <button onClick={() => addMessages([{
        ...message(54, AuthorType.Human, 71),
        author: { author_type: AuthorType.Human, author_uuid: 'reader', meta: { starter_page_context_id: 'parent' } },
      }])}>Earlier starter</button>
      <Regenerations id={71} sideOffset={4} />
      <button onClick={() => addMessages([message(71, AuthorType.AI), message(70, AuthorType.Human, 99)])}>Latest</button>
      <button onClick={() => addMessages([message(54, AuthorType.Human, 71)])}>Earlier</button>
    </>
  );
}

it('enables regeneration once the page with the linked human question arrives', () => {
  render(<ChatMessagesProvider><History /></ChatMessagesProvider>);
  fireEvent.click(screen.getByText('Latest'));
  const retry = screen.getByRole('button', { name: 'chat.button.tryAgain' });
  const format = screen.getByRole('button', { name: 'chat.button.changeFormat' });

  expect(retry.hasAttribute('disabled')).toBe(true);
  expect(format.hasAttribute('disabled')).toBe(true);
  fireEvent.click(retry);
  expect(mockRegenerate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Earlier'));
  expect(format.hasAttribute('disabled')).toBe(false);
  fireEvent.click(retry);
  expect(mockRegenerate).toHaveBeenCalledWith(54);
});

it.each(['Earlier', 'Earlier starter'])('offers layouts, but no images for now (%s)', (label) => {
  render(<ChatMessagesProvider><History /></ChatMessagesProvider>);
  fireEvent.click(screen.getByText('Latest'));
  fireEvent.click(screen.getByText(label));
  fireEvent.click(screen.getByRole('button', { name: 'chat.button.changeFormat' }));

  const formats = within(screen.getByTestId('chat-format-group')).getAllByRole('button');

  expect(formats.map((format) => format.getAttribute('aria-label'))).toEqual([
    'chat.input.button.paragraph', 'chat.input.button.bulletList', 'chat.input.button.numberedList', 'chat.input.button.table',
  ]);
  expect(formats.some((format) => format.hasAttribute('disabled'))).toBe(false);
});

it('regenerates a reopened answer as a table with one layout selection', () => {
  render(<ChatMessagesProvider><History /></ChatMessagesProvider>);
  fireEvent.click(screen.getByText('Latest'));
  fireEvent.click(screen.getByText('Earlier'));
  fireEvent.click(screen.getByRole('button', { name: 'chat.button.changeFormat' }));
  fireEvent.click(screen.getByRole('button', { name: 'chat.input.button.table' }));
  fireEvent.click(screen.getByRole('button', { name: 'chat.button.regenerateWithNewFormat' }));

  expect(mockRegenerate).toHaveBeenCalledWith(54, { output_layout: OutputLayout.SimpleTable, output_content: OutputContent.TEXT });
});
