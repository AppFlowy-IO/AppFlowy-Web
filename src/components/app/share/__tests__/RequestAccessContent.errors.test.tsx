import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { AccessService } from '@/application/services/domains';

import { RequestAccessContent } from '../RequestAccessContent';

const mockTranslate = (key: string, fallback?: string) => fallback || key;
let mockEmail: string | undefined;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockTranslate }) }));
jest.mock('@/application/services/domains', () => ({ AccessService: { sendRequestAccess: jest.fn() } }));
jest.mock('@/components/app/app.hooks', () => ({
  useCurrentWorkspaceId: () => undefined,
  useAppViewId: () => undefined,
}));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUser: () => mockEmail && { email: mockEmail } }));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));

const accessGuidance =
  'This access request is missing required page information. Please reopen the shared page and try again.';

beforeEach(() => {
  jest.clearAllMocks();
});

afterEach(() => {
  mockEmail = undefined;
  jest.restoreAllMocks();
});

it('allows a guest to retry the same native link explicitly if automatic navigation is blocked', () => {
  const open = jest.spyOn(window, 'open').mockReturnValue(null);

  mockEmail = 'self+guest@example.test';
  render(
    <MemoryRouter initialEntries={['/app?is_guest=true&blockId=block-1&server_origin=https://other.test']}>
      <RequestAccessContent
        workspaceId='3694e181-2717-4b24-8177-e790e3663b1b'
        viewId='9625afb4-cb98-48d7-89be-5ba304df37ad'
      />
    </MemoryRouter>
  );

  const link = screen.getByRole('link', { name: 'openInApp' }).getAttribute('href')!;

  expect(open).toHaveBeenCalledWith(link, '_self');
  expect(new URL(link).searchParams.get('server_origin')).toBe(window.location.origin);
  expect(new URL(link).searchParams.get('block_id')).toBe('block-1');
});

it.each([
  {},
  { workspaceId: 'workspace' },
  { viewId: 'view' },
])('explains how to recover from missing access request context: %j', async (props) => {
  render(
    <MemoryRouter>
      <RequestAccessContent {...props} />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole('button', { name: 'landingPage.noAccess.requestAccess' }));

  expect(await screen.findByText(accessGuidance)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'landingPage.error.retry' }));
  expect(await screen.findByText(accessGuidance)).toBeTruthy();
  expect(AccessService.sendRequestAccess).not.toHaveBeenCalled();
});

it('does not use raw server diagnostics as the access request description', async () => {
  jest.mocked(AccessService.sendRequestAccess).mockRejectedValue({ message: 'SQLSTATE: private access diagnostic' });
  render(
    <MemoryRouter>
      <RequestAccessContent workspaceId='workspace' viewId='view' />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole('button', { name: 'landingPage.noAccess.requestAccess' }));

  expect(await screen.findByText('Something went wrong. Contact support if this keeps happening.')).toBeTruthy();
  expect(screen.queryByText(/SQLSTATE/)).toBeNull();
  expect(screen.queryByText(accessGuidance)).toBeNull();
  expect(AccessService.sendRequestAccess).toHaveBeenCalledWith('workspace', 'view');
});
