import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

import { AIChat } from '@/components/ai-chat/AIChat';
import { ChatMentionsProvider } from '@/components/ai-chat/mentions/ChatMentionsProvider';
import { renderQuestionMention } from '@/components/ai-chat/mentions/QuestionMention';
import { Chat } from '@/components/chat/chat';

jest.mock('@/components/ai-chat/AIChatProvider', () => ({
  useAIChatContext: () => ({}),
}));
jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({}),
  useOpenPageModal: () => jest.fn(),
  useCurrentWorkspaceId: () => 'workspace',
}));
jest.mock('@/components/app/useWorkspaceMemberProfile', () => ({ useCurrentUserWorkspaceAvatar: () => undefined }));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUser: () => undefined }));
jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => ({}) }));
jest.mock('@/components/chat/request/chat-request', () => ({ ChatRequest: jest.fn() }));
jest.mock('@/components/chat/chat', () => ({ Chat: jest.fn(() => <div data-testid='chat' />) }));
jest.mock('@/components/ai-chat/mentions/ChatMentionsProvider', () => ({
  ChatMentionsProvider: jest.fn(({ children }: { children: ReactNode }) => (
    <div data-testid='mentions-of-chat'>{children}</div>
  )),
}));

// The chat cannot know titles, names or what a reader may open, so it draws mentions only if the app does.
it('gives the chat what draws the pages and people of a sent question', () => {
  render(<AIChat chatId='dispatch-chat' />);
  const [chat] = jest.mocked(Chat).mock.calls[0];

  expect(chat.renderQuestionMention).toBe(renderQuestionMention);
});

it('keeps what a reader may see of them once for the chat, around everything the chat draws', () => {
  render(<AIChat chatId='dispatch-chat' />);
  const [provider] = jest.mocked(ChatMentionsProvider).mock.calls[0];

  expect(provider).toMatchObject({ workspaceId: 'workspace', chatId: 'dispatch-chat' });
  expect(screen.getByTestId('mentions-of-chat').contains(screen.getByTestId('chat'))).toBe(true);
});
