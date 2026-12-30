import { type KeyboardEvent, type MouseEvent, useCallback, useRef, useState } from 'react';

const DOUBLE_CLICK_MS = 500;
/** Fingers do not hit the same place twice. */
const SAME_PLACE_PX = 32;

type Press = Pick<MouseEvent, 'timeStamp' | 'clientX' | 'clientY'>;

const toPress = ({ timeStamp, clientX, clientY }: Press): Press => ({ timeStamp, clientX, clientY });

/** The last click of a pointer, anywhere. The keyboard clicks without one. */
let lastPress: Press | undefined;

window.addEventListener(
  'click',
  (event) => {
    if (event.detail) lastPress = toPress(event);
  },
  true
);

const isDoublePress = (first: Press, second: Press) =>
  second.timeStamp - first.timeStamp < DOUBLE_CLICK_MS &&
  Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY) < SAME_PLACE_PX;

/** Whether a press is the second one of a double click that has opened the component, such as a question. */
export function useOpeningPress() {
  const [opening] = useState(lastPress);

  return useCallback((press: Press) => opening !== undefined && isDoublePress(opening, press), [opening]);
}

/**
 * A step gives way to the next one at once, and the second click of a double click would then choose
 * what has come to the place of the first one. It gets a handler for the clicks of each step, which
 * stops a second click that began in another step.
 */
export function useDoublePressGuard() {
  const last = useRef<{ step: string; press: Press }>();

  return useCallback(
    (step: string) => (event: MouseEvent) => {
      if (!event.detail) return;
      if (last.current && last.current.step !== step && isDoublePress(last.current.press, event)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      last.current = { step, press: toPress(event) };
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
