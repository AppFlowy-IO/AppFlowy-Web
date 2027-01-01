import {
  createContext, type Dispatch, type ReactNode, type SetStateAction, useContext, useId,
  useLayoutEffect, useState, useSyncExternalStore,
} from 'react';

import { PortalContainerContext } from '@/components/ui/portal-container';

// Only the owning trigger belongs in the layout. Keep questions, answers and requests
// in the mounted meeting, including when a database row changes presentation.
type Owner = string | null;
const PeekOwner = createContext<[Owner, Dispatch<SetStateAction<Owner>>] | null>(null);

export function MeetingChatPeekProvider({ children }: { children: ReactNode }) {
  const state = useState<Owner>(null);

  return <PeekOwner.Provider value={state}>{children}</PeekOwner.Provider>;
}

function subscribe(resize: () => void) {
  window.addEventListener('resize', resize);
  return () => window.removeEventListener('resize', resize);
}

const idle = () => () => undefined;
const noWidth = () => 0;

// Below 900px leave the page at its normal width and show chat over it.
function dockWidth() {
  return window.innerWidth < 900 ? 0 : Math.min(440, Math.round(window.innerWidth * 0.4));
}

export function useMeetingChatWidth() {
  const active = useContext(PeekOwner)?.[0];

  return useSyncExternalStore(active ? subscribe : idle, active ? dockWidth : noWidth, noWidth);
}

export function useMeetingChatPeek() {
  const id = useId();
  const standalone = useState<Owner>(null);
  const [owner, setOwner] = useContext(PeekOwner) ?? standalone;
  const suspended = useContext(PortalContainerContext)?.suspended;
  const open = owner === id && !suspended;
  const width = useSyncExternalStore(open ? subscribe : idle, open ? dockWidth : noWidth, noWidth);

  useLayoutEffect(() => {
    if (!open) return;

    // A detached editor must not keep the page compressed or close a newer chat.
    return () => setOwner((current) => current === id ? null : current);
  }, [id, open, setOwner]);

  return {
    open, width,
    setOpen: (next: boolean) => setOwner((current) => next ? id : current === id ? null : current),
  };
}
