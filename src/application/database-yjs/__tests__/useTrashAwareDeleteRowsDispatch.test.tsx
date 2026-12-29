import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import * as Y from 'yjs';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));

jest.mock('@/application/db', () => ({
  deleteCollabDB: jest.fn().mockResolvedValue(undefined),
  getCachedProviderDoc: jest.fn(),
  openCollabDB: jest.fn(),
}));

jest.mock('@/application/sync-outbox', () => ({
  deleteOutboxByObjectId: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/application/row-document/lifecycle', () => ({
  ensureRowDocumentView: jest.fn().mockResolvedValue(undefined),
  rowDocumentExists: jest.fn().mockResolvedValue(false),
  rowDocumentIdFromRowId: (rowId: string) => `document-${rowId}`,
  syncRowDocumentViewName: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/application/services/domains', () => ({
  PageService: {
    moveToTrash: jest.fn().mockResolvedValue(undefined),
    restore: jest.fn().mockResolvedValue(undefined),
  },
}));

import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { RowMetaKey } from '@/application/database-yjs/database.type';
import { useTrashAwareDeleteRowsDispatch } from '@/application/database-yjs/dispatch/row';
import {
  removeRowsFromDatabase,
  restoreSoftDeletedRowsInDatabase,
} from '@/application/database-yjs/dispatch/row-lifecycle';
import { getOrCreateDatabaseHistoryManager, runDatabaseAction } from '@/application/database-yjs/history';
import { getMetaIdMap } from '@/application/database-yjs/row_meta';
import { ensureRowDocumentView } from '@/application/row-document/lifecycle';
import { PageService } from '@/application/services/domains';
import { YDatabase, YDatabaseView, YDoc, YjsDatabaseKey, YjsEditorKey, YSharedRoot } from '@/application/types';

function createRowDocWithPage(rowId: string) {
  const rowDoc = new Y.Doc() as YDoc;
  const meta = new Y.Map<unknown>();

  meta.set(getMetaIdMap(rowId).get(RowMetaKey.IsDocumentEmpty) as string, false);
  rowDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.meta, meta);
  return rowDoc;
}

function createFixture(rowIds = ['row-1']) {
  const rowId = rowIds[0];
  const databaseDoc = new Y.Doc({ guid: 'database-guid' }) as YDoc;
  const sharedRoot = databaseDoc.getMap(YjsEditorKey.data_section);
  const database = new Y.Map() as YDatabase;
  const views = new Y.Map<YDatabaseView>();
  const view = new Y.Map() as YDatabaseView;
  const rowOrders = new Y.Array<{ id: string; height: number; is_deleted?: boolean }>();

  rowOrders.push(rowIds.map((id) => ({ id, height: 36 })));
  view.set(YjsDatabaseKey.row_orders, rowOrders);
  views.set('view-id', view);
  // Intentionally omit YjsDatabaseKey.id to exercise the legacy GUID fallback.
  database.set(YjsDatabaseKey.views, views);
  sharedRoot.set(YjsEditorKey.database, database);

  const contextValue: DatabaseContextState = {
    readOnly: false,
    databaseDoc,
    databasePageId: 'database-page-id',
    activeViewId: 'view-id',
    rowMap: Object.fromEntries(rowIds.map((id) => [id, createRowDocWithPage(id)])),
    workspaceId: 'workspace-id',
  };

  return { contextValue, database, databaseDoc, rowId, rowOrders, sharedRoot: sharedRoot as YSharedRoot };
}

describe('useTrashAwareDeleteRowsDispatch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('uses the database document GUID when the database id field is missing', async () => {
    const { contextValue, rowId, rowOrders } = createFixture();
    const { result } = renderHook(() => useTrashAwareDeleteRowsDispatch(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>
      ),
    });

    await act(async () => {
      await result.current([rowId]);
    });

    await waitFor(() => {
      expect(ensureRowDocumentView).toHaveBeenCalledWith('workspace-id', expect.any(String), {
        database_id: 'database-guid',
        database_view_id: 'view-id',
        row_id: rowId,
      });
    });
    expect(rowOrders.toJSON()).toEqual([{ id: rowId, height: 36, is_deleted: true }]);
  });

  it('names a tab of the database when the row is deleted in the widget of a dashboard', async () => {
    const { contextValue, database, rowId } = createFixture();
    const widgetView = new Y.Map() as YDatabaseView;

    widgetView.set(YjsDatabaseKey.dashboard_owner, 'dashboard-id');
    widgetView.set(YjsDatabaseKey.row_orders, new Y.Array());
    database.get(YjsDatabaseKey.views).set('widget-view-id', widgetView);
    const { result } = renderHook(() => useTrashAwareDeleteRowsDispatch(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <DatabaseContext.Provider
          value={{ ...contextValue, databasePageId: 'widget-view-id', activeViewId: 'widget-view-id' }}
        >
          {children}
        </DatabaseContext.Provider>
      ),
    });

    await act(async () => {
      await result.current([rowId]);
    });

    await waitFor(() =>
      expect(ensureRowDocumentView).toHaveBeenCalledWith(
        'workspace-id',
        expect.any(String),
        expect.objectContaining({ database_view_id: 'view-id', row_id: rowId })
      )
    );
  });

  describe('Undo and Redo', () => {
    const moveToTrash = jest.mocked(PageService.moveToTrash);
    const restore = jest.mocked(PageService.restore);
    const pageOf = (rowId: string) => getMetaIdMap(rowId).get(RowMetaKey.DocumentId) as string;
    const rowOf = (pageId?: string) => ['row-1', 'row-2', 'row-3'].find((rowId) => pageOf(rowId) === pageId);

    function setup(rowIds?: string[]) {
      const fixture = createFixture(rowIds);
      const history = getOrCreateDatabaseHistoryManager(fixture.databaseDoc);
      const requests: string[] = [];

      moveToTrash.mockImplementation(async (_, pageId) => void requests.push(`trash ${rowOf(pageId)}`));
      restore.mockImplementation(async (_, pageId) => void requests.push(`restore ${rowOf(pageId)}`));

      const { result } = renderHook(() => useTrashAwareDeleteRowsDispatch(), {
        wrapper: ({ children }: { children: ReactNode }) => (
          <DatabaseContext.Provider value={fixture.contextValue}>{children}</DatabaseContext.Provider>
        ),
      });

      return { ...fixture, history, requests, deleteRows: (ids: string[]) => act(() => result.current(ids)) };
    }

    /** Holds the answer of one request until the returned function is called. */
    function holdNext(request: typeof moveToTrash | typeof restore, requests: string[], name: string) {
      let answer!: (error?: Error) => void;

      request.mockImplementationOnce((_, pageId) => {
        requests.push(`${name} ${rowOf(pageId)}`);
        return new Promise<void>((resolve, reject) => {
          answer = (error) => (error ? reject(error) : resolve());
        });
      });
      return (error?: Error) => act(async () => answer(error));
    }

    /** Changes the rows as the Trash page does, outside the history. */
    function changeInTrash(databaseDoc: YDoc, change: () => void) {
      act(() => runDatabaseAction(databaseDoc, { type: 'database.global-trash-row-lifecycle', policy: 'skip' }, change));
    }

    const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

    it('takes the page out of Trash when Undo brings the row back, and moves it there again on Redo', async () => {
      const { deleteRows, history, requests, rowOrders } = setup();

      await deleteRows(['row-1']);
      await settle();
      expect(requests).toEqual(['trash row-1']);

      act(() => void history.undo());
      await settle();
      expect(rowOrders.toJSON()).toEqual([{ id: 'row-1', height: 36 }]);
      expect(requests).toEqual(['trash row-1', 'restore row-1']);
      expect(restore).toHaveBeenLastCalledWith('workspace-id', pageOf('row-1'));

      act(() => void history.redo());
      await settle();
      expect(requests.slice(2)).toEqual(['trash row-1']);
    });

    it('waits for the page to reach Trash before it takes it out again', async () => {
      const { deleteRows, history, requests } = setup();
      const reachTrash = holdNext(moveToTrash, requests, 'trash');

      await deleteRows(['row-1']);
      await settle();
      act(() => void history.undo());
      await settle();
      expect(requests).toEqual(['trash row-1']);

      await reachTrash();
      await settle();
      expect(requests).toEqual(['trash row-1', 'restore row-1']);
    });

    it('leaves the page in Trash when Redo follows before the page is out', async () => {
      const { deleteRows, history, requests } = setup();

      await deleteRows(['row-1']);
      await settle();
      const leaveTrash = holdNext(restore, requests, 'restore');

      act(() => void history.undo());
      await settle();
      act(() => void history.redo());
      await leaveTrash();
      await settle();
      expect(requests).toEqual(['trash row-1', 'restore row-1', 'trash row-1']);
    });

    it('does not move the pages that are still waiting when Undo comes first', async () => {
      const { deleteRows, history, requests } = setup(['row-1', 'row-2', 'row-3']);
      const reachTrash = holdNext(moveToTrash, requests, 'trash');

      await deleteRows(['row-1', 'row-2', 'row-3']);
      await settle();
      act(() => void history.undo());
      await reachTrash();
      await settle();
      expect(requests).toEqual(['trash row-1', 'restore row-1']);
    });

    it('takes out only the pages of the rows that Undo brings back', async () => {
      const { deleteRows, history, requests } = setup(['row-1', 'row-2', 'row-3']);

      await deleteRows(['row-1']);
      await deleteRows(['row-2', 'row-3']);
      await settle();
      requests.length = 0;

      act(() => void history.undo());
      await settle();
      expect(requests).toEqual(['restore row-2', 'restore row-3']);
    });

    it('sends nothing when Undo reverts another change of the database', async () => {
      const { database, databaseDoc, deleteRows, history, requests } = setup();

      await deleteRows(['row-1']);
      act(() => {
        runDatabaseAction(databaseDoc, { type: 'database.renameView' }, () => {
          database.get(YjsDatabaseKey.views).get('view-id').set(YjsDatabaseKey.name, 'Renamed');
        });
      });
      await settle();
      act(() => void history.undo());
      await settle();
      expect(requests).toEqual(['trash row-1']);
    });

    it('leaves the page alone when the row was deleted for good', async () => {
      const { database, databaseDoc, deleteRows, history, requests, sharedRoot } = setup(['row-1', 'row-2']);

      await deleteRows(['row-1']);
      await deleteRows(['row-2']);
      changeInTrash(databaseDoc, () => removeRowsFromDatabase(sharedRoot, database, ['row-1']));
      await settle();
      requests.length = 0;

      act(() => void history.undo());
      await settle();
      expect(requests).toEqual(['restore row-2']);
    });

    it('takes the page out when the row was deleted a second time before the page reached Trash', async () => {
      const { deleteRows, history, requests, rowOrders } = setup();
      const reachTrash = holdNext(moveToTrash, requests, 'trash');

      await deleteRows(['row-1']);
      await settle();
      act(() => void history.undo());
      await deleteRows(['row-1']);
      act(() => void history.undo());
      await reachTrash();
      await settle();
      expect(rowOrders.toJSON()).toEqual([{ id: 'row-1', height: 36 }]);
      expect(requests).toEqual(['trash row-1', 'restore row-1']);
    });

    it('takes the page out when the row was deleted a second time while the page waited to leave Trash', async () => {
      const { deleteRows, history, requests, rowOrders } = setup(['row-1', 'row-2']);

      await deleteRows(['row-1', 'row-2']);
      await settle();
      requests.length = 0;
      const leaveTrash = holdNext(restore, requests, 'restore');

      act(() => void history.undo());
      await deleteRows(['row-2']);
      act(() => void history.undo());
      await leaveTrash();
      await settle();
      expect(rowOrders.toJSON().some((row) => row.is_deleted)).toBe(false);
      expect(requests.filter((request) => request.endsWith('row-1'))).toEqual(['restore row-1']);
      expect(requests[requests.length - 1]).toBe('restore row-2');
    });

    it('does not move a waiting page whose row was deleted for good meanwhile', async () => {
      const { database, databaseDoc, deleteRows, requests, sharedRoot } = setup(['row-1', 'row-2']);
      const reachTrash = holdNext(moveToTrash, requests, 'trash');

      await deleteRows(['row-1', 'row-2']);
      await settle();
      changeInTrash(databaseDoc, () => removeRowsFromDatabase(sharedRoot, database, ['row-2']));
      await reachTrash();
      await settle();
      expect(requests).toEqual(['trash row-1']);
    });

    it('leaves a row that was restored in Trash alone, and moves its page again with the next deletion', async () => {
      const { database, databaseDoc, deleteRows, history, requests, sharedRoot } = setup();

      await deleteRows(['row-1']);
      await settle();
      changeInTrash(databaseDoc, () => restoreSoftDeletedRowsInDatabase(sharedRoot, database, ['row-1']));
      await settle();
      expect(requests).toEqual(['trash row-1']);

      await deleteRows(['row-1']);
      await settle();
      act(() => void history.undo());
      await settle();
      // One request each, although the row was deleted twice.
      expect(requests).toEqual(['trash row-1', 'trash row-1', 'restore row-1']);
    });

    it('moves the page of another row while a request has no answer', async () => {
      const { deleteRows, requests } = setup(['row-1', 'row-2']);

      holdNext(moveToTrash, requests, 'trash');
      await deleteRows(['row-1']);
      await deleteRows(['row-2']);
      await settle();
      expect(requests).toEqual(['trash row-1', 'trash row-2']);
    });

    it.each(['trash', 'restore'])('goes on after a failed %s request', async (failing) => {
      const { deleteRows, history, requests } = setup(['row-1', 'row-2']);
      const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);

      if (failing === 'trash') moveToTrash.mockRejectedValueOnce(new Error('offline'));
      else restore.mockRejectedValueOnce(new Error('offline'));

      await deleteRows(['row-1', 'row-2']);
      await settle();
      act(() => void history.undo());
      await settle();
      expect(requests).toEqual(
        failing === 'trash'
          ? // The request may have arrived although its answer did not.
            ['trash row-2', 'restore row-1', 'restore row-2']
          : ['trash row-1', 'trash row-2', 'restore row-2']
      );

      act(() => void history.redo());
      await settle();
      expect(requests.slice(3)).toEqual(['trash row-1', 'trash row-2']);
      error.mockRestore();
    });
  });
});
