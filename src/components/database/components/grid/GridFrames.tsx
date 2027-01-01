import { forwardRef, type ComponentPropsWithoutRef } from 'react';

import { cn } from '@/lib/utils';

type FrameProps = ComponentPropsWithoutRef<'div'>;

// Grid geometry is shared with read-only views that don't own a Yjs row or field.
export function GridRowFrame({ className, ...props }: FrameProps) {
  return <div {...props} className={cn('grid-table-row-content relative flex min-h-[36px]', className)} />;
}

export function GridHeaderFrame({ className, ...props }: FrameProps) {
  return (
    <div
      {...props}
      className={cn(
        'relative flex h-full w-full items-center justify-start gap-[10px] rounded-none px-2 text-sm text-text-secondary hover:bg-fill-content-hover',
        className
      )}
    />
  );
}

export const GridCellFrame = forwardRef<HTMLDivElement, FrameProps>(function GridCellFrame(
  { className, ...props },
  ref
) {
  return (
    <div
      {...props}
      ref={ref}
      className={cn('grid-cell flex h-full w-full items-start overflow-hidden px-2 py-2 text-sm', className)}
    />
  );
});
