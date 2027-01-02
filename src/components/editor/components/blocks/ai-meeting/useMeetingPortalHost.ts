import { useCallback, useState } from 'react';

// Dialog content can unmount while a permission check hides the peek or when
// the dock becomes modal. Keep the same portal target for the editable forms.
export function useMeetingPortalHost() {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const attach = useCallback((slot: HTMLDivElement | null) => {
    if (!slot) {
      host?.remove();
      return;
    }

    const target = host ?? document.createElement('div');

    target.className = 'contents';
    if (target.parentNode !== slot) slot.appendChild(target);
    if (!host) setHost(target);
  }, [host]);

  return { host, attach };
}
