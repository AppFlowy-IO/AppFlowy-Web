import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { useDatabaseContext, useToggleRowReactionDispatch } from '@/application/database-yjs';
import { useDuplicateRowDispatch } from '@/application/database-yjs/dispatch';
import { UIVariant } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import { DashboardWidgetContext, WIDGET_VIEW_ID } from '@/components/database/__tests__/DashboardWidgetContext';
import { copyTextToClipboard } from '@/utils/copy';

import { FeedCardActions } from '../FeedCardActions';
import { useFeedMembers } from '../FeedMembersContext';

import type { ReactNode } from 'react';

jest.mock('@/application/database-yjs', () => ({
  useDatabaseContext: jest.fn(),
  useToggleRowReactionDispatch: jest.fn(),
}));
jest.mock('@/components/_shared/notify', () => ({ notify: { success: jest.fn() } }));
jest.mock('@/utils/copy', () => ({ copyTextToClipboard: jest.fn() }));
jest.mock('@/application/database-yjs/dispatch', () => ({ useDuplicateRowDispatch: jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../FeedMembersContext', () => ({ useFeedMembers: jest.fn() }));
jest.mock('@/components/database/components/database-row/DeleteRowConfirm', () => ({
  DeleteRowConfirm: ({ rowIds }: { rowIds: string[] }) => <div data-testid='delete-row-confirm'>{rowIds.join(',')}</div>,
}));
jest.mock('@/components/_shared/emoji-picker', () => ({
  EmojiPicker: ({ onEmojiSelect }: { onEmojiSelect: (emoji: string) => void }) => (
    <button data-testid='emoji-picker' onClick={() => onEmojiSelect('🎉')} type='button' />
  ),
}));
jest.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: () => null,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const mockUseToggleRowReactionDispatch = useToggleRowReactionDispatch as jest.MockedFunction<
  typeof useToggleRowReactionDispatch
>;
const mockUseDuplicateRowDispatch = useDuplicateRowDispatch as jest.MockedFunction<typeof useDuplicateRowDispatch>;
const mockUseFeedMembers = useFeedMembers as jest.MockedFunction<typeof useFeedMembers>;
const mockUseDatabaseContext = useDatabaseContext as jest.MockedFunction<typeof useDatabaseContext>;
const databaseContext = {
  activeViewId: 'view-feed',
  databasePageId: 'page-1',
  variant: UIVariant.App,
  workspaceId: 'ws-1',
} as unknown as ReturnType<typeof useDatabaseContext>;

describe('FeedCardActions', () => {
  const duplicateRow = jest.fn();
  const toggleReaction = jest.fn();

  beforeAll(() => {
    global.ResizeObserver = class {
      observe = jest.fn();
      unobserve = jest.fn();
      disconnect = jest.fn();
    };
    Element.prototype.scrollIntoView = jest.fn();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    duplicateRow.mockResolvedValue(undefined);
    mockUseDuplicateRowDispatch.mockReturnValue(duplicateRow);
    mockUseToggleRowReactionDispatch.mockReturnValue(toggleReaction);
    mockUseDatabaseContext.mockReturnValue(databaseContext);
    mockUseFeedMembers.mockReturnValue({
      resolveMember: () => undefined,
      currentUser: undefined,
      currentUid: '42',
      currentCommentAuthorId: 'uuid',
      canComment: true,
    });
  });

  it('renders nothing when the card is readonly and commenting is not allowed', () => {
    mockUseFeedMembers.mockReturnValue({
      resolveMember: () => undefined,
      currentUser: undefined,
      currentUid: null,
      currentCommentAuthorId: '',
      canComment: false,
    });
    const { container } = render(<FeedCardActions editable={false} rowId='row-1' />);

    expect(container.firstChild).toBeNull();
  });

  it('hides the more menu in readonly mode but keeps the reaction button when commenting is allowed', async () => {
    render(<FeedCardActions editable={false} rowId='row-1' />);

    expect(screen.getByTestId('feed-card-reaction-button-row-1')).toBeTruthy();
    expect(screen.queryByTestId('feed-card-more-row-1')).toBeNull();

    fireEvent.click(screen.getByTestId('feed-card-reaction-button-row-1'));
    fireEvent.click(await screen.findByTestId('emoji-picker'));
    await waitFor(() => expect(toggleReaction).toHaveBeenCalledWith('🎉', '42'));
  });

  it('duplicates and deletes from the more menu', async () => {
    render(<FeedCardActions editable rowId='row-1' />);

    fireEvent.keyDown(screen.getByTestId('feed-card-more-row-1'), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByTestId('feed-row-duplicate'));
    expect(duplicateRow).toHaveBeenCalledWith('row-1');

    expect(screen.queryByTestId('delete-row-confirm')).toBeNull();
    fireEvent.keyDown(screen.getByTestId('feed-card-more-row-1'), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByTestId('feed-row-delete'));
    expect(screen.getByTestId('delete-row-confirm').textContent).toBe('row-1');
  });

  it('lists Copy link, Duplicate and Delete like the Figma more menu', async () => {
    render(<FeedCardActions editable rowId='row-1' />);

    fireEvent.keyDown(screen.getByTestId('feed-card-more-row-1'), { key: 'ArrowDown' });
    const menu = await screen.findByTestId('feed-row-action-menu');

    expect(Array.from(menu.querySelectorAll('[role="menuitem"]')).map((item) => item.textContent)).toEqual([
      'shareAction.copyLink',
      'grid.row.duplicate',
      'grid.row.delete',
    ]);
  });

  it('copies the row link the row peek shares and confirms it', async () => {
    render(<FeedCardActions editable rowId='row-1' />);

    fireEvent.keyDown(screen.getByTestId('feed-card-more-row-1'), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByTestId('feed-row-copy-link'));

    expect(copyTextToClipboard).toHaveBeenCalledWith(`${window.location.origin}/app/ws-1/page-1?v=view-feed&r=row-1`);
    expect(notify.success).toHaveBeenCalledWith('shareAction.copyLinkSuccess');
  });

  it('copies the link of a tab when the card is in the widget of a dashboard', async () => {
    mockUseDatabaseContext.mockReturnValue({
      ...databaseContext,
      activeViewId: WIDGET_VIEW_ID,
      databasePageId: WIDGET_VIEW_ID,
    });
    render(
      <DashboardWidgetContext tabId='view-feed'>
        <FeedCardActions editable rowId='row-1' />
      </DashboardWidgetContext>
    );

    fireEvent.keyDown(screen.getByTestId('feed-card-more-row-1'), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByTestId('feed-row-copy-link'));
    expect(copyTextToClipboard).toHaveBeenCalledWith(`${window.location.origin}/app/ws-1/view-feed?v=view-feed&r=row-1`);
  });

  it('omits Copy link where a row has no shareable address', async () => {
    mockUseDatabaseContext.mockReturnValue({ ...databaseContext, variant: UIVariant.Publish });
    render(<FeedCardActions editable rowId='row-1' />);

    fireEvent.keyDown(screen.getByTestId('feed-card-more-row-1'), { key: 'ArrowDown' });
    await screen.findByTestId('feed-row-action-menu');

    expect(screen.queryByTestId('feed-row-copy-link')).toBeNull();
    expect(screen.getByTestId('feed-row-duplicate')).toBeTruthy();
  });

  it('gives the bar its own surface only over a cover', () => {
    const { rerender } = render(<FeedCardActions editable rowId='row-1' />);

    expect(screen.getByTestId('feed-card-actions-row-1').className).not.toContain('bg-surface-layer-04');
    rerender(<FeedCardActions editable hasCover rowId='row-1' />);
    expect(screen.getByTestId('feed-card-actions-row-1').className).toContain('bg-surface-layer-04');
  });

  it('releases the card click guard when the menu closes or unmounts', async () => {
    const onOpenChange = jest.fn();
    const { unmount } = render(<FeedCardActions editable onOpenChange={onOpenChange} rowId='row-1' />);

    fireEvent.keyDown(screen.getByTestId('feed-card-more-row-1'), { key: 'ArrowDown' });
    const menu = await screen.findByTestId('feed-row-action-menu');

    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => expect(onOpenChange).toHaveBeenLastCalledWith(false));
    fireEvent.keyDown(screen.getByTestId('feed-card-more-row-1'), { key: 'ArrowDown' });
    await screen.findByTestId('feed-row-action-menu');
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    unmount();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it.each([true, false])('releases the card when edit access is revoked (canComment=%s)', async (canComment) => {
    mockUseFeedMembers.mockReturnValue({ ...mockUseFeedMembers(), canComment });
    const onOpenChange = jest.fn();
    const { rerender } = render(<FeedCardActions editable onOpenChange={onOpenChange} rowId='row-1' />);

    fireEvent.keyDown(screen.getByTestId('feed-card-more-row-1'), { key: 'ArrowDown' });
    await screen.findByTestId('feed-row-action-menu');
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    rerender(<FeedCardActions editable={false} onOpenChange={onOpenChange} rowId='row-1' />);
    expect(screen.queryByTestId('feed-row-action-menu')).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    rerender(<FeedCardActions editable onOpenChange={onOpenChange} rowId='row-1' />);
    expect(screen.queryByTestId('feed-row-action-menu')).toBeNull();
  });

  it('closes the reaction picker and releases the card when commenting is revoked', async () => {
    const onOpenChange = jest.fn();
    const { rerender } = render(<FeedCardActions editable onOpenChange={onOpenChange} rowId='row-1' />);

    fireEvent.click(screen.getByTestId('feed-card-reaction-button-row-1'));
    await screen.findByTestId('emoji-picker');
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    mockUseFeedMembers.mockReturnValue({ ...mockUseFeedMembers(), canComment: false });
    rerender(<FeedCardActions editable onOpenChange={onOpenChange} rowId='row-1' />);
    expect(screen.queryByTestId('emoji-picker')).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    mockUseFeedMembers.mockReturnValue({ ...mockUseFeedMembers(), canComment: true });
    rerender(<FeedCardActions editable onOpenChange={onOpenChange} rowId='row-1' />);
    expect(screen.queryByTestId('emoji-picker')).toBeNull();
  });
});
