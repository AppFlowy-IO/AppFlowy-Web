import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Tooltip from '@mui/material/Tooltip';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';

import {
  removeRowsFromDatabase,
  restoreSoftDeletedRowsInDatabase,
} from '@/application/database-yjs/dispatch/row-lifecycle';
import { runDatabaseAction } from '@/application/database-yjs/history';
import { readDeletedFlags } from '@/application/database-yjs/row-order-visibility';
import { getRowDocumentSourceFromView } from '@/application/row-document/lifecycle';
import { getCurrentOutboxSessionGeneration } from '@/application/sync-outbox';
import { AccessLevel, Role, View, YDatabase, YjsEditorKey, YSharedRoot } from '@/application/types';
import { isPermissionDeniedError, isRecordNotFoundError } from '@/application/utils/error-utils';
import { throwIfAborted } from '@/application/utils/shared-request';
import { getDashboardOwner } from '@/application/view-utils';
import { ReactComponent as TrashIcon } from '@/assets/icons/delete.svg';
import { ReactComponent as RestoreIcon } from '@/assets/icons/restore.svg';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { NormalModal } from '@/components/_shared/modal';
import { notify } from '@/components/_shared/notify';
import TableSkeleton from '@/components/_shared/skeleton/TableSkeleton';
import {
  useAppOperations,
  useAppTrash,
  useCurrentWorkspaceId,
  useScheduleDeferredCleanup,
  useUserWorkspaceInfo,
} from '@/components/app/app.hooks';
import { Log } from '@/utils/log';

type DeleteTarget = { scope: 'page'; viewId: string; name: string } | { scope: 'all'; viewIds: ReadonlySet<string> };

function TrashTimestamp({ value }: { value: string | number }) {
  const { i18n } = useTranslation();
  const date = new Date(value);

  if (value === null || value === undefined || Number.isNaN(date.getTime())) return null;

  return (
    <time dateTime={date.toISOString()}>
      {date.toLocaleString(i18n?.resolvedLanguage || i18n?.language, { dateStyle: 'medium', timeStyle: 'short' })}
    </time>
  );
}

function WorkspaceTrash() {
  const { t } = useTranslation();

  const currentWorkspaceId = useCurrentWorkspaceId();
  const { trashList, loadTrash } = useAppTrash();
  const workspace = useUserWorkspaceInfo()?.selectedWorkspace;
  const isOwner = workspace?.id === currentWorkspaceId && workspace?.role === Role.Owner;
  const canManage = useCallback((view: View) => isOwner || view.access_level === AccessLevel.FullAccess, [isOwner]);
  // Bulk actions address the whole list and change row documents before the server responds.
  const canManageAll = Boolean(trashList?.length && trashList.every(canManage));
  const [pendingDelete, setPendingDelete] = useState<DeleteTarget>();
  const isDeletingAll = pendingDelete?.scope === 'all';
  const deleteView = pendingDelete?.scope === 'page'
    ? trashList?.find((view) => view.view_id === pendingDelete.viewId)
    : undefined;
  const canConfirmDelete = isDeletingAll
    ? canManageAll && trashList?.length === pendingDelete.viewIds.size &&
      trashList.every((view) => pendingDelete.viewIds.has(view.view_id))
    : Boolean(deleteView && canManage(deleteView));
  const latestTrash = useLatest({ trashList, canManage });

  // The views of a dashboard's widgets are in no list of pages. A deleted dashboard stands for them here, as far as
  // this person can restore and delete them. A view that was deleted alone can only be restored here, so it is listed.
  const listedPages = trashList?.filter((view) => {
    const dashboardId = getDashboardOwner(view);

    return !dashboardId || !canManage(view) || !trashList.some((page) => page.view_id === dashboardId);
  });
  const getPageWithHiddenViews = useCallback((viewId: string) => {
    const { trashList, canManage } = latestTrash.current;
    const pageIds = new Set([viewId]);

    // The view of a widget can be a dashboard, too.
    for (const pageId of pageIds) {
      trashList?.forEach((view) => {
        if (getDashboardOwner(view) === pageId && canManage(view)) pageIds.add(view.view_id);
      });
    }

    return pageIds;
  }, [latestTrash]);

  // The deletion that runs now. It can be cancelled while it still reads and has not changed anything.
  const [deletion, setDeletion] = useState<{ reading?: AbortController }>();
  const isDeletionFinal = Boolean(deletion && !deletion.reading);

  // Discard invalid intent so a later refresh cannot reopen a destructive dialog.
  // A confirmed deletion goes on, although the list can change meanwhile.
  if (pendingDelete && !canConfirmDelete && !deletion) setPendingDelete(undefined);

  const { deleteTrash, restorePage, loadView, bindViewSync } = useAppOperations();
  const scheduleDeferredCleanup = useScheduleDeferredCleanup();
  const [restoring, setRestoring] = useState<string | null>(null);

  const applyRowTrashAction = useCallback(
    async (
      viewId: string | undefined,
      mutate: (sharedRoot: YSharedRoot, database: YDatabase, pageIdsByRow: Map<string, string>) => void,
      updateTrash?: (viewId?: string) => Promise<void>,
      canSkipDatabase?: (error: unknown) => boolean,
      signal?: AbortSignal
    ) => {
      const session = getCurrentOutboxSessionGeneration();
      // Row changes are queued for the workspace that is open now. After a switch the server would not get them.
      const assertSameSession = () => {
        if (getCurrentOutboxSessionGeneration() !== session) throw new Error('The workspace was switched or closed');
      };

      const databases = new Map<string, { viewId: string; pageIdsByRow: Map<string, string> }>();

      for (const view of trashList ?? []) {
        if (viewId && view.view_id !== viewId) continue;
        const source = getRowDocumentSourceFromView(view);

        if (!source) continue;
        const group = databases.get(source.database_id) ?? {
          viewId: source.database_view_id,
          pageIdsByRow: new Map<string, string>(),
        };

        group.pageIdsByRow.set(source.row_id, view.view_id);
        databases.set(source.database_id, group);
      }

      const retained: string[] = [];
      const changes: (() => void)[] = [];

      try {
        // Read every database before the first row changes, so that all rows stay as they are when one cannot be read.
        for (const [databaseId, group] of databases) {
          // The copy in this browser may be older than the last change of a row, and the view that
          // the row was deleted from may be gone. Only the database as it is now can tell.
          const doc = await loadView(group.viewId, false, false, {
            databaseId,
            databaseMetadataOnly: true,
            forceFetch: true,
            signal,
          }).catch((error) => {
            if (!canSkipDatabase?.(error)) throw error;
          });

          throwIfAborted(signal);
          if (!doc) continue;
          assertSameSession();
          const sharedRoot = doc.getMap(YjsEditorKey.data_section) as YSharedRoot;
          const database = sharedRoot.get(YjsEditorKey.database) as YDatabase | undefined;

          if (!database) throw new Error('Database not found for trashed row page');
          const binding = bindViewSync?.(doc, scheduleDeferredCleanup ? { retain: true } : undefined);

          if (binding) retained.push(binding.doc.guid);
          changes.push(() => {
            // Global Trash is outside the editor's undo/redo history.
            runDatabaseAction(doc, { type: 'database.global-trash-row-lifecycle', policy: 'skip' }, () => {
              mutate(sharedRoot, database, group.pageIdsByRow);
            });
          });
        }

        throwIfAborted(signal);
        if (changes.length > 0) assertSameSession();
        changes.forEach((change) => change());

        // A failed collab mutation leaves the Folder entry available for retry.
        await updateTrash?.(viewId);
      } finally {
        for (const id of retained) scheduleDeferredCleanup?.(id);
      }
    },
    [bindViewSync, loadView, scheduleDeferredCleanup, trashList]
  );

  const handleRestore = useCallback(
    async (viewId?: string) => {
      if (!currentWorkspaceId || restoring !== null) return;
      setRestoring(viewId ?? 'all');
      try {
        await applyRowTrashAction(
          viewId,
          (sharedRoot, database, pageIdsByRow) => {
            restoreSoftDeletedRowsInDatabase(sharedRoot, database, [...pageIdsByRow.keys()]);
          },
          async () => {
            const [, ...hiddenViewIds] = viewId ? getPageWithHiddenViews(viewId) : [];

            // One that cannot be restored is listed when its dashboard is back.
            await Promise.allSettled(hiddenViewIds.map((id) => restorePage?.(id)));
            await restorePage?.(viewId);
          }
        );
        await loadTrash?.(currentWorkspaceId, { ensureFreshAfterInFlight: true }).catch((error) => {
          Log.warn('[Trash] Failed to refresh after restoring a page', error);
        });
        // eslint-disable-next-line
      } catch (e: any) {
        notify.error(`Failed to restore page: ${e.message}`);
      } finally {
        setRestoring(null);
      }
    },
    [restorePage, loadTrash, currentWorkspaceId, applyRowTrashAction, getPageWithHiddenViews, restoring]
  );

  const handleDelete = useCallback(
    async (target: DeleteTarget) => {
      if (!currentWorkspaceId) return;
      const reading = new AbortController();
      const viewId = target.scope === 'page' ? target.viewId : undefined;
      const confirmedIds = target.scope === 'page' ? getPageWithHiddenViews(target.viewId) : target.viewIds;

      // While we read, others can add pages to Trash, take confirmed ones out of it or withdraw the access.
      const getPages = () => {
        const { trashList, canManage } = latestTrash.current;
        const pages = trashList?.filter((view) => confirmedIds.has(view.view_id)) ?? [];

        if (!pages.every(canManage)) throw new Error(t('userError.PERMISSION_REQUIRED'));
        return pages;
      };

      setDeletion({ reading });
      try {
        // A row can be back in its database while its page is still here, after an Undo whose
        // request failed for example. Such a page leaves the Trash, because the row is in use.
        const livePageIds = new Set<string>();

        await applyRowTrashAction(
          viewId,
          (sharedRoot, database, pageIdsByRow) => {
            const pageIds = new Set(getPages().map((page) => page.view_id));
            const deletedFlags = readDeletedFlags(database, [...pageIdsByRow.keys()]);
            const deletedRowIds: string[] = [];

            pageIdsByRow.forEach((pageId, rowId) => {
              if (deletedFlags.get(rowId) === false) livePageIds.add(pageId);
              else if (pageIds.has(pageId)) deletedRowIds.push(rowId);
            });
            removeRowsFromDatabase(sharedRoot, database, deletedRowIds);
          },
          async () => {
            const pages = getPages();
            const deletedRowPageIds: string[] = [];
            const otherPageIds: string[] = [];

            for (const page of pages) {
              if (livePageIds.has(page.view_id)) continue;
              (getRowDocumentSourceFromView(page) ? deletedRowPageIds : otherPageIds).push(page.view_id);
            }

            // The access to the page of a row ends with its database, so the pages of rows go first.
            const steps = [deletedRowPageIds, otherPageIds].filter((ids) => ids.length > 0);

            // The rows have changed. Without flushSync, a click on Cancel could still arrive before the next redraw.
            flushSync(() => setDeletion({}));
            for (const page of pages) if (livePageIds.has(page.view_id)) await restorePage?.(page.view_id);
            if (steps.length > 0) await deleteTrash?.(...steps);
          },
          // Without its database a page has no row to delete. The server decides about the page.
          (error) => isPermissionDeniedError(error) || isRecordNotFoundError(error),
          reading.signal
        );
        if (livePageIds.size > 0) notify.default(t('trash.keptRowsInUse'));
        setPendingDelete((current) => current === target ? undefined : current);
        // eslint-disable-next-line
      } catch (e: any) {
        if (!reading.signal.aborted) notify.error(`Failed to delete page: ${e.message}`);
      } finally {
        // Closing the dialog has already ended a cancelled deletion, and another one may run by now.
        if (!reading.signal.aborted) {
          setDeletion(undefined);
          // A deletion that failed can have deleted some of the pages.
          void loadTrash?.(currentWorkspaceId, { ensureFreshAfterInFlight: true }).catch((error) => {
            Log.warn('[Trash] Failed to refresh after permanently deleting a page', error);
          });
        }
      }
    },
    [deleteTrash, restorePage, loadTrash, currentWorkspaceId, applyRowTrashAction, getPageWithHiddenViews, latestTrash, t]
  );

  useEffect(() => {
    void (async () => {
      if (!currentWorkspaceId) return;
      try {
        await loadTrash?.(currentWorkspaceId);
      } catch (e) {
        notify.error('Failed to load trash');
      }
    })();
  }, [loadTrash, currentWorkspaceId]);

  const columns = useMemo(() => {
    return [
      { id: 'name', label: t('trash.pageHeader.fileName'), minWidth: 170 },
      { id: 'last_edited_time', label: t('trash.pageHeader.lastModified'), minWidth: 170 },
      { id: 'created_at', label: t('trash.pageHeader.created'), minWidth: 170 },
      { id: 'actions', label: '', minWidth: 170 },
    ];
  }, [t]);

  const renderCell = useCallback(
    (column: (typeof columns)[0], row: View) => {
      // eslint-disable-next-line
      // @ts-ignore
      const value = row[column.id];
      let content = null;

      if (column.id === 'actions') {
        content = (
          <div className={'flex gap-2'}>
            <Tooltip title={t('trash.restore')}>
              <span>
                <IconButton
                  data-testid='trash-restore-button'
                  aria-label={t('trash.restore')}
                  loading={restoring === row.view_id}
                  disabled={restoring !== null || !canManage(row)}
                  size={'small'}
                  onClick={() => {
                    void handleRestore(row.view_id);
                  }}
                >
                  <RestoreIcon />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title={t('button.delete')}>
              <span>
                <IconButton
                  data-testid='trash-delete-button'
                  aria-label={t('button.delete')}
                  disabled={restoring !== null || !canManage(row)}
                  size={'small'}
                  onClick={() => setPendingDelete({ scope: 'page', viewId: row.view_id, name: row.name })}
                  className={'hover:text-function-error'}
                >
                  <TrashIcon />
                </IconButton>
              </span>
            </Tooltip>
          </div>
        );
      } else if (column.id === 'created_at' || column.id === 'last_edited_time') {
        content = (
          <div className={'min-w-[170px] truncate'}>
            <TrashTimestamp value={value} />
          </div>
        );
      } else {
        content = (
          <div className={'max-w-[250px] flex-1 truncate'}>
            <Tooltip title={value}>
              <span>{value || t('menuAppHeader.defaultNewPageName')}</span>
            </Tooltip>
          </div>
        );
      }

      return (
        <TableCell key={column.id} align={'left'} className={'overflow-hidden font-medium'}>
          {content}
        </TableCell>
      );
    },
    [canManage, handleRestore, restoring, t]
  );

  return (
    <div
      style={{
        height: 'calc(100vh - 48px)',
      }}
      className={'flex h-full w-full flex-1 flex-col items-center'}
    >
      <div className={'flex h-full w-[964px] min-w-0 max-w-full flex-col gap-4 px-6 py-10'}>
        <div className={'flex items-center justify-between px-4'}>
          <span className={'text-xl font-medium text-text-primary'}>{t('trash.text')}</span>
          {trashList?.length ? (
            <div className={'flex gap-2'}>
              <Button
                size={'small'}
                loading={restoring === 'all'}
                disabled={restoring !== null || !canManageAll}
                onClick={() => handleRestore()}
                startIcon={<RestoreIcon />}
                color={'inherit'}
              >
                {t('trash.restoreAll')}
              </Button>
              <Button
                size={'small'}
                className={'hover:text-function-error'}
                disabled={restoring !== null || !canManageAll}
                onClick={() => setPendingDelete({ scope: 'all', viewIds: new Set(trashList.map((view) => view.view_id)) })}
                startIcon={<TrashIcon />}
                color={'inherit'}
              >
                {t('trash.deleteAll')}
              </Button>
            </div>
          ) : null}
        </div>
        <div className={'flex w-full flex-1 flex-col gap-2 overflow-hidden'}>
          {!listedPages ? (
            <TableSkeleton rows={8} columns={4} />
          ) : (
            <TableContainer data-testid='trash-table' className={'appflowy-scroller'} sx={{ maxHeight: '100%' }}>
              <Table stickyHeader aria-label='sticky table'>
                <TableHead>
                  <TableRow>
                    {columns.map((column) => (
                      <TableCell
                        className={'font-medium text-text-secondary'}
                        key={column.id}
                        align={'left'}
                        style={{ minWidth: column.minWidth }}
                      >
                        {column.label}
                      </TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {listedPages.map((row) => {
                    return (
                      <TableRow
                        data-testid='trash-table-row'
                        hover
                        role='checkbox'
                        tabIndex={-1}
                        key={row.view_id}
                        className={'max-h-[54px] overflow-hidden'}
                      >
                        {columns.map((column) => {
                          return renderCell(column, row);
                        })}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </div>
      </div>

      <NormalModal
        keepMounted={false}
        okText={t('button.delete')}
        cancelText={t('button.cancel')}
        open={canConfirmDelete || Boolean(deletion)}
        danger={true}
        okLoading={Boolean(deletion)}
        closable={!isDeletionFinal}
        cancelButtonProps={{ disabled: isDeletionFinal }}
        onClose={() => {
          deletion?.reading?.abort();
          setDeletion(undefined);
          setPendingDelete(undefined);
        }}
        title={
          <div className={'flex w-full items-center text-left font-semibold'}>
            {isDeletingAll
              ? t('trash.confirmDeleteAll.title')
              : `${t('button.delete')}: ${pendingDelete?.name || t('menuAppHeader.defaultNewPageName')}`}
          </div>
        }
        onOk={() => {
          // A closing dialog can still receive a click during its exit transition.
          if (canConfirmDelete && !deletion && pendingDelete) void handleDelete(pendingDelete);
        }}
        PaperProps={{
          className: 'w-[420px] max-w-[70vw]',
        }}
      >
        <div className={'font-normal text-text-secondary'}>
          {isDeletingAll ? t('trash.confirmDeleteAll.caption') : t('trash.confirmDeleteTitle')}
        </div>
      </NormalModal>
    </div>
  );
}

/** The dialog and the running actions belong to one workspace. Another one starts with a fresh page. */
function TrashPage() {
  const currentWorkspaceId = useCurrentWorkspaceId();

  return <WorkspaceTrash key={currentWorkspaceId} />;
}

export default TrashPage;
