import { type ReactElement, useEffect, useState } from 'react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

const delay = 500;

/** Radix delays pointer hover only. Give keyboard focus and active list options the same delay. */
export function AutomationTooltip({
  label,
  active = false,
  children,
}: {
  label: string;
  active?: boolean;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused && !active) return;

    const timer = window.setTimeout(() => setOpen(true), delay);

    return () => {
      window.clearTimeout(timer);
      setOpen(false);
    };
  }, [focused, active, label]);

  return (
    <Tooltip open={open} onOpenChange={setOpen} delayDuration={delay}>
      <TooltipTrigger
        asChild
        onFocus={(event) => {
          event.preventDefault();
          setFocused(event.currentTarget.matches(':focus-visible'));
        }}
        onBlur={() => setFocused(false)}
        onPointerDown={() => setFocused(false)}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent sideOffset={4} className='max-w-80 break-words'>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
