import { useEffect } from 'react';

let pointerOpen = false;

// A menu may be opened by its trigger, by a cell behind an invisible anchor,
// or by another menu. Capture the activation once, before any of those handlers
// can stop propagation. Never change the modality of an already open surface.
export function usePopupActivation() {
  useEffect(() => {
    let frame: number | undefined;

    const clear = () => {
      pointerOpen = false;
      frame = undefined;
    };

    const activate = (event: Event) => {
      if (frame !== undefined) cancelAnimationFrame(frame);

      const pointerClick = event.type === 'click' && event instanceof MouseEvent && event.detail > 0;

      if (!pointerClick && event.type !== 'pointerdown') {
        clear();
        return;
      }

      // Radix menus open on press, popovers on click. Expire before the
      // next paint so later hover and programmatic opens stay immediate.
      pointerOpen = true;
      frame = requestAnimationFrame(clear);
    };

    const events = ['pointerdown', 'click', 'keydown', 'pointercancel', 'pointerover'];

    events.forEach((type) => document.addEventListener(type, activate, true));
    return () => {
      events.forEach((type) => document.removeEventListener(type, activate, true));
      if (frame !== undefined) cancelAnimationFrame(frame);
      clear();
    };
  }, []);
}

export function isPointerActivation() {
  return pointerOpen;
}

export function markPopupEntrance(element: HTMLElement | null) {
  // A caller can replace a callback ref while editing. Sample each surface
  // once, so a later click inside it never starts the entrance again.
  if (element && !element.hasAttribute('data-af-entry')) {
    element.dataset.afEntry = pointerOpen ? 'pointer' : 'instant';
  }
}
