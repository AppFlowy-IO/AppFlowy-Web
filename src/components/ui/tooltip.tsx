import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import * as React from 'react';

import { PortalContainerContext } from '@/components/ui/portal-container';
import { cn } from '@/lib/utils';

function TooltipProvider ({ delayDuration = 0, ...props }: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return <TooltipPrimitive.Provider
    data-slot="tooltip-provider"
    delayDuration={delayDuration} {...props} />;
}

const TooltipGroupContext = React.createContext<number | undefined>(undefined);

/**
 * One tooltip provider for a whole view (a grid or a board) instead of one per
 * tooltip: a view mounts a tooltip or two per row and per card (W8). The
 * group defaults to 0 ms. A different explicit delay keeps its own provider.
 * Delayed groups disable the skip window so adjacent cells still wait on hover.
 */
function TooltipGroupProvider ({ children, delayDuration = 0 }: { children: React.ReactNode; delayDuration?: number }) {
  return (
    <TooltipProvider delayDuration={delayDuration} skipDelayDuration={delayDuration ? 0 : undefined}>
      <TooltipGroupContext.Provider value={delayDuration}>{children}</TooltipGroupContext.Provider>
    </TooltipProvider>
  );
}

function Tooltip ({ ...props }: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  const groupDelay = React.useContext(TooltipGroupContext);

  if (groupDelay !== undefined && (props.delayDuration === undefined || props.delayDuration === groupDelay)) {
    return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
  }

  return (
    <TooltipProvider>
      <TooltipPrimitive.Root data-slot="tooltip" {...props} />
    </TooltipProvider>
  );
}

function TooltipTrigger ({ ...props }: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

function TooltipContent ({
  className,
  sideOffset = 0,
  children,
  container,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content> & {
  container?: Element;
}) {
  const scope = React.useContext(PortalContainerContext);

  if (scope?.suspended) return null;
  return (
    <TooltipPrimitive.Portal container={container}>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn(
          'af-tooltip',

          // Styling and layout
          'shadow-tooltip max-w-[360px] z-50',
          'w-fit rounded-400 bg-surface-inverse px-3 py-2 text-sm text-text-on-fill',
          'flex flex-col whitespace-pre-wrap break-all',

          className,
        )}
        {...props}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  );
}

function TooltipShortcut ({ className, ...props }: React.ComponentProps<'span'>) {
  return <span
    data-slot="tooltip-shortcut"
    className={cn('text-text-secondary', className)} {...props} />;
}

/**
 * `onFocus` of a `TooltipTrigger` whose tooltip is hover-only: Radix skips its
 * open-on-focus when the focus event is prevented, so the focus a closing
 * popover hands back to the trigger opens no tooltip over the popover's
 * neighbours. Pair it with `disableHoverableContent` on the `Tooltip`.
 */
function preventTooltipOnFocus (event: React.FocusEvent) {
  event.preventDefault();
}

export {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
  TooltipGroupProvider,
  TooltipShortcut,
  preventTooltipOnFocus,
};
