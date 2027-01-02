import { describe, expect, it, jest, beforeEach } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { PageService } from '@/application/services/domains';
import { getView } from '@/application/services/js-services/http/view-api';
import { ViewLayout, type View } from '@/application/types';
import MoreActionsContent from '@/components/app/header/MoreActionsContent';
import MoreSpaceActions from '@/components/app/view-actions/MoreSpaceActions';
import SpaceSidebarActions from '@/components/app/view-actions/SpaceSidebarActions';
import ViewActionsPopover from '@/components/app/view-actions/ViewActionsPopover';
import { desktopReminderButton, FreshDesktopReminder } from '@/components/feature-prompts/__tests__/desktopReminder';

import type { ReactNode } from 'react';

const mockUseViewActionPermissions = jest.fn();
const mockUseSpaceActionPermissions = jest.fn();
const mockDocumentView: View = {
  children: [],
  extra: null,
  icon: null,
  is_published: false,
  is_private: false,
  layout: ViewLayout.Document,
  name: 'Document',
  parent_view_id: 'space-1',
  view_id: 'view-1',
};
let mockCurrentView: View = mockDocumentView;
let mockPageIsBlocked = false;

jest.mock('@/application/services/domains', () => ({
  PageService: { duplicate: jest.fn() },
  ViewService: { invalidateCache: jest.fn() },
}));
jest.mock('@/application/services/js-services/http/view-api', () => ({ getView: jest.fn() }));
const mockSpaceView = {
  ...mockDocumentView,
  extra: {
    is_space: true,
  },
  parent_view_id: undefined,
  view_id: 'space-1',
};

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

jest.mock('sonner', () => ({
  toast: {
    error: jest.fn(),
    loading: jest.fn(() => 'toast-id'),
    dismiss: jest.fn(),
    success: jest.fn(),
  },
}));

jest.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DropdownMenuContent: ({ children }: { children: ReactNode }) => <div role='menu'>{children}</div>,
  DropdownMenuGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DropdownMenuItem: ({
    children,
    disabled,
    onSelect,
    ...props
  }: {
    children: ReactNode;
    disabled?: boolean;
    onSelect?: (event: { preventDefault: () => void }) => void;
    [key: string]: unknown;
  }) => (
    <button
      data-testid={props['data-testid'] as string | undefined}
      disabled={disabled}
      type='button'
      onClick={() => onSelect?.({ preventDefault: () => undefined })}
    >
      {children}
    </button>
  ),
  DropdownMenuSeparator: () => <hr />,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

jest.mock('@/components/ui/progress', () => ({
  Progress: () => <span data-testid='progress' />,
}));

jest.mock('@/components/ui/switch', () => ({
  Switch: () => <span data-testid='switch' />,
}));

jest.mock('@/components/app/app-overlay/AppOverlayContext', () => ({
  useAppOverlayContext: () => ({
    hideBlockingLoader: () => { mockPageIsBlocked = false; },
    openCreateSpaceModal: jest.fn(),
    openDeleteModal: jest.fn(),
    openDeleteSpaceModal: jest.fn(),
    openManageSpaceModal: jest.fn(),
    showBlockingLoader: () => { mockPageIsBlocked = true; },
  }),
}));

jest.mock('@/components/app/app.hooks', () => ({
  useAppOutline: () => [],
  useAppView: () => mockCurrentView,
  useCurrentWorkspaceId: () => 'workspace-1',
  useLoadViewChildren: () => jest.fn(),
  useRefreshOutline: () => jest.fn(),
}));

jest.mock('@/components/app/contexts/SyncInternalContext', () => ({
  useSyncInternal: () => ({
    syncAllToServer: jest.fn(async () => undefined),
  }),
}));

jest.mock('@/components/app/view-actions/MovePagePopover', () => ({
  __esModule: true,
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

jest.mock('@/components/app/view-actions/AddPageActions', () => ({
  __esModule: true,
  default: () => <div data-testid='add-page-actions' />,
}));

jest.mock('@/components/app/view-actions/MorePageActions', () => ({
  __esModule: true,
  default: () => <div data-testid='more-page-actions' />,
}));

jest.mock('@/components/app/view-actions/DocumentWidthMenu', () => ({
  DocumentWidthMenu: () => <div data-testid='document-width-action' />,
}));

jest.mock('@/components/app/view-actions/useViewActionPermissions', () => ({
  useViewActionPermissions: (...args: unknown[]) => mockUseViewActionPermissions(...args),
}));

jest.mock('@/components/app/view-actions/useSpaceActionPermissions', () => ({
  useSpaceActionPermissions: (...args: unknown[]) => mockUseSpaceActionPermissions(...args),
}));

describe('view action permission gates', () => {
  beforeEach(() => {
    mockCurrentView = mockDocumentView;
    mockUseViewActionPermissions.mockReset();
    mockUseSpaceActionPermissions.mockReset();
    mockUseSpaceActionPermissions.mockReturnValue({
      canOpenManageSpace: false,
      hasLoadedSpaceActionPermissions: true,
      isLoadingSpaceActionPermissions: false,
    });
  });

  it.each(['page', 'space'])('checks the loaded %s subtree before duplicating a nested database', async (target) => {
    const parent = target === 'page' ? mockDocumentView : mockSpaceView;
    const grid = { ...mockDocumentView, view_id: 'nested-grid', layout: ViewLayout.Grid };

    jest.mocked(getView).mockResolvedValue({
      ...parent, children: [{ ...mockDocumentView, view_id: 'nested-document', children: [grid] }],
    });
    jest.mocked(PageService.duplicate).mockClear();
    render(target === 'page'
      ? <MoreActionsContent viewId={parent.view_id} canDuplicateActions canManageActions={false} canUsePageHistory={false} />
      : <MoreSpaceActions view={parent} onClose={jest.fn()} canManageActions={false} canOpenManageActions isLoadingActions={false} />,
    { wrapper: FreshDesktopReminder });
    const trigger = screen.getByTestId(target === 'page' ? 'more-page-duplicate' : 'space-action-duplicate');

    fireEvent.click(trigger);
    fireEvent.click(await desktopReminderButton('cancel'));
    expect(PageService.duplicate).not.toHaveBeenCalled();
    await waitFor(() => expect(trigger.hasAttribute('disabled')).toBe(false));
    fireEvent.click(trigger);
    const confirm = await desktopReminderButton('continue');

    expect(PageService.duplicate).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() => expect(PageService.duplicate).toHaveBeenCalledTimes(1));
    expect(jest.mocked(PageService.duplicate).mock.calls[0].slice(0, 2)).toEqual(['workspace-1', parent.view_id]);
  });

  it('blocks the page from the click on Duplicate until the copy is done, except for the notice', async () => {
    let finishCheck!: (source: View) => void;
    let blockedWhileCopying = false;

    jest.mocked(getView).mockReturnValue(new Promise((resolve) => { finishCheck = resolve; }));
    jest.mocked(PageService.duplicate).mockReset().mockImplementation(async () => { blockedWhileCopying = mockPageIsBlocked; });
    render(
      <MoreActionsContent viewId='view-1' canDuplicateActions canManageActions={false} canUsePageHistory={false} />,
      { wrapper: FreshDesktopReminder }
    );

    fireEvent.click(screen.getByTestId('more-page-duplicate'));
    expect(mockPageIsBlocked).toBe(true);
    finishCheck({ ...mockDocumentView, children: [{ ...mockDocumentView, view_id: 'grid', layout: ViewLayout.Grid }] });
    const confirm = await desktopReminderButton('continue');

    expect(mockPageIsBlocked).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(PageService.duplicate).toHaveBeenCalledTimes(1));
    expect(blockedWhileCopying).toBe(true);
    await waitFor(() => expect(mockPageIsBlocked).toBe(false));
  });

  it('disables generic deep duplication for a Form page with a clear explanation', () => {
    mockCurrentView = {
      ...mockDocumentView,
      layout: ViewLayout.Form,
      name: 'Form',
    };

    render(
      <MoreActionsContent viewId='view-1' canDuplicateActions canManageActions={false} canUsePageHistory={false} />
    );

    const duplicate = screen.getByTestId('more-page-duplicate');

    expect(duplicate.hasAttribute('disabled')).toBe(true);
    expect(duplicate.textContent).toContain('form.duplicateUnavailable');
  });

  it('keeps page duplicate available for edit access while hiding full-management actions', () => {
    render(
      <MoreActionsContent
        viewId='view-1'
        canDuplicateActions
        canManageActions={false}
        canUsePageHistory={false}
        onFindAndReplace={jest.fn()}
      />
    );

    expect(screen.getByTestId('more-page-duplicate')).toBeTruthy();
    expect(screen.getByTestId('document-width-action')).toBeTruthy();
    expect(screen.getByTestId('more-page-lock')).toBeTruthy();
    expect(screen.queryByTestId('more-page-move-to')).toBeNull();
    expect(screen.queryByTestId('view-action-delete')).toBeNull();
    expect(screen.getByTestId('more-page-find-and-replace')).toBeTruthy();
  });

  it('hides page duplicate when edit/create permission is denied', () => {
    render(
      <MoreActionsContent
        viewId='view-1'
        canDuplicateActions={false}
        canManageActions={false}
        canUsePageHistory={false}
        onFindAndReplace={jest.fn()}
      />
    );

    expect(screen.queryByTestId('more-page-duplicate')).toBeNull();
    expect(screen.queryByTestId('document-width-action')).toBeNull();
    expect(screen.queryByTestId('more-page-lock')).toBeNull();
  });

  it('hides both owner actions when canonical space-management authority is denied', () => {
    render(
      <MoreSpaceActions
        view={mockSpaceView}
        onClose={jest.fn()}
        canManageActions={false}
        canOpenManageActions={false}
        isLoadingActions={false}
      />
    );

    expect(screen.queryByTestId('space-action-manage')).toBeNull();
    expect(screen.queryByTestId('space-action-duplicate')).toBeNull();
    expect(screen.queryByTestId('create-new-space-button')).toBeNull();
    expect(screen.queryByTestId('space-action-delete')).toBeNull();
  });

  it('shows Manage, Duplicate, and Delete when canonical space-management authority is granted', () => {
    render(
      <MoreSpaceActions
        view={mockSpaceView}
        onClose={jest.fn()}
        canManageActions={false}
        canOpenManageActions
        isLoadingActions={false}
      />
    );

    expect(screen.getByTestId('space-action-manage')).toBeTruthy();
    expect(screen.getByTestId('space-action-duplicate')).toBeTruthy();
    expect(screen.getByTestId('space-action-delete')).toBeTruthy();
  });

  it('disables space duplication when a nested page contains a Form', () => {
    const unsafeSpace: View = {
      ...mockSpaceView,
      children: [
        {
          ...mockDocumentView,
          view_id: 'nested-document',
          children: [
            {
              ...mockDocumentView,
              view_id: 'nested-form',
              layout: ViewLayout.Form,
              name: 'Form',
            },
          ],
        },
      ],
    };

    render(
      <MoreSpaceActions
        view={unsafeSpace}
        onClose={jest.fn()}
        canManageActions={false}
        canOpenManageActions
        isLoadingActions={false}
      />
    );

    const duplicate = screen.getByTestId('space-action-duplicate');

    expect(duplicate.hasAttribute('disabled')).toBe(true);
    expect(duplicate.textContent).toContain('form.duplicateUnavailable');
  });

  it('hides the space more trigger when no menu action is permitted while keeping Add independent', () => {
    mockUseViewActionPermissions.mockReturnValue({
      canCreateViewActions: true,
      canManageViewActions: false,
      hasLoadedViewActionPermissions: true,
      isLoadingViewActionPermissions: false,
    });
    mockUseSpaceActionPermissions.mockReturnValue({
      canOpenManageSpace: false,
      hasLoadedSpaceActionPermissions: true,
      isLoadingSpaceActionPermissions: false,
    });

    render(<SpaceSidebarActions view={mockSpaceView} visible onActionClick={jest.fn()} />);

    expect(screen.queryByTestId('inline-more-actions')).toBeNull();
    expect(screen.getByTestId('inline-add-page')).toBeTruthy();
  });

  it('shows the space more trigger without Add when only management is permitted', () => {
    mockUseViewActionPermissions.mockReturnValue({
      canCreateViewActions: false,
      canManageViewActions: false,
      hasLoadedViewActionPermissions: true,
      isLoadingViewActionPermissions: false,
    });
    mockUseSpaceActionPermissions.mockReturnValue({
      canOpenManageSpace: true,
      hasLoadedSpaceActionPermissions: true,
      isLoadingSpaceActionPermissions: false,
    });

    render(<SpaceSidebarActions view={mockSpaceView} visible onActionClick={jest.fn()} />);

    expect(screen.getByTestId('inline-more-actions')).toBeTruthy();
    expect(screen.queryByTestId('inline-add-page')).toBeNull();
  });

  it.each(['sidebar editor', 'invite-only member', 'member manager'])(
    'hides Manage and Duplicate from a %s without canonical owner authority',
    () => {
      mockUseViewActionPermissions.mockReturnValue({
        canCreateViewActions: true,
        canManageViewActions: false,
        hasLoadedViewActionPermissions: true,
        isLoadingViewActionPermissions: false,
      });
      mockUseSpaceActionPermissions.mockReturnValue({
        canOpenManageSpace: false,
        hasLoadedSpaceActionPermissions: true,
        isLoadingSpaceActionPermissions: false,
      });

      render(
        <ViewActionsPopover
          view={mockSpaceView}
          popoverType={{ category: 'space', type: 'more' }}
          open
          onOpenChange={jest.fn()}
        >
          <button type='button'>trigger</button>
        </ViewActionsPopover>
      );

      expect(mockUseSpaceActionPermissions).toHaveBeenCalledWith(mockSpaceView, true);
      expect(screen.queryByTestId('space-action-manage')).toBeNull();
      expect(screen.queryByTestId('space-action-duplicate')).toBeNull();
      expect(screen.queryByTestId('space-action-delete')).toBeNull();
    }
  );

  it('remeasures the menu after the loading row expands into space actions', () => {
    mockUseViewActionPermissions.mockReturnValue({
      canCreateViewActions: false,
      canManageViewActions: false,
      hasLoadedViewActionPermissions: true,
      isLoadingViewActionPermissions: false,
    });
    mockUseSpaceActionPermissions.mockReturnValue({
      canOpenManageSpace: false,
      hasLoadedSpaceActionPermissions: false,
      isLoadingSpaceActionPermissions: true,
    });
    const menu = () => (
      <ViewActionsPopover view={mockSpaceView} popoverType={{ category: 'space', type: 'more' }} open>
        <button type='button'>trigger</button>
      </ViewActionsPopover>
    );

    const { rerender } = render(menu());
    const loading = screen.getByRole('menu');

    expect(screen.getByTestId('space-action-permission-loading')).toBeTruthy();
    mockUseSpaceActionPermissions.mockReturnValue({
      canOpenManageSpace: true,
      hasLoadedSpaceActionPermissions: true,
      isLoadingSpaceActionPermissions: false,
    });
    rerender(menu());
    const ready = screen.getByRole('menu');

    expect(ready).not.toBe(loading);
    expect(screen.getByTestId('space-action-delete')).toBeTruthy();
    rerender(menu());
    expect(screen.getByRole('menu')).toBe(ready);
  });

  it('shows owner actions for canonical owners even without generic view-management permission', () => {
    mockUseViewActionPermissions.mockReturnValue({
      canCreateViewActions: false,
      canManageViewActions: false,
      hasLoadedViewActionPermissions: true,
      isLoadingViewActionPermissions: false,
    });
    mockUseSpaceActionPermissions.mockReturnValue({
      canOpenManageSpace: true,
      hasLoadedSpaceActionPermissions: true,
      isLoadingSpaceActionPermissions: false,
    });

    render(
      <ViewActionsPopover
        view={mockSpaceView}
        popoverType={{ category: 'space', type: 'more' }}
        open
        onOpenChange={jest.fn()}
      >
        <button type='button'>trigger</button>
      </ViewActionsPopover>
    );

    expect(screen.getByTestId('space-action-manage')).toBeTruthy();
    expect(screen.getByTestId('space-action-duplicate')).toBeTruthy();
    expect(screen.getByTestId('space-action-delete')).toBeTruthy();
  });

  it('keeps Delete available for delegated Full Access without structured space management', () => {
    mockUseViewActionPermissions.mockReturnValue({
      canCreateViewActions: true,
      canManageViewActions: true,
      hasLoadedViewActionPermissions: true,
      isLoadingViewActionPermissions: false,
    });
    mockUseSpaceActionPermissions.mockReturnValue({
      canOpenManageSpace: false,
      hasLoadedSpaceActionPermissions: true,
      isLoadingSpaceActionPermissions: false,
    });

    render(
      <ViewActionsPopover
        view={mockSpaceView}
        popoverType={{ category: 'space', type: 'more' }}
        open
        onOpenChange={jest.fn()}
      >
        <button type='button'>trigger</button>
      </ViewActionsPopover>
    );

    expect(screen.queryByTestId('space-action-manage')).toBeNull();
    expect(screen.queryByTestId('space-action-duplicate')).toBeNull();
    expect(screen.getByTestId('space-action-delete')).toBeTruthy();
    expect(mockUseSpaceActionPermissions).toHaveBeenCalledWith(mockSpaceView, true);
  });

  it('does not mount add actions until effective permissions allow mutations', () => {
    mockUseViewActionPermissions.mockReturnValue({
      canCreateViewActions: false,
      canManageViewActions: false,
      hasLoadedViewActionPermissions: true,
      isLoadingViewActionPermissions: false,
    });

    render(
      <ViewActionsPopover
        view={mockDocumentView}
        popoverType={{ category: 'page', type: 'add' }}
        open
        onOpenChange={jest.fn()}
      >
        <button type='button'>trigger</button>
      </ViewActionsPopover>
    );

    expect(mockUseViewActionPermissions).toHaveBeenCalledWith(mockDocumentView, true);
    expect(screen.queryByTestId('add-page-actions')).toBeNull();
  });

  it('shows a loading item while add action permissions are unresolved', () => {
    mockUseViewActionPermissions.mockReturnValue({
      canCreateViewActions: false,
      canManageViewActions: false,
      hasLoadedViewActionPermissions: false,
      isLoadingViewActionPermissions: false,
    });

    render(
      <ViewActionsPopover
        view={mockDocumentView}
        popoverType={{ category: 'page', type: 'add' }}
        open
        onOpenChange={jest.fn()}
      >
        <button type='button'>trigger</button>
      </ViewActionsPopover>
    );

    expect(screen.getByTestId('add-page-permission-loading')).toBeTruthy();
    expect(screen.queryByTestId('add-page-actions')).toBeNull();
  });

  it('mounts add actions for edit access even when manage actions are denied', () => {
    mockUseViewActionPermissions.mockReturnValue({
      canCreateViewActions: true,
      canManageViewActions: false,
      hasLoadedViewActionPermissions: true,
      isLoadingViewActionPermissions: false,
    });

    render(
      <ViewActionsPopover
        view={mockDocumentView}
        popoverType={{ category: 'page', type: 'add' }}
        open
        onOpenChange={jest.fn()}
      >
        <button type='button'>trigger</button>
      </ViewActionsPopover>
    );

    expect(screen.getByTestId('add-page-actions')).toBeTruthy();
  });

  it.each([
    ['denied', false, true, false],
    ['unresolved', true, false, false],
    ['loading', true, true, true],
  ] as const)(
    'honors %s permissions supplied by the row instead of independently granting Add',
    (_name, canCreateViewActions, hasLoadedViewActionPermissions, isLoadingViewActionPermissions) => {
      mockUseViewActionPermissions.mockReturnValue({
        canCreateViewActions: true,
        canManageViewActions: true,
        hasLoadedViewActionPermissions: true,
        isLoadingViewActionPermissions: false,
      });

      render(
        <ViewActionsPopover
          view={mockDocumentView}
          popoverType={{ category: 'page', type: 'add' }}
          viewActionPermissions={{
            canCreateViewActions,
            canManageViewActions: false,
            hasLoadedViewActionPermissions,
            isLoadingViewActionPermissions,
          }}
          open
          onOpenChange={jest.fn()}
        >
          <button type='button'>trigger</button>
        </ViewActionsPopover>
      );

      expect(mockUseViewActionPermissions).toHaveBeenCalledWith(mockDocumentView, false);
      expect(screen.queryByTestId('add-page-actions')).toBeNull();
      expect(Boolean(screen.queryByTestId('add-page-permission-loading'))).toBe(
        !hasLoadedViewActionPermissions || isLoadingViewActionPermissions
      );
    }
  );
});
