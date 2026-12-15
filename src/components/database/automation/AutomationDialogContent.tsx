import { DialogContent } from '@/components/ui/dialog';

import './automation.css';

import type { ComponentProps, ReactElement, ReactNode } from 'react';

type Props = Pick<ComponentProps<typeof DialogContent>, 'aria-describedby' | 'onClick'> & {
  children: [header: ReactElement, body: ReactNode];
};

/** Keep the dialog title and Close button reachable while the editor scrolls. */
export function AutomationDialogContent({ children: [header, body], ...props }: Props) {
  return (
    <DialogContent
      {...props}
      className='automation-dialog flex min-w-0 flex-col overflow-hidden sm:max-w-[560px]'
      onEscapeKeyDown={(event) => {
        // Radix handles Escape on document capture, before the row picker can consume it.
        if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"]')) event.preventDefault();
      }}
    >
      {header}
      <div className='-mx-5 -mb-4 min-h-0 overflow-y-auto px-5 pb-4 pt-1'>{body}</div>
    </DialogContent>
  );
}
