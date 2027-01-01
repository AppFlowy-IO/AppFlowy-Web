import {
  createContext, type Dispatch, type ReactNode, type SetStateAction, useContext, useId,
  useLayoutEffect, useMemo, useState, useSyncExternalStore,
} from 'react';

import { PortalContainerContext } from '@/components/ui/portal-container';

// Only the owning trigger belongs in the layout. Keep questions, answers and requests
// in the mounted meeting, including when a database row changes presentation.
type Owner = { id: string; suspended: boolean } | null;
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

// A detached chat keeps its draft, but the visible page still needs its launcher.
function useVisibleChat() {
  const owner = useContext(PeekOwner)?.[0];

  return !!owner && !owner.suspended;
}

// A registered page owns the corner even while the side panel hides its launcher.
// On small screens the panel overlays the editor, so its reserved width can be zero.
export function useEvaOwnsSupport() {
  const pages = useContext(PageHosts)?.[0];
  const chatOpen = useVisibleChat();

  return !!pages?.length || chatOpen;
}

// A row peek can keep its parent mounted. Only the front page owns the
// floating trigger and keyboard shortcut. Suspended portals yield ownership.
export function usePageEvaOwner(priority: number) {
  const id = useId();
  const [pages, setPages] = useContext(PageHosts) ?? [];
  const portal = useContext(PortalContainerContext);
  const suspended = portal?.suspended;
  const chatOpen = useVisibleChat();

  useLayoutEffect(() => {
    if (!setPages || suspended) return;
    setPages((current) => [...current, { id, priority }].sort((a, b) => a.priority - b.priority));
    return () => setPages((current) => current.filter((item) => item.id !== id));
  }, [id, priority, setPages, suspended]);

  // Yield the dock and shortcut to the front page without discarding a draft
  // when a row opens or returns from a permission check.
  const active = !suspended && (!pages || pages[pages.length - 1]?.id === id);
  const scope = useMemo(() => active || portal?.suspended
    ? portal
    : { container: portal?.container ?? document.body, suspended: true }, [active, portal]);

  return { scope, showLauncher: active && !chatOpen };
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
  const active = useVisibleChat();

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
