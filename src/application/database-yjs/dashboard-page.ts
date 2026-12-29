import { seedDashboardLayoutSetting } from '@/application/database-yjs/dashboard-layout';
import { copyLinkedDashboardLayout } from '@/application/database-yjs/dashboard-owned-view-ops';
import { markDashboardCreatedThisSession } from '@/application/database-yjs/dashboard-session';
import { getDatabaseFromDoc } from '@/application/database-yjs/database-view-doc-ops';
import { removeCreatedDatabaseView } from '@/application/database-yjs/list-layout';
import {
  BindViewSync,
  CreateDatabaseViewPayload,
  CreateDatabaseViewResponse,
  LoadView,
  LoadViewMeta,
  UpdatePagePayload,
  ViewLayout,
  YDatabaseView,
  YDoc,
  YjsDatabaseKey,
} from '@/application/types';
import { assertDashboardViewCreationOnline } from '@/application/view-online-policy';
import { applyYDoc } from '@/application/ydoc/apply';
import { Log } from '@/utils/log';

/** What both linked Dashboard creations need. */
export interface LinkedDashboardViewParams {
  workspaceId?: string;
  requestViewId: string;
  payload: Omit<CreateDatabaseViewPayload, 'layout'>;
  createDatabaseView: (viewId: string, payload: CreateDatabaseViewPayload) => Promise<CreateDatabaseViewResponse>;
  bindViewSync?: BindViewSync;
  scheduleDeferredCleanup?: (objectId: string, delayMs?: number) => void;
}

/**
 * Open the database of a just-created linked Dashboard view with a retained
 * sync owner, apply the server's update and run `write` on the new view. A
 * retained owner persists the write whether or not the database is already
 * open elsewhere; releasing it drops only this reference.
 */
async function writeLinkedDashboardView(
  response: CreateDatabaseViewResponse,
  params: Pick<LinkedDashboardViewParams, 'payload' | 'bindViewSync' | 'scheduleDeferredCleanup'> & {
    loadView: LoadView;
  },
  write: (databaseDoc: YDoc, dashboardView: YDatabaseView) => void | Promise<void>
) {
  const { bindViewSync, loadView, scheduleDeferredCleanup } = params;
  const databaseDoc = await loadView(response.view_id, false, false, {
    databaseId: response.database_id || params.payload.database_id,
  });
  const syncContext = scheduleDeferredCleanup ? bindViewSync?.(databaseDoc, { retain: true }) ?? null : null;

  try {
    if (response.database_update?.length) {
      applyYDoc(databaseDoc, new Uint8Array(response.database_update));
    }

    const dashboardView = getDatabaseFromDoc(databaseDoc)?.get(YjsDatabaseKey.views)?.get(response.view_id);

    if (!dashboardView) throw new Error('The linked Dashboard view is not in the database');

    try {
      await write(databaseDoc, dashboardView);
    } finally {
      // Persist what the write left: the seed, the copy, or the removal of a failed copy.
      void syncContext?.flush?.();
    }
  } finally {
    if (syncContext && scheduleDeferredCleanup) scheduleDeferredCleanup(syncContext.doc.guid);
  }
}

/**
 * A new linked Dashboard view of an existing database (the database itself
 * picked in `/Linked Dashboard`). It starts empty.
 *
 * Desktop seeds every linked Dashboard view (`resolve_linked_view_layout_deps`)
 * and the server seeds none, so seed the empty rows / global filters here as the
 * tab bar's "+" and `/dashboard` do. The server has already created the view, so
 * a failed seed is logged rather than thrown: readers tolerate a missing setting.
 */
export async function createLinkedDatabaseDashboardView(
  params: LinkedDashboardViewParams & { loadView?: LoadView }
): Promise<CreateDatabaseViewResponse> {
  const { loadView } = params;
  const response = await params.createDatabaseView(params.requestViewId, {
    ...params.payload,
    layout: ViewLayout.Dashboard,
  });

  if (loadView && response.view_id) {
    try {
      await writeLinkedDashboardView(response, { ...params, loadView }, seedDashboardLayoutSetting);
    } catch (error) {
      Log.warn('[Dashboard creation] failed to seed the linked dashboard setting', {
        viewId: response.view_id,
        error,
      });
    }
  }

  // R-MODE: a dashboard created here opens in Edit mode on its first load.
  if (response.view_id) markDashboardCreatedThisSession(response.view_id);
  return response;
}

/**
 * The linked Dashboard view of a duplicated block, or of an existing dashboard
 * picked in `/Linked Dashboard`: the new dashboard copies the whole layout
 * setting of `sourceViewId` and gets a separate view for each widget. The copy either succeeds
 * completely or the new view is removed and the error rethrown: no partial
 * dashboards. That guarantee is why every dependency is required here.
 *
 * R-MODE: a duplicate is not marked as created in this session (desktop skips
 * `source_view_id` creations too): it opens like any existing dashboard.
 */
export async function duplicateLinkedDatabaseDashboardView(
  params: LinkedDashboardViewParams & {
    /** The dashboard view the duplicated block shows. */
    sourceViewId: string;
    loadView: LoadView;
    loadViewMeta: LoadViewMeta;
    updatePage: (viewId: string, payload: UpdatePagePayload) => Promise<void>;
    deletePage: (viewId: string) => Promise<void>;
  }
): Promise<CreateDatabaseViewResponse> {
  const { bindViewSync, createDatabaseView, deletePage, loadView, loadViewMeta, scheduleDeferredCleanup, sourceViewId } =
    params;

  assertDashboardViewCreationOnline();

  const response = await createDatabaseView(params.requestViewId, {
    ...params.payload,
    layout: ViewLayout.Dashboard,
  });

  // A malformed reply must never turn rollback into deletion of the source.
  if (response.view_id === sourceViewId || (response.database_id && response.database_id !== params.payload.database_id)) {
    throw new Error('The linked dashboard was not created in the selected database');
  }

  try {
    if (!response.view_id) throw new Error('The linked dashboard could not be duplicated right now');

    await writeLinkedDashboardView(response, params, async (databaseDoc, dashboardView) => {
      try {
        const copied = await copyLinkedDashboardLayout(
          {
            workspaceId: params.workspaceId,
            databaseDoc,
            databasePageId: response.view_id,
            activeViewId: response.view_id,
            createDatabaseView,
            deletePage,
            loadViewMeta,
            updatePage: params.updatePage,
            loadView,
            bindViewSync,
            scheduleDeferredCleanup,
          },
          sourceViewId,
          response.view_id
        );

        if (!copied) seedDashboardLayoutSetting(databaseDoc, dashboardView);
      } catch (error) {
        removeCreatedDatabaseView(databaseDoc, response.view_id);
        throw error;
      }
    });
  } catch (error) {
    if (response.view_id) {
      try {
        await deletePage(response.view_id);
      } catch (cleanupError) {
        Log.warn('[Dashboard creation] failed to remove a partially duplicated dashboard', {
          viewId: response.view_id,
          error: cleanupError,
        });
      }
    }

    throw error;
  }

  return response;
}
