import { useCallback, useMemo, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';

import { isDatabaseContainer } from '@/application/view-utils';
import { findView } from '@/components/_shared/outline/utils';
import { useAppOutline } from '@/components/app/app.hooks';

import { MeetingSourceHost, SourceFailure, type SourceSnapshot } from './MeetingSourceHost';

import type { MeetingRecord, MeetingSource } from './meeting-source-rows';

export type { MeetingRecord, MeetingSource } from './meeting-source-rows';

const MAX_LOADING = 2;

export function useMeetingSources(workspaceId: string, links: Record<string, string>, selected?: string[]) {
  const outline = useAppOutline();
  const [snapshots, setSnapshots] = useState(new Map<string, SourceSnapshot>());
  const [attempts, setAttempts] = useState(new Map<string, number>());
  const publish = useCallback((id: string, snapshot?: SourceSnapshot) => {
    setSnapshots((prev) => {
      const next = new Map(prev);

      if (snapshot) next.set(id, snapshot);
      else next.delete(id);
      return next;
    });
  }, []);
  // A filter or width edit may produce an equivalent fresh map. Key each
  // subscription by its route so the other databases stay open.
  const sources = useMemo(
    () =>
      Object.entries(links).map(([databaseId, viewId]) => {
        const tab = findView(outline ?? [], viewId);
        const parent = tab?.parent_view_id ? findView(outline ?? [], tab.parent_view_id) : undefined;
        const display = isDatabaseContainer(parent) ? parent : undefined;

        return { databaseId, viewId, name: display?.name || tab?.name || '', display };
      }),
    [links, outline]
  );

  const activeKeys: string[] = [];
  const searchableKeys: string[] = [];
  const sourceHosts: React.ReactNode[] = [];
  const active = new Map<string, SourceSnapshot>();
  const failedKeys: string[] = [];
  let loading = 0;
  const locations: MeetingSource[] = [];

  for (const source of sources) {
    const { databaseId, viewId } = source;
    const key = JSON.stringify([workspaceId, databaseId, viewId]);
    const state = snapshots.get(key);

    locations.push({ ...source, name: state?.name || source.name, display: source.display ?? state?.display });
    if (selected && !selected.includes(databaseId)) continue;
    // Only work that still needs its initial row pass takes a slot. Live
    // subscriptions remain mounted after settlement and observe later edits.
    if (!state || state.loading) {
      if (++loading > MAX_LOADING) continue;
    }

    if (state?.failed) failedKeys.push(key);
    if (state) {
      activeKeys.push(key);
      active.set(databaseId, state);
      if (state.rows.length) searchableKeys.push(key);
    }

    const props = { workspaceId, databaseId, viewId, name: source.name, id: key, publish };

    sourceHosts.push(
      <ErrorBoundary key={`${key}:${attempts.get(key) ?? 0}`} fallback={<SourceFailure {...props} />}>
        <MeetingSourceHost {...props} />
      </ErrorBoundary>
    );
  }

  const activeIds = JSON.stringify(activeKeys);
  const rows = useMemo(() => {
    const keys: string[] = JSON.parse(activeIds);

    return keys.flatMap((key) => snapshots.get(key)?.rows ?? []);
  }, [activeIds, snapshots]);

  const retry = () => {
    setAttempts((prev) => {
      const next = new Map(prev);

      failedKeys.forEach((key) => next.set(key, (prev.get(key) ?? 0) + 1));
      return next;
    });
    setSnapshots((prev) => {
      const next = new Map(prev);

      failedKeys.forEach((key) => next.delete(key));
      return next;
    });
  };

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
    retry,
    peek: (row: MeetingRecord) => act(row, 'peek'),
    trash: (row: MeetingRecord) => act(row, 'trash'),
    sourceHosts,
  };
}
