import { createContext, useContext, useEffect, useMemo, useState } from 'react';

import { APP_EVENTS } from '@/application/constants';
import type { UpcomingChange } from '@/application/integrations/calendar-events';
import { onConnectionsChanged } from '@/application/integrations/connection-events';
import type { loadUpcomingMeetings } from '@/application/integrations/google-calendar';
import type { MeetingNote } from '@/application/integrations/meeting-history';
import { captureTokenSession, isTokenSessionCurrent, type TokenSessionWitness } from '@/application/session/token';
import { AppEventEmitterContext } from '@/components/app/contexts/AppEventEmitterContext';
import { getCloudBaseURL } from '@/utils/cloud-base-url';

const previewLifetime = 5 * 60_000;

type PreviewScope = TokenSessionWitness & { workspaceId: string; server: string; revision: number };

type Schedule = Awaited<ReturnType<typeof loadUpcomingMeetings>>;

// The workspace keeps one confirmed result of each kind for the current login.
// Neither cursor chains nor meeting links go to persistent browser storage.
function createPreview(scope: PreviewScope) {
  const current = () => isTokenSessionCurrent(scope) && getCloudBaseURL() === scope.server;
  const fresh = (workspace: string, fetched: number) => {
    const age = Date.now() - fetched;

    return workspace === scope.workspaceId && age >= 0 && age < previewLifetime && current();
  };

  let page: { notes: MeetingNote[]; fetched: number } | undefined;
  let upcoming: { schedule: Schedule; fetched: number } | undefined;

  return {
    read(workspace: string) {
      if (page && fresh(workspace, page.fetched)) return page.notes;
    },
    replace(notes: MeetingNote[]) {
      page = notes.length && current() ? { notes, fetched: Date.now() } : undefined;
    },
    clear() {
      page = undefined;
    },
    readUpcoming(workspace: string) {
      if (!upcoming || !fresh(workspace, upcoming.fetched)) return;
      const { schedule } = upcoming;
      const now = Date.now();
      const events = schedule.events.filter(
        (event) => (event.end ?? event.start) > now && event.start < now + 7 * 86_400_000
      );

      return { ...schedule, events, cached: true };
    },
    replaceUpcoming(schedule: Schedule) {
      upcoming = schedule.connected && !schedule.incomplete && current() ? { schedule, fetched: Date.now() } : undefined;
    },
    clearUpcoming() {
      upcoming = undefined;
    },
  };
}

export const MeetingHistoryPreview = createContext<ReturnType<typeof createPreview> | undefined>(undefined);

export function useMeetingHistoryPreview(workspaceId: string, userId: string, enabled: boolean) {
  const updates = useContext(AppEventEmitterContext);
  const [revision, setRevision] = useState(0);
  const { generation, userId: account } = captureTokenSession();
  const server = getCloudBaseURL();

  useEffect(() => {
    if (!enabled || !updates) return;
    const invalidate = () => setRevision((value) => value + 1);

    updates.on(APP_EVENTS.VIEW_ACCESS_REVOKED, invalidate);
    updates.on(APP_EVENTS.PERMISSION_CHANGED, invalidate);
    return () => {
      updates.off(APP_EVENTS.VIEW_ACCESS_REVOKED, invalidate);
      updates.off(APP_EVENTS.PERMISSION_CHANGED, invalidate);
    };
  }, [enabled, updates]);

  // Replacing the preview also cancels any request started before access changed.
  const preview = useMemo(() => {
    if (enabled && account === userId) return createPreview({ workspaceId, userId, generation, server, revision });
  }, [enabled, workspaceId, userId, account, generation, server, revision]);

  // Calendar selection and disconnection can change while viewing another page.
  useEffect(() => {
    if (!preview) return;
    const stop = onConnectionsChanged(workspaceId, preview.clearUpcoming);
    const changed = (change: UpcomingChange) => {
      if (change.workspaceId === workspaceId) preview.clearUpcoming();
    };

    updates?.on(APP_EVENTS.UPCOMING_EVENTS_CHANGED, changed);
    return () => {
      stop();
      updates?.off(APP_EVENTS.UPCOMING_EVENTS_CHANGED, changed);
    };
  }, [preview, updates, workspaceId]);

  return preview;
}
