import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { meetingDestinationForView, sameMeetingDestination } from '@/application/integrations/meeting-filing';
import type { MeetingDestination } from '@/application/integrations/meeting-settings';
import { getDatabaseContainerEntries } from '@/application/services/domains/view';
import type { View } from '@/application/types';
import { isDatabaseContainer } from '@/application/view-utils';
import { ReactComponent as DatabaseIcon } from '@/assets/icons/database.svg';
import { ReactComponent as LockIcon } from '@/assets/icons/lock.svg';
import { ReactComponent as ArrowIcon } from '@/assets/icons/triangle_down.svg';
import { useAppOutline, useCurrentWorkspaceId } from '@/components/app/app.hooks';
import { useWorkspaceDatabases } from '@/components/database/dashboard/hooks/useWorkspaceDatabases';
import { Button } from '@/components/ui/button';
import { DropdownMenuItemTick } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SearchInput } from '@/components/ui/search-input';

interface PickerProps {
  value?: MeetingDestination;
  forRule?: boolean;
  onChange: (value?: MeetingDestination) => void;
  disabled: boolean;
  container: HTMLElement | null;
}

export function MeetingDestinationPicker({ value, forRule = false, onChange, disabled, container }: PickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const label =
    value?.kind === 'privateSpace'
      ? t('settings.meetingNotes.private')
      : value?.kind === 'database'
      ? `${value.name} · ${t('settings.meetingNotes.database')}`
      : value?.name || t(forRule ? 'settings.meetingNotes.chooseDestination' : 'settings.meetingNotes.workspaceDefault');

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant='outline'
          disabled={disabled}
          aria-labelledby='meeting-destination meeting-destination-value'
          className='h-auto min-h-12 w-full min-w-0 max-w-sm shrink justify-start whitespace-normal text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick sm:w-1/3'
        >
          {value?.kind === 'database' && <DatabaseIcon aria-hidden='true' className='h-4 w-4 text-icon-secondary' />}
          {value?.kind === 'privateSpace' && <LockIcon aria-hidden='true' className='h-4 w-4 text-icon-secondary' />}
          <span id='meeting-destination-value' className='min-w-0 break-words'>
            {label}
          </span>
          <ArrowIcon aria-hidden='true' className='ml-auto h-4 w-3 text-icon-secondary' />
        </Button>
      </PopoverTrigger>
      <PopoverContent container={container} align='end' className='w-80 max-w-full p-2'>
        {open && (
          <MeetingDestinationOptions
            value={value}
            forRule={forRule}
            onChange={(next) => {
              onChange(next);
              setOpen(false);
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function MeetingDestinationOptions({ value, forRule, onChange }: Pick<PickerProps, 'value' | 'forRule' | 'onChange'>) {
  const { t } = useTranslation();
  const outline = useAppOutline();
  const [search, setSearch] = useState('');
  const workspaceId = useCurrentWorkspaceId();
  const { databases, loading } = useWorkspaceDatabases(workspaceId, true);
  const choices = useMemo(() => {
    const entries = getDatabaseContainerEntries(databases, { includeStandalone: true });
    const catalog = new Map(entries.map((entry) => [entry.container.view_id, entry]));
    const options: { label: string; item?: MeetingDestination; containerId?: string }[] = [
      ...(forRule ? [] : [{ label: t('settings.meetingNotes.workspaceDefault') }]),
      { label: t('settings.meetingNotes.private'), item: { kind: 'privateSpace' } },
    ];
    const visit = (views: View[], parent = '') => {
      for (const view of views) {
        const item = meetingDestinationForView(view, value, catalog.get(view.view_id));
        const path = [parent, view.name].filter(Boolean).join(' / ');

        if (item)
          options.push({
            item,
            containerId: isDatabaseContainer(view) ? view.view_id : undefined,
            label: item.kind === 'database' ? `${path} · ${t('settings.meetingNotes.database')}` : path,
          });
        if (!isDatabaseContainer(view) && view.children?.length) visit(view.children, path);
      }
    };

    visit(outline ?? []);
    return options;
  }, [databases, forRule, outline, t, value]);
  const selected = choices.find(({ item, containerId }) => {
    if (!value) return !item;
    if (value.kind === 'database' && item?.kind === 'database' && value.id === containerId) {
      return value.databaseId === item.databaseId;
    }

    return sameMeetingDestination(value, item);
  });
  const query = search.trim().toLowerCase();

  return (
    <>
      <SearchInput
        aria-label={t('settings.meetingNotes.search')}
        placeholder={t('settings.meetingNotes.search')}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className='appflowy-scroller mt-2 max-h-64 overflow-y-auto'>
        {choices
          .filter((choice) => choice.label.toLowerCase().includes(query))
          .map((choice) => (
            <Button
              key={choice.item && 'id' in choice.item ? choice.item.id : choice.item?.kind ?? 'default'}
              className='h-auto min-h-8 w-full justify-start whitespace-normal text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick'
              variant='ghost'
              aria-pressed={choice === selected}
              disabled={loading && choice.item?.kind === 'database'}
              onClick={() => onChange(choice.item)}
            >
              <span className='min-w-0 break-words'>{choice.label}</span>
              {choice === selected && <DropdownMenuItemTick className='shrink-0' />}
            </Button>
          ))}
      </div>
    </>
  );
}
