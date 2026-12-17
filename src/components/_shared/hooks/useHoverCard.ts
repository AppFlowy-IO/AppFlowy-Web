import { debounce } from 'lodash-es';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

/**
 * When a card beside its trigger is open: a pause after the pointer comes to rest on the trigger
 * (`show`), until a pause after it has left both (`hide`), or from the keyboard, until it is closed.
 * The caller draws the trigger and the card, and calls `show` and `hide` as the pointer enters and
 * leaves them; `show.cancel()` and `hide.cancel()` drop a pause that is still running.
 *
 * A card opened from the keyboard takes the focus: `panelRef` goes on the card, which focuses its
 * first button, or itself when it has none. Leaving with the pointer does not close such a card.
 * `close(trigger)` closes either kind and, given the trigger, returns the focus to it.
 */
export function useHoverCard(showDelay: number, hideDelay: number) {
  const [mode, setMode] = useState<'hover' | 'keyboard'>();
  const [panel, panelRef] = useState<HTMLElement | null>(null);
  const pendingKeyboardFocus = useRef(false);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const show = useMemo(() => debounce(() => setMode((current) => current ?? 'hover'), showDelay), [showDelay]);
  const hide = useMemo(
    () => debounce(() => setMode((current) => current === 'hover' ? undefined : current), hideDelay),
    [hideDelay]
  );

  useEffect(() => () => {
    show.cancel();
    hide.cancel();
  }, [show, hide]);

  useLayoutEffect(() => {
    if (mode || !restoreFocus.current) return;
    restoreFocus.current.focus({ preventScroll: true });
    restoreFocus.current = null;
  }, [mode]);

  // After the card is drawn, not while it is attached. Inside a modal popover or dialog, a card is
  // let into that layer's focus trap once its own focus scope is set up, in an effect of the card.
  // The card is drawn inside the caller, so its effects run before this one.
  useEffect(() => {
    if (!panel || mode !== 'keyboard' || !pendingKeyboardFocus.current) return;
    pendingKeyboardFocus.current = false;
    (panel.querySelector<HTMLElement>('button, summary') ?? panel).focus({ preventScroll: true });
  }, [mode, panel]);

  const openFromKeyboard = useCallback(() => {
    show.cancel();
    hide.cancel();
    pendingKeyboardFocus.current = true;
    setMode('keyboard');
  }, [hide, show]);

  const close = (trigger?: HTMLElement | null) => {
    show.cancel();
    hide.cancel();
    pendingKeyboardFocus.current = false;
    restoreFocus.current = trigger ?? null;
    setMode(undefined);
  };

  return {
    open: !!mode,
    keyboard: mode === 'keyboard',
    show, hide, openFromKeyboard, close,
    panelRef,
  };
}
