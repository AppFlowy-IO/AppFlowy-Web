import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { Role } from '@/application/types';

import { MeetingsPage } from '../Meetings';

let mockStatus: 'available' | 'unavailable' = 'available';
let mockEnabled = true;
let mockRole = Role.Member;
let mockGeneration = 1;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/session/token', () => ({ captureTokenSession: () => ({ generation: mockGeneration }) }));
jest.mock('@/components/app/app.hooks', () => ({
  useAIEnabled: () => true,
  useCurrentWorkspaceId: () => 'work',
  useUserWorkspaceInfo: () => ({ userId: 'user', selectedWorkspace: { id: 'work', role: mockRole } }),
}));
jest.mock('@/components/app/hooks/useServerInfo', () => ({
  useServerInfoState: () => ({
    status: mockStatus,
    info: mockStatus === 'available' ? { enable_meeting: mockEnabled } : undefined,
  }),
}));
jest.mock('../MeetingsPanel', () => ({
  __esModule: true,
  default: ({ canCreate }: { canCreate: boolean }) => (
    <>
      <input aria-label='search' />
      <button disabled={!canCreate}>Prepare</button>
    </>
  ),
}));

const page = () => (
  <MemoryRouter initialEntries={['/app/work/meetings']}>
    <Routes>
      <Route path='/app/:workspaceId/meetings' element={<MeetingsPage />} />
    </Routes>
  </MemoryRouter>
);

beforeEach(() => {
  mockStatus = 'available';
  mockEnabled = true;
  mockGeneration = 1;
  mockRole = Role.Member;
});

it('retains the search but disables creation until a failed refresh recovers', async () => {
  const { rerender } = render(page());
  const search = await screen.findByRole('textbox');

  fireEvent.change(search, { target: { value: 'notes' } });
  mockStatus = 'unavailable';
  rerender(page());
  expect(screen.getByRole('textbox')).toBe(search);
  expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true);
  mockStatus = 'available';
  rerender(page());
  expect(screen.getByDisplayValue('notes')).toBe(search);
  expect(screen.getByRole('button').hasAttribute('disabled')).toBe(false);
});

it.each(['login', 'role', 'server'])('requires fresh confirmation on first open and after a %s change', async (reason) => {
  mockStatus = 'unavailable';
  const { rerender } = render(page());

  expect(screen.getByText('meetings.unavailable')).toBeTruthy();
  mockStatus = 'available';
  rerender(page());
  await screen.findByRole('textbox');
  if (reason === 'login') mockGeneration++;
  if (reason === 'role') mockRole = Role.Guest;
  if (reason === 'server') mockEnabled = false;
  else mockStatus = 'unavailable';
  rerender(page());
  expect(screen.getByText('meetings.unavailable')).toBeTruthy();
  mockStatus = 'unavailable';
  rerender(page());
  expect(screen.queryByRole('textbox')).toBeNull();
});
