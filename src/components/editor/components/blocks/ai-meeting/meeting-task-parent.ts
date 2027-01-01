import { isWritableDestination } from '@/application/integrations/meeting-filing';
import type { WorkspaceDatabaseWithViews } from '@/application/services/services.type';
import { SpacePermission, type View, ViewLayout } from '@/application/types';
import { canonicalizeUserUid } from '@/application/user-uid';
import { isDatabaseContainer, isEmbeddedView, isSpaceView } from '@/application/view-utils';
import { findAncestors } from '@/components/_shared/outline/utils';

import type { TaskTarget } from './meeting-task-publish';

export type MeetingTaskHome = {
  userUid?: string;
  outline?: View[];
  databaseId?: string;
  databaseViewId?: string;
  rowId?: string;
};

// A row ID is not a folder ID. Only follow the row editor's exact tab through
// its own unambiguous container, never a linked view or the active page behind a peek.
function rowParent(home: MeetingTaskHome, databases: WorkspaceDatabaseWithViews[]) {
  if (!home.databaseId || !home.databaseViewId) return;
  const matches = databases.filter((db) => db.database_id === home.databaseId);

  if (matches.length !== 1) return;
  const { views } = matches[0];
  const tabs = views.filter((view) => view.view_id === home.databaseViewId);
  const containers = views.filter((view) => view.is_container && !view.embedded && !view.dashboard_owner);

  if (tabs.length !== 1 || containers.length !== 1) return;
  const tab = tabs[0];
  const container = containers[0];

  if (tab.is_container || tab.embedded || tab.dashboard_owner || !container.view_id ||
    tab.parent_view_id !== container.view_id || tab.layout === ViewLayout.Dashboard ||
    tab.layout === ViewLayout.Chart || tab.layout === ViewLayout.Form || tab.layout === ViewLayout.Document) return;
  return container.parent_view_id;
}

/**
 * Prefill only the actual meeting location in a private space owned by the current user.
 * The fresh root and catalog are already loaded for the picker. An incomplete outline,
 * denied document or shared space always leaves the location for the reviewer to choose.
 */
export function suggestTaskParent(
  workspaceId: string,
  sourceId: string,
  home: MeetingTaskHome,
  root: View,
  databases: WorkspaceDatabaseWithViews[]
): TaskTarget[] {
  const owner = canonicalizeUserUid(home.userUid);

  if (!owner || !workspaceId || !sourceId || root.view_id !== workspaceId ||
    (root.workspace_id && root.workspace_id !== workspaceId)) return [];
  const row = !!(home.rowId || home.databaseId || home.databaseViewId);

  if (row && home.rowId !== sourceId) return [];
  const parentId = row ? rowParent(home, databases) : sourceId;

  if (!parentId || parentId === workspaceId) return [];
  const direct = row && root.children.find((item) => item.view_id === parentId);
  const path = direct ? [direct] : findAncestors(home.outline ?? [], parentId);

  if (!path?.length || (!row && path.length === 1)) return [];
  const spaces = root.children.filter((item) => item.view_id === path[0].view_id);

  if (spaces.length !== 1) return [];
  const space = spaces[0];

  if (!isSpaceView(space) || canonicalizeUserUid(space.created_by) !== owner ||
    (space.parent_view_id && space.parent_view_id !== workspaceId) ||
    (space.extra?.space_permission !== undefined && space.extra.space_permission !== SpacePermission.Private)) return [];

  const targets = [space, ...path.slice(1)];

  if (new Set(targets.map((view) => view.view_id)).size !== targets.length) return [];

  if (targets.some((view, index) =>
    !view.is_private || view.is_published || view.extra?.is_hidden_space || !isWritableDestination(view) ||
    (view.workspace_id && view.workspace_id !== workspaceId) || isDatabaseContainer(view) || isEmbeddedView(view) ||
    (index > 0 && (view.layout !== ViewLayout.Document || isSpaceView(view) ||
      view.parent_view_id !== targets[index - 1].view_id))
  )) return [];

  return targets.map((view) => ({ id: view.view_id, name: view.name }));
}
