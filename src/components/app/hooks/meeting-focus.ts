const listeners = new Set<() => void>();
const refresh = () => listeners.forEach((listener) => listener());

export function onMeetingFocus(listener: () => void) {
  if (!listeners.size) window.addEventListener('focus', refresh);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('focus', refresh);
  };
}
