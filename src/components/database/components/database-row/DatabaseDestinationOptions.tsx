import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  type DatabaseChoice,
  DatabaseDestinationCatalog,
  type DatabaseRowDestination,
  verifyDatabaseChoice,
  type ResolveDatabaseChoice,
} from '@/application/database-row-destination';
import { ReactComponent as RestoreIcon } from '@/assets/icons/restore.svg';
import { DatabaseSourceIcon } from '@/components/_shared/view-icon/PageIcon';
import { useAppOperations, useAppOutline, useCurrentWorkspaceId } from '@/components/app/app.hooks';
import { rowFocus } from '@/components/database/components/template/TemplateChoices';
import { useWorkspaceDatabases } from '@/components/database/dashboard/hooks/useWorkspaceDatabases';
import { Button } from '@/components/ui/button';
import { DropdownMenuItemTick } from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { SearchInput } from '@/components/ui/search-input';

export const databaseOptionStyle = `w-full justify-start whitespace-normal text-left focus-visible:bg-fill-content-hover ${rowFocus}`;

interface DatabaseDestinationProps {
  excluding: string;
  onSelect: (destination: DatabaseRowDestination) => void;
  disabled?: boolean;
}

export function DatabaseDestinationOptions({ excluding, onSelect, disabled }: DatabaseDestinationProps) {
  const { t } = useTranslation();
  const untitled = t('untitled');
  const resolve = useMemo(() => DatabaseDestinationCatalog.forMove(excluding, untitled), [excluding, untitled]);

  return (
    <DatabaseDestinationList
      resolve={resolve}
      onSelect={onSelect}
      disabled={disabled}
      emptyLabel={t('grid.row.moveNoDatabases')}
      verifyAll
    />
  );
}

interface DatabaseDestinationListProps<T extends DatabaseRowDestination> {
  resolve: ResolveDatabaseChoice<T>;
  onSelect: (destination: T) => void;
  emptyLabel: string;
  disabled?: boolean;
  verifyAll?: boolean;
  label?: (choice: DatabaseChoice<T>) => string;
  isSelected?: (choice: DatabaseChoice<T>) => boolean;
  clear?: { label: string; onClear: () => void };
}

export function DatabaseDestinationList<T extends DatabaseRowDestination>({
  resolve,
  onSelect,
  emptyLabel,
  disabled,
  verifyAll,
  label = (choice) => choice.label,
  isSelected,
  clear,
}: DatabaseDestinationListProps<T>) {
  const { t } = useTranslation();
  const outline = useAppOutline();
  const { loadViewMeta } = useAppOperations();
  const [search, setSearch] = useState('');
  const workspaceId = useCurrentWorkspaceId();
  const { databases, loading, error } = useWorkspaceDatabases(workspaceId, true);
  const choices = useMemo(
    () => new DatabaseDestinationCatalog(databases).choices(outline ?? [], resolve),
    [databases, outline, resolve]
  );
  const [checking, setChecking] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const pending = useRef<DatabaseChoice<T>>();
  const alertRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    // On short screens the entire picker may have scrolled to the selected row.
    alertRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [error, unavailable]);

  useEffect(() => {
    setChecking(false);
    setUnavailable(false);

    return () => {
      pending.current = undefined;
    };
  }, [workspaceId, disabled]);

  const select = async (choice: DatabaseChoice<T>) => {
    if (disabled || pending.current) return;
    if (verifyAll || choice.fromCatalog) {
      pending.current = choice;
      setChecking(true);
      setUnavailable(false);
      const verified = workspaceId && (await verifyDatabaseChoice(workspaceId, loadViewMeta, choice).catch(() => false));

      if (pending.current !== choice) return;
      pending.current = undefined;
      setChecking(false);
      if (!verified) {
        setUnavailable(true);
        return;
      }
    }

    onSelect(choice.item);
  };

  const busy = loading || checking;
  const selected = isSelected && choices.find(isSelected);
  const query = search.trim().toLowerCase();
  const matches = choices.filter((choice) => label(choice).toLowerCase().includes(query));

  return (
    <>
      <div className='flex shrink-0 items-center gap-2'>
        <SearchInput
          className='flex-1'
          disabled={disabled}
          aria-label={t('settings.meetingNotes.search')}
          placeholder={t('settings.meetingNotes.search')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {busy && <Progress variant='primary' role='progressbar' aria-label={t('loading')} />}
      </div>
      {(error || unavailable) && (
        <p ref={alertRef} role='alert' className='shrink-0 px-2 pt-2 text-sm text-text-error'>
          {unavailable ? t('settings.meetingNotes.databaseUnavailable') : t('settings.meetingNotes.loadFailed')}
        </p>
      )}
      <div
        className={`appflowy-scroller mt-2 max-h-64 overflow-y-auto empty:hidden ${matches.length > 1 ? 'min-h-16' : 'min-h-8'}`}
      >
        {!loading && !error && !matches.length && (
          <p role='status' className='p-2 text-sm text-text-secondary'>
            {choices.length ? t('databaseSearch.noResults') : emptyLabel}
          </p>
        )}
        {matches.map((choice) => (
          <Button
            key={choice.item.id}
            className={`h-auto min-h-8 aria-pressed:bg-fill-content-visible aria-pressed:hover:bg-fill-content-visible-hover aria-pressed:focus-visible:bg-fill-content-visible-hover ${databaseOptionStyle}`}
            variant='ghost'
            aria-pressed={isSelected && choice === selected}
            // A known container and tab can be verified while the rest of
            // the catalog is loading. Standalone tabs may still be aliases.
            disabled={disabled || checking || (loading && !(verifyAll && choice.containerId))}
            onClick={() => void select(choice)}
          >
            <DatabaseSourceIcon view={choice.display} className='h-5 w-5 text-text-secondary' />
            <span className='min-w-0 break-words'>{label(choice)}</span>
            {choice === selected && <DropdownMenuItemTick className='shrink-0' />}
          </Button>
        ))}
        {clear && !query && (
          <Button variant='ghost' className={databaseOptionStyle} disabled={checking} onClick={clear.onClear}>
            <RestoreIcon aria-hidden='true' className='h-5 w-5 text-text-secondary' />
            {clear.label}
          </Button>
        )}
      </div>
    </>
  );
}
