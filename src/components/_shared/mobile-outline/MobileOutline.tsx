import { useRef } from 'react';

import { UIVariant, View } from '@/application/types';

import OutlineItem from './OutlineItem';

export function MobileOutline ({
  outline,
  variant,
  selectedViewId,
  navigateToView,
  onClose,
}: {
  outline: View[];
  variant?: UIVariant;
  selectedViewId?: string;
  navigateToView?: (viewId: string) => Promise<void>;
  onClose: () => void;
}) {
  const tappedViewIdRef = useRef<string>();

  return (
    <div className={'flex w-full flex-1 flex-col gap-2 py-[10px]'}>
      {outline.map((view) =>
        <OutlineItem
          variant={variant}
          key={view.view_id}
          selectedViewId={selectedViewId}
          view={view}
          navigateToView={async (viewId: string) => {
            tappedViewIdRef.current = viewId;
            await navigateToView?.(viewId);

            // A page that was tapped earlier can answer late, when the reader has opened the list again.
            if (tappedViewIdRef.current === viewId) onClose();
          }}
        />,
      )}
    </div>
  );
}

export default MobileOutline;