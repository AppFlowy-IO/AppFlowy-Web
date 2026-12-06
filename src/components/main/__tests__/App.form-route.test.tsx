import { render, screen } from '@testing-library/react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';

import App from '../App';

jest.mock('@/styles/app.scss', () => ({}));

let mockFormApiNotFound = false;

jest.mock('@/pages/FormPage', () => ({
  __esModule: true,
  default: ({ notFoundFallback }: { notFoundFallback?: React.ReactNode }) =>
    mockFormApiNotFound ? notFoundFallback : <div data-testid='public-form-route' />,
}));

jest.mock('@/components/main/MainAppRoutes', () => {
  function PublishedRoute() {
    const { namespace, publishName } = useParams();

    return <div data-testid='published-page-route'>{namespace}/{publishName}</div>;
  }

  return {
    __esModule: true,
    default: () => (
      <Routes>
        <Route path='/:namespace/:publishName' element={<PublishedRoute />} />
        <Route path='/' element={<Navigate to='/app' replace />} />
        <Route path='/app' element={<div>App home</div>} />
      </Routes>
    ),
  };
});

function renderRoute(path: string) {
  window.history.replaceState({}, '', path);
  return render(<App />);
}

describe('Form route compatibility', () => {
  beforeEach(() => {
    mockFormApiNotFound = false;
  });

  it('keeps ordinary slugs in the existing form publish namespace', async () => {
    renderRoute('/form/existing-published-page');

    expect((await screen.findByTestId('published-page-route')).textContent).toBe('form/existing-published-page');
    expect(screen.queryByTestId('public-form-route')).toBeNull();
  });

  it('routes UUID share tokens to the public Form page', async () => {
    renderRoute('/form/c6c31f9b-c334-4e3a-be20-79f661d4ad87');

    expect(await screen.findByTestId('public-form-route')).toBeTruthy();
    expect(screen.queryByTestId('published-page-route')).toBeNull();
  });

  it('hands a UUID-shaped publish slug to the publish route only after Form 404', async () => {
    mockFormApiNotFound = true;

    renderRoute('/form/c6c31f9b-c334-4e3a-be20-79f661d4ad87');

    expect((await screen.findByTestId('published-page-route')).textContent).toBe(
      'form/c6c31f9b-c334-4e3a-be20-79f661d4ad87'
    );
    expect(window.location.pathname).toBe('/form/c6c31f9b-c334-4e3a-be20-79f661d4ad87');
    expect(screen.queryByTestId('public-form-route')).toBeNull();
  });
});
