import { Dialog } from '@mui/material';
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { useMeetingChatWidth } from '@/components/app/contexts/MeetingChatPeek';
import { RowTemplateMenuProvider } from '@/components/database/components/template/RowTemplateMenu';
import { PortalContainerContext } from '@/components/ui/portal-container';

import { RowPeekHostContext } from './RowPeekGuards';
import { useRowPeekLayout } from './RowPeekLayout';
import { RowSidePeekContext } from './RowPeekLoading';

import type { ReactNode } from 'react';

export type RowPeekMode = 'side' | 'center';

/** The portal target stays the same when shells change, so editors never remount. */
export function RowPeekSurface({
  children,
  mode,
  open,
  hideBackdrop,
  onClose,
  prepare,
  closeImmediately,
}: {
  children: ReactNode;
  mode: RowPeekMode;
  open: boolean;
  hideBackdrop?: boolean;
  onClose: () => void;
  prepare: () => Promise<boolean>;
  closeImmediately: () => void;
}) {
  const { t } = useTranslation();
  const meetingWidth = useMeetingChatWidth();
  const layout = useRowPeekLayout();
  const host = useContext(RowPeekHostContext);
  const suspended = host?.suspended ?? false;
  const retain = host?.retain;
  const canShow = layout?.canShow === true && !hideBackdrop;
  const side = mode === 'side' && canShow;
  const [id] = useState(() => Symbol('row-peek'));
  const [content] = useState(() => document.createElement('div'));
  const [overlays] = useState(() => host ? document.createElement('div') : undefined);
  const scope = useMemo(() => overlays && { container: overlays, suspended }, [overlays, suspended]);
  const [center, setCenter] = useState<HTMLDivElement | null>(null);
  const [attached, setAttached] = useState(false);
  // A page-modal peek has its own shell. Other peeks retain their page claim
  // for their lifetime, even while resizing or changing modes hides the side slot.
  const [requiresClaim] = useState(() => Boolean(layout && !hideBackdrop));
  const sideVisible = open && side && !suspended;
  const callbacks = useRef({ prepare, closeImmediately, suspended, sideVisible });

  useLayoutEffect(() => {
    callbacks.current = { prepare, closeImmediately, suspended, sideVisible };
  });

  const claim = layout?.claim;
  const release = layout?.release;
  const showSide = layout?.showSide;
  const authorized = !requiresClaim || layout?.owner === id;

  useLayoutEffect(() => {
    if (open && authorized) return retain?.();
  }, [open, authorized, retain]);

  useLayoutEffect(() => {
    if (!open || !requiresClaim || !claim || !release) return;
    let current = true;

    void claim(
      {
        id,
        isSideVisible: () => callbacks.current.sideVisible,
        prepare: () => callbacks.current.suspended ? Promise.resolve(false) : callbacks.current.prepare(),
        close: () => callbacks.current.closeImmediately(),
      },
      () => current
    ).then((accepted) => {
      if (current && !accepted) callbacks.current.closeImmediately();
    });

    return () => {
      current = false;
      release(id);
    };
  }, [claim, id, open, release, requiresClaim]);

  useLayoutEffect(() => {
    if (requiresClaim && authorized) showSide?.(id, sideVisible);
  }, [authorized, id, requiresClaim, showSide, sideVisible]);

  const destination = authorized && !suspended ? (side ? layout?.container : center) : null;

  useLayoutEffect(() => {
    // Append after the shell so controls at the dialog layer receive pointer events
    // and aren't hidden by the modal manager when it registers the dialog.
    if (!overlays || !attached || suspended || !authorized || !open) return;
    document.body.appendChild(overlays);
    return () => overlays.remove();
  }, [attached, authorized, open, overlays, suspended]);

  useLayoutEffect(() => {
    content.className = 'flex h-full min-h-0 w-full flex-col';
    if (!destination) return;
    destination.appendChild(content);
    setAttached(true);
    return () => {
      content.remove();
    };
  }, [content, destination]);

  useLayoutEffect(() => {
    if (side) {
      content.setAttribute('role', 'dialog');
      content.setAttribute('aria-label', t('grid.rowPage.sidePeek'));
    } else {
      content.removeAttribute('role');
      content.removeAttribute('aria-label');
    }
  }, [content, side, t]);

  const centerRef = useCallback((node: HTMLDivElement | null) => setCenter(node), []);

  return (
    <>
      <Dialog
        open={open && authorized && !side && !suspended}
        data-row-peek-open={open && authorized && !side && !suspended}
        onClose={onClose}
        // The row's document-level Escape handler closes either shell and lets
        // open menus own the key; MUI's own handler would ignore them.
        disableEscapeKeyDown
        fullWidth
        keepMounted
        transitionDuration={side ? 0 : undefined}
        disableRestoreFocus
        hideBackdrop={hideBackdrop}
        aria-label={t('grid.rowPage.centerPeek')}
        sx={meetingWidth ? { '& .MuiDialog-container': { paddingRight: `${meetingWidth}px` } } : undefined}
        PaperProps={{
          sx: { borderRadius: '16px', boxShadow: '0 4px 32px rgb(0 0 0 / 12%)' },
          className:
            'relative flex h-[80vh] w-[1188px] max-w-[70vw] flex-col overflow-hidden max-sm:m-2 max-sm:max-w-[calc(100vw-16px)]',
        }}
      >
        <div ref={centerRef} className='flex h-full min-h-0 w-full flex-col'>
          {/* Keep the portal in the dialog's React tree so its focus trap recognizes
              menus portaled by the row editors, even though the DOM target moves. */}
          {open && authorized && attached && createPortal(
            <PortalContainerContext.Provider value={scope}>
              <RowSidePeekContext.Provider value={side}>
                <RowTemplateMenuProvider>{children}</RowTemplateMenuProvider>
              </RowSidePeekContext.Provider>
            </PortalContainerContext.Provider>,
            content
          )}
        </div>
      </Dialog>
    </>
  );
}
