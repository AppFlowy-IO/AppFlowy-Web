import { memo, RefObject } from 'react';
import { useTranslation } from 'react-i18next';

import { ViewLayout } from '@/application/types';
import { ReactComponent as DatabaseIcon } from '@/assets/icons/database.svg';
import { ReactComponent as CheckIcon } from '@/assets/icons/tick.svg';
import PageIcon from '@/components/_shared/view-icon/PageIcon';
import { formatCandidatePath } from '@/components/database/components/property/relation/relationDatabaseCandidates';

import { WidgetSourceDatabase } from './source-databases';
import { PickerList, PickerLoadFailed, PickerLoading, PickerNoResults, PickerRow } from './WidgetSourceList';

interface WidgetDatabaseRowProps {
  database: WidgetSourceDatabase;
  /** The names of the pages around the database, once they are known. */
  location?: string[];
  /** The widget shows this database now. */
  selected: boolean;
  disabled: boolean;
  onPick: (database: WidgetSourceDatabase) => void;
}

/** The name of a database and, below it, where the database is: a long location is shortened, and all of it shows on hover. */
const WidgetDatabaseRow = memo(function WidgetDatabaseRow({
  database,
  location = [],
  selected,
  disabled,
  onPick,
}: WidgetDatabaseRowProps) {
  const texts = [database.name, location.join(' / ')].filter(Boolean);

  return (
    <PickerRow
      attrs={{
        role: 'option',
        'aria-label': texts.join(', '),
        'aria-selected': selected ? 'true' : 'false',
        'data-database-id': database.databaseId,
      }}
      className='group h-auto py-1.5 aria-selected:bg-fill-theme-select'
      disabled={disabled}
      onActivate={() => onPick(database)}
      testId='dashboard-widget-picker-database'
    >
      <span className='flex h-5 w-5 shrink-0 items-center justify-center text-sm leading-5'>
        {database.icon?.value ? (
          <PageIcon hideLayoutFallback iconSize={20} view={{ icon: database.icon, layout: ViewLayout.Grid }} />
        ) : (
          <DatabaseIcon aria-hidden='true' className='text-icon-primary group-disabled:text-icon-tertiary' />
        )}
      </span>
      <span className='flex min-w-0 flex-1 flex-col' title={texts.join('\n')}>
        <span className='truncate'>{database.name}</span>
        {/* This line is there before the location is known, so that no row moves. */}
        <span className='h-[18px] truncate text-xs leading-[18px] text-text-secondary group-disabled:text-text-tertiary'>
          {formatCandidatePath(location)}
        </span>
      </span>
      {selected ? <CheckIcon aria-hidden='true' className='h-4 w-4 shrink-0 text-icon-info-thick' /> : null}
    </PickerRow>
  );
});

interface WidgetDatabaseListProps {
  databases: WidgetSourceDatabase[];
  currentDatabaseId: string;
  /** By the page around a database (`parentViewId`). */
  locations: ReadonlyMap<string, string[]>;
  loading: boolean;
  failed: boolean;
  disabled: boolean;
  onPick: (database: WidgetSourceDatabase) => void;
  listRef: RefObject<HTMLDivElement>;
}

/** The databases that a widget can show. The dashboard makes its own view of the picked one, so no views are listed. */
export function WidgetDatabaseList({
  databases,
  currentDatabaseId,
  locations,
  loading,
  failed,
  disabled,
  onPick,
  listRef,
}: WidgetDatabaseListProps) {
  const { t } = useTranslation();

  return (
    <PickerList listRef={listRef}>
      {databases.map((database) => (
        <WidgetDatabaseRow
          database={database}
          disabled={disabled}
          key={database.databaseId}
          location={locations.get(database.parentViewId ?? '')}
          onPick={onPick}
          selected={database.databaseId === currentDatabaseId}
        />
      ))}
      {loading ? (
        <PickerLoading />
      ) : failed ? (
        <PickerLoadFailed />
      ) : databases.length === 0 ? (
        <PickerNoResults>{t('databaseSearch.noResults')}</PickerNoResults>
      ) : null}
    </PickerList>
  );
}

export default WidgetDatabaseList;
