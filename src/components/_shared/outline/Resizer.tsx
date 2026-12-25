import { useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import type { PointerEvent } from 'react';

function subscribeToViewport(listener: () => void) {
  window.addEventListener('resize', listener);
  return () => window.removeEventListener('resize', listener);
}

const Resizer = ({
  drawerWidth,
  minWidth,
  maxWidth,
  onResize,
}: {
  drawerWidth: number;
  minWidth?: number;
  maxWidth?: number;
  onResize?: (width: number) => void;
}) => {
  const { t } = useTranslation();
  const drag = useRef<{ pointerId: number; x: number; width: number } | null>(null);
  const viewport = useSyncExternalStore(subscribeToViewport, () => window.innerWidth, () => 0);
  const minimum = Math.ceil(minWidth ?? Math.min(268, viewport / 4));
  // useOutlineDrawer closes the sidebar if the remaining width is 768px or less.
  const maximum = Math.floor(Math.min(maxWidth ?? Math.max(268, viewport / 2), viewport - 769));

  if (!onResize || maximum < minimum) return null;

  const resize = (width: number) => {
    const next = Math.max(minimum, Math.min(maximum, Math.round(width)));

    if (next !== drawerWidth) onResize(next);
  };

  const stopResizing = (event: PointerEvent) => {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  };

  return (
    <div
      role='separator'
      aria-label={t('sideBar.workspace')}
      aria-orientation='vertical'
      aria-valuemin={minimum}
      aria-valuemax={maximum}
      aria-valuenow={drawerWidth}
      tabIndex={0}
      className='absolute right-0 top-0 z-[100] h-full w-1 cursor-col-resize touch-none select-none border-r-[3px] border-transparent hover:border-border-theme-thick focus-visible:border-border-theme-thick focus-visible:outline-none active:border-border-theme-thick [@media(pointer:coarse)]:w-2.5'
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || drag.current) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointerId: event.pointerId, x: event.clientX, width: drawerWidth };
      }}
      onPointerMove={(event) => {
        const start = drag.current;

        if (!start || event.pointerId !== start.pointerId) return;
        resize(start.width + event.clientX - start.x);
      }}
      onPointerUp={stopResizing}
      onPointerCancel={stopResizing}
      onLostPointerCapture={stopResizing}
      onKeyDown={(event) => {
        const widths: Record<string, number> = {
          ArrowLeft: drawerWidth - 32,
          ArrowRight: drawerWidth + 32,
          Home: minimum,
          End: maximum,
        };

        if (widths[event.key] === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        resize(widths[event.key]);
      }}
    />
  );
};

export default Resizer;
