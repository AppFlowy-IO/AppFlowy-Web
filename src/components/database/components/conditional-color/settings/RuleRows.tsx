/** The rows that the pages of the color rules are made of. */
import { ReactNode, useRef, useState } from 'react';

import { ReactComponent as BackIcon } from '@/assets/icons/alt_arrow_left.svg';
import { ReactComponent as ChevronIcon } from '@/assets/icons/alt_arrow_right.svg';
import { filterValueItemClassName } from '@/components/database/components/filters/value-controls/filter-value-item';
import { TemplateLabel } from '@/components/database/components/template/TemplateChoices';
import { Button } from '@/components/ui/button';
import { DropdownMenuItemTick, DropdownMenuLabel, dropdownMenuItemVariants } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/** Everything on a page is off while nothing can be stored, so the rows follow the `fieldset` around them. */
const disabledClassName = 'disabled:pointer-events-none disabled:text-text-tertiary [&:disabled_svg]:text-icon-tertiary';

export const ruleRowClassName = cn(filterValueItemClassName, disabledClassName);

export const destructiveRowClassName = cn(
  dropdownMenuItemVariants({ variant: 'destructive' }),
  'w-full text-left',
  disabledClassName
);

export function RulePageHeader({ title, backLabel, onBack }: { title: string; backLabel: string; onBack: () => void }) {
  return (
    <div className='sticky -top-2 z-[1] -mx-2 -mt-2 flex items-center gap-1 bg-surface-primary px-2 pb-1 pt-2'>
      <Button
        aria-label={backLabel}
        data-testid='color-rules-back'
        onClick={onBack}
        size='icon-sm'
        type='button'
        variant='ghost'
      >
        <BackIcon aria-hidden='true' className='h-5 w-5' />
      </Button>
      <h3 className='min-w-0 flex-1 truncate text-sm font-medium leading-5 text-text-primary'>{title}</h3>
    </div>
  );
}

export function RuleHint({ children, testId }: { children: string; testId?: string }) {
  return (
    <p className='px-2 py-1 text-xs text-text-secondary' data-testid={testId}>
      {children}
    </p>
  );
}

export function RuleSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div aria-label={title} role='group'>
      <DropdownMenuLabel aria-hidden='true'>{title}</DropdownMenuLabel>
      {children}
    </div>
  );
}

/** One of several choices, with a tick if it is the current one. */
export function RuleChoice({
  isSelected,
  onSelect,
  testId,
  children,
}: {
  isSelected: boolean;
  onSelect: () => void;
  testId: string;
  children: ReactNode;
}) {
  return (
    <button aria-pressed={isSelected} className={ruleRowClassName} data-testid={testId} onClick={onSelect} type='button'>
      {typeof children === 'string' ? <TemplateLabel>{children}</TemplateLabel> : children}
      {isSelected ? <DropdownMenuItemTick aria-hidden='true' /> : null}
    </button>
  );
}

/** A part of a rule and what it is set to. */
export function RulePartRow({
  part,
  label,
  value,
  opensPage = true,
  isOff = false,
  onSelect,
}: {
  part: string;
  label: string;
  value: string;
  /** Whether the part is chosen on a page of its own. */
  opensPage?: boolean;
  /** It does nothing for a moment. Unlike a disabled button, it keeps the focus. */
  isOff?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      aria-disabled={isOff || undefined}
      className={ruleRowClassName}
      data-row-id={`part:${part}`}
      data-testid={`color-rule-part-${part}`}
      onClick={isOff ? undefined : onSelect}
      type='button'
    >
      <span className='shrink-0'>{label}</span>
      <span className='ml-auto min-w-0 text-xs text-text-tertiary'>
        <TemplateLabel>{value}</TemplateLabel>
      </span>
      {opensPage ? <ChevronIcon aria-hidden='true' className='text-icon-tertiary' /> : null}
    </button>
  );
}

/** A text of up to two lines that shows in full under the pointer if it does not fit. */
export function TwoLines({ children }: { children: string }) {
  const text = useRef<HTMLSpanElement>(null);
  const [isOpen, setOpen] = useState(false);
  const isCut = () => !!text.current && text.current.scrollHeight > text.current.clientHeight;

  return (
    <Tooltip delayDuration={500} onOpenChange={(next) => setOpen(next && isCut())} open={isOpen}>
      <TooltipTrigger asChild>
        <span className='line-clamp-2 break-words' ref={text}>
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent className='max-w-xs break-words'>{children}</TooltipContent>
    </Tooltip>
  );
}
