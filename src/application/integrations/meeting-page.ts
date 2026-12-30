import { AccessLevel, SpacePermission } from '@/application/types';
import { canonicalizeUserUid } from '@/application/user-uid';
import { throwIfAborted } from '@/application/utils/shared-request';
import { AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';

import { loadMeetingDestination, meetingFilingView, sameMeetingDestination } from './meeting-filing';
import { loadMeetingMount } from './meeting-mount';
import {
  type MeetingSource,
  calendarAttendees,
  calendarMeetingPage,
  createCalendarMeetingPage,
} from './meeting-page-payload';

export { calendarMeetingPage, createCalendarMeetingPage };

async function ownedPrivateSpace(
  operations: AppOperationsContextType,
  workspaceId: string,
  creatorUid: string | null | undefined
) {
  const owner = canonicalizeUserUid(creatorUid);

  if (!owner || !operations.addPage) return;
  // Shared private spaces also appear in the outline. Refresh the root so a
  // space made public since the reminder appeared cannot receive the note.
  const root = await operations.loadViewMeta(workspaceId, undefined, { authoritative: true });

  if (root?.view_id !== workspaceId) throw new Error('Meeting workspace changed');
  return root.children.find(
    (view) =>
      view.is_private === true &&
      (view.is_space ?? view.extra?.is_space) === true &&
      (view.extra?.space_permission === undefined || view.extra.space_permission === SpacePermission.Private) &&
      !view.is_published &&
      !view.is_locked &&
      (!view.workspace_id || view.workspace_id === workspaceId) &&
      (view.access_level === undefined || view.access_level >= AccessLevel.ReadAndWrite) &&
      canonicalizeUserUid(view.created_by) === owner
  )?.view_id;
}

export async function fileCalendarMeeting(
  operations: AppOperationsContextType,
  event: MeetingSource,
  creatorUid: string | null | undefined,
  page: ReturnType<typeof calendarMeetingPage>,
  spaceName: string,
  signal: AbortSignal,
  beforeCreate?: () => void,
  refreshCoordination?: () => Promise<void>
): Promise<{ viewId: string; documentId: string; rowId?: string }> {
  const destination = await loadMeetingDestination(event, signal, true);

  if (destination.kind === 'privateSpace') {
    const privateSpaceId = await ownedPrivateSpace(operations, event.workspaceId, creatorUid);

    throwIfAborted(signal);
    await refreshCoordination?.();
    // Even when the lookup found no usable parent, a mandatory filing rule
    // may have been added while the workspace was loading.
    if (
      creatorUid &&
      operations.addPage &&
      !sameMeetingDestination(destination, await loadMeetingDestination(event, signal))
    ) {
      throw new Error('Meeting destination changed');
    }

    throwIfAborted(signal);
    const created = await createCalendarMeetingPage(operations, privateSpaceId, page, spaceName, beforeCreate);

    return { viewId: created.view_id, documentId: created.view_id };
  }

  let metadata;

  if (destination.kind === 'database') {
    // Legacy destinations can name a container, so include its child tabs.
    const mount = await loadMeetingMount(event.workspaceId, destination.id, operations.loadViewMeta, true);

    metadata = mount && !mount.locked ? mount.tab : null;
  } else {
    metadata = await operations.loadViewMeta(destination.id, undefined, { authoritative: true });
  }

  throwIfAborted(signal);
  const view = await meetingFilingView(event.workspaceId, metadata, destination);

  throwIfAborted(signal);
  if (!view) {
    throw new Error('Meeting destination is no longer available');
  }

  let createRow;

  if (destination.kind === 'database') {
    const { prepareMeetingRow } = await import('./meeting-row');
    // The open Grid owns its template and dispatch. A mandatory destination
    // in another database must keep its own filing and permission checks.
    const grid = 'grid' in event ? event.grid : undefined;

    createRow = await prepareMeetingRow(
      operations,
      event.workspaceId,
      view,
      destination.databaseId,
      page,
      calendarAttendees(event),
      signal,
      grid && sameMeetingDestination(destination, grid) ? grid.createFromTemplate : undefined
    );
  }

  // Access checks and loading the database can take time. Recheck workspace
  // policy and personal filing rules before writing attendees into a shared location.
  await refreshCoordination?.();
  if (!sameMeetingDestination(destination, await loadMeetingDestination(event, signal))) {
    throw new Error('Meeting destination changed');
  }

  throwIfAborted(signal);
  if (createRow) {
    beforeCreate?.();
    return createRow();
  }

  if (!operations.addPage) throw new Error('Meeting page creation is unavailable');
  beforeCreate?.();
  const created = await operations.addPage(view.view_id, page);

  return { viewId: created.view_id, documentId: created.view_id };
}
