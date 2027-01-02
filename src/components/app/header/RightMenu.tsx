import { Divider, Tooltip } from '@mui/material';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import { useDatabasePageSelection } from '@/application/database-yjs/database-page-state';
import { ensureRowDocumentView, syncRowDocumentViewName } from '@/application/row-document/lifecycle';
import { useActiveRowPage } from '@/application/row-document/row-page-state';
import { ViewLayout } from '@/application/types';
import { isDatabaseContainer, isDatabaseLayout, resolveActiveDatabaseViewId } from '@/application/view-utils';
import { ReactComponent as Logo } from '@/assets/icons/logo.svg';
import Help from '@/components/_shared/help/Help';
import { findView } from '@/components/_shared/outline/utils';
import { useAppOutline, useAppView, useAppViewId, useCurrentWorkspaceId } from '@/components/app/app.hooks';
import { DATABASE_TAB_VIEW_ID_QUERY_PARAM } from '@/components/app/hooks/resolveSidebarSelectedViewId';
import { useContainerVisibleViewIds } from '@/components/database/hooks/visibleViewIds/useContainerVisibleViewIds';
import { InlineCommentToggleButton } from '@/components/inline-comment/InlineCommentToggleButton';
import { usePresentationEntryEnabled } from '@/components/presentation/feature-flags';
import PresentEntry from '@/components/presentation/PresentEntry';
import { openOrDownload } from '@/utils/open_schema';

import ShareButton from 'src/components/app/share/ShareButton';

import FavoriteButton from './FavoriteButton';
import MoreActions from './MoreActions';
import { Users } from './Users';

function RightMenu() {
  const { t } = useTranslation();
  const routeViewId = useAppViewId();
  const outline = useAppOutline();
  const routeView = useAppView(routeViewId);
  const workspaceId = useCurrentWorkspaceId();
  const [searchParams] = useSearchParams();
  const hasRowPageRoute = searchParams.has('r');
  const presentationEntryEnabled = usePresentationEntryEnabled();
  const rowPageRowId = searchParams.get('r');
  const activeRowPage = useActiveRowPage();
  const tabViewId = searchParams.get(DATABASE_TAB_VIEW_ID_QUERY_PARAM);
  const displayedViewId = useDatabasePageSelection(workspaceId, routeViewId, tabViewId);
  const { visibleViewIds } = useContainerVisibleViewIds({
    view: routeView,
    outline,
    databaseId: routeView?.extra?.database_id,
    embedded: routeView?.extra?.embedded,
  });
  // Prefer the rendered database's selection, including restored views that
  // have not reached the outline yet. Resolve from the route while it mounts.
  const activeViewId =
    displayedViewId ??
    (routeView && isDatabaseLayout(routeView.layout)
      ? resolveActiveDatabaseViewId({
          databasePageId: routeViewId,
          tabViewId,
          visibleViewIds,
        })
      : routeViewId);
  const actionViewId = useMemo(() => {
    if (!routeViewId || !routeView?.parent_view_id) {
      return routeViewId;
    }

    const parentView = findView(outline || [], routeView.parent_view_id);

    return parentView && isDatabaseContainer(parentView) ? parentView.view_id : routeViewId;
  }, [outline, routeView?.parent_view_id, routeViewId]);

  // On a full-page row (?r=), favorite and export target the row document,
  // not the containing database. Materializing the row-document view first
  // gives the server the row title for favorites and the exported PDF.
  const rowPage = rowPageRowId && activeRowPage?.rowId === rowPageRowId ? activeRowPage : null;
  const prepareRowDocumentView = useCallback(async () => {
    if (!rowPage?.documentId || !workspaceId) return;

    if (rowPage.source) {
      await ensureRowDocumentView(workspaceId, rowPage.documentId, rowPage.source);
    }

    const name = rowPage.title.trim();

    if (name) {
      await syncRowDocumentViewName(workspaceId, rowPage.documentId, name);
    }
  }, [rowPage, workspaceId]);

  // While a row route is loading, do not fall back to the containing database:
  // a click in that window would favorite or export the wrong object.
  const favoriteViewId = hasRowPageRoute ? rowPage?.documentId : actionViewId;
  const isDatabasePage = !!routeView && isDatabaseLayout(routeView.layout);
  // A database page exports the tab on screen, as Desktop does: sharing stays on
  // the container, but each tab has its own visible fields.
  const exportTarget = useMemo(() => {
    if (hasRowPageRoute) return { viewId: rowPage?.documentId, prepare: prepareRowDocumentView };
    if (isDatabasePage) return { viewId: activeViewId, isDatabase: true };
    return undefined;
  }, [hasRowPageRoute, rowPage?.documentId, prepareRowDocumentView, isDatabasePage, activeViewId]);

  return (
    <div className={'flex items-center gap-2'}>
      <Users viewId={routeViewId} />
      {presentationEntryEnabled &&
        (hasRowPageRoute ? rowPage?.documentId : routeView?.layout === ViewLayout.Document) && (
          <PresentEntry
            viewId={rowPage?.documentId || routeViewId!}
            permissionViewId={actionViewId}
            title={rowPage?.title}
            isRow={hasRowPageRoute}
          />
        )}
      {/* Access control belongs to the database container, but Desktop publishes the active child view. */}
      {actionViewId ? (
        <ShareButton
          viewId={actionViewId}
          publishViewId={activeViewId}
          hidePublish={hasRowPageRoute}
          exportTarget={exportTarget}
        />
      ) : null}
      <InlineCommentToggleButton />
      {favoriteViewId && (
        <FavoriteButton viewId={favoriteViewId} beforeToggle={rowPage ? prepareRowDocumentView : undefined} />
      )}
      {actionViewId && <MoreActions viewId={actionViewId} activeViewId={activeViewId} rowId={rowPageRowId} />}

      {/* Keep Help clear of database cells, including while the route is missing from the outline. */}
      {routeViewId && <Help inHeader={isDatabasePage || !routeView} />}
      <Divider orientation={'vertical'} className={'mx-2'} flexItem />
      <Tooltip title={t('publish.downloadApp')}>
        <button onClick={() => openOrDownload()}>
          <Logo className={'h-6 w-6'} />
        </button>
      </Tooltip>
    </div>
  );
}

export default RightMenu;
