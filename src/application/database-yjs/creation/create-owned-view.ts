import { discardRefusedCreation } from '@/application/atomic-creation/refusal';
import { ERROR_CODE } from '@/application/constants';
import { DatabaseViewLayout, LoadViewMeta, View } from '@/application/types';
import { isPermissionDeniedError } from '@/application/utils/error-utils';
import {
  getDatabaseIdFromExtra,
  isDatabaseContainer,
  isEmbeddedDatabaseViewWithoutChildren,
  isEmbeddedView,
  isReferencedDatabaseView,
} from '@/application/view-utils';

import { createDefaultDatabaseView } from './create-default-view';
import { markDashboardOwnedView } from '../database-view-doc-ops';

import type { DatabaseViewDocDeps } from '../database-view-doc-ops';

export interface OwnedViewIntent {
  anchorViewId: string;
  sourceViewId?: string;
  databaseId: string;
  owner: string;
  layout: DatabaseViewLayout;
  /** A picker copy keeps the authoritative name of its source. Every copy keeps the icon. */
  name?: string;
  recoveryKey: string;
}

/** The page above `view`: none when the person cannot open it, as for a database shared without the page around it. */
async function loadParent(view: View, loadViewMeta: LoadViewMeta): Promise<View | null> {
  if (!view.parent_view_id) return null;
  try {
    return await loadViewMeta(view.parent_view_id, undefined, { authoritative: true });
  } catch (error) {
    if (isPermissionDeniedError(error)) return null;
    throw error;
  }
}

/** An older database has no container: its first view is its page, and the other views are below that page. */
function databasePageOf(view: View, parent: View | null, databaseId: string): View {
  const parentDatabaseId = getDatabaseIdFromExtra(parent);
  const isDatabasePage = parentDatabaseId ? parentDatabaseId === databaseId : isReferencedDatabaseView(view, parent);

  return parent && isDatabasePage ? parent : view;
}

/** The existing journal owns creation and recovery; a failed reply never starts another legacy clone. */
export async function createOwnedDefaultDatabaseView(deps: DatabaseViewDocDeps, intent: OwnedViewIntent): Promise<string> {
  const { workspaceId, loadViewMeta } = deps;

  if (!workspaceId || !loadViewMeta) throw new Error('Dashboard view creation is not available');
  const assertCurrent = () => {
    if (deps.readOnly || deps.canWrite === false) throw new Error('Edit access is required to create a dashboard widget');
  };

  assertCurrent();
  const current = await loadViewMeta(intent.anchorViewId, undefined, { authoritative: true });

  if (!current || current.view_id !== intent.anchorViewId ||
    (current.extra?.database_id && current.extra.database_id !== intent.databaseId)) {
    throw Object.assign(new Error('The widget source is no longer in Folder'), { code: ERROR_CODE.RECORD_NOT_FOUND });
  }

  const above = isDatabaseContainer(current) && !isEmbeddedDatabaseViewWithoutChildren(current)
    ? current
    : await loadParent(current, loadViewMeta);
  // `isDocumentBlock` tells where the dashboard is. A picked view has a place of its own.
  const isInDocument = isEmbeddedView(current) || (Boolean(deps.isDocumentBlock) && current.view_id === intent.owner);
  const parent = above && (isDatabaseContainer(above) || isInDocument)
    ? above
    : databasePageOf(current, above, intent.databaseId);

  assertCurrent();
  try {
    return await createDefaultDatabaseView({
      workspaceId, databaseDoc: deps.databaseDoc, databaseId: intent.databaseId,
      parentViewId: parent.view_id, sourceViewId: intent.sourceViewId,
      layout: intent.layout, name: intent.name ?? current.name,
      icon: intent.sourceViewId === current.view_id ? current.icon : null,
      embedded: isDatabaseContainer(parent) ? isEmbeddedView(parent) : isInDocument,
      dashboardOwner: intent.owner, recoveryKey: intent.recoveryKey, assertCurrent,
      activate: async (_viewId, ownedResponsesId) => {
        if (ownedResponsesId) await markDashboardOwnedView(deps, ownedResponsesId, intent.owner);
      },
    });
  } catch (error) {
    await discardRefusedCreation(error);
    throw error;
  }
}
