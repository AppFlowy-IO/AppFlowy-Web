import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  meetingDestinationForView,
  type MeetingDestinationPurpose,
  sameMeetingDestination,
} from '@/application/integrations/meeting-filing';
import type { MeetingDestination } from '@/application/integrations/meeting-settings';
import type { DatabaseContainerCatalogEntry } from '@/application/services/domains/view';
import type { View } from '@/application/types';
import { isDatabaseContainer } from '@/application/view-utils';
import { ReactComponent as ArrowIcon } from '@/assets/icons/alt_arrow_down.svg';
import { ReactComponent as DatabaseIcon } from '@/assets/icons/database.svg';
import { ReactComponent as LockIcon } from '@/assets/icons/lock.svg';
import { ReactComponent as PageIcon } from '@/assets/icons/page.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import { useMeetingDatabaseCreation } from '@/components/app/hooks/useMeetingDatabaseCreation';
import {
  DatabaseDestinationList,
  databaseOptionStyle,
} from '@/components/database/components/database-row/DatabaseDestinationOptions';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

import { MeetingDatabaseDialog } from './MeetingDatabaseDialog';

interface PickerProps {
  value?: MeetingDestination;
  label?: string;
  clearLabel?: string;
  inherited?: MeetingDestination;
  onChange: (value?: MeetingDestination) => void;
  disabled: boolean;
  container: HTMLElement | null;
  allowCreate?: boolean;
}

export function MeetingDestinationPicker({
  value,
  inherited,
  clearLabel,
  label,
  onChange,
  disabled,
  container,
  allowCreate,
}: PickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const current = value ?? inherited;
  const name =
    current?.kind === 'privateSpace'
      ? t('settings.meetingNotes.private')
      : current?.name || t('settings.meetingNotes.chooseDatabase');

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant='outline'
            disabled={disabled}
            aria-label={[label ?? t('settings.meetingNotes.destination'), name].join(' ')}
            className='h-auto min-h-8 w-full min-w-0 max-w-sm shrink justify-start whitespace-normal text-left focus-visible:border-border-theme-thick focus-visible:ring-1 focus-visible:ring-border-theme-thick sm:w-1/3'
          >
            {current?.kind === 'database' && <DatabaseIcon aria-hidden='true' className='h-5 w-5 text-text-secondary' />}
            {current?.kind === 'privateSpace' && <LockIcon aria-hidden='true' className='h-5 w-5 text-text-secondary' />}
            {current?.kind === 'page' && <PageIcon aria-hidden='true' className='h-5 w-5 text-text-secondary' />}
            <span className='min-w-0 break-words'>{name}</span>
            <ArrowIcon aria-hidden='true' className='ml-auto h-5 w-5 text-text-secondary' />
          </Button>
        </PopoverTrigger>
        <PopoverContent container={container} align='end' className='w-80 max-w-full p-2'>
          {open && !disabled && (
            <>
              <MeetingDestinationOptions
                value={current}
                clearLabel={clearLabel}
                onChange={(next) => {
                  onChange(next);
                  setOpen(false);
                }}
              />
              {allowCreate && (
                <CreateOption
                  onClick={() => {
                    setOpen(false);
                    setCreating(true);
                  }}
                />
              )}
            </>
          )}
        </PopoverContent>
      </Popover>
      {allowCreate && creating && !disabled && (
        <MeetingDatabaseDialog onCreated={onChange} onClose={() => setCreating(false)} />
      )}
    </>
  );
}

function CreateOption({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  const { enabled } = useMeetingDatabaseCreation();

  if (!enabled) return null;
  return (
    <Button variant='ghost' className={`mt-1 ${databaseOptionStyle}`} onClick={onClick}>
      <PlusIcon aria-hidden='true' className='h-5 w-5 text-text-secondary' />
      {t('settings.meetingNotes.createDatabase')}
    </Button>
  );
}

export function MeetingDestinationOptions({
  value,
  clearLabel,
  onChange,
  purpose = 'file',
  sources,
}: Pick<PickerProps, 'value' | 'clearLabel' | 'onChange'> & {
  purpose?: MeetingDestinationPurpose;
  sources?: Record<string, string>;
}) {
  const { t } = useTranslation();
  const resolve = useCallback(
    (view: View, entry?: DatabaseContainerCatalogEntry) => {
      // The catalog lists a multi-tab container only once. Resolve its own
      // linked tab, even when a different database is currently selected.
      let preferred = value;

      if (purpose === 'move' && sources) {
        const databaseId = view.extra?.database_id || entry?.databaseId ||
          view.children?.find((tab) => tab.extra?.database_id)?.extra?.database_id;

        if (databaseId && sources[databaseId]) {
          preferred = { kind: 'database', databaseId, id: sources[databaseId], name: view.name };
        }
      }

      const item = meetingDestinationForView(view, preferred, entry, purpose);

      if (item?.kind !== 'database') return;
      if (purpose === 'file') return item;
      // The resolver falls back to the primary tab if a saved tab is gone or locked.
      const saved = sources?.[item.databaseId];

      if (saved) return item.id === saved ? item : undefined;
      const kind = isDatabaseContainer(view) ? view.extra?.database_kind ?? entry?.container.database_kind : undefined;

      if (kind === 'meeting') return item;
    },
    [value, purpose, sources]
  );

  return (
    <DatabaseDestinationList
      resolve={resolve}
      onSelect={onChange}
      emptyLabel={t('settings.meetingNotes.noDatabases')}
      label={({ path }) => `${path} · ${t('settings.meetingNotes.database')}`}
      isSelected={({ item, containerId }) => {
        if (!value) return false;
        if (value.kind === 'database' && (purpose === 'move' || value.id === containerId)) {
          return value.databaseId === item.databaseId;
        }

        return sameMeetingDestination(value, item);
      }}
      clear={clearLabel ? { label: clearLabel, onClear: () => onChange(undefined) } : undefined}
    />
  );
}
