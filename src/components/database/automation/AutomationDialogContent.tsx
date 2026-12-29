import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useHoldWidgetView } from '@/components/database/dashboard/WidgetContext';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { buttonVariants } from '@/components/ui/button';
import { DialogClose, DialogContent } from '@/components/ui/dialog';

import './automation.css';

import type { ComponentProps, MutableRefObject, ReactElement, ReactNode } from 'react';

type Props = Pick<
  ComponentProps<typeof DialogContent>,
  'aria-describedby' | 'style' | 'onPointerDownOutside' | 'onCloseAutoFocus'
> & {
  children: [header: ReactElement, body: ReactNode];
  /** Back and Forward show another page behind the dialog. It then closes, too, but asks before it drops a draft. */
  onBack?: () => void;
};

const UnsavedDraft = createContext<MutableRefObject<boolean> | undefined>(undefined);

/** While `changed`, the dialog around the caller asks before it closes. */
export function useUnsavedDraft(changed: boolean) {
  const unsaved = useContext(UnsavedDraft);

  useEffect(() => {
    if (!unsaved) return;
    unsaved.current = changed;
    return () => {
      unsaved.current = false;
    };
  }, [unsaved, changed]);
}

/** Mounted only while the dialog is open. */
function HoldWidgetView() {
  useHoldWidgetView(true);
  return null;
}

/** Keep the dialog title and Close button reachable while the editor scrolls. */
export function AutomationDialogContent({ children: [header, body], onBack, ...props }: Props) {
  const { t } = useTranslation();
  const unsaved = useRef(false);
  const focused = useRef<Element | null>(null);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!onBack) return;
    const leave = () => {
      if (!unsaved.current) return onBack();
      focused.current = document.activeElement;
      setAsking(true);
    };

    window.addEventListener('popstate', leave);
    return () => window.removeEventListener('popstate', leave);
  }, [onBack]);

  /** Radix closes the dialog after this event, unless something prevents it. */
  function askFirst(event: Pick<Event, 'defaultPrevented' | 'preventDefault'>) {
    if (event.defaultPrevented || !unsaved.current) return;
    event.preventDefault();
    focused.current = document.activeElement;
    setAsking(true);
  }

  return (
    <DialogContent
      {...props}
      className='automation-dialog flex min-w-0 flex-col overflow-hidden sm:max-w-[560px] [[data-dark-mode=true]_&]:[color-scheme:dark]'
      onEscapeKeyDown={(event) => {
        // Radix handles Escape on document capture, before the row picker can consume it.
        if (document.activeElement?.matches('[role="combobox"][aria-expanded="true"]')) event.preventDefault();
        askFirst(event);
      }}
      // A page window around the database would close with the same key.
      onKeyDown={(event) => event.key === 'Escape' && event.stopPropagation()}
      onInteractOutside={askFirst}
      onCloseClick={askFirst}
    >
      <HoldWidgetView />
      {header}
      <div className='-mx-5 -mb-4 min-h-0 overflow-y-auto px-5 pb-4 pt-1'>
        <UnsavedDraft.Provider value={unsaved}>{body}</UnsavedDraft.Provider>
      </div>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent
          className='sm:max-w-[400px]'
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (focused.current instanceof HTMLElement) focused.current.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t('dashboard.private.unsaved')}</AlertDialogTitle>
            <AlertDialogDescription className='sr-only'>{t('databaseAutomation.title')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('button.cancel')}</AlertDialogCancel>
            {/* The action closes the question, DialogClose the dialog below it. */}
            <DialogClose asChild>
              <AlertDialogAction className={buttonVariants({ variant: 'destructive' })}>
                {t('button.discard')}
              </AlertDialogAction>
            </DialogClose>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DialogContent>
  );
}
