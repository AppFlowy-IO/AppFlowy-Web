import '@/styles/app.scss';
import { lazy, Suspense } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { BrowserRouter, Route, Routes, useMatch } from 'react-router-dom';
import { validate as isUuid } from 'uuid';

import { ServerRenderedFallback } from '@/components/_shared/ServerRenderedFallback';
import { usePopupActivation } from '@/components/ui/popup-motion';

const FormPage = lazy(() => import('@/pages/FormPage'));
const PDFPreviewPage = lazy(() => import('@/pages/PDFPreviewPage'));
const MainAppRoutes = lazy(() => import('@/components/main/MainAppRoutes'));

function App() {
  usePopupActivation();

  return (
    <BrowserRouter>
      <ErrorBoundary FallbackComponent={RouteError}>
        <Suspense fallback={<ServerRenderedFallback label='Loading page' />}>
          <Routes>
            <Route path='/app/pdf-preview' element={<PDFPreviewPage />} />
            <Route path='*' element={<FormOrPublishedRoute />} />
          </Routes>
        </Suspense>
      </ErrorBoundary>
    </BrowserRouter>
  );
}

/**
 * `/form/:value` predates public Forms as a valid published-page namespace.
 * Share tokens are UUIDs, so keep ordinary publish slugs on the existing app
 * route instead of sending them through the public Form API. Keep this inside
 * the root wildcard so the publish fallback can match the full URL.
 */
function FormOrPublishedRoute() {
  const token = useMatch('/form/:token')?.params.token;

  return token && isUuid(token) ? <FormPage token={token} notFoundFallback={<MainAppRoutes />} /> : <MainAppRoutes />;
}

function RouteError() {
  return (
    <div className='fixed inset-0 flex flex-col items-center justify-center gap-3 bg-background-primary px-6 text-center'>
      <h1 className='text-xl font-semibold'>Couldn’t load this page</h1>
      <p className='text-sm text-text-caption'>Please reload and try again.</p>
      <button
        type='button'
        className='rounded-md bg-fill-default px-3 py-2 text-sm font-medium text-white'
        onClick={() => window.location.reload()}
      >
        Reload page
      </button>
    </div>
  );
}

export default App;
