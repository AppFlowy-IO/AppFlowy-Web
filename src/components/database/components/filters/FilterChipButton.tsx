import { type ButtonHTMLAttributes, forwardRef, type ReactNode } from 'react';

import { ReactComponent as ArrowDown } from '@/assets/icons/alt_arrow_down.svg';
import { cn } from '@/lib/utils';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  active: boolean;
  renderIcon: (className: string) => ReactNode;
};

export const FilterChipButton = forwardRef<HTMLButtonElement, Props>(
  ({ active, renderIcon, children, className, ...props }, ref) => (
    <button
      ref={ref}
      type='button'
      {...props}
      className={cn(
        'flex h-7 max-w-[300px] items-center rounded-full border px-2 py-1 outline-none',
        active
          ? 'border-border-theme-thick bg-fill-theme-select'
          : 'border-border-primary bg-transparent hover:bg-fill-content-hover',
        className
      )}
    >
      {renderIcon(cn('h-4 w-4 shrink-0', active ? 'text-other-colors-text-event' : 'text-icon-primary'))}
      <span
        className={cn(
          'ml-1 min-w-0 max-w-[200px] truncate whitespace-nowrap text-sm font-medium',
          active ? 'text-other-colors-text-event' : 'text-text-primary'
        )}
      >
        {children}
      </span>
      <ArrowDown className={cn('ml-1 h-5 w-5 shrink-0', active ? 'text-icon-info-thick' : 'text-icon-secondary')} />
    </button>
  )
);

FilterChipButton.displayName = 'FilterChipButton';
