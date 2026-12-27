import { lazy, ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';

import '@/i18n/config';
import { MCP_CONSENT_PATH } from '@/application/mcp/consentUrl';
import { MCP_SETUP_PAGE_PATH } from '@/application/mcp/setup';
import { AUTH_CALLBACK_PATH } from '@/application/session/sign_in';
import NotFound from '@/components/error/NotFound';
import { FeaturePromptProvider } from '@/components/feature-prompts/FeaturePromptProvider';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import withAppWrapper from '@/components/main/withAppWrapper';
import { Toaster } from '@/components/ui/sonner';

const LoginPage = lazy(() => import('@/pages/LoginPage'));
const LoginAuth = lazy(() => import('@/components/login/LoginAuth'));
const AppRouter = lazy(() => import('@/components/app/AppRouter'));
const AsTemplatePage = lazy(() => import('@/pages/AsTemplatePage'));
const AcceptInvitationPage = lazy(() => import('@/pages/AcceptInvitationPage'));
const AfterPaymentPage = lazy(() => import('@/pages/AfterPaymentPage'));
const ImportPage = lazy(() => import('@/pages/ImportPage'));
const PublishPage = lazy(() => import('@/pages/PublishPage'));
const McpAuthorizePage = lazy(() => import('@/pages/McpAuthorizePage'));
const McpSetupPage = lazy(() => import('@/pages/McpSetupPage'));
const PresentationJobPage = lazy(() => import('@/pages/PresentationJobPage'));

/** Follows the account and the page by itself, so that the routes do not render again with them. */
function RouteFeaturePrompts({ children }: { children: ReactNode }) {
  const userId = useAuthenticatedUserIdOptional();
  const { pathname, search } = useLocation();

  return <FeaturePromptProvider userId={userId} scope={pathname + search}>{children}</FeaturePromptProvider>;
}

const WrappedRoutes = withAppWrapper(() => {
  return (
    <RouteFeaturePrompts>
      <Routes>
        <Route path='/:namespace/:publishName' element={<PublishPage />} />
        <Route path='/login' element={<LoginPage />} />
        <Route path={AUTH_CALLBACK_PATH} element={<LoginAuth />} />
        <Route path='/404' element={<NotFound />} />
        <Route path='/after-payment' element={<AfterPaymentPage />} />
        <Route path='/as-template' element={<AsTemplatePage />} />
        <Route path='/accept-invitation' element={<AcceptInvitationPage />} />
        <Route path='/import' element={<ImportPage />} />
        {/* MCP consent and setup live outside /app's AuthLayout; the consent page sends signed-out users to /login. */}
        {/* caseSensitive: hosts send anti-framing headers for the lowercase /oauth/ paths only (deploy/app-paths.ts). */}
        <Route path={MCP_CONSENT_PATH} element={<McpAuthorizePage />} caseSensitive />
        <Route path={MCP_SETUP_PAGE_PATH} element={<McpSetupPage />} caseSensitive />
        <Route path='/' element={<Navigate to='/app' replace />} />
        {/* A job belongs to a workspace, but has no single page for the editor to mount. */}
        <Route path='/app/:workspaceId/presentation-jobs/:jobId' element={<PresentationJobPage />} />
        <Route path='/app/:workspaceId/presentation-exports/:jobId' element={<PresentationJobPage exportOnly />} />
        <Route path='/app/*' element={<AppRouter />} />
        <Route path='*' element={<NotFound />} />
      </Routes>
    </RouteFeaturePrompts>
  );
});

export default function MainAppRoutes() {
  return (
    <>
      <WrappedRoutes />
      <Toaster />
    </>
  );
}
