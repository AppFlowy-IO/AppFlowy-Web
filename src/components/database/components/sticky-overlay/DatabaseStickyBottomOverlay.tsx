import { ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { cn } from '@/lib/utils';

function DatabaseStickyBottomOverlay ({
  scrollElement,
  className,
  children,
}: {
  scrollElement: Element | null;
  className?: string;
  children: ReactNode;
}) {
  return scrollElement ? createPortal(
    <div
      className={cn('grid-sticky-overlay', className)}
      style={{
        width: '100%',
        position: 'sticky',
        bottom: 0,
        left: 0,
        right: 0,
        zIndex: 100,
      }}
    >
      {children}
    </div>, scrollElement,
  ) : null;
}

export default DatabaseStickyBottomOverlay;