import { act, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';

import { Role } from '@/application/types';

import { Meetings, MeetingsPage } from '../Meetings';

let mockRole = Role.Member;
let mockWorkspace = 'work';
let mockEnabled = true;
const mockPrepareNavigation = jest.fn();

jest.mock('@/components/database/row-peek/RowPeekLayout', () => ({
  useRowPeekLayout: () => ({ prepareNavigation: mockPrepareNavigation }),
}));

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/app/app.hooks', () => ({
  useAIEnabled: () => true,
  useCurrentWorkspaceId: () => 'work',
  useUserWorkspaceInfo: () => ({ userId: 'user', selectedWorkspace: { id: mockWorkspace, role: mockRole } }),
}));
jest.mock('@/components/app/hooks/useMeetingEnabled', () => ({ useMeetingEnabled: () => mockEnabled }));
jest.mock('@/components/app/hooks/useServerInfo', () => ({
  useServerInfoState: () => ({ status: 'available', info: { supports_meeting_grid: true } }),
}));
jest.mock('../MeetingsPanel', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

function workspace(path: string) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Meetings />
      <Link to='/app/work/previous'>Other page</Link>
      <Routes>
        <Route path='/app/:workspaceId/meetings' element={<MeetingsPage />} />
        <Route path='/app/:workspaceId/:viewId' element={<p>Current page</p>} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  mockPrepareNavigation.mockReset().mockResolvedValue(true);
  mockRole = Role.Member;
  mockWorkspace = 'work';
  mockEnabled = true;
});

it('waits for the open row and stays on the current page when saving is refused', async () => {
  let finish!: (saved: boolean) => void;

  mockPrepareNavigation.mockReturnValueOnce(new Promise<boolean>((resolve) => { finish = resolve; }));
  render(workspace('/app/work/previous?r=draft'));
  fireEvent.click(screen.getByRole('button', { name: 'meetings.title' }));
  expect(mockPrepareNavigation).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Current page')).toBeTruthy();
  await act(async () => { finish(false); });
  expect(screen.getByText('Current page')).toBeTruthy();
});

it('keeps the sidebar usable when the full Meetings page cannot be downloaded', async () => {
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);

  try {
    render(workspace('/app/work/previous?r=old-row'));
    const button = screen.getByRole('button', { name: 'meetings.title' });

    fireEvent.click(button);
    expect((await screen.findByRole('alert')).textContent).toContain('landingPage.error.title');
    expect(screen.getByRole('button', { name: 'clientCompatibility.reload' })).toBeTruthy();
    expect(screen.queryByText('Current page')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button.getAttribute('aria-current')).toBe('page');
    fireEvent.click(screen.getByRole('link', { name: 'Other page' }));
    expect(screen.getByText('Current page')).toBeTruthy();
    expect(button.hasAttribute('aria-current')).toBe(false);
  } finally {
    consoleError.mockRestore();
  }
});

it.each(['guest', 'disabled'])('applies the sidebar access check to a direct link (%s)', (reason) => {
  if (reason === 'guest') mockRole = Role.Guest;
  else mockEnabled = false;
  render(workspace('/app/work/meetings'));
  expect(screen.queryByRole('button', { name: 'meetings.title' })).toBeNull();
  expect(screen.getByText('meetings.unavailable')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('does not show the previous workspace’s meetings while changing workspaces', () => {
  mockWorkspace = 'previous';
  render(workspace('/app/work/meetings'));
  expect(screen.queryByRole('button', { name: 'meetings.title' })).toBeNull();
  expect(screen.queryByRole('region')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});
