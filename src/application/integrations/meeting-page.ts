import { loadDatabaseMount } from '@/application/database-mount';
import { ViewMetadataError } from '@/application/errors/view-metadata-error';
import { AccessLevel, SpacePermission, type View } from '@/application/types';
import { canonicalizeUserUid } from '@/application/user-uid';
import {
  determineErrorType,
  ErrorType,
  isPermissionDeniedError,
  isRecordNotFoundError,
} from '@/application/utils/error-utils';
import { throwIfAborted } from '@/application/utils/shared-request';
import { AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';

import { MeetingDestinationUnavailable, type NamedMeetingDestination } from './meeting-destination-trash';
import { loadMeetingDestination, meetingFilingView, sameMeetingDestination } from './meeting-filing';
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

async function loadFilingView(
  operations: AppOperationsContextType,
  workspaceId: string,
  destination: NamedMeetingDestination,
  signal: AbortSignal
) {
  let metadata: View | null | undefined;

  try {
    if (destination.kind === 'database') {
      // Legacy destinations can name a container, so include its child tabs.
      const mount = await loadDatabaseMount(workspaceId, destination.id, operations.loadViewMeta, true);

      if (mount?.locked) throw new MeetingDestinationUnavailable(destination);
      metadata = mount?.tab;
    } else {
      metadata = await operations.loadViewMeta(destination.id, undefined, { authoritative: true });
    }
  } catch (error) {
    throwIfAborted(signal);
    // A tab whose parent was trashed can return 403. Only a separate,
    // matching Trash entry can establish that the user can restore it.
    if (
      error instanceof ViewMetadataError ||
      isRecordNotFoundError(error) ||
      determineErrorType(error).type === ErrorType.Gone ||
      (destination.kind === 'database' && isPermissionDeniedError(error))
    ) {
      throw new MeetingDestinationUnavailable(destination, true);
    }

    throw error;
  }

  throwIfAborted(signal);
  if (!metadata || metadata.deleted_at) throw new MeetingDestinationUnavailable(destination, true);
  const view = await meetingFilingView(workspaceId, metadata, destination);

  throwIfAborted(signal);
  if (!view) throw new MeetingDestinationUnavailable(destination);
  return view;
}

export async function fileCalendarMeeting(
  operations: AppOperationsContextType,
  event: MeetingSource,
  creatorUid: string | null | undefined,
  page: ReturnType<typeof calendarMeetingPage>,
  spaceName: string,
  signal: AbortSignal,
  beforeCreate?: () => void,
  refreshCoordination?: () => Promise<void>,
  afterRestore?: NamedMeetingDestination
): Promise<{ viewId: string; documentId: string; rowId?: string }> {
  const destination = await loadMeetingDestination(event, signal, !afterRestore);

  // A restore must never provision or file into a different destination.
  if (afterRestore && !sameMeetingDestination(afterRestore, destination)) {
    throw new MeetingDestinationUnavailable(afterRestore);
  }

  if (destination.kind === 'privateSpace') {
    const privateSpaceId = await ownedPrivateSpace(operations, event.workspaceId, creatorUid);

    throwIfAborted(signal);
    await refreshCoordination?.();
    // Even when the lookup found no usable parent, a mandatory filing rule
    // may have been added while the workspace was loading.
    if (!sameMeetingDestination(destination, await loadMeetingDestination(event, signal))) {
      throw new Error('Meeting destination changed');
    }

    throwIfAborted(signal);
    const created = await createCalendarMeetingPage(operations, privateSpaceId, page, spaceName, beforeCreate);

    return { viewId: created.view_id, documentId: created.view_id };
  }

  const view = await loadFilingView(operations, event.workspaceId, destination, signal);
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
      creatorUid,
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
  if (createRow) return createRow(beforeCreate);

  if (!operations.addPage) throw new Error('Meeting page creation is unavailable');
  beforeCreate?.();
  const created = await operations.addPage(view.view_id, page);

  return { viewId: created.view_id, documentId: created.view_id };
}
