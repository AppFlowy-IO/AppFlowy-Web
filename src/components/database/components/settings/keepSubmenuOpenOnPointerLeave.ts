import type { PointerEvent, RefObject } from 'react';

export function keepSubmenuOpenOnPointerLeave(contentRef: RefObject<HTMLDivElement | null>) {
  return (event: PointerEvent<HTMLDivElement>) => {
    // Entering the portaled submenu must not focus the parent menu and
    // dismiss the draft when Radix's geometric hover grace area is missed.
    if (event.relatedTarget instanceof Node && contentRef.current?.contains(event.relatedTarget)) {
      event.preventDefault();
    }
  };
}
