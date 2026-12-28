import { useCallback, useEffect, useRef } from 'react';

import { DatabaseContextState } from '@/application/database-yjs';
import { readStoredDashboardWidgets } from '@/application/database-yjs/dashboard-layout';
import {
  DashboardOwnedViewDeps,
  deleteAbandonedCopy,
  duplicateOwnedDatabaseView,
  resolveDashboardViewOwner,
} from '@/application/database-yjs/dashboard-owned-view-ops';
import { getDashboardViewCopies } from '@/application/database-yjs/dashboard-view-copies';
import { getDatabaseFromDoc } from '@/application/database-yjs/database-view-doc-ops';
import { YDoc } from '@/application/types';

import { copyForeignViews, ForeignViewServices } from '../owned-views/copy-foreign-views';
import { OwnedViewDeletionQueue } from '../owned-views/OwnedViewDeletionQueue';

import { dashboardViewMetaLoader } from './viewMetaBatch';

/**
 * A page that was just opened can still have old rows. They are one value, and storing them would undo what somebody
 * else changed. So the sync gets some time first.
 */
const SYNC_TIME_MS = 10_000;

/** One dashboard in one document. It keeps its last state when it is closed. */
interface DashboardScope {
  readonly context: DatabaseContextState;
  readonly hostDoc: YDoc;
  readonly dashboardViewId: string;
  readonly isOpen: boolean;
  /** Edit access, and not on a phone. */
  readonly canWrite: boolean;
}

interface Lookups {
  ownerOfNow: (viewId: string, databaseId: string) => string | null;
  getSourceDoc: (databaseId: string) => YDoc | undefined;
}

interface UseForeignViewCopiesOptions {
  /** Another object as soon as the hook serves another dashboard. Everything but `isEditing` is stable for it. */
  scope: DashboardScope;
  isEditing: boolean;
  latest: { readonly current: Lookups };
  queue: OwnedViewDeletionQueue;
  isChoosing: (widgetId: string) => boolean;
  getDeps: (context: DatabaseContextState) => DashboardOwnedViewDeps;
  deleteOwnedViewNow: (viewId: string, databaseId: string) => Promise<void>;
}

/** The lookups of all widgets share one request, and they open no database. */
function resolveOwner({ databaseDoc, loadViewMeta, workspaceId }: DatabaseContextState, viewId: string, doc?: YDoc) {
  const load = loadViewMeta && workspaceId ? dashboardViewMetaLoader(loadViewMeta, workspaceId) : loadViewMeta;

  return resolveDashboardViewOwner({ databaseDoc, loadViewMeta: load }, viewId, doc);
}

/** The copies use them as long as the document is open, also after the dashboard was closed. */
function createServices({
  scope,
  latest,
  queue,
  isChoosing,
  getDeps,
  deleteOwnedViewNow,
}: Omit<UseForeignViewCopiesOptions, 'isEditing'>): ForeignViewServices {
  const { hostDoc, dashboardViewId } = scope;

  return {
    dashboardViewId,
    isOpen: () => scope.isOpen,
    canWrite: () => scope.canWrite,
    getWidgets: () => readStoredDashboardWidgets(getDatabaseFromDoc(hostDoc), dashboardViewId),
    ownerOfNow: (viewId, databaseId) => latest.current.ownerOfNow(viewId, databaseId),
    resolveOwner: ({ viewId, databaseId }) =>
      resolveOwner(scope.context, viewId, latest.current.getSourceDoc(databaseId)),
    isChoosing,
    copyView: ({ id: widgetId, viewId: sourceViewId, databaseId }) =>
      duplicateOwnedDatabaseView(getDeps(scope.context), {
        widgetId,
        sourceViewId,
        databaseId,
        owner: dashboardViewId,
      }),
    abandonCopy: (widget, error) => deleteAbandonedCopy(getDeps(scope.context), widget, error),
    deleteView: deleteOwnedViewNow,
    onShownChange: ({ viewId, databaseId }, isShown) => {
      if (isShown) queue.dequeue(viewId);
      else queue.enqueue(viewId, databaseId, { deadlineOnly: true });
    },
  };
}

/**
 * Give the widgets of a copied page their own views (`copyForeignViews`): some seconds after it was opened by somebody
 * who may edit it, or at once when editing begins.
 */
export function useForeignViewCopies(options: UseForeignViewCopiesOptions): void {
  const { scope, isEditing, latest, queue, isChoosing, getDeps, deleteOwnedViewNow } = options;
  const { canWrite } = scope;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const before = useRef({ scope, canWrite, isEditing });

  const start = useCallback(() => {
    const copies = getDashboardViewCopies(scope.hostDoc, scope.dashboardViewId);

    void copyForeignViews(copies, createServices({ scope, latest, queue, isChoosing, getDeps, deleteOwnedViewNow }));
  }, [deleteOwnedViewNow, getDeps, isChoosing, latest, queue, scope]);

  useEffect(() => {
    if (!canWrite) return;
    timer.current = setTimeout(start, SYNC_TIME_MS);
    return () => clearTimeout(timer.current);
  }, [canWrite, start]);

  useEffect(() => {
    const previous = before.current;

    before.current = { scope, canWrite, isEditing };
    if (previous.scope !== scope || !previous.canWrite || !canWrite || previous.isEditing || !isEditing) return;
    clearTimeout(timer.current);
    start();
  }, [canWrite, isEditing, scope, start]);
}
