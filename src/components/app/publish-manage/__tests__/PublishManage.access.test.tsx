import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReactNode } from 'react';

import { Role } from '@/application/types';
import { notify } from '@/components/_shared/notify';

import { PublishManage } from '../PublishManage';

let mockUser = 1;
let mockRole: Role | undefined;
const mockAccess = jest.fn();
const mockConfig = jest.fn();
const mockUnpublish = jest.fn();
const mockRename = jest.fn();
const mockOutline = jest.fn();
const page = { view_id: 'page', is_published: true, publish_name: 'original', publisher_email: 'legacy@example.test' };

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/services/domains', () => ({
  PublishService: {
    getNamespace: async () => '2771c0cc-50b1-483a-ba50-094707f76494',
    getOutline: () => mockOutline(),
    getHomepage: async () => ({ view_id: 'page' }),
    getAccess: (...args: unknown[]) => mockAccess(...args),
    getConfig: (...args: unknown[]) => mockConfig(...args),
    updateConfig: (...args: unknown[]) => mockRename(...args),
  },
}));
jest.mock('@/components/app/app.hooks', () => ({
  useUserWorkspaceInfo: () => ({ selectedWorkspace: { id: 'workspace', owner: { uid: 1 }, role: mockRole } }),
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
jest.mock('../HomePageSetting', () => ({ isOwner, canEdit, homePage }: {
  isOwner: boolean; canEdit: boolean; homePage?: { view_id: string };
}) => (
  <button data-testid='home' disabled={!isOwner || !canEdit}>{homePage?.view_id}</button>
));

const disabled = (testId: string) => screen.getByTestId<HTMLButtonElement>(testId).disabled;

describe('Sites permissions', () => {
  beforeEach(() => {
    mockUser = 1;
    mockRole = undefined;
    jest.resetAllMocks();
    mockOutline.mockResolvedValue([page]);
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

  it.each([
    { user: 1, sourceDomain: 'http', httpStatus: 404, allowed: true },
    { user: 2, sourceDomain: 'http', httpStatus: 404, allowed: false },
    { user: 1, sourceDomain: 'http', httpStatus: 403, allowed: false },
    { user: 1, sourceDomain: 'appflowy.server', httpStatus: 404, allowed: false },
  ])('checks owner fallback for user $user on $sourceDomain $httpStatus', async ({ user, allowed, ...failure }) => {
    mockUser = user;
    mockAccess.mockResolvedValue(null);
    mockConfig.mockRejectedValue(failure);
    render(<PublishManage />);
    fireEvent.click(await screen.findByTestId('published-item-actions'));
    await waitFor(() => expect(mockConfig).toHaveBeenCalledWith('workspace', 'page'));
    await waitFor(() => expect(disabled('published-item-action-unpublish')).toBe(!allowed));
    expect(disabled('published-item-action-setting')).toBe(!allowed);
    await act(async () => {
      fireEvent.click(screen.getByTestId('published-item-action-unpublish'));
    });
    expect(mockUnpublish).toHaveBeenCalledTimes(allowed ? 1 : 0);
  });

  it('withdraws owner fallback immediately when the workspace reports a guest role', async () => {
    mockAccess.mockResolvedValue(null);
    mockConfig.mockRejectedValue({ sourceDomain: 'http', httpStatus: 405 });
    const { rerender } = render(<PublishManage />);

    fireEvent.click(await screen.findByTestId('published-item-actions'));
    await waitFor(() => expect(disabled('published-item-action-unpublish')).toBe(false));
    mockRole = Role.Guest;
    rerender(<PublishManage />);
    expect(disabled('published-item-action-unpublish')).toBe(true);
    expect(disabled('edit-namespace-button')).toBe(true);
  });

  it('keeps the rejected path and public guidance until the owner corrects it', async () => {
    mockAccess.mockResolvedValue({ can_manage_site: true, views: { page: { can_manage: true } } });
    mockRename
      .mockRejectedValueOnce({ sourceDomain: 'appflowy.server', code: 1050, message: 'private diagnostic' })
      .mockResolvedValueOnce(undefined);
    render(<PublishManage />);
    fireEvent.click(await screen.findByTestId('published-item-actions'));
    fireEvent.click(screen.getByTestId('published-item-action-setting'));
    const input = screen.getByRole<HTMLInputElement>('textbox');

    fireEvent.change(input, { target: { value: 'duplicate' } });
    fireEvent.click(screen.getByRole('button', { name: 'button.save' }));
    const error = await screen.findByRole('alert');

    expect(error.textContent).toContain('already in use');
    expect(error.textContent).not.toContain('private diagnostic');
    expect(input.value).toBe('duplicate');
    expect(input.getAttribute('aria-describedby')).toBe(error.id);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(notify.success).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: 'corrected' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(mockRename).toHaveBeenCalledTimes(2);
    expect(mockRename).toHaveBeenLastCalledWith('workspace', { view_id: 'page', publish_name: 'corrected' });
    expect(screen.getByTestId('published-item-publish-name').textContent).toContain('corrected');
    expect(notify.success).toHaveBeenCalledWith('settings.sites.success.updatePathNameSuccess');
  });

  it('retains the other page and homepage after unpublishing when the outline refresh fails', async () => {
    mockOutline.mockResolvedValueOnce([page, { ...page, view_id: 'other' }]).mockRejectedValue(new Error('offline'));
    mockAccess.mockResolvedValue({ can_manage_site: true, views: { other: { can_manage: true } } });
    render(<PublishManage />);
    await waitFor(() => expect(screen.getByTestId('home').textContent).toBe('page'));
    fireEvent.click(within(screen.getByTestId('published-item-row-other')).getByTestId('published-item-actions'));
    fireEvent.click(screen.getByTestId('published-item-action-unpublish'));
    await waitFor(() => expect(mockOutline).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
    expect(mockUnpublish).toHaveBeenCalledWith('other');
    expect(mockAccess).toHaveBeenLastCalledWith('workspace', ['page']);
    expect(screen.queryByTestId('published-item-row-other')).toBeNull();
    expect(screen.getByTestId('published-item-row-page')).toBeTruthy();
    expect(screen.getByTestId('home').textContent).toBe('page');
  });
});
