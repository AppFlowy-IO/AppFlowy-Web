import { type KeyboardEvent, type MouseEvent, useCallback, useRef } from 'react';

const DOUBLE_CLICK_MS = 500;
/** Fingers do not hit the same place twice. */
const SAME_PLACE_PX = 32;

/**
 * A step gives way to the next one at once, and the second click of a double click would then choose
 * what has come to the place of the first one. It gets a handler for the clicks of each step, which
 * stops a second click that began in another step.
 */
export function useDoublePressGuard() {
  const last = useRef<{ step: string; time: number; x: number; y: number }>();

  return useCallback(
    (step: string) => (event: MouseEvent) => {
      // The keyboard clicks without a pointer.
      if (!event.detail) return;
      const { timeStamp: time, clientX: x, clientY: y } = event;
      const first = last.current;

      if (
        first &&
        first.step !== step &&
        time - first.time < DOUBLE_CLICK_MS &&
        Math.hypot(x - first.x, y - first.y) < SAME_PLACE_PX
      ) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      last.current = { step, time, x, y };
    },
    []
  );
}

/** Holding Enter must not press what comes next either. */
export function stopRepeatedPress(event: KeyboardEvent) {
  if (!event.repeat || event.key !== 'Enter') return;
  event.preventDefault();
  event.stopPropagation();
}
