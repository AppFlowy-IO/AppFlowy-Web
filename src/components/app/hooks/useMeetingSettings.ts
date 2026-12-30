import isEqual from 'lodash-es/isEqual';
import { useCallback, useEffect, useState } from 'react';

import { getMeetingSettings, MeetingSettings, saveMeetingSettings } from '@/application/integrations/meeting-settings';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { getCloudBaseURL } from '@/utils/cloud-base-url';

import { onMeetingFocus } from './meeting-focus';

const pending = new Map<string, Promise<MeetingSettings | undefined>>();

type Snapshot = { key: string; settings?: MeetingSettings; unsupported?: boolean };
const subscribers = new Set<(snapshot: Snapshot) => void>();

function refreshSettings(key: string, workspaceId: string, force = false) {
  if (!force && pending.has(key)) return;
  const request = getMeetingSettings(workspaceId);

  pending.set(key, request);
  const settle = (result: Snapshot) => {
    // A save or explicit reload supersedes an older read.
    if (pending.get(key) !== request) return;
    pending.delete(key);
    subscribers.forEach((notify) => notify(result));
  };

  void request.then(
    (settings) => settle({ key, settings, unsupported: settings === undefined }),
    () => settle({ key })
  );
}

// Deduplicate simultaneous reads from several blocks. Keep preferences out
// of shared documents and storage, and refresh them when the tab regains focus.
export function useMeetingSettings(workspaceId: string, enabled = true) {
  const userId = useAuthenticatedUserIdOptional();
  const key = enabled && workspaceId && userId ? JSON.stringify([getCloudBaseURL(), userId, workspaceId]) : '';
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const reload = useCallback(() => {
    if (!key) return;
    setSnapshot(undefined);
    refreshSettings(key, workspaceId, true);
  }, [key, workspaceId]);

  useEffect(() => {
    if (!key) return;
    const receive = (next: Snapshot) => {
      if (key !== next.key) return;
      // A focus refresh often returns identical preferences. Keep the same
      // object for every empty meeting block subscribed to this workspace.
      setSnapshot((current) => current && isEqual(current, next) ? current : next);
    };

    subscribers.add(receive);
    const refresh = () => refreshSettings(key, workspaceId);

    refresh();
    const unsubscribe = onMeetingFocus(refresh);

    return () => {
      subscribers.delete(receive);
      unsubscribe();
    };
  }, [key, workspaceId]);

  const save = async (next: MeetingSettings) => {
    const saved = await saveMeetingSettings(workspaceId, next);

    pending.delete(key);
    subscribers.forEach((receive) => receive({ key, settings: saved }));
    return saved;
  };

  const current = snapshot?.key === key ? snapshot : undefined;

  return {
    settings: current?.settings,
    loading: Boolean(key && !current),
    // A missing route and an unsuccessful read both leave speaker labels off.
    failed: Boolean(current && !current.settings),
    unsupported: current?.unsupported === true,
    reload,
    save,
  };
}
