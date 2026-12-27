// Keep the ref callbacks stable so typing never re-selects a draft. A nested
// menu needs to register its focus scope before its input can take focus.
export function focusMenuInput(input: HTMLInputElement | null, selectName = false) {
  if (!input) return;
  queueMicrotask(() => {
    if (!input.isConnected) return;
    input.focus({ preventScroll: true });
    if (selectName) input.setSelectionRange(0, input.value.length);
  });
}

export function selectNameOnMount(input: HTMLInputElement | null) {
  focusMenuInput(input, true);
}
