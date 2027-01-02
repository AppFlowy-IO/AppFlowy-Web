import { getCachedMetadata, getCachedWorkspaceDatabaseCatalog } from '@/application/services/domains/view';
import { AccessLevel, type View } from '@/application/types';
import { isDatabaseContainer, isEmbeddedView } from '@/application/view-utils';

import type { MeetingDestination } from './meeting-settings';

export type NamedMeetingDestination = Exclude<MeetingDestination, { kind: 'privateSpace' }>;

// Only a failed lookup before any write can offer a restore and retry.
export class MeetingDestinationUnavailable extends Error {
  constructor(readonly destination: NamedMeetingDestination, readonly checkTrash = false) {
    super('Meeting destination is no longer available');
  }
}

export function findMeetingTrashItem(workspaceId: string, destination: NamedMeetingDestination, trash: View[]) {
  if (!destination.id) return;
  const items = trash.filter(
    (item) =>
      item.view_id?.trim() &&
      (!item.workspace_id || item.workspace_id === workspaceId) &&
      !item.is_locked &&
      (item.access_level === undefined || item.access_level >= AccessLevel.ReadAndWrite)
  );
  const exact = items.find((item) => item.view_id === destination.id);

  if (destination.kind === 'page') return exact;
  const { databaseId } = destination;

  if (!databaseId) return;
  if (exact) return exact.extra?.database_id === databaseId ? exact : undefined;

  // Trash lists only roots, without their child tabs. A saved tab can only
  // resolve to its database's own container, never a linked view or space.
  const containers = items.filter(
    (item) =>
      isDatabaseContainer(item) &&
      !isEmbeddedView(item) &&
      !item.is_space &&
      !item.extra.is_space &&
      !item.extra.dashboard_owner &&
      !item.extra.linked_dashboard_source &&
      item.extra.database_id === databaseId
  );

  if (!containers.length) return;
  const tab = getCachedMetadata(workspaceId, destination.id);
  const catalogTab = getCachedWorkspaceDatabaseCatalog(workspaceId)
    ?.find((db) => db.database_id === databaseId)
    ?.views.find((view) => view.view_id === destination.id);

  if (tab?.extra?.database_id && tab.extra.database_id !== databaseId) return;
  if (isDatabaseContainer(tab) || isEmbeddedView(tab) || catalogTab?.is_container || catalogTab?.embedded) return;
  const matches = containers.filter((item) => {
    if (tab?.parent_view_id && item.view_id !== tab.parent_view_id) return false;
    if (catalogTab?.parent_view_id && item.view_id !== catalogTab.parent_view_id) return false;
    if (item.children?.length) return item.children.some((child) => child.view_id === destination.id);
    return item.has_children !== false;
  });

  return matches.length === 1 ? matches[0] : undefined;
}
