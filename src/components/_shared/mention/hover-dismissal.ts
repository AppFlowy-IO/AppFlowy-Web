// Radix handles Escape once the popup content mounts. During the delay
// (including a pending metadata lookup) the trigger owns dismissal.
export function listenForHoverDismissal(dismiss: () => void, handleEscape = true) {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    dismiss();
  };

  window.addEventListener('blur', dismiss);
  if (handleEscape) document.addEventListener('keydown', onKeyDown, true);
  return () => {
    window.removeEventListener('blur', dismiss);
    document.removeEventListener('keydown', onKeyDown, true);
  };
}
