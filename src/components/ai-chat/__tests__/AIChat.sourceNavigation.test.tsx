import { render } from '@testing-library/react';

import { AIChat } from '@/components/ai-chat/AIChat';
import { Chat } from '@/components/chat/chat';

const mockOpenPagePreview = jest.fn();

jest.mock('@/components/ai-chat/AIChatProvider', () => ({
  useAIChatContext: () => ({}),
}));
jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({}),
  useOpenPageModal: () => mockOpenPagePreview,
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

function openSource(viewId: string, rowId?: string) {
  render(<AIChat chatId='dispatch-chat' />);
  const [chat] = jest.mocked(Chat).mock.calls[0];

  chat.onOpenView?.(viewId, rowId);
}

describe('AIChat source navigation', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each<[string, string, string | undefined]>([
    ['a document', 'briefing', undefined],
    ['a linked grid', 'linked-grid', undefined],
    ['a database container with document layout', 'dispatch-tasks', undefined],
    ['a cited database row', 'linked-grid', 'row-1'],
    ['a cited view missing from the loaded outline', 'unloaded-source', undefined],
  ])('opens %s in the side panel under its cited identity', (_description, viewId, rowId) => {
    openSource(viewId, rowId);

    expect(mockOpenPagePreview.mock.calls).toEqual([[viewId, { placement: 'side', rowId }]]);
  });
});
