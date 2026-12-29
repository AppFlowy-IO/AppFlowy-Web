import { useContext, useEffect, useMemo, useState } from 'react';

import { APP_EVENTS } from '@/application/constants';
import { listMeetingNotes, type MeetingNote, type MeetingOrder } from '@/application/integrations/meeting-history';
import { AppEventEmitterContext } from '@/components/app/contexts/AppEventEmitterContext';

import { MeetingHistoryPreview } from './meeting-history-preview';

interface HistoryOptions {
  workspaceId: string;
  supported: boolean;
  // Drops the rows at once, for when access to them may be gone.
  refresh: number;
  // Checks for changes behind the rows already on screen.
  revalidate?: number;
  query: string;
  order: MeetingOrder;
  location?: string;
}

interface HistoryScope {
  filters: object;
}

interface HistoryPage {
  scope: HistoryScope;
  status: 'loading' | 'ready' | 'failed';
  notes: MeetingNote[];
  pages: number;
  // Keep the cursor chain until the final page so a cycle cannot restart a scan.
  cursors: string[];
}

const noNotes: MeetingNote[] = [];

export function useMeetingHistory({
  workspaceId,
  supported,
  refresh,
  revalidate,
  query,
  order,
  location,
}: HistoryOptions) {
  const updates = useContext(AppEventEmitterContext);
  const preview = useContext(MeetingHistoryPreview);
  const [revision, setRevision] = useState(0);
  const enabled = supported && !!workspaceId;

  // A hint invalidates the current cursor chain. Leave calendar events and
  // local view settings alone. Reconnect covers changes missed while offline.
  useEffect(() => {
    if (!enabled || !updates) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ready = updates.webSocketReadyState;
    const invalidate = (workspace: string) => {
      if (workspace !== workspaceId || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        setRevision((value) => value + 1);
      }, 200);
    };

    const onStatus = (state: number) => {
      if (state === 1 && ready !== undefined && ready !== 1) invalidate(workspaceId);
      ready = state;
    };

    const interval = setInterval(() => {
      if (!document.hidden) invalidate(workspaceId);
    }, 120_000);

    updates.on(APP_EVENTS.MEETING_HISTORY_CHANGED, invalidate);
    updates.on(APP_EVENTS.WEBSOCKET_STATUS, onStatus);
    return () => {
      clearInterval(interval);
      clearTimeout(timer);
      updates.off(APP_EVENTS.MEETING_HISTORY_CHANGED, invalidate);
      updates.off(APP_EVENTS.WEBSOCKET_STATUS, onStatus);
    };
  }, [enabled, updates, workspaceId]);

  // Only expose results for this exact search, even before the previous effect is cleaned up.
  const search = query.trim();
  const filters = useMemo(
    () => ({ workspaceId, supported, refresh, query: search, order, location, preview }),
    [workspaceId, supported, refresh, search, order, location, preview]
  );
  const scope = useMemo(() => ({ filters, revision, revalidate }), [filters, revision, revalidate]);
  const [result, setResult] = useState<HistoryPage>();
  const page = result?.scope === scope ? result : undefined;
  // A background check restarts the cursor chain. Keep the rows for the same filters until it finishes.
  const stale = !page && result?.scope.filters === filters && result.status !== 'failed' ? result : undefined;
  const shown = enabled ? page ?? stale : undefined;
  const pending = enabled && (!page || page.status === 'loading');
  const loading = enabled && (!shown || shown.status === 'loading');
  const hasMore = shown?.status === 'ready' && shown.cursors.length > 0;
  // The preview is display-only. The first response always replaces it, including
  // when a previously visible note has been deleted or is no longer shared.
  const recent = !search && order === 'newest' && location === undefined;
  const cached = enabled && recent && !shown ? preview?.read(workspaceId) : undefined;

  useEffect(() => {
    if (!enabled) {
      preview?.clear();
      setResult(undefined);
      return;
    }

    if (!pending) return;
    const controller = new AbortController();
    const { signal } = controller;
    const { workspaceId, query, order, location } = filters;

    async function load() {
      try {
        const cursors = [...(page?.cursors ?? [])];
        const notes = new Map(page?.notes.map((note) => [note.meeting_id, note]));
        // Read as many pages as were open, plus one that was still loading.
        const open = page ?? stale;
        const target = open ? open.pages + (open.status === 'loading' ? 1 : 0) : 1;
        let pages = page?.pages ?? 0;
        let cursor = cursors.at(-1);

        do {
          const { items, next_cursor } = await listMeetingNotes(workspaceId, signal, query, order, cursor, location);

          if (signal.aborted) return;
          if (next_cursor && cursors.includes(next_cursor)) throw new Error('Repeated meeting cursor');
          for (const note of items) notes.set(note.meeting_id, note);
          if (next_cursor) cursors.push(next_cursor);
          cursor = next_cursor;
          pages += 1;
          if (recent && pages === 1) preview?.replace(Array.from(notes.values()));
        } while (cursor && pages < target);

        setResult({
          scope,
          status: 'ready',
          notes: Array.from(notes.values()),
          pages,
          cursors: cursor ? cursors : [],
        });
      } catch {
        // Access can be revoked between pages. Never retain private titles on error.
        if (signal.aborted) return;
        preview?.clear();
        setResult({ scope, status: 'failed', notes: noNotes, pages: 0, cursors: [] });
      }
    }

    const timer = setTimeout(() => void load(), query && !page && !stale ? 250 : 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, filters, page, pending, preview, recent, scope, stale]);

  return {
    notes: shown?.notes ?? cached ?? noNotes,
    refreshing: !!cached,
    loading,
    failed: page?.status === 'failed',
    hasMore,
    loadMore: () => {
      if (hasMore) setResult((current) => (current === shown ? { ...shown, status: 'loading' } : current));
    },
    retry: () => {
      if (page?.status === 'failed') setResult((current) => (current === page ? undefined : current));
    },
  };
}
