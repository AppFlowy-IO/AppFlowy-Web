import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { getMeetingSettings } from '@/application/integrations/meeting-settings';
import * as IntegrationService from '@/application/services/domains/integration';
import * as http from '@/application/services/js-services/http/core';
import { Role } from '@/application/types';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { SERVER_INFO_LOADING, updateServerInfo } from '@/utils/server-info';

import { SettingsDialog } from '../Settings';

const mockTranslate = (key: string) => key;
let mockWorkspaceId = 'workspace-1';
let mockRole: Role | undefined;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockTranslate }) }));
jest.mock('@/components/app/app.hooks', () => ({
  useCurrentWorkspaceId: () => mockWorkspaceId,
  useUserWorkspaceInfo: () =>
    mockRole ? { userId: 'user', workspaces: [{ id: mockWorkspaceId, role: mockRole }] } : undefined,
  useIsOfficialHosted: () => false,
}));
jest.mock('@/components/app/settings/MeetingNotesPanel', () => ({
  __esModule: true,
  default: ({ workspaceId, paused }: { workspaceId: string; paused: boolean }) => (
    <div data-testid='meeting-settings'>
      {workspaceId}
      <input aria-label='draft' disabled={paused} />
    </div>
  ),
}));
jest.mock('@/components/app/settings/AccountAppPanel', () => ({ AccountAppPanel: () => null }));
jest.mock('@/components/app/settings/ProfilePanel', () => ({ ProfilePanel: () => null }));
jest.mock('@/components/app/settings/MembersPanel', () => ({ MembersPanel: () => null }));
jest.mock('@/components/app/settings/ManageDataPanel', () => ({ ManageDataPanel: () => null }));
jest.mock('@/application/services/domains/integration', () => ({
  getConfiguredProviders: jest.fn(),
  listConnections: jest.fn(),
  getConnectionEmail: jest.fn(),
}));

const api = jest.mocked(IntegrationService);
const onClose = jest.fn();
const renderSettings = (open = true) => (
  <MemoryRouter>
    <SettingsDialog open={open} onClose={onClose} />
  </MemoryRouter>
);

describe('Connections settings lifecycle', () => {
  beforeAll(async () => {
    // Keep cold module transformation outside RTL's short query timeout under coverage.
    // The real lazy panel still mounts only when Connections is selected.
    await import('../ConnectionsPanel');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockWorkspaceId = 'workspace-1';
    mockRole = undefined;
    updateServerInfo(getCloudBaseURL(), SERVER_INFO_LOADING);
    api.listConnections.mockResolvedValue([]);
    api.getConfiguredProviders.mockResolvedValue(['google-drive', 'google-calendar']);
    api.getConnectionEmail.mockResolvedValue(undefined);
  });

  it('shows meeting preferences for a member on enabled servers and closes them when access is lost', async () => {
    mockRole = Role.Member;
    const view = render(renderSettings());
    const menu = () => screen.queryByTestId('settings-menu-meeting_notes');

    expect(menu()).toBeNull();
    act(() =>
      updateServerInfo(getCloudBaseURL(), {
        status: 'available',
        info: { enable_page_history: false, ai_enabled: true, enable_meeting: true },
      })
    );
    const entry = screen.getByRole('button', { name: 'settings.meetingNotes.title' });

    fireEvent.click(entry);
    expect((await screen.findByTestId('meeting-settings')).textContent).toBe('workspace-1');
    expect(entry.getAttribute('aria-current')).toBe('page');
    mockRole = Role.Guest;
    view.rerender(renderSettings());
    expect(menu()).toBeNull();
    expect(screen.queryByTestId('meeting-settings')).toBeNull();
    mockRole = Role.Owner;
    view.rerender(renderSettings());
    expect(menu()).toBeTruthy();
    act(() =>
      updateServerInfo(getCloudBaseURL(), {
        status: 'available',
        info: { enable_page_history: false, ai_enabled: false, enable_meeting: true },
      })
    );
    expect(menu()).toBeNull();
  });

  it('preserves a draft while refreshing server info and clears it on confirmed disable', async () => {
    mockRole = Role.Member;
    const enabled = { status: 'available' as const, info: { enable_page_history: false, enable_meeting: true } };

    updateServerInfo(getCloudBaseURL(), enabled);
    render(renderSettings());
    fireEvent.click(screen.getByTestId('settings-menu-meeting_notes'));
    const draft = (await screen.findByLabelText('draft')) as HTMLInputElement;
    fireEvent.change(draft, { target: { value: 'my preferences' } });
    act(() => updateServerInfo(getCloudBaseURL(), { status: 'unavailable' }));
    expect(screen.getByLabelText('draft')).toBe(draft);
    expect(draft.disabled).toBe(true);
    act(() => updateServerInfo(getCloudBaseURL(), enabled));
    expect(screen.getByLabelText('draft')).toBe(draft);
    expect(draft.value).toBe('my preferences');
    expect(draft.disabled).toBe(false);

    act(() =>
      updateServerInfo(getCloudBaseURL(), { status: 'available', info: { ...enabled.info, enable_meeting: false } })
    );
    expect(screen.queryByLabelText('draft')).toBeNull();
  });

  it('returns to Account after a legacy deployment reports no meeting preferences endpoint', async () => {
    mockRole = Role.Member;
    updateServerInfo(getCloudBaseURL(), {
      status: 'available',
      info: { enable_page_history: false, ai_enabled: true, enable_meeting: true },
    });
    const { rerender } = render(renderSettings());

    fireEvent.click(screen.getByTestId('settings-menu-meeting_notes'));
    await screen.findByTestId('meeting-settings');
    const request = jest.spyOn(http, 'executeAPIRequest').mockRejectedValueOnce({ httpStatus: 404, code: 404 });

    try {
      await act(async () => {
        await getMeetingSettings(mockWorkspaceId);
      });
      expect(screen.queryByTestId('settings-menu-meeting_notes')).toBeNull();
      expect(screen.queryByTestId('meeting-settings')).toBeNull();
      expect(screen.getByTestId('settings-menu-account').getAttribute('aria-current')).toBe('page');
      rerender(renderSettings(false));
      rerender(renderSettings());
      expect(screen.queryByTestId('settings-menu-meeting_notes')).toBeNull();
    } finally {
      request.mockRestore();
    }
  });

  it('loads connections only when selected and aborts requests when settings closes', async () => {
    const { rerender } = render(renderSettings());

    expect(api.listConnections).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('settings-menu-connections'));
    await screen.findByTestId('connect-google-drive');
    expect(api.listConnections).toHaveBeenCalledWith('workspace-1', expect.any(AbortSignal));
    const signal = api.listConnections.mock.calls[0][1]!;

    rerender(renderSettings(false));
    expect(signal.aborted).toBe(true);
    expect(screen.queryByTestId('connections-panel')).toBeNull();
  });

  it('discards a late response from a previous workspace', async () => {
    let resolvePrevious!: (connections: Awaited<ReturnType<typeof IntegrationService.listConnections>>) => void;

    api.listConnections.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePrevious = resolve;
        })
    );
    const { rerender } = render(renderSettings());

    fireEvent.click(screen.getByTestId('settings-menu-connections'));
    await waitFor(() => expect(api.listConnections).toHaveBeenCalledTimes(1));
    const previousSignal = api.listConnections.mock.calls[0][1]!;

    mockWorkspaceId = 'workspace-2';
    rerender(renderSettings());
    await screen.findByTestId('connect-google-drive');
    expect(previousSignal.aborted).toBe(true);
    expect(api.listConnections).toHaveBeenLastCalledWith('workspace-2', expect.any(AbortSignal));
    await act(async () =>
      resolvePrevious([
        {
          id: 'old-connection',
          provider: 'google-drive',
          connected_at: '2026-09-19',
          status: 'active',
          account_identifier: 'previous@example.com',
        },
      ])
    );
    expect(screen.queryByText('previous@example.com')).toBeNull();
    expect(api.getConnectionEmail).not.toHaveBeenCalled();
  });
});
