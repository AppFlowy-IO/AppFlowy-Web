import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { v4 as uuid } from 'uuid';

import { type MeetingMatches, searchMeetingRows } from '@/application/services/domains/search';
import { captureTokenSession } from '@/application/session/token';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { getErrorMessage, isUnsupportedRouteError } from '@/utils/errors';

function subscribeOnline(refresh: () => void) {
  window.addEventListener('online', refresh);
  window.addEventListener('offline', refresh);
  return () => {
    window.removeEventListener('online', refresh);
    window.removeEventListener('offline', refresh);
  };
}

const isOnline = () => navigator.onLine !== false;

// The toolbar already debounces typing. Bind results to this exact login and
// set of readable, selected links, even when an earlier request finishes late.
export function useMeetingSearch(workspaceId: string, search: string, scope: string, synced: boolean) {
  const { generation, userId } = captureTokenSession();
  // Supersede work in this search box without cancelling another tab or device.
  const [streamId] = useState(() => `meeting-notes:${uuid()}`);
  const server = getCloudBaseURL();
  const online = useSyncExternalStore(subscribeOnline, isOnline);
  const query = search.trim();
  const request = useMemo(() => {
    if (!query || !scope || !workspaceId || !userId || !online || new TextEncoder().encode(query).length > 4096)
      return;
    return { workspaceId, query, scope, server, session: { generation, userId } };
  }, [workspaceId, query, scope, server, online, generation, userId]);
  const [result, setResult] = useState<{ request: typeof request; matches?: MeetingMatches; error?: string }>();
  const current = request && result?.request === request ? result : undefined;

  useEffect(() => {
    // A freshly linked or selected source is searchable only after its
    // aggregate edit reaches the server. Unrelated edits keep existing hits.
    if (!request || !synced || current) return;
    const controller = new AbortController();

    void searchMeetingRows(request.workspaceId, request.query, request.session, controller.signal, streamId)
      .then((matches) => {
        if (!controller.signal.aborted) setResult({ request, matches });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setResult({ request, error: isUnsupportedRouteError(error) ? undefined : getErrorMessage(error) });
      });
    return () => controller.abort();
  }, [request, synced, current, streamId]);

  return {
    matches: current?.matches,
    loading: !!request && synced && !current,
    error: current?.error,
    retry: () => setResult(undefined),
  };
}
