import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import Import from '@/components/_shared/more-actions/importer/Import';
import ImportPage from '@/pages/ImportPage';

let mockAuthenticated = true;

jest.mock('@/components/main/app.hooks', () => ({
  useIsAuthenticatedOptional: () => mockAuthenticated,
}));

jest.mock('@/components/login', () => ({
  LoginModal: ({ open }: { open: boolean }) => (open ? <div>Sign in</div> : null),
}));

jest.mock('@/components/_shared/more-actions/importer/ImporterModal', () => ({
  __esModule: true,
  default: ({ source }: { source?: string }) => <div>Import {source || 'archive'}</div>,
}));

it.each([
  ['/import', 'archive'],
  ['/import?redirectToImport=%2Fapp&source=confluence', 'confluence'],
  ['/import?action=import&source=appflowy', 'appflowy'],
])('opens the importer at %s', (route, source) => {
  render(
    <MemoryRouter initialEntries={[route]}>
      <ImportPage />
    </MemoryRouter>
  );

  expect(screen.getByText('Import ' + source)).toBeTruthy();
  expect(screen.queryByText('Sign in')).toBeNull();
});

it('shows sign in on direct entry before switching to the importer', () => {
  const page = () => (
    <MemoryRouter initialEntries={['/import']}>
      <ImportPage />
    </MemoryRouter>
  );

  mockAuthenticated = false;
  const { rerender } = render(page());

  expect(screen.getByText('Sign in')).toBeTruthy();
  expect(screen.queryByText('Import archive')).toBeNull();
  mockAuthenticated = true;
  rerender(page());
  expect(screen.getByText('Import archive')).toBeTruthy();
  expect(screen.queryByText('Sign in')).toBeNull();
});

it('still requires the import action inside a workspace', () => {
  render(
    <MemoryRouter initialEntries={['/app?source=confluence']}>
      <Import />
    </MemoryRouter>
  );

  expect(screen.queryByText('Import confluence')).toBeNull();
  expect(screen.queryByText('Sign in')).toBeNull();
});
