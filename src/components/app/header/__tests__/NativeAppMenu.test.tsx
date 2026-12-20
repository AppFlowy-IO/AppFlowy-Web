import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { NativeAppMenu } from '../NativeAppMenu';

const mockView = '9625afb4-cb98-48d7-89be-5ba304df37ad';
const mockWorkspace = '3694e181-2717-4b24-8177-e790e3663b1b';
let mockAuthenticated = true;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/app/app.hooks', () => ({
  useAppViewId: () => mockView,
  useCurrentWorkspaceId: () => mockWorkspace,
}));
jest.mock('@/components/main/app.hooks', () => ({
  useIsAuthenticatedOptional: () => mockAuthenticated,
  useCurrentUserOptional: () => ({ email: 'name+work@example.test' }),
}));

afterEach(() => {
  delete window.__APP_CONFIG__;
  mockAuthenticated = true;
});

it.each([false, true])('provides a user-initiated page link and a separate download action (mobile=%s)', async (mobile) => {
  window.__APP_CONFIG__ = { APPFLOWY_BASE_URL: 'https://api.customer.test:8443' };
  render(
    <MemoryRouter initialEntries={['/app?blockId=paragraph-12&server_origin=https://other.test']}>
      <NativeAppMenu mobile={mobile} />
    </MemoryRouter>
  );
  fireEvent.keyDown(screen.getByRole('button', { name: 'openInApp' }), { key: 'Enter' });
  const open = await screen.findByRole('menuitem', { name: 'openInApp' });
  const url = new URL(open.getAttribute('href')!);

  expect(url.host).toBe('open-page');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    server_origin: 'https://api.customer.test:8443',
    email: 'name+work@example.test',
    workspace_id: mockWorkspace,
    view_id: mockView,
    block_id: 'paragraph-12',
  });
  expect(screen.getByRole('menuitem', { name: 'publish.downloadApp' }).getAttribute('href')).toBe(
    'https://appflowy.com/download'
  );
});

it('keeps the download button without an authenticated page', () => {
  mockAuthenticated = false;
  render(<MemoryRouter><NativeAppMenu /></MemoryRouter>);
  expect(screen.getByRole('button', { name: 'publish.downloadApp' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'openInApp' })).toBeNull();
});
