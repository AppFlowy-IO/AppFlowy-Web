import { type Ref, useId } from 'react';

import { ReactComponent as ChevronDown } from '@/assets/icons/alt_arrow_down.svg';
import { ReactComponent as CheckedRadio } from '@/assets/icons/database-template/check-circle-filled.svg';
import { ReactComponent as UncheckedRadio } from '@/assets/icons/database-template/check-circle-outlined.svg';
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
import { cn } from '@/lib/utils';

export const focus =
  'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-border-theme-thick focus-visible:outline-offset-2';
export const rowFocus =
  'focus-visible:[outline-style:solid] focus-visible:outline-2 focus-visible:outline-border-theme-thick focus-visible:-outline-offset-2';

/** Keep native form, label and keyboard behavior beneath the database glyphs. */
export function TemplateChoiceField({
  checked,
  disabled,
  onChange,
  radioGroup,
  inputRef,
  className,
  children,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  radioGroup?: string;
  inputRef?: Ref<HTMLInputElement>;
  className?: string;
  children: string;
}) {
  const Radio = checked ? CheckedRadio : UncheckedRadio;

  return (
    <Label
      className={cn(
        'cursor-pointer text-sm font-normal text-text-primary max-sm:min-h-10',
        className,
        disabled && 'cursor-not-allowed text-text-tertiary'
      )}
    >
      <span className='relative flex h-5 w-5 shrink-0 items-center justify-center'>
        <input
          ref={inputRef}
          className='peer absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed'
          type={radioGroup ? 'radio' : 'checkbox'}
          name={radioGroup}
          checked={checked}
          disabled={disabled}
          onChange={(event) => {
            if (!disabled) onChange(event.currentTarget.checked);
          }}
        />
        <span className='pointer-events-none flex rounded-100 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-border-theme-thick peer-focus-visible:[outline-style:solid]'>
          {radioGroup ? (
            <Radio aria-hidden className={cn('h-4 w-4', checked ? 'text-text-action' : 'text-icon-secondary')} />
          ) : (
            <CheckboxIndicator checked={checked} />
          )}
        </span>
      </span>
      {children}
    </Label>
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
}: {
  label: string;
  testId: string;
  value: string;
  choices: { value: string; label: string }[];
  disabled?: boolean;
  onChange: (value: string) => void;
  showLabel?: boolean;
}) {
  const id = useId();
  const selected = choices.find((choice) => choice.value === value);

  return (
    <div className='flex min-w-0 flex-1 flex-col'>
      <Label htmlFor={id} className={showLabel ? 'mb-2 text-text-secondary sm:mb-1' : 'sr-only'}>
        {label}
      </Label>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type='button'
            variant='outline'
            id={id}
            data-testid={testId}
            data-value={value}
            aria-describedby={id + '-value'}
            disabled={disabled}
            className={cn(focus, 'h-10 w-full min-w-0 justify-between px-3 text-base sm:h-8 sm:px-2 sm:text-sm')}
          >
            <span className='truncate' id={id + '-value'}>
              {selected?.label}
            </span>
            <ChevronDown aria-hidden className='h-5 w-5 text-icon-secondary' />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align='start'
          aria-labelledby={id}
          className='max-h-[var(--radix-dropdown-menu-content-available-height)] w-[var(--radix-dropdown-menu-trigger-width)] min-w-0'
        >
          <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
            {choices.map((choice) => (
              <DropdownMenuRadioItem
                key={choice.value}
                value={choice.value}
                data-value={choice.value}
                className={cn(rowFocus, 'cursor-pointer gap-2 max-sm:min-h-10')}
              >
                <span className='truncate'>{choice.label}</span>
                {choice.value === value && <DropdownMenuItemTick aria-hidden />}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
