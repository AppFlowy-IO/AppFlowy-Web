import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, NavigateFunction, useNavigate } from 'react-router-dom';

import MainAppRoutes from '../MainAppRoutes';

const mockAppShellRender = jest.fn();

jest.mock('@/i18n/config', () => ({}));
jest.mock('@/components/ui/sonner', () => ({ Toaster: () => null }));
// The real wrapper mounts theme, config and snackbars; the routes only need a Suspense boundary.
jest.mock('@/components/main/withAppWrapper', () => {
  const { Suspense } = jest.requireActual<typeof import('react')>('react');

  return {
    __esModule: true,
    default: (Component: React.FC) =>
      function MockAppWrapper() {
        return (
          <Suspense fallback={null}>
            <Component />
          </Suspense>
        );
      },
  };
});
jest.mock('@/components/app/AppRouter', () => ({
  __esModule: true,
  default: () => {
    mockAppShellRender();
    return <div data-testid='app-shell' />;
  },
}));

// Opening a row or switching a database tab only changes the query. The shell holds the sidebar
// and the open page, none of which is memoized, so it must not render again for that.
it('leaves the app shell alone when only the query changes', async () => {
  let navigate!: NavigateFunction;
  const Navigation = () => {
    navigate = useNavigate();
    return null;
  };

  render(
    <MemoryRouter initialEntries={['/app/workspace/view']}>
      <Navigation />
      <MainAppRoutes />
    </MemoryRouter>
  );
  await screen.findByTestId('app-shell');
  mockAppShellRender.mockClear();

  act(() => navigate('?v=tab'));
  act(() => navigate('?v=tab&r=row'));
  expect(mockAppShellRender).not.toHaveBeenCalled();
});
