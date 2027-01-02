import { useEffect, useState } from 'react';

import { getMeetingChatSkills, type MeetingSkillTemplate } from '@/application/services/js-services/http/meeting-chat-api';
import { isTokenSessionCurrent, type TokenSessionWitness } from '@/application/session/token';

// The corner and all inline menus share one request. Retain just the most
// recent result briefly so moving between meeting blocks does not refetch it.
interface Catalog {
  scope: string;
  expires: number;
  controller: AbortController;
  readers: number;
  pending: boolean;
  result: Promise<MeetingSkillTemplate[]>;
}

let recent: Catalog | undefined;

function acquire(scope: string, workspaceId: string, locale: string) {
  if (recent?.scope === scope && recent.expires > Date.now() && !recent.controller.signal.aborted) return recent;
  const controller = new AbortController();

  const entry = {
    scope,
    expires: Date.now() + 5 * 60_000,
    controller,
    readers: 0,
    pending: true,
    result: getMeetingChatSkills(workspaceId, locale, controller.signal).catch(() => []),
  };

  void entry.result.then(() => { entry.pending = false; });
  recent = entry;
  return entry;
}

export function useMeetingSkillDefaults(workspaceId: string, locale: string, session: TokenSessionWitness) {
  const scope = JSON.stringify([workspaceId, locale, session.userId, session.generation]);
  const [loaded, setLoaded] = useState<{ scope: string; skills: MeetingSkillTemplate[] }>();

  useEffect(() => {
    if (!workspaceId || !session.userId || !isTokenSessionCurrent(session)) return;
    const entry = acquire(scope, workspaceId, locale);
    let active = true;

    entry.readers++;
    void entry.result.then((skills) => {
      if (active && isTokenSessionCurrent(session) && skills.length) setLoaded({ scope, skills });
    });

    return () => {
      active = false;
      entry.readers--;
      // A sibling block may take over the same request in this render.
      queueMicrotask(() => {
        if (!entry.readers && entry.pending) entry.controller.abort();
      });
    };
  }, [workspaceId, locale, session, scope]);

  return loaded?.scope === scope ? loaded.skills : undefined;
}
