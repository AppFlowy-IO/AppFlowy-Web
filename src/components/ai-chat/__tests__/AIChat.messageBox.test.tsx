import { render } from '@testing-library/react';

import { AIChat } from '@/components/ai-chat/AIChat';
import { ChatMentionComposer } from '@/components/ai-chat/mentions/ChatMentionComposer';
import { Chat } from '@/components/chat/chat';

jest.mock('@/components/ai-chat/AIChatProvider', () => ({
  useAIChatContext: () => ({}),
}));
jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({}),
  useOpenPageModal: () => jest.fn(),
  useCurrentWorkspaceId: () => 'workspace',
  useEventEmitterOptional: () => undefined,
  useGetMentionUser: () => undefined,
  useUserWorkspaceInfo: () => undefined,
}));
jest.mock('@/components/app/useWorkspaceMemberProfile', () => ({ useCurrentUserWorkspaceAvatar: () => undefined }));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUser: () => undefined }));
jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => ({}) }));
jest.mock('@/components/chat/request/chat-request', () => ({ ChatRequest: jest.fn() }));
jest.mock('@/components/chat/chat', () => ({ Chat: jest.fn(() => null) }));

// The chat cannot import the editor's @ menu itself, so it has one only if the app hands it over.
it('gives the chat the message box with the @ menu', () => {
  render(<AIChat chatId='dispatch-chat' />);
  const [chat] = jest.mocked(Chat).mock.calls[0];

  expect(chat.mentionComposer).toBe(ChatMentionComposer);
});
