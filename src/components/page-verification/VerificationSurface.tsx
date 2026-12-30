import {
  KeyboardEvent,
  MouseEvent,
  MutableRefObject,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react';

import { MobileSheet } from '@/components/_shared/mobile-drawer/MobileSheet';
import { DropdownMenuLabel } from '@/components/ui/dropdown-menu';
import { PopoverContent } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

import { stopRepeatedPress } from './useDoublePressGuard';
import { VerificationBackHeader, verificationPopoverClassName, VerificationSheetContext } from './VerificationPanels';

function focusStep(step: HTMLElement | null, byPointer: boolean, inSheet: boolean) {
  // The keyboard of a phone comes with the focus and covers the sheet.
  const input = inSheet && byPointer ? null : step?.querySelector('input');
  // Opened with a pointer, no row looks chosen, but the arrow keys work.
  const control = step?.querySelector<HTMLElement>(byPointer ? '[role="menu"]' : '[role="menuitem"], button:enabled');

  (input ?? control ?? step)?.focus({ preventScroll: true });
  input?.select();
}

/**
 * Keeps the focus in the popover. What had it goes away with every step and is disabled by a
 * request, and a dialog around the popover would then take the focus and close the popover.
 */
function StepContent({
  byPointer,
  pending,
  children,
}: {
  byPointer: MutableRefObject<boolean>;
  pending: boolean;
  children: ReactNode;
}) {
  const inSheet = useContext(VerificationSheetContext);
  const ref = useRef<HTMLDivElement>(null);
  const lastFocused = useRef<HTMLElement>();

  useLayoutEffect(() => focusStep(ref.current, byPointer.current, inSheet), [byPointer, inSheet]);

  useLayoutEffect(() => {
    const step = ref.current;

    if (pending && !step?.contains(document.activeElement)) step?.focus({ preventScroll: true });
    if (!pending && document.activeElement === step) lastFocused.current?.focus({ preventScroll: true });
  }, [pending]);

  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={cn(
        'outline-none',
        // What has the focus scrolls clear of a button that stays at the bottom.
        inSheet ? 'text-base text-text-primary' : '-mx-2 min-h-0 scroll-pb-20 overflow-y-auto px-2'
      )}
      onFocus={(event) => {
        if (event.target !== event.currentTarget) lastFocused.current = event.target;
      }}
      onBlur={(event) => {
        // Enter leaves the date field for no other element.
        if (document.activeElement === document.body && !(event.relatedTarget instanceof Element)) {
          ref.current?.focus({ preventScroll: true });
        }
      }}
    >
      {children}
    </div>
  );
}

/** What the steps stand in: the popover of the button, or a bottom sheet on phones. */
export function VerificationSurface({
  step,
  title,
  labelled,
  pending,
  container,
  byPointer,
  guardClick,
  onBack,
  onClose,
  focusTrigger,
  children,
}: {
  step: string;
  title: string;
  /** The popover shows the title above the step, also without a way back. */
  labelled: boolean;
  pending: boolean;
  container?: HTMLElement | null;
  /** Whether the last press on the button or in here came from a pointer. */
  byPointer: MutableRefObject<boolean>;
  guardClick: (event: MouseEvent) => void;
  onBack?: () => void;
  onClose: () => void;
  focusTrigger: () => void;
  children: ReactNode;
}) {
  const inSheet = useContext(VerificationSheetContext);

  // Pointer actions must not reopen the tooltip by focusing the badge after the pointer has left.
  // Keyboard users still regain focus, unless a dialog that follows has taken it.
  const returnsFocus = useCallback(() => !byPointer.current && document.activeElement === document.body, [byPointer]);

  // Escape closes the popover before the key could reach a handler in it.
  useEffect(() => {
    const noteKey = () => {
      byPointer.current = false;
    };

    window.addEventListener('keydown', noteKey, true);
    return () => window.removeEventListener('keydown', noteKey, true);
  }, [byPointer]);

  // The popover gives the focus back itself, the sheet does not.
  useEffect(() => {
    if (!inSheet) return;
    return () => {
      if (returnsFocus()) focusTrigger();
    };
  }, [focusTrigger, inSheet, returnsFocus]);

  const events = {
    onPointerDownCapture: () => {
      byPointer.current = true;
    },
    onClickCapture: guardClick,
    onKeyDownCapture: (event: KeyboardEvent) => {
      stopRepeatedPress(event);
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    },
    // The search takes Enter, Tab and the arrows of the whole page to move through its results.
    onKeyDown: (event: KeyboardEvent) => event.stopPropagation(),
    onClick: (event: MouseEvent) => event.stopPropagation(),
  };
  const content = (
    <StepContent key={step} byPointer={byPointer} pending={pending}>
      {children}
    </StepContent>
  );

  if (inSheet) {
    return (
      <span
        className='contents'
        {...events}
        onClick={(event) => {
          event.stopPropagation();
          // The sheet waits for the click of a touch beside it at the document, where it no longer arrives.
          if (!(event.target as Element).closest('[data-sheet]')) onClose();
        }}
      >
        <MobileSheet
          open
          sheet='verification'
          title={title}
          onBack={
            onBack &&
            (() => {
              if (!pending) onBack();
            })
          }
          onOpenChange={onClose}
        >
          {content}
        </MobileSheet>
      </span>
    );
  }

  return (
    <PopoverContent
      {...events}
      container={container}
      align='start'
      collisionPadding={8}
      aria-label={title}
      onOpenAutoFocus={(event) => {
        // Only when a modal window around the button has taken the focus back from the step.
        event.preventDefault();
        focusStep(event.currentTarget as HTMLElement, byPointer.current, false);
      }}
      onCloseAutoFocus={(event) => {
        if (!returnsFocus()) event.preventDefault();
        byPointer.current = false;
      }}
      className={cn(
        verificationPopoverClassName,
        'flex max-h-[var(--radix-popover-content-available-height)] w-[280px] flex-col'
      )}
    >
      {onBack ? (
        <VerificationBackHeader title={title} disabled={pending} onBack={onBack} />
      ) : (
        labelled && <DropdownMenuLabel>{title}</DropdownMenuLabel>
      )}
      {content}
    </PopoverContent>
  );
}
