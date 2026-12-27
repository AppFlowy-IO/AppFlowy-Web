import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { readDashboardOwner } from '@/application/database-yjs/dashboard-owned-views';
import { loadOtherRowView } from '@/application/row-document/stored-view';
import { ViewService } from '@/application/services/domains';
import { View } from '@/application/types';
import { DATABASE_TAB_VIEW_ID_QUERY_PARAM } from '@/components/app/hooks/resolveSidebarSelectedViewId';

/**
 * A link to a row names the view in which it was copied. When that view is gone and the row is not,
 * this replaces the address with another view of the same database.
 */
export function useRowOfMissingView({
  workspaceId,
  viewId,
  viewNotFound,
  trashList,
  getViewIdFromDatabaseId,
}: {
  workspaceId?: string;
  viewId?: string;
  viewNotFound: boolean;
  trashList?: View[];
  getViewIdFromDatabaseId?: (databaseId: string) => Promise<string | null>;
}) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const rowId = searchParams.get('r');
  const trashedView = trashList?.find((view) => view.view_id === viewId);
  // Any other page in the trash stays: it offers to restore itself.
  const isMissing = viewNotFound || Boolean(readDashboardOwner(trashedView));

  useEffect(() => {
    if (!isMissing || !workspaceId || !viewId || !rowId) return;
    let cancelled = false;

    // The cache can still hold the other tabs of a database that was deleted a moment ago.
    const loadView = (id: string) => ViewService.refresh(workspaceId, id);

    void loadOtherRowView({ viewId, rowId }, { loadView, getViewIdFromDatabaseId }).then((view) => {
      if (cancelled || !view) return;
      const params = new URLSearchParams(searchParams);

      params.delete(DATABASE_TAB_VIEW_ID_QUERY_PARAM);
      navigate(`/app/${workspaceId}/${view.view_id}?${params.toString()}`, { replace: true });
    });

    return () => {
      cancelled = true;
    };
  }, [getViewIdFromDatabaseId, isMissing, navigate, rowId, searchParams, viewId, workspaceId]);
}
