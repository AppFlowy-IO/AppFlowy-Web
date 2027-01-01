import {
  createContext, type Dispatch, type ReactNode, type SetStateAction, useContext, useId,
  useLayoutEffect, useState, useSyncExternalStore,
} from 'react';

import { PortalContainerContext } from '@/components/ui/portal-container';

// Only the owning trigger belongs in the layout. Keep questions, answers and requests
// in the mounted meeting, including when a database row changes presentation.
type Owner = { id: string; suspended: boolean } | null;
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
  const owner = useContext(PeekOwner)?.[0];
  const active = owner && !owner.suspended;

  return useSyncExternalStore(active ? subscribe : idle, active ? dockWidth : noWidth, noWidth);
}

export function useMeetingChatPeek() {
  const id = useId();
  const standalone = useState<Owner>(null);
  const [owner, setOwner] = useContext(PeekOwner) ?? standalone;
  const suspended = useContext(PortalContainerContext)?.suspended ?? false;
  const ownsChat = owner?.id === id;
  const open = ownsChat && !suspended;
  const width = useSyncExternalStore(open ? subscribe : idle, open ? dockWidth : noWidth, noWidth);

  useLayoutEffect(() => {
    if (!ownsChat) return;

    return () => setOwner((current) => current?.id === id ? null : current);
  }, [id, ownsChat, setOwner]);

  // Release the dock width during a permission check without closing the thread.
  useLayoutEffect(() => {
    if (!ownsChat || owner.suspended === suspended) return;
    setOwner((current) => current?.id === id ? { id, suspended } : current);
  }, [id, owner, ownsChat, setOwner, suspended]);

  return {
    open, ownsChat, suspended, width,
    setOpen: (next: boolean) => setOwner((current) => next ? { id, suspended } : current?.id === id ? null : current),
  };
}
