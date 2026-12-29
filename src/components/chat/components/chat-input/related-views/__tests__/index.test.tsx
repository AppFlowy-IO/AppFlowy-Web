import { act, fireEvent, render, screen } from '@testing-library/react';

import { RelatedViews } from '@/components/chat/components/chat-input/related-views';
import { ChatSourceMode, View, ViewLayout } from '@/components/chat/types';

import type { ReactNode } from 'react';

const updateChatSettings = jest.fn().mockResolvedValue(undefined);
const refreshRagScope = jest.fn();
const registerChatSettingsFlush = jest.fn((_flush: () => Promise<void>) => jest.fn());
const mockMessagesContext = {
  chatSettings: {
    name: 'Chat',
    source_mode: undefined as ChatSourceMode | undefined,
    rag_ids: ['row-id'],
    metadata: {},
    full_workspace: false,
    web_search_enabled: false,
  },
  updateChatSettings,
  registerChatSettingsFlush,
  questionSending: false,
  ragScopeState: {
    status: 'ready',
    parentView: {
      view_id: 'parent-id',
      name: 'Parent',
      icon: null,
      layout: ViewLayout.Document,
      extra: { is_space: false },
      children: [] as View[],
      is_private: false,
    },
    scopedSettings: null,
  },
  refreshRagScope,
};

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('lodash-es/debounce', () => ({
  __esModule: true,
  default: (callback: (...args: unknown[]) => unknown) => {
    let pendingArgs: unknown[] | undefined;
    const debounced = (...args: unknown[]) => {
      pendingArgs = args;
    };

    debounced.cancel = () => {
      pendingArgs = undefined;
    };

    debounced.flush = () => {
      if (!pendingArgs) return;

      const args = pendingArgs;

      pendingArgs = undefined;
      return callback(...args);
    };

    return debounced;
  },
}));

jest.mock('framer-motion', () => ({
  motion: {
    div: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  },
}));

jest.mock('@/components/ui/popover', () => ({
  Popover: ({ children, onOpenChange }: { children: ReactNode; onOpenChange: (open: boolean) => void }) => (
    <div>
      <button data-testid='open-popover' onClick={() => onOpenChange(true)} />
      <button data-testid='close-popover' onClick={() => onOpenChange(false)} />
      {children}
    </div>
  ),
  PopoverTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  PopoverContent: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

jest.mock('@/components/chat/components/ui/search-input', () => ({
  SearchInput: () => null,
}));

jest.mock('@/components/chat/components/chat-input/related-views/spaces', () => ({
  Spaces: ({ spaces, onToggle }: { spaces: View[]; onToggle: (view: View) => void }) => (
    <>
      <button onClick={() => onToggle(spaces[0])}>Toggle source</button>
      {spaces[0].children.map(({ view_id, name }) => <span key={view_id}>{name}</span>)}
    </>
  ),
}));

jest.mock('@/components/chat/provider/messages-handler-provider', () => ({
  useMessagesHandlerContext: () => mockMessagesContext,
}));

describe('RelatedViews persistence', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockMessagesContext.questionSending = false;
    mockMessagesContext.chatSettings.source_mode = undefined;
    mockMessagesContext.ragScopeState.parentView.children = [];
    mockMessagesContext.chatSettings.rag_ids = ['row-id'];
    mockMessagesContext.chatSettings.full_workspace = false;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows "All" for workspace search and narrows it to the first checked page', () => {
    mockMessagesContext.chatSettings.source_mode = 'workspace';
    const { unmount } = render(<RelatedViews />);

    expect(screen.getByTestId('chat-input-related-views').textContent).toBe('chat.sourcesChip.all');
    fireEvent.click(screen.getByText('Toggle source'));
    unmount();
    expect(updateChatSettings).toHaveBeenCalledWith({
      rag_ids: ['parent-id'], source_mode: 'selected', full_workspace: false,
    });
  });

  it.each([undefined, 'selected'] as const)('clears the final source to workspace search (%s)', async (mode) => {
    mockMessagesContext.chatSettings.source_mode = mode;
    mockMessagesContext.chatSettings.rag_ids = ['parent-id'];
    render(<RelatedViews />);
    fireEvent.click(screen.getByText('Toggle source'));
    await act(async () => { await registerChatSettingsFlush.mock.calls[0][0](); });
    expect(updateChatSettings).toHaveBeenCalledWith({
      rag_ids: [], full_workspace: true, ...(mode && { source_mode: 'workspace' }),
    });
  });

  it('can clear confirmed sources outside the visible picker tree', async () => {
    mockMessagesContext.chatSettings.source_mode = 'selected';
    mockMessagesContext.chatSettings.rag_ids = ['outside-page'];
    render(<RelatedViews />);
    await act(async () => { fireEvent.click(screen.getByText('chat.sourceReferences.searchWorkspace')); });
    expect(updateChatSettings).toHaveBeenCalledWith({ rag_ids: [], full_workspace: true, source_mode: 'workspace' });
  });

  it('shows "All" on an older server with workspace search and residual saved IDs', () => {
    mockMessagesContext.chatSettings.full_workspace = true;
    render(<RelatedViews />);
    expect(screen.getByTestId('chat-input-related-views').textContent).toBe('chat.sourcesChip.all');
    expect(screen.queryByText('chat.sourceReferences.searchWorkspace')).toBeNull();
  });

  it('shows an inherited database sibling as one source without writing settings on open', () => {
    const parent = mockMessagesContext.ragScopeState.parentView;

    parent.children = [
      { ...parent, children: [], view_id: 'relation', name: 'Project has employee relation', layout: ViewLayout.Grid },
      { ...parent, children: [], view_id: 'chat', name: 'Chat', layout: ViewLayout.AIChat },
    ];
    mockMessagesContext.chatSettings.source_mode = 'inherited_parent';
    mockMessagesContext.chatSettings.rag_ids = ['relation'];
    render(<RelatedViews />);
    expect(screen.getByTestId('chat-input-related-views').textContent).toBe('1');
    expect(updateChatSettings).not.toHaveBeenCalled();
  });

  it('does not offer the view of a dashboard widget, and keeps one that was chosen before', () => {
    const parent = mockMessagesContext.ragScopeState.parentView;
    const extra = { is_space: false, dashboard_owner: 'dashboard' };

    parent.children = [
      { ...parent, children: [], view_id: 'board', name: 'Board', layout: ViewLayout.Board },
      { ...parent, children: [], view_id: 'widget', name: 'Widget view', layout: ViewLayout.Grid, extra },
    ];
    mockMessagesContext.chatSettings.source_mode = 'selected';
    mockMessagesContext.chatSettings.rag_ids = ['widget'];
    render(<RelatedViews />);
    expect(screen.getByText('Board')).toBeTruthy();
    expect(screen.queryByText('Widget view')).toBeNull();
    expect(screen.getByTestId('chat-input-related-views').textContent).toBe('1');
    expect(updateChatSettings).not.toHaveBeenCalled();
  });

  it.each(['selected', undefined] as const)('offers a database only on a server with source modes (%s)', (mode) => {
    const parent = mockMessagesContext.ragScopeState.parentView;

    parent.children = [
      { ...parent, children: [], view_id: 'page', name: 'Notes' },
      { ...parent, children: [], view_id: 'relation', name: 'Employees', layout: ViewLayout.Grid },
    ];
    mockMessagesContext.chatSettings.source_mode = mode;
    render(<RelatedViews />);
    expect(screen.queryByText('Notes')).not.toBeNull();
    expect(screen.queryByText('Employees') !== null).toBe(mode === 'selected');
  });

  it('shows zero for a page without eligible siblings until a source is explicitly chosen', () => {
    mockMessagesContext.chatSettings.source_mode = 'inherited_parent';
    const { unmount } = render(<RelatedViews />);

    expect(screen.getByTestId('chat-input-related-views').textContent).toBe('0');
    fireEvent.click(screen.getByText('Toggle source'));
    unmount();
    expect(updateChatSettings).toHaveBeenCalledWith({
      rag_ids: ['parent-id'], source_mode: 'selected', full_workspace: false,
    });
  });

  it('flushes a pending selection on unmount and retains opaque RAG sources', () => {
    const { unmount } = render(<RelatedViews />);

    expect(screen.getByTestId('chat-input-related-views').textContent).toBe('1');
    fireEvent.click(screen.getByText('Toggle source'));
    expect(screen.getByTestId('chat-input-related-views').textContent).toBe('2');
    expect(updateChatSettings).not.toHaveBeenCalled();

    unmount();

    expect(updateChatSettings).toHaveBeenCalledWith({
      rag_ids: ['parent-id', 'row-id'],
      full_workspace: false,
    });
  });

  it('registers a flush that persists the latest selection before submit', async () => {
    render(<RelatedViews />);
    fireEvent.click(screen.getByText('Toggle source'));

    const flush = registerChatSettingsFlush.mock.calls[0][0];

    await act(async () => {
      await flush();
    });

    expect(updateChatSettings).toHaveBeenCalledWith({
      rag_ids: ['parent-id', 'row-id'],
      full_workspace: false,
    });
  });

  it('does not schedule a source update after question submission begins', () => {
    mockMessagesContext.questionSending = true;
    const { unmount } = render(<RelatedViews />);

    fireEvent.click(screen.getByText('Toggle source'));
    unmount();

    expect(updateChatSettings).not.toHaveBeenCalled();
  });

  it('does not refresh from an obsolete open after the popover closes', async () => {
    let resolveWrite: () => void = () => undefined;
    const write = new Promise<void>((resolve) => {
      resolveWrite = resolve;
    });

    updateChatSettings.mockImplementationOnce(() => write);
    render(<RelatedViews />);
    fireEvent.click(screen.getByText('Toggle source'));
    fireEvent.click(screen.getByTestId('open-popover'));
    fireEvent.click(screen.getByTestId('close-popover'));

    await act(async () => {
      resolveWrite();
      await write;
    });

    expect(refreshRagScope).not.toHaveBeenCalled();
  });
});
