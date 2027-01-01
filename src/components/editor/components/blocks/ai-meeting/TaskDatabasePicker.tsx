import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as ChevronDown } from '@/assets/icons/alt_arrow_down.svg';
import { rowFocus, TemplateLabel } from '@/components/database/components/template/TemplateChoices';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItemTick, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { SearchInput } from '@/components/ui/search-input';
import { cn } from '@/lib/utils';

interface Props {
  value: string;
  label?: string;
  location?: boolean;
  choices: { value: string; label: string }[];
  disabled: boolean;
  onChange: (value: string) => void;
}

/** Filter visible destinations locally. Keep long lists scrollable in the chat panel. */
export function TaskDatabasePicker({ value, choices, disabled, onChange, label, location }: Props) {
  const { t } = useTranslation();
  const id = useId();
  const placeholder = t(location ? 'document.aiMeeting.databaseTasks.searchLocations' : 'settings.meetingNotes.search');
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const first = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const filter = query.trim().toLowerCase();
  const matches = filter ? choices.filter((item) => item.value && item.label.toLowerCase().includes(filter)) : choices;
  const selected = choices.find((choice) => choice.value === value);

  return (
    <div className='flex min-w-0 flex-col'>
      <Label htmlFor={id} className='mb-2 font-normal text-text-secondary sm:mb-1'>
        {label ?? t('document.aiMeeting.databaseTasks.destination')}
      </Label>
      <DropdownMenu modal={false} onOpenChange={(open) => { if (!open) setQuery(''); }}>
        <DropdownMenuTrigger ref={trigger} asChild>
          <Button
            type='button'
            variant='outline'
            id={id}
            data-testid={location ? 'task-destination-parent' : 'task-destination'}
            data-value={value}
            aria-describedby={id + '-value'}
            disabled={disabled}
            className='h-10 min-w-0 justify-between px-3 text-base data-[state=open]:border-border-theme-thick sm:h-8 sm:px-2 sm:text-sm'
          >
            <TemplateLabel id={id + '-value'}>{selected?.label ?? ''}</TemplateLabel>
            <ChevronDown aria-hidden className='h-5 w-5 text-icon-secondary' />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align='start'
          aria-labelledby={id}
          className='flex max-h-[var(--radix-dropdown-menu-content-available-height)] w-[var(--radix-dropdown-menu-trigger-width)] min-w-0 flex-col gap-2 overflow-hidden'
          onFocus={(event) => {
            if (event.target !== event.currentTarget) return;
            event.preventDefault();
            search.current?.focus({ preventScroll: true });
          }}
          onKeyDownCapture={(event) => {
            if (event.key !== 'Tab') return;
            event.stopPropagation();
            trigger.current?.focus({ preventScroll: true });
          }}
        >
          <SearchInput
            inputRef={search}
            aria-label={placeholder}
            placeholder={placeholder}
            className='shrink-0 max-sm:h-10'
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              // Leave text editing and IME input to the field instead of Radix typeahead.
              if (event.key === 'Escape') return;
              event.stopPropagation();
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'ArrowDown') first.current?.focus();
              if (event.key === 'Enter' && filter && matches.length === 1) first.current?.click();
            }}
          />
          <DropdownMenuRadioGroup className='max-h-72 overflow-y-auto overscroll-contain' value={value} onValueChange={onChange}>
            {matches.map((item, index) => (
              <DropdownMenuRadioItem
                key={item.value}
                ref={index === 0 ? first : undefined}
                value={item.value}
                data-value={item.value}
                className={cn(rowFocus, 'cursor-pointer gap-2 hover:bg-fill-content-hover max-sm:min-h-10')}
                onPointerMove={(event) => { if (document.activeElement === search.current) event.preventDefault(); }}
                onPointerLeave={(event) => { if (document.activeElement === search.current) event.preventDefault(); }}
              >
                <span className='min-w-0 break-words'>{item.label}</span>
                {value === item.value && <DropdownMenuItemTick aria-hidden />}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {!matches.length && <p role='status' className='p-2 text-sm text-text-secondary'>{t('databaseSearch.noResults')}</p>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
