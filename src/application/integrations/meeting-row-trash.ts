import { softDeleteRowsInDatabase } from '@/application/database-yjs/dispatch/row-lifecycle';
import { runDatabaseAction } from '@/application/database-yjs/history';
import { isDatabaseHistoryDocumentImmutable } from '@/application/database-yjs/immutable';
import { getInlineViewRowOrders, materializeVisibleRowOrders } from '@/application/database-yjs/row-order-visibility';
import {
  ensureRowDocumentView,
  rowDocumentIdFromRowId,
  syncRowDocumentViewName,
} from '@/application/row-document/lifecycle';
import { AccessService } from '@/application/services/domains';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import { Types, YjsDatabaseKey, YjsEditorKey, type YSharedRoot } from '@/application/types';
import { throwIfAborted } from '@/application/utils/shared-request';
import type { AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';
import { isCollabObjectPermissionForTarget } from '@/components/app/layers/permissionProbe';
import { getCloudBaseURL } from '@/utils/cloud-base-url';

import { meetingFilingView } from './meeting-filing';
import { getMeetingPage, type MeetingNote } from './meeting-history';

interface Options {
  operations: Pick<AppOperationsContextType, 'loadViewMeta' | 'loadView' | 'bindViewSync' | 'deletePage'>;
  workspaceId: string;
  userId: string;
  note: MeetingNote;
  signal: AbortSignal;
  isRecording: () => boolean;
  scheduleDeferredCleanup?: (objectId: string) => void;
}

// A meeting reference is never an instruction to delete a standalone page.
// Only a materialized database row may go through Grid's restorable trash path.
export async function moveMeetingRowToTrash({
  operations,
  workspaceId,
  userId,
  note,
  signal,
  isRecording,
  scheduleDeferredCleanup,
}: Options) {
  const { row_id: rowId, view_id: viewId, document_id: documentId, block_id: blockId } = note.target;
  const { bindViewSync, deletePage } = operations;

  if (
    !rowId ||
    !viewId ||
    !blockId ||
    !documentId ||
    documentId !== rowDocumentIdFromRowId(rowId) ||
    !bindViewSync ||
    !deletePage
  )
    throw new Error('Invalid meeting row');

  const account = captureTokenSession();
  const server = getCloudBaseURL();
  const assertCurrent = () => {
    throwIfAborted(signal);
    if (account.userId !== userId || !isTokenSessionCurrent(account) || getCloudBaseURL() !== server || isRecording())
      throw new Error('Meeting is no longer available for deletion');
  };

  assertCurrent();
  const view = await operations.loadViewMeta(viewId, undefined, { authoritative: true });
  const databaseId = view?.extra?.database_id;

  assertCurrent();
  if (
    !databaseId ||
    (await meetingFilingView(workspaceId, view, { kind: 'database', id: viewId, databaseId, name: '' }))?.view_id !==
      viewId
  )
    throw new Error('Meeting database changed');

  assertCurrent();
  const permission = await AccessService.getObjectPermission(workspaceId, databaseId, Types.Database);

  assertCurrent();
  if (
    !isCollabObjectPermissionForTarget(permission, { collabObjectId: databaseId, collabType: Types.Database }) ||
    !permission.can_read ||
    !permission.can_write
  )
    throw new Error('Meeting database is read-only');

  const doc = await operations.loadView(viewId, false, false, { signal, databaseId, preserveViewMetadata: true });
  const root = doc.getMap(YjsEditorKey.data_section) as YSharedRoot;
  const database = root.get(YjsEditorKey.database);
  const assertRow = () => {
    assertCurrent();
    if (isDatabaseHistoryDocumentImmutable(doc) || database?.get(YjsDatabaseKey.id) !== databaseId)
      throw new Error('Invalid meeting database');
    const orders = database.get(YjsDatabaseKey.views)?.get(viewId)?.get(YjsDatabaseKey.row_orders);
    const visible = materializeVisibleRowOrders(orders?.toArray(), getInlineViewRowOrders(database)?.toArray());

    if (!visible?.some((entry) => entry.id === rowId)) throw new Error('Meeting row is no longer available');
  };

  assertRow();
  const binding = bindViewSync(doc, scheduleDeferredCleanup ? { retain: true } : undefined);

  if (!binding) throw new Error('Cannot sync the meeting database');
  try {
    // Opening a note follows moves. A destructive command must match the row the user saw.
    const page = await getMeetingPage(workspaceId, note.meeting_id, signal);

    assertRow();
    if (page.documentId !== documentId || page.rowId !== rowId || page.viewId !== viewId || page.blockId !== blockId)
      throw new Error('Meeting target changed');

    const source = { database_id: databaseId, database_view_id: viewId, row_id: rowId };

    if (!(await ensureRowDocumentView(workspaceId, documentId, source))) throw new Error('Cannot prepare row trash');
    assertCurrent();
    if (note.title.trim()) await syncRowDocumentViewName(workspaceId, documentId, note.title.trim());
    assertRow();

    // Wait for the folder to accept the move. A refusal must leave every row visible.
    await deletePage(documentId);
    runDatabaseAction(doc, { type: 'database.global-trash-row-lifecycle', policy: 'skip' }, () => {
      softDeleteRowsInDatabase(root, database, [rowId]);
    });
  } finally {
    scheduleDeferredCleanup?.(binding.doc.guid);
  }
}
