import { loadDatabaseMount } from '@/application/database-mount';
import {
  databaseRowView,
  type DatabaseRowDestination,
  isWritableDestination,
} from '@/application/database-row-destination';
import { rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import { AccessService } from '@/application/services/domains';
import { moveDatabaseRow } from '@/application/services/js-services/http/move-database-row-api';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import { waitForDrain } from '@/application/sync-outbox';
import { type LoadViewMeta, Types } from '@/application/types';
import { determineErrorType } from '@/application/utils/error-utils';
import { isCollabObjectPermissionForTarget } from '@/components/app/layers/permissionProbe';
import { getCloudBaseURL } from '@/utils/cloud-base-url';

interface MoveSource {
  workspaceId: string;
  databaseId: string;
  viewId: string;
  rowId: string;
  loadViewMeta: LoadViewMeta;
}

async function canWriteDatabase(workspaceId: string, databaseId: string) {
  const permission = await AccessService.getObjectPermission(workspaceId, databaseId, Types.Database);

  return (
    isCollabObjectPermissionForTarget(permission, { collabObjectId: databaseId, collabType: Types.Database }) &&
    permission.can_read &&
    permission.can_write
  );
}

async function canMoveRows(workspaceId: string, loadViewMeta: LoadViewMeta, viewId: string, databaseId: string) {
  const mount = await loadDatabaseMount(workspaceId, viewId, loadViewMeta);

  if (!mount || mount.locked || !isWritableDestination(mount.display)) return false;
  const tab = await databaseRowView(workspaceId, mount.tab, { id: viewId, databaseId, name: mount.display.name });

  return tab?.view_id === viewId;
}

// A picker is bound to the login and server that opened it, even if the user
// switches accounts while a destination is being checked.
export class GridRowMove {
  private readonly session = captureTokenSession();
  private readonly server = getCloudBaseURL();

  isCurrent() {
    return isTokenSessionCurrent(this.session) && getCloudBaseURL() === this.server;
  }

  async submit(
    source: MoveSource,
    destination: DatabaseRowDestination,
    signal: AbortSignal,
    isRecording: (documentId: string) => boolean
  ) {
    const { workspaceId, databaseId, rowId, viewId } = source;
    const documentId = rowDocumentIdFromRowId(rowId);
    const ready = () => this.isCurrent() && !signal.aborted && navigator.onLine !== false && !isRecording(documentId);

    if (!documentId || databaseId === destination.databaseId || viewId === destination.id || !ready()) return 'failed';

    const drained = await waitForDrain([databaseId, rowId, documentId, destination.databaseId]);

    if (!drained || !ready()) return 'failed';
    const checks = await Promise.all([
      canMoveRows(workspaceId, source.loadViewMeta, viewId, databaseId),
      canMoveRows(workspaceId, source.loadViewMeta, destination.id, destination.databaseId),
      canWriteDatabase(workspaceId, databaseId),
      canWriteDatabase(workspaceId, destination.databaseId),
    ]);

    if (!checks.every(Boolean) || !ready()) return 'failed';

    try {
      // Only server membership deltas change the grids. A local delete would
      // trash the original document, which now belongs to the destination.
      const result = await moveDatabaseRow(workspaceId, source, destination, this.session, signal);

      return result.omitted_field_ids.length ? 'omitted' : 'moved';
    } catch (error) {
      // A lost response may follow a successful commit. Never replay a move.
      const { httpStatus } = determineErrorType(error);

      return httpStatus && httpStatus >= 400 && httpStatus < 500 && httpStatus !== 408 ? 'failed' : 'unconfirmed';
    }
  }
}
