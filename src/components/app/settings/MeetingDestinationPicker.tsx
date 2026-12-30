import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  meetingDatabaseView,
  meetingDestinationForView,
  type MeetingDestinationPurpose,
  sameMeetingDestination,
} from '@/application/integrations/meeting-filing';
import type { MeetingDestination } from '@/application/integrations/meeting-settings';
import { databaseCatalogViewToView, getDatabaseContainerEntries } from '@/application/services/domains/view';
import type { LoadViewMeta, View } from '@/application/types';
import { isDatabaseContainer } from '@/application/view-utils';
import { ReactComponent as ArrowIcon } from '@/assets/icons/alt_arrow_down.svg';
import { ReactComponent as DatabaseIcon } from '@/assets/icons/database.svg';
import { ReactComponent as LockIcon } from '@/assets/icons/lock.svg';
import { ReactComponent as PageIcon } from '@/assets/icons/page.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import { ReactComponent as RestoreIcon } from '@/assets/icons/restore.svg';
import { DatabaseSourceIcon } from '@/components/_shared/view-icon/PageIcon';
import { useAppOperations, useAppOutline, useCurrentWorkspaceId } from '@/components/app/app.hooks';
import { useMeetingDatabaseCreation } from '@/components/app/hooks/useMeetingDatabaseCreation';
import { rowFocus } from '@/components/database/components/template/TemplateChoices';
import { useWorkspaceDatabases } from '@/components/database/dashboard/hooks/useWorkspaceDatabases';
import { Button } from '@/components/ui/button';
import { DropdownMenuItemTick } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SearchInput } from '@/components/ui/search-input';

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

const optionStyle = `w-full justify-start whitespace-normal text-left focus-visible:bg-fill-content-hover ${rowFocus}`;

function CreateOption({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  const { enabled } = useMeetingDatabaseCreation();

  if (!enabled) return null;
  return (
    <Button variant='ghost' className={`mt-1 ${optionStyle}`} onClick={onClick}>
      <PlusIcon aria-hidden='true' className='h-5 w-5 text-text-secondary' />
      {t('settings.meetingNotes.createDatabase')}
    </Button>
  );
}

interface DatabaseChoice {
  item: Extract<MeetingDestination, { kind: 'database' }>;
  containerId?: string;
  display: View;
  label: string;
  fromCatalog: boolean;
}

// An unloaded database may have been removed, locked or made read-only since
// the last catalog refresh. Both its folder and its row tab must still agree.
async function verifyChoice(
  workspaceId: string,
  loadViewMeta: LoadViewMeta,
  { item, containerId }: DatabaseChoice,
  purpose: MeetingDestinationPurpose
) {
  const ids = containerId ? [containerId, item.id] : [item.id];
  const tabs = await Promise.all(
    ids.map(async (id) => {
      const meta = await loadViewMeta(id, undefined, { authoritative: true });

      return meetingDatabaseView(workspaceId, meta, { ...item, id }, purpose);
    })
  );

  return tabs.every((tab) => tab?.view_id === item.id);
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
  const outline = useAppOutline();
  const { loadViewMeta } = useAppOperations();
  const [search, setSearch] = useState('');
  const workspaceId = useCurrentWorkspaceId();
  const { databases, loading, error } = useWorkspaceDatabases(workspaceId, true);
  const choices = useMemo(() => {
    const entries = getDatabaseContainerEntries(databases, { includeStandalone: true });
    const catalog = new Map(entries.map((entry) => [entry.container.view_id, entry]));
    const options: DatabaseChoice[] = [];
    const seen = new Set<string>();
    const add = (view: View, path: string, fromCatalog: boolean) => {
      const entry = catalog.get(view.view_id);

      // A shallow container can already have permissions, even when its tabs
      // are missing. Project only the missing tab and retain the original view.
      const candidate =
        fromCatalog && entry && isDatabaseContainer(view)
          ? { ...view, children: [databaseCatalogViewToView(entry.databaseId, entry.primaryView)] }
          : view;
      const item = meetingDestinationForView(candidate, value, entry, purpose);

      if (item?.kind === 'database') {
        const container = isDatabaseContainer(view);
        const kind = container ? view.extra?.database_kind ?? entry?.container.database_kind : undefined;

        if (purpose === 'open' && kind !== 'meeting' && sources?.[item.databaseId] !== item.id) return;
        options.push({
          item,
          containerId: container ? view.view_id : undefined,
          display:
            container && entry && !view.extra?.database_kind
              ? {
                  ...databaseCatalogViewToView(entry.databaseId, entry.container),
                  icon: view.icon ?? entry.container.icon,
                }
              : view,
          label: `${path} · ${t('settings.meetingNotes.database')}`,
          fromCatalog,
        });
      }
    };

    const visit = (views: View[], parent = '') => {
      for (const view of views) {
        const path = [parent, view.name].filter(Boolean).join(' / ');
        const container = isDatabaseContainer(view);

        seen.add(view.view_id);
        add(view, path, container && !view.children?.length && catalog.has(view.view_id));
        if (!container && view.children?.length) visit(view.children, path);
      }
    };

    visit(outline ?? []);
    // Collapsed spaces do not necessarily include any child metadata.
    for (const { databaseId, container, primaryView } of entries) {
      if (seen.has(container.view_id) || seen.has(primaryView.view_id)) continue;
      add(databaseCatalogViewToView(databaseId, container), container.name, true);
    }

    return options;
  }, [databases, purpose, outline, sources, t, value]);
  const [checking, setChecking] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const pending = useRef<DatabaseChoice>();

  useEffect(
    () => () => {
      pending.current = undefined;
    },
    [workspaceId]
  );

  const select = async (choice: DatabaseChoice) => {
    if (pending.current) return;
    if (choice.fromCatalog) {
      pending.current = choice;
      setChecking(true);
      setUnavailable(false);
      const verified = workspaceId && (await verifyChoice(workspaceId, loadViewMeta, choice, purpose).catch(() => false));

      if (pending.current !== choice) return;
      pending.current = undefined;
      setChecking(false);
      if (!verified) {
        setUnavailable(true);
        return;
      }
    }

    onChange(choice.item);
  };

  const selected = choices.find(({ item, containerId }) => {
    if (!value) return false;
    if (value.kind === 'database' && value.id === containerId) {
      return value.databaseId === item.databaseId;
    }

    return sameMeetingDestination(value, item);
  });
  const query = search.trim().toLowerCase();
  const matches = choices.filter((choice) => choice.label.toLowerCase().includes(query));

  return (
    <>
      <SearchInput
        aria-label={t('settings.meetingNotes.search')}
        placeholder={t('settings.meetingNotes.search')}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className='appflowy-scroller mt-2 max-h-64 overflow-y-auto'>
        {(error || unavailable) && (
          <p role='alert' className='p-2 text-sm text-text-error'>
            {unavailable ? t('settings.meetingNotes.databaseUnavailable') : t('settings.meetingNotes.loadFailed')}
          </p>
        )}
        {!loading && !error && !matches.length && (
          <p role='status' className='p-2 text-sm text-text-secondary'>
            {choices.length ? t('databaseSearch.noResults') : t('settings.meetingNotes.noDatabases')}
          </p>
        )}
        {matches.map((choice) => (
          <Button
            key={choice.item.id}
            className={`h-auto min-h-8 aria-pressed:bg-fill-content-visible aria-pressed:hover:bg-fill-content-visible-hover aria-pressed:focus-visible:bg-fill-content-visible-hover ${optionStyle}`}
            variant='ghost'
            aria-pressed={choice === selected}
            disabled={loading || checking}
            onClick={() => void select(choice)}
          >
            <DatabaseSourceIcon view={choice.display} className='h-5 w-5 text-text-secondary' />
            <span className='min-w-0 break-words'>{choice.label}</span>
            {choice === selected && <DropdownMenuItemTick className='shrink-0' />}
          </Button>
        ))}
        {clearLabel && !query && (
          <Button
            variant='ghost'
            className={optionStyle}
            disabled={checking}
            onClick={() => onChange(undefined)}
          >
            <RestoreIcon aria-hidden='true' className='h-5 w-5 text-text-secondary' />
            {clearLabel}
          </Button>
        )}
      </div>
    </>
  );
}
