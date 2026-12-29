import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { FieldType } from '@/application/database-yjs/database.type';
import { ReactComponent as FilterIcon } from '@/assets/icons/filter.svg';
import { DatabasePropertyPicker } from '@/components/database/components/conditions/DatabasePropertyPicker';
import { FieldTypeIcon } from '@/components/database/components/field/FieldTypeIcon';
import { FilterChipButton } from '@/components/database/components/filters/FilterChipButton';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuItemTick,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { focus } from './MeetingSection';

type FilterProps = {
  active: boolean;
  visible: boolean;
  toggle: () => void;
};

export function MeetingLocationFilter({ active, visible, toggle }: FilterProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const label = t('grid.settings.filter');
  const fieldName = t('meetings.filedIn');

  // The combined history supports one filing_label condition across all source databases.
  return (
    <DatabasePropertyPicker
      open={open}
      onOpenChange={setOpen}
      onSelect={toggle}
      searchPlaceholder={t('grid.settings.filterBy')}
      properties={[{ id: 'filing_label', name: fieldName }]}
      renderProperty={() => (
        <span className='flex items-center gap-2'>
          <FieldTypeIcon type={FieldType.SingleSelect} className='h-5 w-5' />
          {fieldName}
        </span>
      )}
      asChild
    >
      <div>
        <Tooltip delayDuration={500}>
          <TooltipTrigger asChild>
            <Button
              type='button'
              variant='ghost'
              size='icon'
              aria-label={label}
              aria-pressed={active}
              aria-expanded={open || visible}
              onClick={(event) => {
                event.stopPropagation();
                if (active || visible) toggle();
                else setOpen(true);
              }}
              className={cn(focus, active && 'text-icon-info-thick')}
            >
              <FilterIcon aria-hidden='true' className='h-5 w-5' />
            </Button>
          </TooltipTrigger>
          <TooltipContent sideOffset={4}>{label}</TooltipContent>
        </Tooltip>
      </div>
    </DatabasePropertyPicker>
  );
}

type ChoicesProps = {
  locations: string[];
  value?: string;
  onChange: (location?: string) => void;
};

export function MeetingLocationChoices({ locations, value, onChange }: ChoicesProps) {
  const { t } = useTranslation();

  return (
    <>
      <DropdownMenuLabel>{t('meetings.filedIn')}</DropdownMenuLabel>
      {value !== undefined && (
        <DropdownMenuItem onSelect={() => onChange()}>{t('grid.filter.clearSelection')}</DropdownMenuItem>
      )}
      {locations.map((location) => {
        const label = location || t('grid.textFilter.isEmpty');
        const selected = value === location;

        return (
          <DropdownMenuItem
            key={location}
            role='menuitemradio'
            aria-checked={selected}
            className={cn(selected && 'bg-fill-theme-select')}
            onSelect={() => onChange(location)}
          >
            <span className='truncate' title={label}>
              {label}
            </span>
            {selected && <DropdownMenuItemTick />}
          </DropdownMenuItem>
        );
      })}
    </>
  );
}

export function MeetingLocationChip(props: ChoicesProps) {
  const { t } = useTranslation();
  const active = props.value !== undefined;
  const fieldName = t('meetings.filedIn');
  // History drops its location labels when access fails. Keep Clear available in that state.
  const label =
    props.value !== undefined && props.locations.includes(props.value)
      ? fieldName + ': ' + (props.value || t('grid.textFilter.isEmpty'))
      : fieldName;

  return (
    <div className='px-4'>
      <DropdownMenu defaultOpen={!active}>
        <DropdownMenuTrigger asChild>
          <FilterChipButton
            active={active}
            className={cn(focus, 'max-w-full')}
            renderIcon={(className) => <FieldTypeIcon type={FieldType.SingleSelect} className={className} />}
          >
            {label}
          </FilterChipButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align='start'
          collisionPadding={8}
          aria-label={fieldName}
          className='w-72 max-w-[calc(100vw-16px)]'
        >
          <MeetingLocationChoices {...props} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
