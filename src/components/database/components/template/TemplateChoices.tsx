import { type Ref, useId, useLayoutEffect, useRef, useState } from 'react';

import { ReactComponent as ChevronDown } from '@/assets/icons/alt_arrow_down.svg';
import { Button } from '@/components/ui/button';
import { CheckboxIndicator } from '@/components/ui/checkbox-indicator';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItemTick,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { preventTooltipOnFocus, Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export const focus =
  'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-border-theme-thick focus-visible:outline-offset-2';
export const templateDialogAction = `${focus} h-10 text-base sm:h-8 sm:min-w-20 sm:text-sm`;
export const rowFocus =
  'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-border-theme-thick focus-visible:-outline-offset-2';

/** Keep native form, label and keyboard behavior beneath the database glyphs. */
export function TemplateChoiceField({
  checked,
  disabled,
  onChange,
  descriptionId,
  inputRef,
  className,
  children,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  descriptionId?: string;
  inputRef?: Ref<HTMLInputElement>;
  className?: string;
  children: string;
}) {
  return (
    <Label
      className={cn(
        'group/choice cursor-pointer text-sm font-normal text-text-primary max-sm:min-h-10',
        '[&:has(:disabled)]:cursor-not-allowed [&:has(:disabled)]:text-text-tertiary',
        className
      )}
    >
      <span className='relative flex h-5 w-5 shrink-0 items-center justify-center'>
        <input
          ref={inputRef}
          aria-describedby={descriptionId}
          className='peer absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed'
          type='checkbox'
          checked={checked}
          disabled={disabled}
          onChange={(event) => {
            if (!disabled) onChange(event.currentTarget.checked);
          }}
        />
        <span className='pointer-events-none flex rounded-100 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-border-theme-thick peer-focus-visible:[outline-style:solid] peer-disabled:[&_svg]:!text-icon-tertiary'>
          <CheckboxIndicator
            checked={checked}
            className={
              checked ? 'group-hover/choice:text-text-action-hover' : 'group-hover/choice:text-border-primary-hover'
            }
          />
        </span>
      </span>
      {children}
    </Label>
  );
}

function isTruncated(label: HTMLElement | null) {
  return !!label && (label.scrollWidth > label.clientWidth || label.scrollHeight > label.clientHeight);
}

/** Keep Radix menu selection and button state on the control, with the hint anchored to its text. */
export function TemplateLabel({
  children,
  id,
  multiline = false,
}: {
  children: string;
  id?: string;
  multiline?: boolean;
}) {
  const label = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [focusable, setFocusable] = useState(false);

  // The editor banner has no enclosing control. Only add a Tab stop when
  // the database name no longer fits, including after a window resize.
  useLayoutEffect(() => {
    const text = label.current;

    if (!multiline || !text) return;
    const measure = () => {
      const clipped = isTruncated(text);

      setFocusable(clipped);
      if (!clipped) setOpen(false);
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);

    observer.observe(text);
    return () => observer.disconnect();
  }, [children, multiline]);

  useLayoutEffect(() => {
    const control = multiline ? label.current : label.current?.closest<HTMLElement>('button, [role^="menuitem"]');

    if (!control) return;
    let timer: number;

    const focus = () => {
      if (!control.matches(':focus-visible') || !isTruncated(label.current)) return;
      timer = window.setTimeout(() => setOpen(isTruncated(label.current)), 500);
    };

    const blur = () => {
      window.clearTimeout(timer);
      setOpen(false);
    };

    control.addEventListener('focus', focus);
    control.addEventListener('blur', blur);
    return () => {
      window.clearTimeout(timer);
      control.removeEventListener('focus', focus);
      control.removeEventListener('blur', blur);
    };
  }, [multiline]);

  return (
    <Tooltip delayDuration={500} open={open} onOpenChange={(next) => setOpen(next && isTruncated(label.current))}>
      <TooltipTrigger asChild onFocus={multiline ? preventTooltipOnFocus : undefined}>
        <span
          ref={label}
          id={id}
          tabIndex={focusable ? 0 : undefined}
          className={multiline ? cn('line-clamp-2 min-w-0 break-words', focus) : 'block min-w-0 truncate'}
        >
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent sideOffset={4} className='max-w-xs break-words'>
        {children}
      </TooltipContent>
    </Tooltip>
  );
}

export function TemplateSelect({
  label,
  testId,
  value,
  choices,
  disabled,
  onChange,
  showLabel = true,
  wrapChoices = false,
}: {
  label: string;
  testId: string;
  value: string;
  choices: { value: string; label: string }[];
  disabled?: boolean;
  onChange: (value: string) => void;
  showLabel?: boolean;
  /** For long choices that only differ at the end, which a shortened row would hide. */
  wrapChoices?: boolean;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const current = useRef<HTMLDivElement>(null);
  const selected = choices.find((choice) => choice.value === value);

  return (
    <div className='flex min-w-0 flex-1 flex-col'>
      <Label htmlFor={id} className={showLabel ? 'mb-2 font-normal text-text-secondary sm:mb-1' : 'sr-only'}>
        {label}
      </Label>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger ref={trigger} asChild>
          <Button
            type='button'
            variant='outline'
            id={id}
            data-testid={testId}
            data-value={value}
            aria-describedby={id + '-value'}
            disabled={disabled}
            className='h-10 w-full min-w-0 justify-between px-3 text-base focus-visible:border-border-theme-thick focus-visible:ring-1 focus-visible:ring-border-theme-thick data-[state=open]:border-border-theme-thick data-[state=open]:ring-1 data-[state=open]:ring-border-theme-thick sm:h-8 sm:px-2 sm:text-sm'
          >
            <TemplateLabel id={id + '-value'}>{selected?.label ?? ''}</TemplateLabel>
            <ChevronDown aria-hidden className='h-5 w-5 text-icon-secondary' />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align='start'
          aria-labelledby={id}
          onFocus={(event) => {
            if (event.target !== event.currentTarget || !current.current) return;
            event.preventDefault();
            current.current.focus();
          }}
          onKeyDownCapture={(event) => {
            if (event.key !== 'Tab') return;
            // Radix menus trap Tab. A field lets the browser move to the
            // next or previous control from the trigger, dismissing the list.
            event.stopPropagation();
            trigger.current?.focus({ preventScroll: true });
          }}
          className='max-h-[var(--radix-dropdown-menu-content-available-height)] w-[var(--radix-dropdown-menu-trigger-width)] min-w-0'
        >
          <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
            {choices.map((choice) => (
              <DropdownMenuRadioItem
                key={choice.value}
                ref={choice.value === value ? current : undefined}
                value={choice.value}
                data-value={choice.value}
                className={cn(rowFocus, 'cursor-pointer gap-2 max-sm:min-h-10')}
              >
                {wrapChoices ? (
                  <span className='min-w-0 break-words'>{choice.label}</span>
                ) : (
                  <TemplateLabel>{choice.label}</TemplateLabel>
                )}
                {choice.value === value && <DropdownMenuItemTick aria-hidden />}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
