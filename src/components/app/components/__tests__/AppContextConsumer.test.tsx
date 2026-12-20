import { render, screen } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';

import type { PagePreviewOptions } from '@/components/app/contexts/AppNavigationContext';

import { AppContextConsumer } from '../AppContextConsumer';

let mockMounts = 0;
let mockEmail: string | undefined;
const mockWorkspaceId = '3694e181-2717-4b24-8177-e790e3663b1b';
const mockViewId = '9625afb4-cb98-48d7-89be-5ba304df37ad';

jest.mock('@/components/ai-chat/AIChatProvider', () => ({
  AIChatProvider: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@/components/app/app-overlay/AppOverlayProvider', () => ({
  AppOverlayProvider: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@/components/app/app.hooks', () => ({
  useAppViewId: () => mockEmail ? mockViewId : 'chat',
  useCurrentWorkspaceId: () => mockWorkspaceId,
  useEventEmitter: () => undefined,
}));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUser: () => mockEmail && { email: mockEmail } }));
jest.mock('@/components/app/landing-pages/RequestAccess', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/inline-comment/InlineCommentComposer', () => ({ InlineCommentComposer: () => null }));
jest.mock('@/components/inline-comment/InlineCommentContext', () => ({
  InlineCommentProvider: ({ children, viewId }: { children: ReactNode; viewId?: string }) => (
    <div data-testid='comments' data-view-id={viewId}>
      {children}
    </div>
  ),
}));
jest.mock('@/components/app/ViewModal', () => ({
  __esModule: true,
  default: function MockViewModal({ open, viewId }: { open: boolean; viewId?: string }) {
    const [mount] = useState(() => ++mockMounts);

    return <output data-testid='modal'>{`${open ? viewId : 'closed'}, mount ${mount}`}</output>;
  },
}));

const side: PagePreviewOptions = { placement: 'side' };

function shell(openModalViewId?: string, previewOptions?: PagePreviewOptions, route = '/') {
  return (
    <MemoryRouter initialEntries={[route]}>
      <AppContextConsumer
        requestAccessError={null}
        openModalViewId={openModalViewId}
        previewOptions={previewOptions}
        closeModal={jest.fn()}
      >
        Chat
      </AppContextConsumer>
    </MemoryRouter>
  );
}

const modal = async () => (await screen.findByTestId('modal')).textContent;

describe('AppContextConsumer', () => {
  beforeEach(() => {
    mockMounts = 0;
  });

  afterEach(() => {
    mockEmail = undefined;
    delete window.__APP_CONFIG__;
    jest.restoreAllMocks();
  });

  it('opens the requested self-hosted page once when the account becomes available', async () => {
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    const route = '/app?is_desktop=true&r=row-1&server_origin=https://other.test&token=unused';

    window.__APP_CONFIG__ = { APPFLOWY_BASE_URL: 'https://api.example.test:8000' };
    const { rerender } = render(shell(undefined, undefined, route));

    await modal();
    expect(open).not.toHaveBeenCalled();
    mockEmail = 'app+user@example.test';
    rerender(shell(undefined, undefined, route));
    rerender(shell(undefined, undefined, route));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/^appflowy-flutter:\/\/open-page\?/), '_self');
    const url = new URL(String(open.mock.calls[0][0]));

    expect(Object.fromEntries(url.searchParams)).toEqual({
      workspace_id: mockWorkspaceId, view_id: mockViewId, email: mockEmail, row_id: 'row-1',
      server_origin: 'https://api.example.test:8000',
    });
  });

  it('keeps a page dialog mounted while it opens and closes, so both are animated', async () => {
    const { rerender } = render(shell());

    expect(await modal()).toBe('closed, mount 1');
    rerender(shell('page'));
    expect(await modal()).toBe('page, mount 1');
    rerender(shell());
    expect(await modal()).toBe('closed, mount 1');
  });

  it('starts a fresh side panel for another source, and keeps it when the same one is chosen again', async () => {
    const { rerender } = render(shell('first', side));

    expect(await modal()).toBe('first, mount 1');
    rerender(shell('first', { ...side }));
    expect(await modal()).toBe('first, mount 1');
    rerender(shell('second', side));
    expect(await modal()).toBe('second, mount 2');
  });

  it('gives comments to a page dialog, and leaves them with the page behind a side panel', async () => {
    const { rerender } = render(shell('page'));

    await modal();
    expect(screen.getByTestId('comments').getAttribute('data-view-id')).toBe('page');
    rerender(shell('source', side));
    expect(screen.getByTestId('comments').getAttribute('data-view-id')).toBe('chat');
  });
});
