import { useContext, useMemo } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';

import { WEB_LIVE_MEETINGS_ENABLED } from '@/application/integrations/meeting-start';
import { ErrorType } from '@/application/utils/error-utils';
import { useOutlineDrawer } from '@/components/_shared/outline/outline.hooks';
import { AFScroller } from '@/components/_shared/scroller';
import { useAIChatContextOptional } from '@/components/ai-chat/AIChatProvider';
import { useAppViewId, useOpenModalViewId, useViewErrorStatus } from '@/components/app/app.hooks';
import { ClientCompatibilityBanner } from '@/components/app/compatibility/ClientCompatibilityBanner';
import { ConnectBanner } from '@/components/app/ConnectBanner';
import {
  AppNavigationContext,
  PAGE_PREVIEW_WIDTH,
  RowPeekPreviewContext,
} from '@/components/app/contexts/AppNavigationContext';
import { useMeetingChatWidth } from '@/components/app/contexts/MeetingChatPeek';
import { AppHeader } from '@/components/app/header';
import { HeaderMenuOffset } from '@/components/app/header/HeaderMenuOffset';
import { GoogleCalendarIntegration } from '@/components/app/integrations/GoogleCalendarIntegration';
import Main from '@/components/app/Main';
import SideBar from '@/components/app/SideBar';
import { RowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';
import DeletedPageComponent from '@/components/error/PageHasBeenDeleted';
import RecordNotFound from '@/components/error/RecordNotFound';
import SomethingError from '@/components/error/SomethingError';
import { INLINE_COMMENT_DRAWER_WIDTH, useInlineCommentPanel } from '@/components/inline-comment/InlineCommentContext';
import { InlineCommentSidebar } from '@/components/inline-comment/InlineCommentSidebar';

function MainLayoutContent() {
  const { drawerOpened, drawerWidth, setDrawerWidth, toggleOpenDrawer } = useOutlineDrawer();
  const aiChatContext = useAIChatContextOptional();
  const meetingWidth = useMeetingChatWidth();
  const chatViewDrawerOpen = aiChatContext?.drawerOpen ?? false;
  const sidePreviewOpen = useContext(AppNavigationContext)?.pagePreviewOptions?.placement === 'side';
  const rowPeek = useContext(RowPeekPreviewContext);
  const previewWidth = rowPeek ? 'var(--row-peek-width, 0px)' : sidePreviewOpen ? PAGE_PREVIEW_WIDTH : '0px';
  const openViewDrawerWidth = aiChatContext?.drawerWidth ?? 0;
  // Panel-only subscription: comment/anchor/mutation updates must not re-render
  // the header and outline sidebar.
  const { isPanelOpen } = useInlineCommentPanel();

  const openPageModalViewId = useOpenModalViewId();
  const viewId = useAppViewId();
  const { notFound, deleted, noAccess } = useViewErrorStatus();
  const { t } = useTranslation();

  const main = useMemo(() => {
    if (deleted) {
      return <DeletedPageComponent />;
    }

    if (noAccess) {
      return <RecordNotFound viewId={viewId} error={{ type: ErrorType.Forbidden, message: t('requestAccess.title') }} />;
    }

    return notFound ? <RecordNotFound isViewNotFound viewId={viewId} /> : <Main />;
  }, [deleted, noAccess, notFound, t, viewId]);

  const commentOffset = (chatViewDrawerOpen ? openViewDrawerWidth : 0) + meetingWidth;
  const rightOffset = commentOffset + (isPanelOpen ? INLINE_COMMENT_DRAWER_WIDTH : 0);
  const contentOffset = (drawerOpened ? drawerWidth : 0) + rightOffset;

  return (
    <div className={'h-screen w-screen'}>
      {WEB_LIVE_MEETINGS_ENABLED && <GoogleCalendarIntegration />}
      <RowPeekLayout
        leftOffset={drawerOpened ? drawerWidth : 0}
        rightOffset={rightOffset}
        disabled={!!openPageModalViewId && !rowPeek}
      >
        <AFScroller
          overflowXHidden
          overflowYHidden={false}
          style={{
            // Keep the document flush with the drawer on every resize, including direction changes.
            transform: drawerOpened ? `translateX(${drawerWidth}px)` : 'none',
            width: `calc(100% - ${contentOffset}px - ${previewWidth})`,
          }}
          className={'appflowy-layout appflowy-scroll-container flex h-full transform flex-col bg-background-primary'}
        >
          <HeaderMenuOffset.Provider value={rightOffset}>
            <AppHeader
              onOpenDrawer={() => {
                toggleOpenDrawer(true);
              }}
              drawerWidth={drawerWidth}
              onCloseDrawer={() => {
                toggleOpenDrawer(false);
              }}
              openDrawer={drawerOpened}
            />
          </HeaderMenuOffset.Provider>
          <ConnectBanner />
          <ClientCompatibilityBanner />

          {!openPageModalViewId && (
            <div
              className={'sticky-header-overlay'}
              style={{
                width: '100%',
                position: 'sticky',
                top: 48,
                left: 0,
                right: 0,
                zIndex: 50,
              }}
            />
          )}

          <ErrorBoundary FallbackComponent={SomethingError} resetKeys={[viewId]}>
            {main}
          </ErrorBoundary>
        </AFScroller>
        {rowPeek}
        <SideBar
          onResizeDrawerWidth={setDrawerWidth}
          drawerWidth={drawerWidth}
          drawerOpened={drawerOpened}
          toggleOpenDrawer={toggleOpenDrawer}
        />
        <InlineCommentSidebar
          // The page modal is a MUI dialog: the panel has to sit above it to stay
          // usable while commenting on a page opened in the modal.
          elevated={!!openPageModalViewId}
          rightOffset={commentOffset}
        />
      </RowPeekLayout>
    </div>
  );
}

export default MainLayoutContent;
