import * as Y from 'yjs';

import {
  isRowOrderTombstoned,
  restoreSoftDeletedRowsInDatabase,
} from '@/application/database-yjs/dispatch/row-lifecycle';
import { ensureRowDocumentView, rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import { AccessService } from '@/application/services/domains';
import { isTokenSessionCurrent } from '@/application/session/token';
import {
  AccessLevel,
  Types,
  ViewLayout,
  type YDatabase,
  YjsDatabaseKey,
  YjsEditorKey,
  type YSharedRoot,
} from '@/application/types';

import { getMeetingPage } from '../meeting-history';
import { moveMeetingRowToTrash } from '../meeting-row-trash';

jest.mock('../meeting-history', () => ({ getMeetingPage: jest.fn() }));
jest.mock('../meeting-settings', () => ({}));
jest.mock('@/application/services/domains/view', () => ({}));
jest.mock('@/utils/server-info', () => ({}));
jest.mock('@/utils/runtime-config', () => ({ getConfigValue: (_: string, fallback: string) => fallback }));
jest.mock('@/utils/cloud-base-url', () => ({ getCloudBaseURL: () => 'test-server' }));
jest.mock('@/application/db', () => ({ deleteCollabDB: jest.fn() }));
jest.mock('@/application/sync-outbox', () => ({ deleteOutboxByObjectId: jest.fn() }));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ userId: 'me', generation: 1 }),
  isTokenSessionCurrent: jest.fn(() => true),
}));
jest.mock('@/application/services/domains', () => ({ AccessService: { getObjectPermission: jest.fn() } }));
jest.mock('@/application/row-document/lifecycle', () => ({
  ...jest.requireActual('@/application/row-document/lifecycle'),
  ensureRowDocumentView: jest.fn(),
  syncRowDocumentViewName: jest.fn(),
}));

const rowId = '00000000-0000-4000-8000-000000000123';
const documentId = rowDocumentIdFromRowId(rowId);
const page = { viewId: 'tab', rowId, documentId, blockId: 'block' };
const permission = {
  object_id: 'db',
  collab_type: Types.Database,
  governing_view_id: 'tab',
  access_level: AccessLevel.ReadAndWrite,
  can_read: true,
  can_write: true,
  can_share: false,
  can_comment: true,
};

function fixture() {
  const doc = new Y.Doc({ guid: 'db' });
  const root = doc.getMap(YjsEditorKey.data_section) as YSharedRoot;
  const database = new Y.Map() as YDatabase;
  const views = new Y.Map();

  root.set(YjsEditorKey.database, database);
  database.set(YjsDatabaseKey.id, 'db');
  database.set(YjsDatabaseKey.views, views);
  for (const id of ['tab', 'inline']) {
    const view = new Y.Map();
    const orders = new Y.Array();

    orders.push([
      { id: rowId, height: 36 },
      { id: 'other', height: 36 },
    ]);
    view.set(YjsDatabaseKey.row_orders, orders);
    view.set(YjsDatabaseKey.is_inline, id === 'inline');
    views.set(id, view);
  }

  const operations = {
    loadViewMeta: jest
      .fn()
      .mockResolvedValue({
        view_id: 'tab',
        workspace_id: 'workspace',
        layout: ViewLayout.Grid,
        extra: { database_id: 'db' },
      }),
    loadView: jest.fn().mockResolvedValue(doc),
    bindViewSync: jest.fn().mockReturnValue({ doc }),
    deletePage: jest.fn().mockResolvedValue(undefined),
  };
  const options = {
    operations,
    workspaceId: 'workspace',
    userId: 'me',
    note: {
      meeting_id: 'meeting',
      title: 'Review',
      filing_label: 'Team',
      started_at_ms: 1,
      target: { view_id: 'tab', row_id: rowId, document_id: documentId, block_id: 'block' },
    },
    signal: new AbortController().signal,
    isRecording: () => false,
    scheduleDeferredCleanup: jest.fn(),
  };

  return { options, operations, root, database };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getMeetingPage).mockResolvedValue(page);
  jest.mocked(ensureRowDocumentView).mockResolvedValue(true);
  jest.mocked(AccessService.getObjectPermission).mockResolvedValue(permission);
  jest.mocked(isTokenSessionCurrent).mockReturnValue(true);
});

it('trashes only the row document and uses the same restorable row orders as Grid', async () => {
  const { options, operations, root, database } = fixture();

  await moveMeetingRowToTrash(options);
  expect(ensureRowDocumentView).toHaveBeenCalledWith('workspace', documentId, {
    database_id: 'db',
    database_view_id: 'tab',
    row_id: rowId,
  });
  expect(operations.deletePage).toHaveBeenCalledWith(documentId);
  expect(options.scheduleDeferredCleanup).toHaveBeenCalledWith('db');
  for (const view of ['tab', 'inline']) {
    expect(isRowOrderTombstoned(database, view, rowId)).toBe(true);
    expect(isRowOrderTombstoned(database, view, 'other')).toBe(false);
  }
  restoreSoftDeletedRowsInDatabase(root, database, [rowId]);
  expect(isRowOrderTombstoned(database, 'tab', rowId)).toBe(false);
});

it('never sends a standalone page, a stale destination or an active recording to trash', async () => {
  const { options, operations } = fixture();
  const standalone = { ...options.note, target: { ...options.note.target, row_id: undefined } };

  await expect(moveMeetingRowToTrash({ ...options, note: standalone })).rejects.toThrow();
  await expect(moveMeetingRowToTrash({ ...options, isRecording: () => true })).rejects.toThrow();
  jest.mocked(getMeetingPage).mockResolvedValue({ ...page, viewId: 'moved' });
  await expect(moveMeetingRowToTrash(options)).rejects.toThrow();
  expect(ensureRowDocumentView).not.toHaveBeenCalled();
  expect(operations.deletePage).not.toHaveBeenCalled();
});

it('fails closed for denied writes, missing row metadata and an account switch during a lookup', async () => {
  const { options, operations, database } = fixture();

  jest.mocked(AccessService.getObjectPermission).mockResolvedValueOnce({ ...permission, can_write: false });
  await expect(moveMeetingRowToTrash(options)).rejects.toThrow();
  expect(operations.loadView).not.toHaveBeenCalled();
  jest.mocked(ensureRowDocumentView).mockResolvedValueOnce(false);
  await expect(moveMeetingRowToTrash(options)).rejects.toThrow();
  jest.mocked(getMeetingPage).mockImplementationOnce(async () => {
    jest.mocked(isTokenSessionCurrent).mockReturnValue(false);
    return page;
  });
  await expect(moveMeetingRowToTrash(options)).rejects.toThrow();
  expect(ensureRowDocumentView).toHaveBeenCalledTimes(1);
  expect(operations.deletePage).not.toHaveBeenCalled();
  expect(isRowOrderTombstoned(database, 'tab', rowId)).toBe(false);
});

it('keeps the visible row and releases its sync lease if the server rejects trash', async () => {
  const { options, operations, database } = fixture();

  operations.deletePage.mockRejectedValue(new Error('denied'));
  await expect(moveMeetingRowToTrash(options)).rejects.toThrow('denied');
  expect(isRowOrderTombstoned(database, 'inline', rowId)).toBe(false);
  expect(options.scheduleDeferredCleanup).toHaveBeenCalledWith('db');
});
