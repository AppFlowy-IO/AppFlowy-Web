import { useMemo, useSyncExternalStore } from 'react';

import { EventType, on } from '@/application/session/event';
import { captureTokenSession, TokenSessionWitness } from '@/application/session/token';

function subscribeSession(update: () => void) {
  const off = [EventType.SESSION_REFRESH, EventType.SESSION_INVALID, EventType.SESSION_VALID].map((event) =>
    on(event, update)
  );

  window.addEventListener('storage', update);
  window.addEventListener('pageshow', update);
  return () => {
    off.forEach((unsubscribe) => unsubscribe());
    window.removeEventListener('storage', update);
    window.removeEventListener('pageshow', update);
  };
}

const sessionGeneration = () => captureTokenSession().generation;

/** Changes when the authenticated reader signs out or starts another session. */
export function useChatSession(): TokenSessionWitness {
  const generation = useSyncExternalStore(subscribeSession, sessionGeneration);
  const { userId } = captureTokenSession();

  return useMemo(() => ({ generation, userId }), [generation, userId]);
}
