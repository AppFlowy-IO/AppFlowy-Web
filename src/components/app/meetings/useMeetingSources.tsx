import isEqual from 'lodash-es/isEqual';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';

import { isDatabaseContainer } from '@/application/view-utils';
import { findView } from '@/components/_shared/outline/utils';
import { useAppOutline } from '@/components/app/app.hooks';
import { onMeetingFocus } from '@/components/app/hooks/meeting-focus';
import { useRowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';

import { MeetingSourceHost, SourceFailure, type SourceSnapshot } from './MeetingSourceHost';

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

export function useMeetingSources(workspaceId: string, links: Record<string, string>, selected?: string[]) {
  const outline = useAppOutline();
  const [snapshots, setSnapshots] = useState(() => new Map<string, SourceState>());
  const [rowsBySource, setRowsBySource] = useState(() => new Map<string, MeetingRecord[]>());
  const [attempts, setAttempts] = useState(() => new Map<string, number>());
  const [openSource, setOpenSource] = useState<OpenSource>();
  const retain = useCallback((source: OpenSource) => {
    setOpenSource(source);
    return () => setOpenSource((current) => (current === source ? undefined : current));
  }, []);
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
  // A filter or width edit may produce an equivalent fresh map. Key each
  // subscription by its route so the other databases stay open.
  const sources = useMemo(() => {
    const routes = Object.entries(links);

    // A remote unlink or relink can arrive without going through the local
    // save guard. Keep only that editor's original host until the peek closes.
    if (openSource?.workspaceId === workspaceId && links[openSource.databaseId] !== openSource.viewId)
      routes.push([openSource.databaseId, openSource.viewId]);

    return routes.map(([databaseId, viewId]) => {
      const tab = findView(outline ?? [], viewId);
      const parent = tab?.parent_view_id ? findView(outline ?? [], tab.parent_view_id) : undefined;
      const display = isDatabaseContainer(parent) ? parent : undefined;
      const locked = tab?.is_locked || display?.is_locked
        ? true
        : tab && (!tab.parent_view_id || parent || tab.parent_view_id === workspaceId) ? false : undefined;

      return { databaseId, viewId, name: display?.name || tab?.name || '', display, locked };
    });
  }, [links, outline, workspaceId, openSource]);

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
    const included = linked && (!selection || selection.has(databaseId));

    if (linked) locations.push({ ...source, name: state?.name || source.name, display: source.display ?? state?.display });
    if (!included && !retained) continue;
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

    const props = { workspaceId, databaseId, viewId, name: source.name, locked: source.locked, id: key, publish, retain, included };

    sourceHosts.push(
      <ErrorBoundary key={`${key}:${attempts.get(key) ?? 0}`} fallback={<SourceFailure {...props} />}>
        <MeetingSourceHost {...props} />
      </ErrorBoundary>
    );
  }

  const activeIds = JSON.stringify(activeKeys);
  const rows = useMemo(() => {
    const keys: string[] = JSON.parse(activeIds);

    return keys.flatMap((key) => rowsBySource.get(key) ?? []);
  }, [activeIds, rowsBySource]);

  const retrySources = useCallback((keys: string[]) => {
    setAttempts((prev) => {
      const next = new Map(prev);

      keys.forEach((key) => next.set(key, (prev.get(key) ?? 0) + 1));
      return next;
    });
    keys.forEach((key) => publish(key));
  }, [publish]);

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

  const act = async (row: MeetingRecord, action: 'peek' | 'trash') => {
    const invoke = active.get(row.databaseId)?.[action];

    if (!invoke) throw new Error('Meeting source is no longer available');
    await invoke(row);
  };

  return {
    rows,
    // Removals, relinks and permission changes invalidate indexed matches.
    // Row edits, grouping and column resizes keep the same search scope.
    searchScope: searchableKeys.length ? JSON.stringify(searchableKeys.sort()) : '',
    sources: locations,
    loading: loading > 0,
    failed: failedKeys.length > 0,
    retry: () => retrySources(failedKeys),
    peek: (row: MeetingRecord) => act(row, 'peek'),
    trash: (row: MeetingRecord) => act(row, 'trash'),
    sourceHosts,
  };
}
