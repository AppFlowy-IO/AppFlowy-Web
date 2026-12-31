import { memo, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { hasRowConditionData } from '@/application/database-yjs/condition-value-cache';
import {
  type DatabaseContextState,
  useDatabase,
  useDatabaseContext,
  useRowPassState,
} from '@/application/database-yjs/context';
import { softDeleteRowsInDatabase } from '@/application/database-yjs/dispatch/row-lifecycle';
import { runDatabaseAction } from '@/application/database-yjs/history';
import { useBackgroundRowDocLoader } from '@/application/database-yjs/hooks/useBackgroundRowDocLoader';
import { isDatabaseHistoryDocumentImmutable } from '@/application/database-yjs/immutable';
import { usePublishRowOrders } from '@/application/database-yjs/row-orders-store';
import { loadMeetingMount } from '@/application/integrations/meeting-mount';
import {
  ensureRowDocumentView,
  rowDocumentIdFromRowId,
  syncRowDocumentViewName,
} from '@/application/row-document/lifecycle';
import { AccessService } from '@/application/services/domains';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';
import {
  Types,
  YDatabase,
  YDoc,
  YjsDatabaseKey as Key,
  YjsEditorKey,
  YSharedRoot,
} from '@/application/types';
import { isDatabaseContainer } from '@/application/view-utils';
import {
  useAppOperations,
  useEventEmitterOptional,
  useLoadDatabaseRelations,
  useLoadViews,
  useScheduleDeferredCleanup,
} from '@/components/app/app.hooks';
import { ViewPermissionPendingContext } from '@/components/app/contexts/AppNavigationContext';
import { onMeetingFocus } from '@/components/app/hooks/meeting-focus';
import { isCollabObjectPermissionForTarget } from '@/components/app/layers/permissionProbe';
import { useViewActionPermissions } from '@/components/app/view-actions/useViewActionPermissions';
import { Database } from '@/components/database';
import { useMentionableUsersWithAutoFetch } from '@/components/database/components/cell/person/useMentionableUsers';
import { useDelayedFlag, useWidgetViewSnapshot } from '@/components/database/dashboard/hooks/useWidgetViewSnapshot';
import { RowPeekHostContext } from '@/components/database/row-peek/RowPeekGuards';
import { MeetingRecorderContext } from '@/components/editor/components/blocks/ai-meeting/MeetingRecorderContext';
import { useDocumentLoader } from '@/components/editor/components/blocks/database/hooks/useDocumentLoader';
import { resolveEmbeddedDatabaseCollabId } from '@/components/editor/components/blocks/database/hooks/useEmbeddedDatabasePermissions';
import { getPlatform } from '@/utils/platform';

import { startMeetingRequest } from './meeting-request';
import {
  matchingRow,
  meetingRowReader,
  type MeetingRecord,
  type MeetingSource,
  visibleRows,
} from './meeting-source-rows';
import { MeetingSourceContext } from './MeetingDatabaseLocation';

export interface SourceSnapshot extends Pick<MeetingSource, 'name' | 'display'> {
  rows: MeetingRecord[];
  targetRowId?: string;
  loading: boolean;
  failed: boolean;
  lockPending?: boolean;
  downloadFailed?: boolean;
  peek?: (row: MeetingRecord, retainPeek?: () => () => void) => Promise<void>;
  trash?: (row: MeetingRecord) => Promise<void>;
}

interface Props extends MeetingSource {
  id: string;
  workspaceId: string;
  locked?: boolean;
  included: boolean;
  onDemand: boolean;
  targetRowId?: string;
  publish: (id: string, snapshot?: SourceSnapshot) => void;
  retain: (source: Pick<Props, 'workspaceId' | 'databaseId' | 'viewId'>) => () => void;
}

const noop = () => undefined;

type Capabilities = { canWrite: boolean; canComment: boolean; canShare: boolean };
type PermissionCheck = 'pending' | 'retrying' | undefined;

export function SourceFailure({ id, publish, pending = false }: Pick<Props, 'id' | 'publish'> & { pending?: boolean }) {
  useLayoutEffect(() => {
    publish(id, { name: '', rows: [], loading: pending, failed: !pending });
    return () => publish(id);
  }, [id, publish, pending]);
  return null;
}

// A synced link is a route hint, never a read grant. Check it before the
// document loader can serve even a previously cached collaboration.
export const MeetingSourceHost = memo(function MeetingSourceHost(props: Props) {
  const eventEmitter = useEventEmitterOptional();
  const { canRead, canWrite, canComment, canShare, hasLoadedViewActionPermissions, retryPermission } =
    useViewActionPermissions(
      null,
      true,
      props.viewId,
      { collabObjectId: props.databaseId, collabType: Types.Database },
      { eventEmitter }
    );

  const [granted, setGranted] = useState<Capabilities>();
  const checking = retryPermission ? 'retrying' : !hasLoadedViewActionPermissions ? 'pending' : undefined;
  const retryDelay = useRef(1000);

  useLayoutEffect(() => {
    if (checking) return;
    retryDelay.current = 1000;
    setGranted(canRead ? { canWrite, canComment, canShare } : undefined);
  }, [checking, canRead, canWrite, canComment, canShare]);

  // Retry in place. Remounting a failed host would also tear down its draft.
  useEffect(() => {
    if (!retryPermission) return;
    const stopFocus = onMeetingFocus(retryPermission);
    const timer = setTimeout(() => {
      retryDelay.current = Math.min(60_000, retryDelay.current * 2);
      retryPermission();
    }, retryDelay.current);

    return () => {
      stopFocus();
      clearTimeout(timer);
    };
  }, [retryPermission]);

  // While hidden, keep the same editor type. Switching a writable title to
  // its read-only heading during a probe would discard any unsaved input.
  const capabilities = checking ? granted : canRead ? { canWrite, canComment, canShare } : undefined;

  if (!capabilities) return <SourceFailure {...props} pending={!hasLoadedViewActionPermissions} />;
  return <GrantedSource {...props} checking={checking} {...capabilities} />;
});

function GrantedSource(props: Props & Capabilities & { checking: PermissionCheck }) {
  const { workspaceId, databaseId, viewId, canWrite, canComment, canShare, checking, retain } = props;
  const retainPeek = useCallback(
    () => retain({ workspaceId, databaseId, viewId }),
    [retain, workspaceId, databaseId, viewId]
  );
  const operations = useAppOperations();
  const { loadView, bindViewSync, loadViewMeta, toView, uploadFile } = operations;
  const eventEmitter = useEventEmitterOptional();
  const scheduleDeferredCleanup = useScheduleDeferredCleanup();
  const loadViews = useLoadViews();
  const loadDatabaseRelations = useLoadDatabaseRelations();
  const { doc, notFound, noAccess, offline, loading } = useDocumentLoader({
    viewId,
    databaseId,
    loadView,
    bindViewSync,
    eventEmitter,
    scheduleDeferredCleanup,
  });
  const snapshot = useWidgetViewSnapshot(doc, viewId);
  const missing = useDelayedFlag(Boolean(doc) && !snapshot.exists, 5000);
  // undefined is pending or retrying. null is a confirmed missing or invalid mount.
  const [mount, setMount] = useState<Awaited<ReturnType<typeof loadMeetingMount>> | null>();
  const [walkFailed, setWalkFailed] = useState(false);

  useEffect(() => {
    if (props.name && props.locked !== undefined) {
      setMount(undefined);
      return;
    }

    if (!loadViewMeta) return;
    return startMeetingRequest(
      () => loadMeetingMount(workspaceId, viewId, loadViewMeta),
      (result) => {
        const matches = result && [result.tab, result.display].every(
          (view) => !view.extra?.database_id || view.extra.database_id === databaseId
        );

        setMount(matches ? result : null);
      },
      (_, retryable) => setMount(retryable ? undefined : null)
    );
  }, [props.name, props.locked, databaseId, viewId, workspaceId, loadViewMeta]);

  const mounted = mount?.display;
  const container = isDatabaseContainer(mounted) ? mounted : undefined;
  const display = container ?? props.display ?? mounted;
  const locked = props.locked ?? mount?.locked;
  const [wasEditable, setWasEditable] = useState(false);
  const lockPending = canWrite && locked === undefined;
  const suspended = !!checking || (lockPending && wasEditable);
  const host = useMemo(() => ({ retain: retainPeek, suspended }), [retainPeek, suspended]);
  const readOnly = getPlatform().isMobile || (suspended ? !wasEditable : !canWrite || locked !== false);

  // An outline refresh can also evict a previously loaded parent. Preserve
  // the hidden editor until both the lock and the permission are resolved.
  useLayoutEffect(() => {
    if (!suspended) setWasEditable(!readOnly);
  }, [suspended, readOnly]);

  const name = container?.name || props.name || mounted?.name || snapshot.name;
  const source = useMemo(() => ({ databaseId, viewId, name, display }), [databaseId, viewId, name, display]);
  const mismatched =
    doc &&
    snapshot.exists &&
    (resolveEmbeddedDatabaseCollabId(undefined, doc) !== databaseId ||
      (doc.object_id ?? doc.guid) !== databaseId ||
      (snapshot.view?.has(Key.database_id) && snapshot.view.get(Key.database_id) !== databaseId));

  if (notFound || noAccess || offline || missing || mismatched || (!loading && !doc) ||
      (props.locked === undefined && mount === null))
    return <SourceFailure {...props} />;
  if (!doc || !snapshot.exists) return <SourceFailure {...props} pending />;
  const grid = (
    <Suspense fallback={null}>
      <Database
        workspaceId={workspaceId}
        doc={doc}
        activeViewId={viewId}
        databasePageId={viewId}
        databaseName={name}
        readOnly={readOnly}
        canWrite={canWrite}
        canComment={canComment}
        canShare={canShare}
        loadReadOnlyRows
        isDocumentBlock
        shareResources={false}
        onChangeView={noop}
        onOpenRowPage={(rowId) => toView(viewId, rowId)}
        navigateToView={toView}
        eventEmitter={eventEmitter}
        scheduleDeferredCleanup={scheduleDeferredCleanup}
        loadView={loadView}
        bindViewSync={bindViewSync}
        loadViewMeta={loadViewMeta}
        loadViews={loadViews}
        loadDatabaseRelations={loadDatabaseRelations}
        getViewIdFromDatabaseId={operations.getViewIdFromDatabaseId}
        createRow={operations.createRow}
        loadRowDocument={operations.loadRowDocument}
        createRowDocument={operations.createRowDocument}
        checkIfRowDocumentExists={operations.checkIfRowDocumentExists}
        duplicateRowDocument={operations.duplicateRowDocument}
        getSubscriptions={operations.getSubscriptions}
        addPage={operations.addPage}
        openPageModal={operations.openPageModal}
        updatePage={operations.updatePage}
        deletePage={operations.deletePage}
        uploadFile={uploadFile && ((file) => uploadFile(viewId, file))}
        onLoadStateChange={(state) => {
          if (state === 'failed') setWalkFailed(true);
        }}
        projectionOnDemand={props.onDemand}
        sourceProjection={
          <SourceProjection
            source={source}
            onDemand={props.onDemand}
            targetRowId={props.targetRowId}
            id={props.id}
            publish={props.publish}
            walkFailed={walkFailed}
            hidden={suspended || !props.included}
            retrying={checking === 'retrying'}
          />
        }
      />
    </Suspense>
  );

  return (
    <ViewPermissionPendingContext.Provider value={!!checking || lockPending}>
      <MeetingSourceContext.Provider value={source}>
        <RowPeekHostContext.Provider value={host}>{grid}</RowPeekHostContext.Provider>
      </MeetingSourceContext.Provider>
    </ViewPermissionPendingContext.Provider>
  );
}

type RowProps = Pick<Props, 'id' | 'publish' | 'onDemand' | 'targetRowId'> & { source: MeetingSource; walkFailed: boolean };

// A recheck withdraws the rows and their actions, but the host is still
// mounted. Keep its empty snapshot until the first authorized row batch
// replaces it, so it never competes for a new source's loading slot.
function SourceProjection({ hidden, retrying, ...props }: RowProps & { hidden: boolean; retrying: boolean }) {
  const { id, publish } = props;

  useLayoutEffect(() => () => publish(id), [id, publish]);
  useLayoutEffect(() => {
    if (hidden) publish(id, { name: '', rows: [], loading: false, failed: retrying });
  }, [hidden, id, publish, retrying]);

  return hidden ? null : <SourceRows {...props} />;
}

function SourceRows({ source, id, publish, walkFailed, onDemand, targetRowId }: RowProps) {
  const { databaseId, viewId } = source;
  const db = useDatabase();
  const context = useDatabaseContext();
  const { databaseDoc, rowMap, navigateToRow, deletePage, loadViewMeta } = context;
  const recorder = useContext(MeetingRecorderContext);
  const lockPending = useContext(ViewPermissionPendingContext);
  const { blobPrefetchComplete } = useRowPassState(context);
  const { cachedRowDocs, unavailableRowIds } = useBackgroundRowDocLoader(
    !onDemand || !!targetRowId,
    onDemand ? 'meeting-peek' : 'meeting-aggregate',
    'live',
    targetRowId
  );
  // Publish membership for previous/next. Otherwise peek navigation mounts a full
  // filtered Grid selector, which can hydrate every sibling just to show the arrows.
  const [navigation, setNavigation] = useState<ReturnType<typeof visibleRows>>();

  useLayoutEffect(() => {
    if (!onDemand) return;
    const update = () => setNavigation(visibleRows(db, viewId));

    update();
    databaseDoc.on('update', update);
    return () => { databaseDoc.off('update', update); };
  }, [onDemand, db, databaseDoc, viewId]);
  usePublishRowOrders(navigation, onDemand);
  const { users } = useMentionableUsersWithAutoFetch(true);
  const canTrash = Boolean(context.canWrite && !context.readOnly && deletePage && loadViewMeta);
  const read = useMemo(() => meetingRowReader(db, source, users, canTrash), [db, source, users, canTrash]);
  const current = useRef(false);
  const writable = useRef(false);
  const latest = useRef<() => void>(noop);
  const schedule = useRef<() => void>(noop);
  const settled = useRef(false);
  const documents = useRef<(docs: Set<YDoc>) => void>(noop);

  // Yjs emits edits to a row on a separate document. Reconcile subscriptions
  // only when the source publishes a batch, including seed → live replacements.
  useLayoutEffect(() => {
    current.current = true;
    const watched = new Set<YDoc>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const notify = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        try {
          latest.current();
        } catch {
          // Invalid collab data can reach this timer outside React's error boundary.
          publish(id, { name: '', rows: [], loading: false, failed: true });
        }
      }, 50);
    };

    databaseDoc.on('update', notify);
    schedule.current = notify;
    documents.current = (next: Set<YDoc>) => {
      for (const doc of watched) {
        if (next.has(doc)) continue;
        doc.off('update', notify);
        watched.delete(doc);
      }

      for (const doc of next) {
        if (!watched.has(doc)) doc.on('update', notify);
        watched.add(doc);
      }
    };

    return () => {
      current.current = false;
      clearTimeout(timer);
      databaseDoc.off('update', notify);
      watched.forEach((doc) => doc.off('update', notify));
    };
  }, [databaseDoc, id, publish]);

  useLayoutEffect(() => {
    writable.current = canTrash;
    latest.current = () => {
      const view = db.get(Key.views)?.get(viewId);

      if (
        db.get(Key.id) !== databaseId ||
        !view ||
        (view.has(Key.database_id) && view.get(Key.database_id) !== databaseId)
      ) {
        publish(id, { name: '', rows: [], loading: false, failed: true });
        documents.current(new Set());
        return;
      }

      const orders = onDemand ? navigation : visibleRows(db, viewId);
      const rows: MeetingRecord[] = [];
      const observed = new Set<YDoc>();
      // A failed bulk request falls back to loading rows individually. Report
      // missing or invalid live rows, and keep the bulk retry independent.
      let failed = !orders;
      let waiting = !onDemand && !blobPrefetchComplete;

      for (const { id: rowId } of orders ?? []) {
        const live = rowMap?.[rowId];

        if (onDemand && rowId !== targetRowId && !live) continue;
        const doc = hasRowConditionData(live) ? live : cachedRowDocs[rowId];

        if (live) observed.add(live);
        if (doc) observed.add(doc);
        const row = matchingRow(doc, databaseId, rowId);
        const record = doc && row && read(doc, row);

        if (record) rows.push(record);
        if (onDemand && rowId !== targetRowId) continue;
        if (!hasRowConditionData(live) && !unavailableRowIds.has(rowId)) waiting = true;
        else if (!record || !hasRowConditionData(live)) failed = true;
      }

      documents.current(observed);
      if (!waiting) settled.current = true;
      const assertAvailable = (row: MeetingRecord) => {
        if (
          !current.current ||
          db.doc !== databaseDoc ||
          db.get(Key.id) !== databaseId ||
          row.databaseId !== databaseId ||
          row.viewId !== viewId ||
          !visibleRows(db, viewId)?.some((entry) => entry.id === row.rowId) ||
          !matchingRow(rowMap?.[row.rowId] ?? cachedRowDocs[row.rowId], databaseId, row.rowId)
        )
          throw new Error('The original meeting row is no longer available');
      };

      publish(id, {
        name: source.name,
        display: source.display,
        rows,
        targetRowId,
        failed,
        lockPending: lockPending && !!loadViewMeta,
        downloadFailed: walkFailed,
        loading: onDemand ? waiting : !settled.current,
        async peek(row, retainPeek) {
          assertAvailable(row);
          if (!navigateToRow) throw new Error('Meeting peek unavailable');
          return Promise.resolve(navigateToRow(row.rowId, undefined, { retainPeek }));
        },
        async trash(row) {
          const documentId = rowDocumentIdFromRowId(row.rowId);

          await trashOriginalRow(context, db, row, documentId, () => {
            assertAvailable(row);
            if (!writable.current || !canTrash || recorder?.getSnapshot().active?.viewId === documentId)
              throw new Error('Meeting is read-only or currently recording');
          });
        },
      });
    };

    schedule.current();
  });
  return null;
}

// A synced row reference never authorizes deletion. Recheck the original
// view, write grant and recording before handing it to Grid's restorable trash.
async function trashOriginalRow(
  context: DatabaseContextState,
  database: YDatabase,
  row: MeetingRecord,
  documentId: string,
  assertWritable: () => void
) {
  const { workspaceId, databaseDoc, loadViewMeta, deletePage } = context;
  const { databaseId, viewId, rowId } = row;
  const session = captureTokenSession();
  const check = () => {
    assertWritable();
    if (!isTokenSessionCurrent(session) || isDatabaseHistoryDocumentImmutable(databaseDoc))
      throw new Error('Meeting access changed');
  };

  check();
  if (!loadViewMeta || !deletePage) throw new Error('Cannot move the meeting to trash');
  const [mount, permission] = await Promise.all([
    loadMeetingMount(workspaceId, viewId, loadViewMeta),
    AccessService.getObjectPermission(workspaceId, databaseId, Types.Database),
  ]);
  const view = mount?.tab;

  check();
  if (
    view?.view_id !== viewId ||
    mount?.locked ||
    (view.workspace_id && view.workspace_id !== workspaceId) ||
    view.extra?.database_id !== databaseId ||
    !isCollabObjectPermissionForTarget(permission, { collabObjectId: databaseId, collabType: Types.Database }) ||
    !permission.can_read ||
    !permission.can_write
  )
    throw new Error('Meeting access changed');

  const target = { database_id: databaseId, database_view_id: viewId, row_id: rowId };

  if (!(await ensureRowDocumentView(workspaceId, documentId, target))) throw new Error('Cannot prepare row trash');
  check();
  if (row.title.trim()) await syncRowDocumentViewName(workspaceId, documentId, row.title.trim());
  check();
  await deletePage(documentId);
  const root = databaseDoc.getMap(YjsEditorKey.data_section) as YSharedRoot;

  runDatabaseAction(databaseDoc, { type: 'database.global-trash-row-lifecycle', policy: 'skip' }, () =>
    softDeleteRowsInDatabase(root, database, [rowId])
  );
}
