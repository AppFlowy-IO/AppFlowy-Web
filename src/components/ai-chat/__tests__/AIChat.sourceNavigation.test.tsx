import { render } from '@testing-library/react';

import { ViewLayout } from '@/application/types';
import { AIChat } from '@/components/ai-chat/AIChat';
import { Chat } from '@/components/chat/chat';

const mockOpenDrawer = jest.fn();
const mockToView = jest.fn();
const mockOutline = [
  {
    view_id: 'briefing',
    layout: ViewLayout.Document,
    children: [
      {
        view_id: 'dispatch-tasks',
        layout: ViewLayout.Document,
        extra: { is_database_container: true },
        children: [{ view_id: 'linked-grid', layout: ViewLayout.Grid }],
      },
    ],
  },
];

jest.mock('@/components/ai-chat/AIChatProvider', () => ({
  useAIChatContext: () => ({ onOpenView: mockOpenDrawer }),
}));
jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({}),
  useAppOutline: () => mockOutline,
  useCurrentWorkspaceId: () => 'workspace',
  useToView: () => mockToView,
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

  it('previews a document from the loaded outline in the drawer', () => {
    openSource('briefing');

    expect(mockOpenDrawer).toHaveBeenCalledWith('briefing');
    expect(mockToView).not.toHaveBeenCalled();
  });

  it.each<[string, string, string | undefined]>([
    ['a linked grid', 'linked-grid', undefined],
    ['a database container with document layout', 'dispatch-tasks', undefined],
    ['a cited database row', 'linked-grid', 'row-1'],
    ['a cited view missing from the loaded outline', 'unloaded-source', undefined],
  ])('opens %s through workspace navigation', (_description, viewId, rowId) => {
    openSource(viewId, rowId);

    expect(mockToView).toHaveBeenCalledTimes(1);
    const [openedView, openedRow] = mockToView.mock.calls[0];

    expect(openedView).toBe(viewId);
    expect(openedRow).toBe(rowId);
    expect(mockOpenDrawer).not.toHaveBeenCalled();
  });
});
