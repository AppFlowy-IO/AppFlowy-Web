import { useEffect, useRef, useState, type ComponentProps, type PointerEvent, type ReactElement } from 'react';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

import { listenForHoverDismissal } from './hover-dismissal';

type Props = ComponentProps<typeof TooltipContent> & { trigger: ReactElement; disabled?: boolean };

/** Keep the trigger mounted while its metadata loads. Only mount the card
 * and its breadcrumb/cover lookups while the preview is actually open. */
export function MentionTooltip({ trigger, children, disabled, ...contentProps }: Props) {
  const pending = children === null || children === undefined;
  const [open, setOpen] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const cancelled = useRef(false);
  const dismissTimer = useRef<number>();

  useEffect(() => {
    if (disabled) {
      setWaiting(false);
      setOpen(false);
      return;
    }

    if (!open && !waiting) return;
    const stop = listenForHoverDismissal(() => {
      cancelled.current = true;
      setWaiting(false);
      setOpen(false);
    }, waiting || pending);

    return () => {
      window.clearTimeout(dismissTimer.current);
      stop();
    };
  }, [disabled, open, pending, waiting]);

  // Radix tracks the next pointermove during transit. A jump out of the
  // window (or a pointer that stops immediately) may never send that move.
  const hoverEvents = {
    onPointerEnter: () => {
      window.clearTimeout(dismissTimer.current);
      cancelled.current = false;
    },
    onPointerLeave: () => {
      setWaiting(false);
      if (!open) return;
      window.clearTimeout(dismissTimer.current);
      dismissTimer.current = window.setTimeout(() => setOpen(false), 150);
    },
  };

  return (
    <Tooltip
      delayDuration={500}
      disableHoverableContent={pending}
      open={open}
      onOpenChange={(next) => {
        // A delayed Radix callback may still arrive after Escape or window blur.
        setWaiting(false);
        if (next && (cancelled.current || disabled)) return;
        cancelled.current = !next;
        setOpen(next);
      }}
    >
      <TooltipTrigger
        asChild
        {...hoverEvents}
        onPointerMove={(event: PointerEvent) => {
          // Radix starts its delay on movement. A rename can move another
          // trigger under a stationary pointer without starting a hover.
          if (!disabled && !open && !waiting && !cancelled.current && event.pointerType !== 'touch') setWaiting(true);
        }}
        onFocus={() => { cancelled.current = false; }}
      >
        {trigger}
      </TooltipTrigger>
      {open && !disabled && !pending && (
        <TooltipContent side='bottom' align='start' sideOffset={4} {...contentProps} {...hoverEvents}>
          {children}
        </TooltipContent>
      )}
    </Tooltip>
  );
}
