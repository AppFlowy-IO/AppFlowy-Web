import isEqual from 'lodash-es/isEqual';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ErrorBoundary } from 'react-error-boundary';

import { isDatabaseContainer } from '@/application/view-utils';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { useAppOutline, useAppTrash } from '@/components/app/app.hooks';
import { onMeetingFocus } from '@/components/app/hooks/meeting-focus';
import { useMentionableUsersWithAutoFetch } from '@/components/database/components/cell/person/useMentionableUsers';
import { useRowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';
import { RowPeekLoading, RowSidePeekContext } from '@/components/database/row-peek/RowPeekLoading';
import type { RowPeekOrder } from '@/components/database/row-peek/RowPeekOrder';
import { RowPeekPending } from '@/components/database/row-peek/RowPeekPending';
import { getPlatform } from '@/utils/platform';

import { pageRecords } from './meeting-source-rows';
import { useMeetingDatabaseLocations } from './MeetingDatabaseLocation';
import { MeetingSourceHost, SourceFailure, type SourceSnapshot } from './MeetingSourceHost';
import { type MeetingReadMode, useMeetingPages } from './useMeetingPages';

import type { MeetingRecord, MeetingSource } from './meeting-source-rows';

export type { MeetingRecord, MeetingSource } from './meeting-source-rows';

const MAX_LOADING = 2;

type SourceState = Omit<SourceSnapshot, 'rows'>;
type OpenSource = Pick<MeetingSource, 'databaseId' | 'viewId'> & { workspaceId: string };

function splitSnapshot(snapshot?: SourceSnapshot) {
  if (!snapshot) return {};
  const { rows, ...state } = snapshot;

  return { rows, state };
}

type RowAction = 'peek' | 'trash';

interface PendingAction {
  key: string;
  row: MeetingRecord;
  action: RowAction;
  peekOrder?: RowPeekOrder;
  resolve: () => void;
  reject: (error: unknown) => void;
}

function PendingMeetingPeek({ onClose }: { onClose: () => void }) {
  const layout = useRowPeekLayout();
  const [previous] = useState(() => layout?.owner);

  useEffect(() => {
    if (previous && layout?.owner !== previous) onClose();
  }, [layout?.owner, previous, onClose]);

  if (!layout?.canShow) return null;
  if (!previous) return <RowPeekPending onClose={onClose} />;

  // A switch must leave the old editor and its save guard in control until
  // the destination is ready. Show progress inside its existing side panel.
  if (!layout.container || layout.owner !== previous) return null;
  return createPortal(
    <div className='absolute inset-x-0 bottom-0 top-12 z-10 bg-surface-primary empty:hidden'>
      <RowSidePeekContext.Provider value>
        <RowPeekLoading fallback={null} />
      </RowSidePeekContext.Provider>
    </div>,
    layout.container
  );
}

export function useMeetingSources(
  workspaceId: string,
  links: Record<string, string>,
  selected?: string[],
  mode: MeetingReadMode = 'local'
) {
  const pages = useMeetingPages(mode, workspaceId, links, selected);
  const { users } = useMentionableUsersWithAutoFetch(!!pages?.items.length);
  const [request, setRequest] = useState<PendingAction>();
  const requested = request?.key;
  const opening = useRef<{ key: string; result: Promise<void> }>();
  const pending = useRef<{ request: PendingAction; dispatched?: boolean; finishPeek?: () => void }>();
  const closePendingPeek = useCallback(() => {
    const operation = pending.current;

    // Claiming the panel for the real editor also closes the placeholder.
    if (!operation || operation.request !== request || operation.dispatched) return;
    pending.current = undefined;
    setRequest(undefined);
    operation.request.resolve();
  }, [request]);
  const names = useMemo(() => new Map(pages?.items.map((row) => [row.database_id, row.view_name])), [pages?.items]);
  const outline = useAppOutline();
  const { trashList } = useAppTrash();
  // Filtered and offline queries use local documents that can outlive a trashed
  // source. Hide a confirmed removal without unlinking it or closing its draft.
  const trashed = useMemo(() => {
    const ids = new Set<string>();

    for (const view of trashList ?? []) {
      ids.add(view.view_id);
      if (isDatabaseContainer(view) && view.extra.database_id) ids.add(view.extra.database_id);
    }

    return ids;
  }, [trashList]);
  const [snapshots, setSnapshots] = useState(() => new Map<string, SourceState>());
  const [rowsBySource, setRowsBySource] = useState(() => new Map<string, MeetingRecord[]>());
  const [moveVersion, setMoveVersion] = useState(0);
  const movedSources = useRef(new Set<string>());
  const [attempts, setAttempts] = useState(() => new Map<string, number>());
  const [openSource, setOpenSource] = useState<OpenSource>();
  const retain = useCallback((source: OpenSource) => {
    setOpenSource(source);
    const operation = pending.current;

    if (operation?.request.key === JSON.stringify([source.workspaceId, source.databaseId, source.viewId]))
      operation.finishPeek?.();

    return () => setOpenSource((current) => (current === source ? undefined : current));
  }, []);
  // The row editor owns live edits. Reconcile the visible summaries when it closes.
  const refreshPages = pages?.refresh;
  const wasOpen = useRef(false);

  useEffect(() => {
    if (wasOpen.current && !openSource) refreshPages?.();
    wasOpen.current = !!openSource;
  }, [openSource, refreshPages]);

  const selection = useMemo(() => selected && new Set(selected), [selected]);
  const publish = useCallback((id: string, snapshot?: SourceSnapshot) => {
    // Keep current actions and loading state without restarting the query
    // worker when a cached row becomes live or only Grid geometry changed.
    const { rows, state } = splitSnapshot(snapshot);

    setRowsBySource((prev) => {
      if (isEqual(prev.get(id), rows)) return prev;
      const next = new Map(prev);

      if (rows) next.set(id, rows);
      else next.delete(id);
      return next;
    });
    setSnapshots((prev) => {
      const next = new Map(prev);

      if (state) next.set(id, state);
      else next.delete(id);
      return next;
    });
  }, []);
  // Only an unlinked or relinked draft adds a route. Moving a peek between
  // linked sources should leave the rest of the page's row objects intact.
  const orphanedDraft = openSource?.workspaceId === workspaceId && links[openSource.databaseId] !== openSource.viewId
    ? openSource
    : undefined;
  const routes = useMemo(() => {
    const routes = Object.entries(links);

    if (orphanedDraft) routes.push([orphanedDraft.databaseId, orphanedDraft.viewId]);

    return routes;
  }, [links, orphanedDraft]);

  const items = pages?.items;
  // Retained editors may still have every row cached from a search. Only
  // project live edits back onto the rows shown in the current pages.
  const pageRowIds = useMemo(() => {
    const ids = new Map<string, string[]>();

    for (const { database_id, row_id } of items ?? []) {
      const group = ids.get(database_id);

      if (group) group.push(row_id);
      else ids.set(database_id, [row_id]);
    }

    return ids;
  }, [items]);
  const sources = useMeetingDatabaseLocations(workspaceId, outline, routes, !!items?.length);
  const pagedRows = useMemo(
    () =>
      items &&
      pageRecords(
        items,
        sources.filter(({ databaseId, viewId }) => links[databaseId] === viewId && (!selection || selection.has(databaseId))),
        users,
        getPlatform().isMobile
      ),
    [items, sources, links, users, selection]
  );

  const activeKeys: string[] = [];
  const searchableKeys: string[] = [];
  const sourceHosts: React.ReactNode[] = [];
  const active = new Map<string, SourceState>();
  const failedKeys: string[] = [];
  const failedDownloads: string[] = [];
  let loading = 0;
  const locations: MeetingSource[] = [];

  for (const source of sources) {
    const { databaseId, viewId } = source;
    const key = JSON.stringify([workspaceId, databaseId, viewId]);
    const state = snapshots.get(key);

    const linked = links[databaseId] === viewId;
    const retained =
      openSource?.workspaceId === workspaceId && openSource.databaseId === databaseId && openSource.viewId === viewId;
    const removed = !pages && (trashed.has(viewId) || trashed.has(databaseId));
    const included = linked && !removed && (!selection || selection.has(databaseId));

    if (linked) {
      locations.push({
        ...source,
        name: state?.name || source.name || names.get(databaseId) || '',
        display: source.display ?? state?.display,
      });
    }

    // Ordinary page reads require no database or row documents. Mount a single source
    // only when the user asks the existing Grid editor to act on one of its rows.
    if ((!included || (pages && requested !== key)) && !retained) continue;
    // Only work that still needs its initial row pass takes a slot. Live
    // subscriptions remain mounted after settlement and observe later edits.
    if (included && (!state || state.loading)) {
      if (++loading > MAX_LOADING && !retained) continue;
    }

    if (included && state?.failed) failedKeys.push(key);
    if (included && state?.downloadFailed) failedDownloads.push(key);
    if (included && state) {
      activeKeys.push(key);
      active.set(databaseId, state);
      if (rowsBySource.get(key)?.length) searchableKeys.push(key);
    }

    const props = { ...source, workspaceId, id: key, publish, retain, included };

    sourceHosts.push(
      <ErrorBoundary key={`${key}:${attempts.get(key) ?? 0}`} fallback={<SourceFailure {...props} />}>
        <MeetingSourceHost
          {...props}
          onDemand={!!pages}
          pageRowIds={pageRowIds.get(databaseId)}
          targetRowId={pages && request?.key === key ? request.row.rowId : undefined}
        />
      </ErrorBoundary>
    );
  }

  if (request?.action === 'peek') {
    sourceHosts.push(<PendingMeetingPeek key='pending-peek' onClose={closePendingPeek} />);
  }

  const activeIds = JSON.stringify(activeKeys);
  const rows = useMemo(() => {
    const keys: string[] = JSON.parse(activeIds);

    const local = keys.flatMap((key) => rowsBySource.get(key) ?? []);

    if (!pagedRows) return local;
    if (!local.length) return pagedRows;
    // Preserve edits in the open row editor without extending the server's visible page.
    const byId = new Map(local.map((row) => [row.rowId, row]));

    return pagedRows.map((row) => {
      const live = byId.get(row.rowId);

      return live?.databaseId === row.databaseId && live.viewId === row.viewId ? live : row;
    });
  }, [activeIds, rowsBySource, pagedRows]);

  const retrySources = useCallback((keys: string[]) => {
    setAttempts((prev) => {
      const next = new Map(prev);

      keys.forEach((key) => next.set(key, (prev.get(key) ?? 0) + 1));
      return next;
    });
    keys.forEach((key) => publish(key));
  }, [publish]);

  // A different peek can open while the move is in flight. Refresh against
  // the current layout and defer remounting its editor until it releases the host.
  useEffect(() => {
    const pending = movedSources.current;

    if (!pending.size) return;
    if (refreshPages) {
      pending.clear();
      refreshPages();
      return;
    }

    const keys: string[] = [];

    for (const id of pending) {
      if (openSource?.databaseId === id && openSource.viewId === links[id]) continue;
      pending.delete(id);
      if (links[id]) keys.push(JSON.stringify([workspaceId, id, links[id]]));
    }

    if (keys.length) retrySources(keys);
  }, [moveVersion, openSource, refreshPages, links, workspaceId, retrySources]);

  // Database memoizes a failed row download for its lifetime. Reopen only
  // these sources, leaving live siblings and permission denials alone.
  const retryIds = failedDownloads.length ? JSON.stringify(failedDownloads) : '';
  const pendingRetry = useRef(false);
  const deferRetry = !!useRowPeekLayout()?.owner || loading > 0;

  useEffect(() => {
    if (!retryIds) {
      pendingRetry.current = false;
      return;
    }

    const resume = () => {
      // Remounting would close a row editor or take another loader's slot.
      pendingRetry.current = deferRetry;
      if (!deferRetry && navigator.onLine !== false) retrySources(JSON.parse(retryIds));
    };

    if (pendingRetry.current && !deferRetry) resume();
    const stopFocus = onMeetingFocus(resume);

    window.addEventListener('online', resume);
    return () => {
      stopFocus();
      window.removeEventListener('online', resume);
    };
  }, [retryIds, retrySources, deferRetry]);

  const act = async (row: MeetingRecord, action: RowAction, peekOrder?: RowPeekOrder) => {
    if (!pages) {
      const invoke = active.get(row.databaseId)?.[action];

      if (!invoke) throw new Error('Meeting source is no longer available');
      return invoke(row, action === 'peek' ? { peekOrder } : undefined);
    }

    if (pending.current) throw new Error('Another meeting action is in progress');
    return new Promise<void>((resolve, reject) => {
      const key = JSON.stringify([workspaceId, row.databaseId, row.viewId]);
      const next = { key, row, action, peekOrder, resolve, reject };

      pending.current = { request: next };
      setRequest(next);
    });
  };

  useEffect(() => {
    const operation = pending.current;

    if (!request || operation?.request !== request || operation.dispatched) return;
    const { key, row, action, resolve, reject } = request;
    const state = snapshots.get(key);
    const current = rowsBySource.get(key)?.find((item) => item.rowId === row.rowId);
    const linked = key === JSON.stringify([workspaceId, row.databaseId, row.viewId]) &&
      links[row.databaseId] === row.viewId && (!selection || selection.has(row.databaseId));

    // Next can be clicked before the first page arrives after clearing search.
    if (linked && action === 'peek' && pages?.loading && !pagedRows?.length) return;
    const listed = pagedRows?.find((item) => item.rowId === row.rowId);

    // A saved search order can reach beyond the first chronological page.
    // The source still checks access and live membership before opening the row.
    const valid = linked && (listed
      ? listed.databaseId === row.databaseId && listed.viewId === row.viewId
      : action === 'peek' && !!pages?.cursor && !trashed.has(row.databaseId) && !trashed.has(row.viewId));

    // A retained host may still be publishing the previous row when a second row is requested.
    if (valid && (!state || (!current && (state.loading || (!state.failed && state.targetRowId !== row.rowId))) ||
        (action === 'trash' && state.lockPending))) return;
    const invoke = state?.[action];
    const finish = (settle: () => void) => {
      if (pending.current !== operation) return;
      pending.current = undefined;
      setRequest(undefined);
      if (operation.dispatched && action === 'trash') refreshPages?.();
      settle();
    };

    if (!valid || !invoke || !current) {
      finish(() => reject(new Error('Meeting source is no longer available')));
      return;
    }

    // Opening a modal schedules its render. Keep this source alive while the
    // previous peek saves, until retain() takes over or the modal closes on veto.
    operation.dispatched = true;
    const retainPeek = () => {
      operation.finishPeek = () => finish(resolve);

      return operation.finishPeek;
    };

    const alreadyOpen =
      openSource?.workspaceId === workspaceId &&
      openSource.databaseId === row.databaseId &&
      openSource.viewId === row.viewId;

    const options = action === 'peek'
      ? { peekOrder: request.peekOrder, retainPeek: alreadyOpen ? undefined : retainPeek }
      : undefined;

    void invoke(current, options).then(
      () => {
        if (!operation.finishPeek) finish(resolve);
      },
      (error) => finish(() => reject(error))
    );
  }, [
    request, snapshots, rowsBySource, workspaceId, pagedRows, refreshPages, openSource,
    pages?.cursor, pages?.loading, links, selection, trashed,
  ]);

  // The order outlives the table when a search is cleared. Keep its row sequence,
  // but resolve each visit through the currently mounted sources and read mode.
  const live = useLatest({ workspaceId, act });
  // A second click on the same title or side-peek button joins the original action.
  // Keep the exclusive guard for destructive actions and unrelated requests.
  const peek = useCallback((row: MeetingRecord, peekOrder?: RowPeekOrder) => {
    if (live.current.workspaceId !== workspaceId) return Promise.reject(new Error('Meeting workspace changed'));
    const key = JSON.stringify([workspaceId, row.databaseId, row.viewId, row.rowId]);

    if (opening.current?.key === key) return opening.current.result;
    if (pending.current || opening.current) return Promise.reject(new Error('Another meeting action is in progress'));
    const result = live.current.act(row, 'peek', peekOrder).finally(() => {
      if (opening.current?.result === result) opening.current = undefined;
    });

    opening.current = { key, result };
    return result;
  }, [live, workspaceId]);

  return {
    rows,
    refreshMove: (from: string, to: string) => {
      movedSources.current.add(from).add(to);
      setMoveVersion((value) => value + 1);
    },
    // Removals, relinks and permission changes invalidate indexed matches.
    // Row edits, grouping and column resizes keep the same search scope.
    searchScope: searchableKeys.length ? JSON.stringify([moveVersion, ...searchableKeys.sort()]) : '',
    sources: locations,
    paging: pages && {
      more: pages.loading || pages.failed ? undefined : pages.more,
      hasMore: !!pages.cursor,
      loadingMore: pages.loadingMore,
    },
    loading: pages?.loading ?? loading > 0,
    failed: pages?.failed ?? failedKeys.length > 0,
    retry: pages?.retry ?? (() => retrySources(failedKeys)),
    peek,
    trash: (row: MeetingRecord) => act(row, 'trash'),
    sourceHosts,
  };
}
