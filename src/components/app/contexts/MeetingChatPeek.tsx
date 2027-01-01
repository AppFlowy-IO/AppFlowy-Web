import {
  createContext, type Dispatch, type ReactNode, type SetStateAction, useContext, useId,
  useLayoutEffect, useState, useSyncExternalStore,
} from 'react';

import { PortalContainerContext } from '@/components/ui/portal-container';

// Only the owning trigger belongs in the layout. Keep questions, answers and requests
// in the mounted meeting, including when a database row changes presentation.
type Owner = string | null;
const PeekOwner = createContext<[Owner, Dispatch<SetStateAction<Owner>>] | null>(null);

type PageHost = { id: string; priority: number };
const PageHosts = createContext<[PageHost[], Dispatch<SetStateAction<PageHost[]>>] | null>(null);

export function MeetingChatPeekProvider({ children }: { children: ReactNode }) {
  const state = useState<Owner>(null);
  const pages = useState<PageHost[]>([]);

  return (
    <PeekOwner.Provider value={state}>
      <PageHosts.Provider value={pages}>{children}</PageHosts.Provider>
    </PeekOwner.Provider>
  );
}

// A registered page owns the corner even while the side panel hides its launcher.
// On small screens the panel overlays the editor, so its reserved width can be zero.
export function useEvaOwnsSupport() {
  const pages = useContext(PageHosts)?.[0];
  const chat = useContext(PeekOwner)?.[0];

  return !!pages?.length || !!chat;
}

// A row peek can keep its parent mounted. Only the front page owns the
// floating trigger and keyboard shortcut. Suspended portals yield ownership.
export function usePageEvaOwner(priority: number) {
  const id = useId();
  const [pages, setPages] = useContext(PageHosts) ?? [];
  const suspended = useContext(PortalContainerContext)?.suspended;
  const chatOpen = !!useContext(PeekOwner)?.[0];

  useLayoutEffect(() => {
    if (!setPages || suspended) return;
    setPages((current) => [...current, { id, priority }].sort((a, b) => a.priority - b.priority));
    return () => setPages((current) => current.filter((item) => item.id !== id));
  }, [id, priority, setPages, suspended]);

  return { active: !suspended && (!pages || pages[pages.length - 1]?.id === id), chatOpen };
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
