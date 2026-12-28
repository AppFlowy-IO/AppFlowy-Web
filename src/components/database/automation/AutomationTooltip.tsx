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
    if (!label || (!focused && !active)) return;

    const timer = window.setTimeout(() => setOpen(true), delay);

    return () => {
      window.clearTimeout(timer);
      setOpen(false);
    };
  }, [focused, active, label]);

  useEffect(() => {
    // Radix dialogs and tooltips can have separate dismissal layers. Consume
    // the first Escape before the document listener can close the dialog.
    // The row combobox owns Escape when its option list is open.
    if (!open || active || !label) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"]')) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };

    window.addEventListener('keydown', dismiss, true);
    return () => window.removeEventListener('keydown', dismiss, true);
  }, [open, active, label]);

  return (
    <Tooltip open={open && !!label} onOpenChange={(next) => setOpen(next && !!label)} delayDuration={delay}>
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
