import type { MouseEventHandler, ReactElement } from 'react';

import { Button } from '@/components/ui/button';
import { preventTooltipOnFocus, Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export function LinkToolbarTooltip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild onFocus={preventTooltipOnFocus}>
        {children}
      </TooltipTrigger>
      {label && (
        <TooltipContent side='top' className='pointer-events-none z-[1500] max-w-[min(90vw,640px)]'>
          {label}
        </TooltipContent>
      )}
    </Tooltip>
  );
}

export function LinkToolbarButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: MouseEventHandler<HTMLButtonElement>;
  children: ReactElement;
}) {
  return (
    <LinkToolbarTooltip label={label}>
      <Button type='button' variant='ghost' size='icon-lg' className='w-9 p-1' aria-label={label} onClick={onClick}>
        {children}
      </Button>
    </LinkToolbarTooltip>
  );
}
