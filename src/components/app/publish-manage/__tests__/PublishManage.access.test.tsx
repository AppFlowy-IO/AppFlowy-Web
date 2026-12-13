import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReactNode } from 'react';

import PublishManage from '../PublishManage';

let mockUser = 1;
const mockAccess = jest.fn();
const mockConfig = jest.fn();
const mockUnpublish = jest.fn();
const mockRename = jest.fn();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/services/domains', () => ({
  PublishService: {
    getNamespace: async () => '2771c0cc-50b1-483a-ba50-094707f76494',
    getOutline: async () => [
      {
        view_id: 'page',
        is_published: true,
        publish_name: 'original',
        publisher_email: 'legacy@example.test',
      },
    ],
    getHomepage: async () => ({ view_id: 'page' }),
    getAccess: (...args: unknown[]) => mockAccess(...args),
    getConfig: (...args: unknown[]) => mockConfig(...args),
    updateConfig: (...args: unknown[]) => mockRename(...args),
  },
}));
jest.mock('@/components/app/app.hooks', () => ({
  useUserWorkspaceInfo: () => ({ selectedWorkspace: { id: 'workspace', owner: { uid: 1 } } }),
  usePublishing: () => ({ unpublish: mockUnpublish }),
  useGetSubscriptions: () => null,
  useToView: () => jest.fn(),
}));
jest.mock('@/components/main/app.hooks', () => ({
  useCurrentUser: () => ({ uid: mockUser, email: 'legacy@example.test' }),
}));
jest.mock('@/components/app/hooks/useSubscriptionPlan', () => ({ useSubscriptionPlan: () => ({ isPro: true }) }));
jest.mock('@/components/app/hooks/useServerInfo', () => ({ useIsOfficialHosted: () => false }));
jest.mock('@/components/_shared/outline/utils', () => ({ flattenViews: (views: unknown[]) => views }));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn(), success: jest.fn() } }));
jest.mock('@/components/_shared/popover', () => ({
  Popover: ({ children, open }: { children: ReactNode; open: boolean }) => (open ? <div>{children}</div> : null),
}));
jest.mock('@/components/_shared/view-icon/PageIcon', () => () => null);
jest.mock('@/utils/url', () => ({ openUrl: jest.fn() }));
jest.mock('@/utils/copy', () => ({ copyTextToClipboard: jest.fn() }));
jest.mock('../HomePageSetting', () => ({ isOwner, canEdit }: { isOwner: boolean; canEdit: boolean }) => (
  <button data-testid='home' disabled={!isOwner || !canEdit} />
));

const disabled = (testId: string) => (screen.getByTestId(testId)).disabled;

describe('Sites permissions', () => {
  beforeEach(() => {
    mockUser = 1;
    jest.resetAllMocks();
  });

  it('honors explicit denial even for a locally matching workspace owner and publisher', async () => {
    mockAccess.mockResolvedValue({ can_manage_site: false, views: { page: { can_manage: false } } });
    render(<PublishManage />);
    fireEvent.click(await screen.findByTestId('published-item-actions'));
    expect(mockAccess).toHaveBeenCalledWith('workspace', ['page']);
    expect(disabled('edit-namespace-button')).toBe(true);
    expect(disabled('published-item-action-setting')).toBe(true);
    expect(disabled('published-item-action-unpublish')).toBe(true);
    expect(disabled('published-item-action-visit')).toBe(false);
    expect(mockConfig).not.toHaveBeenCalled();
  });

  it('uses the server namespace flag for a custom UUID and clears all permissions on account switch', async () => {
    mockUser = 2;
    mockAccess
      .mockResolvedValueOnce({
        can_manage_site: true,
        has_custom_namespace: true,
        views: { page: { can_manage: true } },
      })
      .mockRejectedValueOnce(new Error('offline'));
    const { rerender } = render(<PublishManage />);

    await waitFor(() => expect(disabled('home')).toBe(false));
    fireEvent.click(screen.getByTestId('published-item-actions'));
    expect(disabled('published-item-action-setting')).toBe(false);
    mockUser = 1;
    rerender(<PublishManage />);
    expect(disabled('home')).toBe(true);
    expect(screen.queryByTestId('published-item-action-setting')).toBeNull();
    fireEvent.click(await screen.findByTestId('published-item-actions'));
    expect(disabled('published-item-action-unpublish')).toBe(true);
    expect(mockConfig).not.toHaveBeenCalled();
  });

  it('checks private config only on demand on an older server', async () => {
    mockUser = 2;
    mockAccess.mockResolvedValue(null);
    mockConfig.mockResolvedValue({ comments_enabled: true, duplicate_enabled: true });
    render(<PublishManage />);
    const actions = await screen.findByTestId('published-item-actions');

    expect(mockConfig).not.toHaveBeenCalled();
    fireEvent.click(actions);
    await waitFor(() => expect(disabled('published-item-action-setting')).toBe(false));
    expect(mockConfig).toHaveBeenCalledWith('workspace', 'page');
    expect(disabled('edit-namespace-button')).toBe(true);
  });
});
