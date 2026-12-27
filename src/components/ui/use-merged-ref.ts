import { MutableRefObject, Ref, useCallback } from 'react';

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') ref(value);
  else if (ref) (ref as MutableRefObject<T | null>).current = value;
}

/** One ref callback that sets both refs; `second` may take a wider element type. */
export function useMergedRef<T extends U, U = T>(first: Ref<T> | undefined, second: Ref<U> | undefined) {
  return useCallback(
    (value: T | null) => {
      assignRef(first, value);
      assignRef<U>(second, value);
    },
    [first, second]
  );
}
