import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { Role } from '@/application/types';

import { SettingsDialog } from '../Settings';

let mockRole: Role | undefined;
const mockClose = jest.fn();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/app/app.hooks', () => ({
  useCurrentWorkspaceId: () => 'workspace',
  useUserWorkspaceInfo: () => {
    const workspace = { id: 'workspace', role: mockRole };

    return mockRole ? { workspaces: [workspace], selectedWorkspace: workspace } : undefined;
  },
  useIsOfficialHosted: () => false,
}));
jest.mock('@/components/app/settings/AccountAppPanel', () => ({
  AccountAppPanel: () => <div>Account panel</div>,
}));
jest.mock('@/components/app/settings/ProfilePanel', () => ({ ProfilePanel: () => null }));
jest.mock('@/components/app/settings/MembersPanel', () => ({ MembersPanel: () => null }));
jest.mock('@/components/app/settings/ManageDataPanel', () => ({ ManageDataPanel: () => null }));
jest.mock('@/components/app/publish-manage/PublishManage', () => ({
  __esModule: true,
  default: ({ onClose }: { onClose: () => void }) => <button onClick={onClose}>Sites panel</button>,
}));

function settings(search = '') {
  return (
    <MemoryRouter initialEntries={['/app/workspace' + search]}>
      <SettingsDialog open onClose={mockClose} />
    </MemoryRouter>
  );
}

it.each([Role.Owner, Role.Member])('opens the existing Sites panel from Settings as %s', async (role) => {
  mockRole = role;
  mockClose.mockClear();
  render(settings());
  expect(screen.queryByText('Sites panel')).toBeNull();
  fireEvent.click(screen.getByTestId('settings-menu-sites'));
  fireEvent.click(await screen.findByText('Sites panel'));
  expect(mockClose).toHaveBeenCalledTimes(1);
});

it('waits for the workspace on a Sites link and closes the panel on a switch to guest access', async () => {
  mockRole = undefined;
  const link = '?setting=SITES';
  const view = render(settings(link));

  expect(screen.queryByTestId('settings-menu-sites')).toBeNull();
  mockRole = Role.Member;
  view.rerender(settings(link));
  expect(await screen.findByText('Sites panel')).toBeTruthy();

  mockRole = Role.Guest;
  view.rerender(settings(link));
  expect(screen.queryByTestId('settings-menu-sites')).toBeNull();
  expect(screen.queryByText('Sites panel')).toBeNull();
  expect(screen.getByText('Account panel')).toBeTruthy();
});

it('keeps a guest on Account when opening the Sites link', () => {
  mockRole = Role.Guest;
  render(settings('?setting=SITES'));
  expect(screen.getByText('Account panel')).toBeTruthy();
  expect(screen.queryByTestId('settings-menu-sites')).toBeNull();
});
