import { Portal } from '@mui/material';
import { createContext, useCallback, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { useMeetingChatWidth } from '@/components/app/contexts/MeetingChatPeek';

import { RowPeekGuardRefContext } from './RowPeekGuards';
import { loadSidePeekWidth, saveSidePeekWidth } from './side-peek-width';

import type { CSSProperties, ReactNode } from 'react';

export const MIN_SIDE_PEEK_WIDTH = 560;
const MIN_PAGE_WIDTH = 320;

function subscribeToViewport(listener: () => void) {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
}

export function clampSidePeekWidth(width: number, available: number) {
  const maximum = Math.max(MIN_SIDE_PEEK_WIDTH, Math.min((available * 2) / 3, available - MIN_PAGE_WIDTH));

  return Math.min(maximum, Math.max(MIN_SIDE_PEEK_WIDTH, width));
}

type PeekOwner = {
  id: symbol;
  isSideVisible: () => boolean;
  prepare: () => Promise<boolean>;
  close: () => void;
};

interface RowPeekLayoutState {
  container: HTMLDivElement | null;
  canShow: boolean;
  owner: symbol | null;
  claim: (owner: PeekOwner, isCurrent: () => boolean) => Promise<boolean>;
  release: (owner: symbol) => void;
  showSide: (owner: symbol, visible: boolean) => void;
  prepareNavigation: () => Promise<boolean>;
  mountOverlayContainer: (container: HTMLElement) => () => void;
}

const RowPeekLayoutContext = createContext<RowPeekLayoutState | null>(null);
// Split out for the many per-row consumers (the List's peek buttons): it only
// flips when the viewport crosses the side-peek threshold, while the full
// state changes on every peek open and close.
const RowPeekCanShowContext = createContext(false);

export const useRowPeekLayout = () => useContext(RowPeekLayoutContext);

/** Whether the side peek currently fits; `false` outside a `RowPeekLayout`. */
export const useRowPeekCanShow = () => useContext(RowPeekCanShowContext);

/** One page peek owner, independent of its side or center presentation. */
export function RowPeekLayout({
  children,
  leftOffset = 0,
  rightOffset = 0,
  disabled = false,
}: {
  children: ReactNode;
  leftOffset?: number;
  rightOffset?: number;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const viewport = useSyncExternalStore(
    subscribeToViewport,
    () => window.innerWidth,
    () => 0
  );
  const available = Math.max(0, viewport - leftOffset - rightOffset);
  // The chat sits next to its owning row. Opening it must not permanently
  // change a side peek into a center modal while the original page is behind it.
  const meetingWidth = useMeetingChatWidth();
  const canShow = !disabled && viewport >= 1024 && available + meetingWidth >= MIN_SIDE_PEEK_WIDTH + MIN_PAGE_WIDTH;
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [overlayContainer, setOverlayContainer] = useState<HTMLElement | null>(null);
  const [peek, setPeek] = useState<{ id: symbol; side: boolean } | null>(null);
  const owner = peek?.id ?? null;
  const active = useRef<PeekOwner | null>(null);
  const claimRevision = useRef(0);
  const [preferredWidth, setPreferredWidth] = useState(MIN_SIDE_PEEK_WIDTH);
  const widthTouched = useRef(false);
  const width = clampSidePeekWidth(preferredWidth, available);
  const visible = !!peek?.side && canShow;
  const drag = useRef<{ x: number; width: number; nextWidth?: number } | null>(null);

  useEffect(() => {
    let cancelled = false;

    void loadSidePeekWidth().then((stored) => {
      // A slow read must not undo a resize already started in this session.
      if (!cancelled && !widthTouched.current && stored !== undefined) setPreferredWidth(stored);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const claim = useCallback(async (next: PeekOwner, isCurrent: () => boolean) => {
    const revision = ++claimRevision.current;
    const previous = active.current;

    if (previous && previous.id !== next.id && !(await previous.prepare())) return false;
    if (!isCurrent() || revision !== claimRevision.current) return false;
    if (previous && previous.id !== next.id) previous.close();
    active.current = next;
    // Hand off the open panel in one render. Hiding it between the loading
    // surface and the editor would restart the slide-in animation.
    setPeek({ id: next.id, side: next.isSideVisible() });
    return true;
  }, []);

  const release = useCallback((id: symbol) => {
    if (active.current?.id !== id) return;
    active.current = null;
    setPeek(null);
  }, []);

  const showSide = useCallback((id: symbol, visible: boolean) => {
    setPeek((current) => current?.id === id && current.side !== visible ? { id, side: visible } : current);
  }, []);

  const prepareNavigation = useCallback(async () => {
    const current = active.current;

    return !current || ((await current.prepare()) && active.current === current);
  }, []);

  const guardRef = useContext(RowPeekGuardRefContext);

  useImperativeHandle(guardRef, () => prepareNavigation, [prepareNavigation]);

  const mountOverlayContainer = useCallback((next: HTMLElement) => {
    setOverlayContainer(next);
    return () => setOverlayContainer((current) => (current === next ? null : current));
  }, []);

  const value = useMemo(
    () => ({ container, canShow, owner, claim, release, showSide, prepareNavigation, mountOverlayContainer }),
    [container, canShow, owner, claim, release, showSide, prepareNavigation, mountOverlayContainer]
  );

  return (
    <RowPeekLayoutContext.Provider value={value}>
      <RowPeekCanShowContext.Provider value={canShow}>
        <div className='h-screen w-screen' style={{ '--row-peek-width': `${visible ? width : 0}px` } as CSSProperties}>
          {children}
          <Portal container={overlayContainer} disablePortal={!overlayContainer}>
            <aside
              data-testid='database-side-peek'
              aria-label={t('grid.rowPage.sidePeek')}
              hidden={!visible}
              // Covers the page and its header, below body-level overlays (MUI modals and Radix
              // menus are z-50), so editor panels and the peek's own menus stay on top.
              className='database-side-peek fixed inset-y-0 z-40 bg-surface-primary'
              style={{ right: rightOffset, width }}
            >
              <div
                role='separator'
                tabIndex={0}
                aria-label={t('grid.rowPage.resizeSidePeek')}
                aria-orientation='vertical'
                aria-valuemin={MIN_SIDE_PEEK_WIDTH}
                aria-valuemax={Math.round(clampSidePeekWidth(Number.MAX_VALUE, available))}
                aria-valuenow={Math.round(width)}
                data-testid='row-peek-resizer'
                className='row-peek-resizer absolute -left-1 top-0 z-10 h-full w-2 cursor-col-resize touch-none select-none focus-visible:outline-none'
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.preventDefault();
                  widthTouched.current = true;
                  drag.current = { x: event.clientX, width };
                  event.currentTarget.setAttribute('data-dragging', 'true');
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={(event) => {
                  if (!drag.current) return;
                  const next = clampSidePeekWidth(drag.current.width + drag.current.x - event.clientX, available);

                  drag.current.nextWidth = next;
                  setPreferredWidth(next);
                }}
                onPointerUp={(event) => {
                  const next = drag.current?.nextWidth;

                  drag.current = null;
                  event.currentTarget.removeAttribute('data-dragging');
                  if (event.currentTarget.hasPointerCapture(event.pointerId))
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  // Persist explicit resizes, not previews or automatic viewport clamping.
                  if (next !== undefined) void saveSidePeekWidth(next);
                }}
                onLostPointerCapture={(event) => {
                  drag.current = null;
                  event.currentTarget.removeAttribute('data-dragging');
                }}
                onKeyDown={(event) => {
                  const next =
                    event.key === 'ArrowLeft'
                      ? width + 32
                      : event.key === 'ArrowRight'
                      ? width - 32
                      : event.key === 'Home'
                      ? MIN_SIDE_PEEK_WIDTH
                      : event.key === 'End'
                      ? available
                      : undefined;

                  if (next === undefined) return;
                  event.preventDefault();
                  widthTouched.current = true;
                  const resized = clampSidePeekWidth(next, available);

                  setPreferredWidth(resized);
                  void saveSidePeekWidth(resized);
                }}
              />
              <div ref={setContainer} className='flex h-full min-h-0 flex-col' />
            </aside>
          </Portal>
        </div>
      </RowPeekCanShowContext.Provider>
    </RowPeekLayoutContext.Provider>
  );
}
