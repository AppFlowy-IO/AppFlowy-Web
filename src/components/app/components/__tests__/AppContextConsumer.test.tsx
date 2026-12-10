import { render, screen } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';

import type { PagePreviewOptions } from '@/components/app/contexts/AppNavigationContext';

import { AppContextConsumer } from '../AppContextConsumer';

let mockMounts = 0;

jest.mock('@/components/ai-chat/AIChatProvider', () => ({
  AIChatProvider: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@/components/app/app-overlay/AppOverlayProvider', () => ({
  AppOverlayProvider: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@/components/app/app.hooks', () => ({
  useAppViewId: () => 'chat',
  useCurrentWorkspaceId: () => 'workspace',
  useEventEmitter: () => undefined,
}));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUser: () => undefined }));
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

function shell(openModalViewId?: string, previewOptions?: PagePreviewOptions) {
  return (
    <MemoryRouter>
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
