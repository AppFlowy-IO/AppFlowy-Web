import { fireEvent, render, screen } from '@testing-library/react';

import { AccessLevel } from '@/application/types';
import ShareTabs from '@/components/app/share/ShareTabs';

const mockLoadPeople = jest.fn();
const mockUpdateGroupInAccessList = jest.fn();
const mockSharePanelProps = jest.fn();
const mockPublishPanelProps = jest.fn();
const mockUseViewActionPermissions = jest.fn();
let mockCanShare = true;
let mockCanShareFromDetails: boolean | undefined;
let mockHasLoadedPermission = true;
let mockIsLoadingPermission = false;
let mockIsLoadingPeople = false;
let mockOutlineViewAvailable = true;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/components/app/app.hooks', () => ({
  useAppView: (viewId: string) => (mockOutlineViewAvailable ? { view_id: viewId, is_published: false } : undefined),
}));

jest.mock('@/components/app/view-actions/useViewActionPermissions', () => ({
  useViewActionPermissions: (...args: unknown[]) => {
    mockUseViewActionPermissions(...args);
    return {
      canManageViewActions: mockCanShare,
      hasLoadedViewActionPermissions: mockHasLoadedPermission,
      isLoadingViewActionPermissions: mockIsLoadingPermission,
    };
  },
}));

jest.mock('@/components/main/app.hooks', () => ({
  useCurrentUser: () => ({ email: 'owner@example.com' }),
}));

jest.mock('@/components/app/share/useShareAccessDetails', () => ({
  useShareAccessDetails: () => ({
    people: [],
    groups: [],
    isLoadingPeople: mockIsLoadingPeople,
    loadPeople: mockLoadPeople,
    removePersonFromAccessList: jest.fn(),
    updateGroupInAccessList: mockUpdateGroupInAccessList,
    currentUserAccessLevel: undefined,
    hasFullAccess: true,
    canShare: mockCanShareFromDetails,
    canManageGroupAccess: false,
    canManageFullAccess: false,
    generalAccessLevel: AccessLevel.ReadOnly,
    sectionType: undefined,
  }),
}));

jest.mock('@/components/app/share/SharePanel', () => ({
  __esModule: true,
  default: (props: unknown) => {
    mockSharePanelProps(props);
    return <div data-testid='share-panel' />;
  },
}));

jest.mock('@/components/app/share/PublishPanel', () => ({
  __esModule: true,
  default: (props: unknown) => {
    mockPublishPanelProps(props);
    return <div data-testid='publish-panel' />;
  },
}));

jest.mock('@/components/app/share/TemplatePanel', () => ({
  __esModule: true,
  default: () => <div data-testid='template-panel' />,
}));

jest.mock('@/components/app/share/ExportPanel', () => ({
  __esModule: true,
  default: () => <div data-testid='export-panel' />,
}));

function renderShareTabs(hidePublish: boolean) {
  return render(<ShareTabs opened viewId='database-view' hidePublish={hidePublish} onClose={() => undefined} />);
}

describe('ShareTabs publish availability', () => {
  beforeEach(() => {
    mockSharePanelProps.mockClear();
    mockLoadPeople.mockClear();
    mockUpdateGroupInAccessList.mockClear();
    mockPublishPanelProps.mockClear();
    mockUseViewActionPermissions.mockClear();
    mockCanShare = true;
    mockCanShareFromDetails = undefined;
    mockHasLoadedPermission = true;
    mockIsLoadingPermission = false;
    mockIsLoadingPeople = false;
    mockOutlineViewAvailable = true;
  });

  it('keeps Share available while removing Publish when requested', () => {
    renderShareTabs(true);

    expect(screen.getByRole('tab', { name: 'shareAction.shareTab' })).toBeTruthy();
    expect(screen.queryByTestId('publish-tab')).toBeNull();
    expect(screen.getByTestId('share-panel')).toBeTruthy();
    expect(mockSharePanelProps).toHaveBeenCalledWith(expect.objectContaining({ disablePersonAccessChanges: true }));
  });

  it('keeps Publish available by default', () => {
    renderShareTabs(false);

    expect(screen.getByTestId('publish-tab')).toBeTruthy();
    expect(mockUseViewActionPermissions).toHaveBeenCalledWith(
      expect.objectContaining({ view_id: 'database-view' }),
      true,
      'database-view'
    );
  });

  it('passes the row URL and omits actions that would publish or export the containing database', () => {
    const shareUrl = 'https://app.test/app/workspace/database?v=board&r=row';

    render(
      <ShareTabs
        opened
        viewId='database-container'
        hidePublish
        hideExport
        shareUrl={shareUrl}
        onClose={() => undefined}
      />
    );
    expect(screen.queryByTestId('publish-tab')).toBeNull();
    expect(screen.queryByRole('tab', { name: 'shareAction.exportAsTab' })).toBeNull();
    expect(mockSharePanelProps).toHaveBeenCalledWith(expect.objectContaining({ shareUrl }));
  });

  it('keeps access on the container while publishing the active database child', () => {
    render(<ShareTabs opened viewId='database-container' publishViewId='board-view' onClose={() => undefined} />);

    expect(mockUseViewActionPermissions).toHaveBeenCalledWith(
      expect.objectContaining({ view_id: 'database-container' }),
      true,
      'database-container'
    );

    fireEvent.mouseDown(screen.getByTestId('publish-tab'), { button: 0, ctrlKey: false });
    expect(mockPublishPanelProps).toHaveBeenCalledWith(
      expect.objectContaining({
        viewId: 'board-view',
        fallbackViewId: 'database-container',
      })
    );
  });

  it('passes the known ID when the page is absent from the outline', () => {
    mockOutlineViewAvailable = false;

    renderShareTabs(false);

    expect(mockUseViewActionPermissions).toHaveBeenCalledWith(undefined, true, 'database-view');
  });

  it('falls back to Share when Publish is removed after being selected', () => {
    const { rerender } = renderShareTabs(false);

    fireEvent.mouseDown(screen.getByTestId('publish-tab'), { button: 0, ctrlKey: false });
    expect(screen.getByTestId('publish-panel')).toBeTruthy();

    rerender(<ShareTabs opened viewId='database-view' hidePublish onClose={() => undefined} />);

    expect(screen.queryByTestId('publish-tab')).toBeNull();
    expect(screen.getByTestId('share-panel')).toBeTruthy();
  });

  it('forwards group mutation state from the access hook', () => {
    renderShareTabs(false);

    expect(mockSharePanelProps).toHaveBeenCalledWith(
      expect.objectContaining({
        updateGroupInAccessList: mockUpdateGroupInAccessList,
        canManageFullAccess: false,
        generalAccessLevel: AccessLevel.ReadOnly,
      })
    );
  });

  it('disables sharing when access details withdraw can_share while view actions are still cached', () => {
    mockCanShareFromDetails = false;
    renderShareTabs(false);

    expect(mockSharePanelProps).toHaveBeenCalledWith(
      expect.objectContaining({ hasFullAccess: false, canManageFullAccess: false, canManageGroupAccess: false })
    );

    fireEvent.mouseDown(screen.getByTestId('publish-tab'), { button: 0, ctrlKey: false });
    expect(mockPublishPanelProps).toHaveBeenCalledWith(expect.objectContaining({ canShare: true }));
  });

  it('uses canonical can_share instead of the legacy access-level result', () => {
    mockCanShare = false;

    renderShareTabs(false);

    expect(mockSharePanelProps).toHaveBeenCalledWith(
      expect.objectContaining({
        hasFullAccess: false,
        canManageFullAccess: false,
      })
    );

    fireEvent.mouseDown(screen.getByTestId('publish-tab'), { button: 0, ctrlKey: false });
    expect(mockPublishPanelProps).toHaveBeenCalledWith(expect.objectContaining({ canShare: false }));
  });

  it('keeps publishing in a loading state while object permission resolves', () => {
    mockCanShare = false;
    mockHasLoadedPermission = false;
    mockIsLoadingPermission = true;

    renderShareTabs(false);
    fireEvent.mouseDown(screen.getByTestId('publish-tab'), { button: 0, ctrlKey: false });

    expect(mockPublishPanelProps).toHaveBeenCalledWith(
      expect.objectContaining({
        canShare: false,
        shareDetailsLoading: true,
      })
    );
  });

  it('tells the access list whether the sharing of the page changed', () => {
    renderShareTabs(false);
    const { onPeopleChange } = mockSharePanelProps.mock.lastCall[0];

    onPeopleChange(true);
    onPeopleChange();
    expect(mockLoadPeople.mock.calls).toEqual([
      [undefined, true],
      [undefined, undefined],
    ]);
  });

  it('allows publishing with canonical permission while the people and group list is still loading', () => {
    mockIsLoadingPeople = true;

    renderShareTabs(false);
    expect(mockSharePanelProps).toHaveBeenCalledWith(expect.objectContaining({ isLoadingPeople: true }));
    fireEvent.mouseDown(screen.getByTestId('publish-tab'), { button: 0, ctrlKey: false });

    expect(mockPublishPanelProps).toHaveBeenCalledWith(
      expect.objectContaining({ canShare: true, shareDetailsLoading: false })
    );
  });
});
