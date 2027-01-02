import isEqual from 'lodash-es/isEqual';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { APP_EVENTS, ERROR_CODE } from '@/application/constants';
import { listMeetingNoteRows, type MeetingNotePage, type MeetingNoteRow } from '@/application/integrations/meeting-rows';
import { captureTokenSession } from '@/application/session/token';
import { useEventEmitterOptional } from '@/components/app/app.hooks';
import { onMeetingFocus } from '@/components/app/hooks/meeting-focus';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { isAPIErrorCode, isUnsupportedRouteError } from '@/utils/errors';

import { isOnline, startMeetingRequest, subscribeOnline } from './meeting-request';

export type MeetingReadMode = 'local' | 'waiting' | 'paged';

interface Loaded {
  items: MeetingNoteRow[];
  cursor?: string;
  loading: boolean;
  append?: boolean;
  failed: boolean;
  unsupported?: boolean;
}

const empty: Loaded = { items: [], loading: true, failed: false };

type PageRequest = 'append' | 'refresh' | 'background';

// A refresh starts at the head. Only reuse a tail whose boundary cursor still matches.
async function loadPages(
  chain: MeetingNotePage[],
  reason: PageRequest,
  nextCheck: number,
  load: (cursor?: string) => Promise<MeetingNotePage>
) {
  const pages = chain.slice();
  const read = async (index: number) => {
    const previous = pages[index];
    const page = await load(pages[index - 1]?.next_cursor ?? undefined);

    // A page outside the bounded HTTP cache can come back unchanged as a 200.
    if (previous && (previous === page || isEqual(previous, page))) return;
    if (!page.next_cursor || page.next_cursor !== previous?.next_cursor) pages.length = index;
    pages[index] = page;
  };

  if (reason === 'append') {
    await read(chain.length);
    return { pages, next: nextCheck };
  }

  await read(0);
  if (reason === 'background' && chain.length > 1 && pages[0].next_cursor) {
    // Check one older page per tick, starting at the most recently loaded
    // end so a cache miss doesn't evict the next page we need.
    const index = pages.length === 1 ? 1 : nextCheck || pages.length - 1;

    await read(index);
    return { pages, next: index - 1 };
  }

  // Explicit refreshes after edits or trash can affect any loaded row.
  for (let index = 1; index < chain.length && pages[index - 1].next_cursor; index++) await read(index);
  return { pages, next: 0 };
}

export function useMeetingPages(
  mode: MeetingReadMode,
  workspaceId: string,
  links: Record<string, string>,
  selected?: string[]
) {
  const online = useSyncExternalStore(subscribeOnline, isOnline);
  const events = useEventEmitterOptional();
  const { generation, userId } = captureTokenSession();
  const server = getCloudBaseURL();
  const selection = useMemo(() => {
    const ids = selected && new Set(selected);

    return JSON.stringify(
      Object.entries(links)
        .filter(([id]) => !ids || ids.has(id))
        .sort()
    );
  }, [links, selected]);
  const eligible = online && mode !== 'local' && !!userId && selection !== '[]';
  // Retry-After belongs to this login and endpoint, not to a particular
  // controller. Reconnecting or changing selection can replace the controller.
  const scope = useMemo(
    () => ({ workspaceId, server, session: { generation, userId }, retryWindow: { until: 0 } }),
    [workspaceId, server, generation, userId]
  );
  const request = useMemo(() => (eligible ? { ...scope, selection } : undefined), [eligible, scope, selection]);
  const [result, setResult] = useState<{ request: typeof request; page: Loaded }>();
  const current = result?.request === request ? result?.page : undefined;
  const actions = useRef<{ next: () => void; refresh: () => void }>();
  const more = useCallback(() => actions.current?.next(), []);
  const refresh = useCallback(() => actions.current?.refresh(), []);
  // Width or column changes briefly mark the same selection unsynced. Keep its existing
  // pages, but never start a new selection until the server has merged that selection.
  const ready = mode === 'paged' || !!current;

  useEffect(() => {
    if (!request || !ready) return;
    const { session, workspaceId: workspace, retryWindow } = request;
    let loaded = empty;
    let chain: MeetingNotePage[] = [];
    let nextCheck = 0;
    let cancel: (() => void) | undefined;
    let running: PageRequest | undefined;
    let queued = false;

    const publish = (page: Loaded) => {
      loaded = page;
      setResult({ request, page });
    };

    function fetchPages(reason: PageRequest) {
      const append = reason === 'append';

      // Preserve the original retry (including a failed scroll's cursor).
      if (cancel && Date.now() < retryWindow.until) return;
      if (running || loaded.unsupported || (append && !loaded.cursor)) return;
      running = reason;
      cancel?.();
      const before = loaded;
      let withCursor = false;

      cancel = startMeetingRequest(
        async (signal) => {
          // Automatic retries use the same continuation. Only show activity during the
          // actual request, leaving the error visible throughout any backoff.
          running = reason;
          publish({ ...before, loading: true, append, failed: false });
          const { pages, next } = await loadPages(chain, reason, nextCheck, (cursor) => {
            withCursor = !!cursor;
            return listMeetingNoteRows(workspace, session, signal, cursor);
          });

          // A 304 replays the same page. Avoid copying or regrouping the
          // entire list on every background check.
          const same = pages.length === chain.length && pages.every((page, index) => page === chain[index]);
          const items = same ? before.items : pages.flatMap((page) => page.items);
          const cursor = pages[pages.length - 1].next_cursor ?? undefined;

          return { items, cursor, pages, next };
        },
        ({ items, cursor, pages, next }) => {
          running = undefined;
          if (queued && !chain.length) {
            // A trash update during the first read can make even the head stale.
            queued = false;
            fetchPages('refresh');
            return;
          }

          chain = pages;
          nextCheck = next;
          publish({ items, cursor, loading: false, failed: false });
          if (queued) {
            queued = false;
            fetchPages('refresh');
          }
        },
        (error, retryable) => {
          running = undefined;
          if (withCursor && isAPIErrorCode(error, ERROR_CODE.INVALID_REQUEST)) {
            // A source was relinked or lost permission while we were scrolling.
            chain = [];
            publish(empty);
            fetchPages('refresh');
            return;
          }

          if (isUnsupportedRouteError(error)) {
            publish({ ...empty, unsupported: true });
            return;
          }

          if (!retryable) chain = [];
          publish({ ...(retryable ? before : empty), loading: false, append, failed: true });
        },
        retryWindow
      );
    }

    const restart = () => {
      cancel?.();
      cancel = undefined;
      running = undefined;
      queued = false;
      fetchPages('refresh');
    };

    const invalidate = () => {
      chain = [];
      publish(empty);
      restart();
    };

    // Folder removals can contain only the remaining siblings. Once the workspace
    // accepts a trash snapshot, recheck all loaded pages, including unchanged cursors.
    let trashPending = false;
    const refreshVisible = () => {
      if (document.hidden) return;
      if (trashPending) {
        trashPending = false;
        // Finish a full pass even if the workspace keeps changing, then recheck
        // once. Supersede continuations before they can append deleted rows.
        if (running === 'refresh') queued = true;
        else restart();

        return;
      }

      fetchPages(loaded.failed && loaded.append ? 'append' : 'background');
    };

    const trashUpdated = (payload: { workspaceId: string }) => {
      if (payload?.workspaceId !== workspace) return;
      trashPending = true;
      refreshVisible();
    };

    actions.current = {
      next: () => fetchPages('append'),
      refresh: () => {
        if (running) queued = true;
        else fetchPages('refresh');
      },
    };
    fetchPages('refresh');
    const stop = onMeetingFocus(refreshVisible);
    const timer = setInterval(refreshVisible, 30_000);
    const invalidations = [
      APP_EVENTS.PERMISSION_CHANGED,
      APP_EVENTS.VIEW_ACCESS_REVOKED,
      APP_EVENTS.VIEW_ACCESS_RESTORED,
      APP_EVENTS.SHARE_VIEWS_CHANGED,
      APP_EVENTS.DATABASE_RESTORED,
    ];

    invalidations.forEach((event) => events?.on(event, invalidate));
    events?.on(APP_EVENTS.TRASH_UPDATED, trashUpdated);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      cancel?.();
      stop();
      clearInterval(timer);
      actions.current = undefined;
      invalidations.forEach((event) => events?.off(event, invalidate));
      events?.off(APP_EVENTS.TRASH_UPDATED, trashUpdated);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [request, ready, events]);

  if (!request || current?.unsupported) return;
  const page = current ?? empty;

  return {
    ...page,
    more,
    refresh,
    // Refreshing already visible pages should leave the list undisturbed.
    loadingMore: page.loading && !!page.append,
    retry: page.append && page.cursor ? more : refresh,
  };
}
